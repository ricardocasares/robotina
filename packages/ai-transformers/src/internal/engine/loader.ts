import { Effect, PubSub, Result, Scope, Semaphore } from 'effect'

import {
  AutoConfig,
  AutoModel,
  AutoModelForAudioTextToText,
  AutoModelForCausalLM,
  AutoModelForImageTextToText,
  AutoProcessor,
  AutoTokenizer,
  PreTrainedModel,
  pipeline,
} from '@huggingface/transformers'
import type {
  FeatureExtractionPipeline,
  PreTrainedTokenizer,
  PretrainedConfig,
  PretrainedModelOptions,
  Processor,
  ProgressCallback,
} from '@huggingface/transformers'

import type {
  Architecture,
  ModelInfo,
  ModelSpec,
  ProgressEvent,
  RuntimeInfo,
} from '../../Protocol'
import type { TransformersConfigService } from '../../TransformersConfig'
import { fromUnknown, transformersError } from '../../TransformersError'
import type { TransformersError } from '../../TransformersError'
import { family, familyName } from './decisionFamily'
import type { Family, FamilyName } from './decisionFamily'
import { placement } from './env'
import type { Placement } from './env'
import { integerAt, isRecord, toRecord } from './guards'
import { loadNestedProcessor } from './nestedProcessor'
import { progressCallback } from './progress'
import { processorTemplate } from './template'

/**
 * Loading a `ModelSpec` into resident sessions: the architecture is read
 * from the model configuration, the matching tokenizer or processor and
 * generative model (or the `feature-extraction` pipeline, or a decision
 * model's graph) are built with one shared progress callback, and the
 * sessions are disposed when the scope the load ran in closes.
 *
 * @module
 */

type GenerativeArchitecture = Exclude<Architecture, 'auto'>

/** A model loaded for `text-generation`. */
export interface Generative {
  readonly _tag: 'Generative'
  readonly info: ModelInfo
  /** The tokenizer, the processor's own for multimodal models. */
  readonly tokenizer: PreTrainedTokenizer
  /** Present for `image-text-to-text` and `audio-text-to-text` models. */
  readonly processor: Processor | undefined
  readonly model: PreTrainedModel
  /** `config.json` as loaded, for keys the typings do not declare. */
  readonly config: Record<string, unknown>
  /** One generation at a time per model. */
  readonly semaphore: Semaphore.Semaphore
}

/** A model loaded for `feature-extraction`. */
export interface Embedding {
  readonly _tag: 'Embedding'
  readonly info: ModelInfo
  readonly extractor: FeatureExtractionPipeline
  readonly tokenizer: PreTrainedTokenizer
}

/** A model loaded for `decision`. */
export interface Decision {
  readonly _tag: 'Decision'
  readonly info: ModelInfo
  readonly tokenizer: PreTrainedTokenizer
  /** The graph that scores options; called with `forward`. */
  readonly model: PreTrainedModel
  readonly family: Family
  /** One forward pass at a time per model. */
  readonly semaphore: Semaphore.Semaphore
}

/** A resident model. */
export type Loaded = Generative | Embedding | Decision

/** What the engine shares with every load. */
export interface LoadContext {
  readonly config: TransformersConfigService
  readonly runtime: RuntimeInfo
  readonly progress: PubSub.PubSub<ProgressEvent>
}

interface Disposable {
  dispose(): Promise<unknown>
}

// ---------------------------------------------------------------------------
// Library calls
// ---------------------------------------------------------------------------

const tryLoad = <A>(
  modelId: string,
  start: () => Promise<A>,
): Effect.Effect<A, TransformersError> =>
  Effect.tryPromise({
    try: start,
    catch: cause => fromUnknown(cause, { modelId, stage: 'load' }),
  })

/**
 * Awaits a load that produces sessions. Transformers.js cannot cancel a
 * load, so an interrupted wait leaves it running and disposes whatever it
 * produces instead of leaking it.
 */
const awaitDisposable = <A extends Disposable>(
  modelId: string,
  start: () => Promise<A>,
): Effect.Effect<A, TransformersError> =>
  Effect.callback<A, TransformersError>(resume => {
    let abandoned = false
    Promise.resolve()
      .then(start)
      .then(
        value =>
          abandoned
            ? void value.dispose().catch(() => undefined)
            : resume(Effect.succeed(value)),
        (cause: unknown) =>
          resume(Effect.fail(fromUnknown(cause, { modelId, stage: 'load' }))),
      )
    return Effect.sync(() => {
      abandoned = true
    })
  })

const dispose = (value: Disposable): Effect.Effect<void> =>
  Effect.tryPromise(() => value.dispose()).pipe(Effect.ignore)

/** Loads sessions and disposes them when the current scope closes. */
const acquireSessions = <A extends Disposable>(
  modelId: string,
  start: () => Promise<A>,
): Effect.Effect<A, TransformersError, Scope.Scope> =>
  Effect.uninterruptibleMask(restore =>
    restore(awaitDisposable(modelId, start)).pipe(
      Effect.tap(value => Effect.addFinalizer(() => dispose(value))),
    ),
  )

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

const hubOptions = (spec: ModelSpec, progress_callback: ProgressCallback) => ({
  progress_callback,
  ...(spec.revision === undefined ? {} : { revision: spec.revision }),
})

const modelOptions = (
  spec: ModelSpec,
  place: Placement,
  progress_callback: ProgressCallback,
): PretrainedModelOptions => ({
  ...hubOptions(spec, progress_callback),
  device: place.device,
  dtype: place.dtype,
  ...(spec.subfolder === undefined ? {} : { subfolder: spec.subfolder }),
  ...(spec.modelFileName === undefined
    ? {}
    : { model_file_name: spec.modelFileName }),
  ...(spec.useExternalDataFormat === undefined
    ? {}
    : { use_external_data_format: spec.useExternalDataFormat }),
})

// ---------------------------------------------------------------------------
// Model information
// ---------------------------------------------------------------------------

/**
 * `vision_config` → image-text-to-text, `audio_config` alone →
 * audio-text-to-text, anything else causal-lm; the spec may override.
 */
export const resolveArchitecture = (
  spec: ModelSpec,
  config: Record<string, unknown>,
): GenerativeArchitecture => {
  if (spec.architecture !== undefined && spec.architecture !== 'auto') {
    return spec.architecture
  }
  if (isRecord(config['vision_config'])) return 'image-text-to-text'
  if (isRecord(config['audio_config'])) return 'audio-text-to-text'
  return 'causal-lm'
}

/** The template a conversation renders with: the processor's, else the tokenizer's. */
const templateSource = (
  tokenizer: PreTrainedTokenizer,
  processor: Processor | undefined,
): unknown => processorTemplate(processor) ?? tokenizer.chat_template

/** The template used without a name: a string, or the `tool_use` / `default` entry of a map. */
const defaultTemplate = (source: unknown): string | undefined => {
  if (typeof source === 'string') return source.length > 0 ? source : undefined
  if (!isRecord(source)) return undefined
  const named = source['tool_use'] ?? source['default']
  return typeof named === 'string' ? named : undefined
}

const hasTemplate = (source: unknown): boolean =>
  typeof source === 'string'
    ? source.length > 0
    : isRecord(source) &&
      Object.values(source).some(value => typeof value === 'string')

/** The resolved device or dtype of every session, collapsed when they agree. */
const sessionSetting = (
  sessions: Record<string, unknown>,
  key: 'device' | 'dtype',
): string | Record<string, string> | undefined => {
  const entries = Object.entries(sessions).flatMap(
    ([name, session]): Array<[string, string]> => {
      const value = toRecord(toRecord(session)['config'])[key]
      return typeof value === 'string' ? [[name, value]] : []
    },
  )
  const [first] = entries
  if (first === undefined) return undefined
  return entries.every(([, value]) => value === first[1])
    ? first[1]
    : Object.fromEntries(entries)
}

const toSetting = (
  dtype: Placement['dtype'],
): string | Record<string, string> =>
  typeof dtype === 'string' ? dtype : { ...dtype }

interface InfoInput {
  readonly spec: ModelSpec
  readonly architecture: ModelInfo['architecture']
  readonly config: Record<string, unknown>
  readonly tokenizer: PreTrainedTokenizer
  readonly processor: Processor | undefined
  readonly model: PreTrainedModel
  readonly place: Placement
}

const modelInfo = (input: InfoInput): ModelInfo => {
  const source = templateSource(input.tokenizer, input.processor)
  const modelType = input.config['model_type']
  const hiddenSize = integerAt(input.config, [
    'hidden_size',
    'd_model',
    'n_embd',
    'dim',
  ])
  const contextLength = integerAt(input.config, [
    'max_position_embeddings',
    'n_positions',
    'max_seq_len',
    'max_sequence_length',
    'seq_length',
    'n_ctx',
  ])
  return {
    modelId: input.spec.modelId,
    task: input.spec.task,
    modelType: typeof modelType === 'string' ? modelType : 'unknown',
    architecture: input.architecture,
    modalities: {
      image: input.processor?.image_processor !== undefined,
      audio: input.processor?.feature_extractor !== undefined,
    },
    chatTemplate: hasTemplate(source),
    toolsInChatTemplate: defaultTemplate(source)?.includes('tools') ?? false,
    device:
      sessionSetting(input.model.sessions, 'device') ?? input.place.device,
    dtype:
      sessionSetting(input.model.sessions, 'dtype') ??
      toSetting(input.place.dtype),
    ...(hiddenSize === undefined ? {} : { hiddenSize }),
    ...(contextLength === undefined ? {} : { contextLength }),
  }
}

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------

const generativeClass = (architecture: GenerativeArchitecture) => {
  switch (architecture) {
    case 'causal-lm':
      return AutoModelForCausalLM
    case 'image-text-to-text':
      return AutoModelForImageTextToText
    case 'audio-text-to-text':
      return AutoModelForAudioTextToText
  }
}

interface Preprocessor {
  readonly tokenizer: PreTrainedTokenizer
  readonly processor: Processor | undefined
}

/**
 * `AutoProcessor`, falling back to the nested `processor_config.json` layout
 * newer exports use. When the fallback fails too, the original error stands.
 */
const loadProcessor = (
  spec: ModelSpec,
  callback: ProgressCallback,
): Effect.Effect<Processor, TransformersError> => {
  const options = hubOptions(spec, callback)
  return tryLoad(spec.modelId, () =>
    AutoProcessor.from_pretrained(spec.modelId, options),
  ).pipe(
    Effect.catch(error =>
      error.reason === 'Load' || error.reason === 'UnsupportedModel'
        ? loadNestedProcessor(spec.modelId, options).pipe(
            Effect.mapError(() => error),
          )
        : Effect.fail(error),
    ),
  )
}

const loadPreprocessor = (
  spec: ModelSpec,
  architecture: GenerativeArchitecture,
  callback: ProgressCallback,
): Effect.Effect<Preprocessor, TransformersError> =>
  architecture === 'causal-lm'
    ? tryLoad(spec.modelId, () =>
        AutoTokenizer.from_pretrained(spec.modelId, hubOptions(spec, callback)),
      ).pipe(Effect.map(tokenizer => ({ tokenizer, processor: undefined })))
    : loadProcessor(spec, callback).pipe(
        Effect.flatMap(processor => withTokenizer(spec.modelId, processor)),
      )

const withTokenizer = (
  modelId: string,
  processor: Processor,
): Effect.Effect<Preprocessor, TransformersError> =>
  processor.tokenizer === undefined
    ? Effect.fail(
        transformersError('UnsupportedModel', {
          modelId,
          detail: 'the processor has no tokenizer, so it cannot generate text',
        }),
      )
    : Effect.succeed({ tokenizer: processor.tokenizer, processor })

const loadGenerative = Effect.fnUntraced(function* (
  spec: ModelSpec,
  context: LoadContext,
) {
  const callback = progressCallback(context.progress, spec.modelId)
  const place = placement(spec, context.config, context.runtime)
  const pretrained: PretrainedConfig = yield* tryLoad(spec.modelId, () =>
    AutoConfig.from_pretrained(spec.modelId, hubOptions(spec, callback)),
  )
  const config = toRecord(pretrained)
  const architecture = resolveArchitecture(spec, config)
  const modelClass = generativeClass(architecture)
  const [preprocessor, model] = yield* Effect.all(
    [
      loadPreprocessor(spec, architecture, callback),
      acquireSessions(spec.modelId, () =>
        modelClass.from_pretrained(spec.modelId, {
          ...modelOptions(spec, place, callback),
          config: pretrained,
        }),
      ),
    ],
    { concurrency: 'unbounded' },
  )
  const semaphore = yield* Semaphore.make(1)
  const info = modelInfo({
    spec,
    architecture,
    config,
    model,
    place,
    ...preprocessor,
  })
  return {
    _tag: 'Generative',
    info,
    ...preprocessor,
    model,
    config,
    semaphore,
  } satisfies Generative
})

const loadEmbedding = Effect.fnUntraced(function* (
  spec: ModelSpec,
  context: LoadContext,
) {
  const callback = progressCallback(context.progress, spec.modelId)
  const place = placement(spec, context.config, context.runtime)
  const extractor = yield* acquireSessions(spec.modelId, () =>
    pipeline(
      'feature-extraction',
      spec.modelId,
      modelOptions(spec, place, callback),
    ),
  )
  const info = modelInfo({
    spec,
    architecture: 'feature-extraction',
    config: toRecord(extractor.model.config),
    tokenizer: extractor.tokenizer,
    processor: undefined,
    model: extractor.model,
    place,
  })
  return {
    _tag: 'Embedding',
    info,
    extractor,
    tokenizer: extractor.tokenizer,
  } satisfies Embedding
})

/**
 * Decision models ship few weight variants (kev only `q4` and `q4f16`), and
 * for an `auto` dtype Transformers.js takes the configuration's choice, which
 * is an fp16 one, even where fp16 cannot run. So `auto` stays only on a
 * WebGPU adapter with `shader-f16` and becomes `q4` everywhere else.
 */
const decisionPlacement = (
  spec: ModelSpec,
  context: LoadContext,
): Placement => {
  const place = placement(spec, context.config, context.runtime)
  const fp16 = place.device === 'webgpu' && context.runtime.fp16
  return place.dtype === 'auto' && !fp16 ? { ...place, dtype: 'q4' } : place
}

const notDecisionModel = (modelId: string): TransformersError =>
  transformersError('UnsupportedModel', {
    modelId,
    detail:
      'config.json has neither a "kev" nor an "open_jev" section, so this is not a decision model',
  })

/**
 * kev graphs are Qwen3, which Transformers.js maps to a text-generation class
 * that expects a KV-cache graph; the base class takes the single-session path
 * that feeds every graph input by name (and logs that it assumes an
 * encoder-only architecture). open-jev is a plain DeBERTa encoder.
 */
const decisionClass = (name: FamilyName) =>
  name === 'kev' ? PreTrainedModel : AutoModel

/** The id of a marker that encodes to exactly one token. */
const singleTokenId =
  (tokenizer: PreTrainedTokenizer) =>
  (marker: string): number | undefined => {
    const ids = tokenizer.encode(marker, { add_special_tokens: false })
    return ids.length === 1 ? ids[0] : undefined
  }

const resolveFamily = (
  modelId: string,
  name: FamilyName,
  config: Record<string, unknown>,
  tokenizer: PreTrainedTokenizer,
): Effect.Effect<Family, TransformersError> =>
  Effect.try({
    try: () => family(name, config, singleTokenId(tokenizer)),
    catch: cause => fromUnknown(cause, { modelId, stage: 'load' }),
  }).pipe(
    Effect.flatMap(
      Result.match({
        onSuccess: Effect.succeed,
        onFailure: detail =>
          Effect.fail(
            transformersError('UnsupportedModel', { modelId, detail }),
          ),
      }),
    ),
  )

const loadDecision = Effect.fnUntraced(function* (
  spec: ModelSpec,
  context: LoadContext,
) {
  const callback = progressCallback(context.progress, spec.modelId)
  const pretrained: PretrainedConfig = yield* tryLoad(spec.modelId, () =>
    AutoConfig.from_pretrained(spec.modelId, hubOptions(spec, callback)),
  )
  const config = toRecord(pretrained)
  // Checked before the weights download, so a wrong repository fails fast.
  const name = familyName(config)
  if (name === undefined) return yield* notDecisionModel(spec.modelId)
  const place = decisionPlacement(spec, context)
  const modelClass = decisionClass(name)
  const [tokenizer, model] = yield* Effect.all(
    [
      tryLoad(spec.modelId, () =>
        AutoTokenizer.from_pretrained(spec.modelId, hubOptions(spec, callback)),
      ),
      acquireSessions(spec.modelId, () =>
        modelClass.from_pretrained(spec.modelId, {
          ...modelOptions(spec, place, callback),
          config: pretrained,
        }),
      ),
    ],
    { concurrency: 'unbounded' },
  )
  const resolved = yield* resolveFamily(spec.modelId, name, config, tokenizer)
  const semaphore = yield* Semaphore.make(1)
  const info = modelInfo({
    spec,
    architecture: name,
    config,
    tokenizer,
    processor: undefined,
    model,
    place,
  })
  return {
    _tag: 'Decision',
    info,
    tokenizer,
    model,
    family: resolved,
    semaphore,
  } satisfies Decision
})

const loadSessions = (
  spec: ModelSpec,
  context: LoadContext,
): Effect.Effect<Loaded, TransformersError, Scope.Scope> => {
  switch (spec.task) {
    case 'text-generation':
      return loadGenerative(spec, context)
    case 'feature-extraction':
      return loadEmbedding(spec, context)
    case 'decision':
      return loadDecision(spec, context)
  }
}

/**
 * Loads a model in the current scope, publishing its file events and, on
 * failure, `ModelFailed`. `ModelReady` is left to the caller, which knows
 * whether a request found the model resident. The sessions are disposed
 * when the scope closes.
 */
export const load = (
  spec: ModelSpec,
  context: LoadContext,
): Effect.Effect<Loaded, TransformersError, Scope.Scope> =>
  loadSessions(spec, context).pipe(
    Effect.tapError(error =>
      PubSub.publish(context.progress, {
        _tag: 'ModelFailed',
        modelId: spec.modelId,
        error,
      }),
    ),
  )
