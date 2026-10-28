import { Cause, Effect, Exit, Layer, PubSub, Ref, Stream } from 'effect'

import type {
  CachedFile,
  GenerateEvent,
  GenerateRequest,
  ModelInfo,
  ModelSpec,
  ProgressEvent,
  RuntimeInfo,
} from '../../../src/Protocol'
import { TransformersClient } from '../../../src/TransformersClient'
import { TransformersConfig } from '../../../src/TransformersConfig'
import { TransformersError } from '../../../src/TransformersError'

/**
 * A scripted `TransformersClient` that runs inside a worker, for testing the
 * transports without a model.
 *
 * - `info.version` echoes `TransformersConfig.cacheKey`, which proves the
 *   page's configuration reached the engine layer through the initial message.
 * - `load` publishes two `FileProgress` events and then `ModelReady`.
 * - `generate` streams the words of the last user message, 20 ms apart, so a
 *   test can interrupt it; a model named `fail` fails with `Generation`.
 * - `tokenize` of the model `__stats__` reports `[open handles, interrupted
 *   generations, extra, logged, removals]` so the page can observe the
 *   worker's state.
 * - `decide` answers every question with a uniform distribution.
 * - `isCached` is false for the model `uncached` only; `cachedFiles` reports
 *   `cachedFixture` for the named model, or for `cachedModelIds`; and
 *   `removeCached` counts its calls, failing with `Cache` for the model
 *   `fail`.
 */

/** The model every `load` reports. */
export const fixedInfo = (spec: ModelSpec): ModelInfo => ({
  modelId: spec.modelId,
  task: spec.task,
  modelType: 'fake',
  architecture: 'causal-lm',
  modalities: { image: false, audio: false },
  chatTemplate: true,
  toolsInChatTemplate: false,
  device: 'wasm',
  dtype: 'fp32',
  hiddenSize: 8,
})

/** The two progress events `load` publishes before `ModelReady`. */
export const fileProgress = (modelId: string): ReadonlyArray<ProgressEvent> => [
  { _tag: 'FileProgress', modelId, file: 'model.onnx', loaded: 50, total: 100 },
  {
    _tag: 'FileProgress',
    modelId,
    file: 'model.onnx',
    loaded: 100,
    total: 100,
  },
]

/** `generate` for this model fails with `TransformersError` `Generation`. */
export const failModelId = 'fail'

/** `load` of this model holds its handle and then takes 30 seconds to finish. */
export const slowModelId = 'slow'

/** `tokenize` for this model returns the worker's counters as `ids`. */
export const statsModelId = '__stats__'

/** `isCached` is false for this model and true for every other. */
export const uncachedModelId = 'uncached'

/** The models `cachedFiles` lists when asked for every model. */
export const cachedModelIds: ReadonlyArray<string> = [
  'fake/model',
  'fake/other',
]

/** The two files `cachedFiles` reports for a model, one of unknown size. */
export const cachedFixture = (modelId: string): ReadonlyArray<CachedFile> => [
  {
    modelId,
    url: `https://huggingface.co/${modelId}/resolve/main/config.json`,
    file: 'config.json',
    size: 512,
  },
  {
    modelId,
    url: `https://huggingface.co/${modelId}/resolve/main/onnx/model.onnx`,
    file: 'onnx/model.onnx',
    size: undefined,
  },
]

/** Pause between two streamed words. */
export const wordDelayMillis = 20

/** The deltas `generate` emits for a prompt: its words, each after the first led by a space. */
export const wordDeltas = (prompt: string): ReadonlyArray<string> =>
  prompt
    .split(/\s+/)
    .filter(word => word.length > 0)
    .map((word, index) => (index === 0 ? word : ` ${word}`))

const lastUserText = (request: GenerateRequest): string => {
  const message = request.messages.filter(item => item.role === 'user').at(-1)
  if (message === undefined) return ''
  if (typeof message.content === 'string') return message.content
  return message.content
    .map(part => (part.type === 'text' ? part.text : ''))
    .join('')
}

const runtime = (version: string): RuntimeInfo => ({
  version,
  environment: 'unknown',
  webgpu: false,
  fp16: false,
})

export interface FakeOptions {
  /** A third counter for `__stats__`, e.g. the pings a service worker received. */
  readonly extra?: () => number
  /** A fourth counter for `__stats__`: how often the worker wrote to its console. */
  readonly logged?: () => number
}

const generateStream = (
  request: GenerateRequest,
  interrupted: Ref.Ref<number>,
): Stream.Stream<GenerateEvent, TransformersError> => {
  const deltas = wordDeltas(lastUserText(request))
  const start: GenerateEvent = {
    _tag: 'Start',
    inputTokens: request.messages.length,
  }
  const finish: GenerateEvent = {
    _tag: 'Finish',
    reason: 'stop',
    inputTokens: request.messages.length,
    outputTokens: deltas.length,
    text: deltas.join(''),
  }
  const words = Stream.fromIterable(deltas).pipe(
    Stream.mapEffect((text): Effect.Effect<GenerateEvent> =>
      Effect.sleep(wordDelayMillis).pipe(
        Effect.as({ _tag: 'TextDelta', text }),
      ),
    ),
  )
  const countInterrupt = Effect.addFinalizer(exit =>
    Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)
      ? Ref.update(interrupted, count => count + 1)
      : Effect.void,
  )
  return Stream.unwrap(
    Effect.as(
      countInterrupt,
      Stream.make(start).pipe(
        Stream.concat(words),
        Stream.concat(Stream.make(finish)),
      ),
    ),
  )
}

const make = (options: FakeOptions) =>
  Effect.gen(function* () {
    const config = yield* TransformersConfig
    const hub = yield* PubSub.unbounded<ProgressEvent>()
    const handles = yield* Ref.make(0)
    const interrupted = yield* Ref.make(0)
    const removals = yield* Ref.make(0)

    const load = (spec: ModelSpec) =>
      Effect.gen(function* () {
        yield* Ref.update(handles, count => count + 1)
        yield* Effect.addFinalizer(() =>
          Ref.update(handles, count => count - 1),
        )
        if (spec.modelId === slowModelId) yield* Effect.sleep('30 seconds')
        yield* PubSub.publishAll(hub, fileProgress(spec.modelId))
        const info = fixedInfo(spec)
        yield* PubSub.publish(hub, {
          _tag: 'ModelReady',
          modelId: spec.modelId,
          info,
        })
        return info
      })

    const generate = (request: GenerateRequest) =>
      request.model.modelId === failModelId
        ? Stream.fail(
            new TransformersError({
              reason: 'Generation',
              modelId: request.model.modelId,
              detail: 'scripted failure',
            }),
          )
        : generateStream(request, interrupted)

    const stats = Effect.gen(function* () {
      return [
        yield* Ref.get(handles),
        yield* Ref.get(interrupted),
        options.extra?.() ?? 0,
        options.logged?.() ?? 0,
        yield* Ref.get(removals),
      ]
    })

    const removeCached = (modelId: string | undefined) =>
      modelId === failModelId
        ? Effect.fail(
            new TransformersError({
              reason: 'Cache',
              modelId,
              detail: 'scripted failure',
            }),
          )
        : Ref.update(removals, count => count + 1)

    return TransformersClient.of({
      info: Effect.succeed(runtime(config.cacheKey)),
      progress: PubSub.subscribe(hub).pipe(Effect.map(Stream.fromSubscription)),
      load,
      generate,
      embed: request =>
        Effect.succeed({
          embeddings: request.inputs.map(() => [0.25, 0.5, 0.75]),
          inputTokens: request.inputs.length,
        }),
      tokenize: request =>
        request.model.modelId === statsModelId
          ? Effect.map(stats, ids => ({ ids }))
          : Effect.succeed({ ids: [1, 2, 3] }),
      decide: request =>
        Effect.succeed({
          probabilities: request.questions.map(question =>
            question.options.map(() => 1 / question.options.length),
          ),
          inputTokens: request.state.length,
          stateTokens: request.state.length,
          stateTruncated: false,
        }),
      isCached: spec => Effect.succeed(spec.modelId !== uncachedModelId),
      cachedFiles: modelId =>
        Effect.succeed(
          (modelId === undefined ? cachedModelIds : [modelId]).flatMap(
            cachedFixture,
          ),
        ),
      removeCached,
    })
  })

/** The fake client as a layer; build it on top of `layerConfig` in the worker. */
export const layer = (
  options: FakeOptions = {},
): Layer.Layer<TransformersClient> =>
  Layer.effect(TransformersClient)(make(options))
