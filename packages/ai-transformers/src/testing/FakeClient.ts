import { Effect, Layer, PubSub, Ref, Stream } from 'effect'

import type {
  CachedFile,
  DecideRequest,
  DecideResponse,
  EmbedRequest,
  EmbedResponse,
  GenerateEvent,
  GenerateRequest,
  ModelInfo,
  ModelSpec,
  ProgressEvent,
  RuntimeInfo,
  TokenizeRequest,
  TokenizeResponse,
} from '../Protocol'
import { TransformersClient } from '../TransformersClient'
import type { TransformersClientService } from '../TransformersClient'
import { TransformersError, transformersError } from '../TransformersError'

/**
 * A scripted `TransformersClient` for unit tests of the provider modules and
 * the transports. It records every request, so a test can assert on the
 * messages, tools and options a provider sent, and it emits the events a real
 * engine would, so the parsing and part assembly on top can be checked without
 * a model.
 *
 * @module
 */

export interface Script {
  /** The `ModelInfo` every load reports; derived from the spec when omitted. */
  readonly info?: ModelInfo | ((spec: ModelSpec) => ModelInfo)
  /** Progress events `load` publishes before `ModelReady`; their `modelId` is replaced by the loaded one. */
  readonly progress?: ReadonlyArray<ProgressEvent>
  /** Deltas to stream for a generation, or the error to fail it with. */
  readonly generate: (
    request: GenerateRequest,
  ) => ReadonlyArray<string> | TransformersError
  readonly embed?: (request: EmbedRequest) => EmbedResponse | TransformersError
  readonly tokenize?: (
    request: TokenizeRequest,
  ) => TokenizeResponse | TransformersError
  readonly decide?: (
    request: DecideRequest,
  ) => DecideResponse | TransformersError
  readonly runtime?: Partial<RuntimeInfo>
  /**
   * The model files the cache holds at first. `cachedFiles` and `removeCached`
   * work on this list, and `isCached` is true for a model with a file in it.
   */
  readonly cached?: ReadonlyArray<CachedFile>
}

export type RecordedRequest =
  | { readonly _tag: 'Generate'; readonly request: GenerateRequest }
  | { readonly _tag: 'Embed'; readonly request: EmbedRequest }
  | { readonly _tag: 'Tokenize'; readonly request: TokenizeRequest }
  | { readonly _tag: 'Decide'; readonly request: DecideRequest }

export interface FakeClient {
  readonly client: TransformersClientService
  /** Every `generate`, `embed`, `tokenize` and `decide` request, in order. */
  readonly requests: Ref.Ref<ReadonlyArray<RecordedRequest>>
  /** Every spec passed to `load`, in order. */
  readonly loads: Ref.Ref<ReadonlyArray<ModelSpec>>
  /** Load handles currently held open. */
  readonly openHandles: Ref.Ref<number>
  /** The cached files left after the `removeCached` calls so far. */
  readonly cached: Ref.Ref<ReadonlyArray<CachedFile>>
}

const defaultArchitectures = {
  'text-generation': 'causal-lm',
  'feature-extraction': 'feature-extraction',
  decision: 'kev',
} satisfies Record<ModelSpec['task'], ModelInfo['architecture']>

/**
 * A text model with a chat template that renders tools, no media support;
 * an embedding model or a kev decision model for those tasks.
 */
export const defaultInfo = (spec: ModelSpec): ModelInfo => ({
  modelId: spec.modelId,
  task: spec.task,
  modelType: 'fake',
  architecture: defaultArchitectures[spec.task],
  modalities: { image: false, audio: false },
  chatTemplate: true,
  toolsInChatTemplate: true,
  device: 'wasm',
  dtype: 'fp32',
  hiddenSize: 4,
})

export const defaultRuntime: RuntimeInfo = {
  version: 'fake',
  environment: 'unknown',
  webgpu: false,
  fp16: false,
}

const append =
  <A>(value: A) =>
  (values: ReadonlyArray<A>): ReadonlyArray<A> => [...values, value]

const record = (recorded: RecordedRequest) => append(recorded)

const resolveInfo = (script: Script, spec: ModelSpec): ModelInfo =>
  typeof script.info === 'function'
    ? script.info(spec)
    : (script.info ?? defaultInfo(spec))

const generateEvents = (
  request: GenerateRequest,
  deltas: ReadonlyArray<string>,
): ReadonlyArray<GenerateEvent> => {
  const inputTokens = request.messages.length
  return [
    { _tag: 'Start', inputTokens },
    ...deltas.map((text): GenerateEvent => ({ _tag: 'TextDelta', text })),
    {
      _tag: 'Finish',
      reason: 'stop',
      inputTokens,
      outputTokens: deltas.length,
      text: deltas.join(''),
    },
  ]
}

const unscripted = (operation: string) =>
  transformersError('Unknown', {
    detail: `FakeClient has no script for ${operation}`,
  })

/** Selects the files of one model, or every file when no model is named. */
const ofModel =
  (modelId: string | undefined) =>
  (file: CachedFile): boolean =>
    modelId === undefined || file.modelId === modelId

/** Builds a fake client and the refs that observe it. */
export const make = Effect.fnUntraced(function* (script: Script) {
  const pubsub = yield* PubSub.unbounded<ProgressEvent>()
  const requests = yield* Ref.make<ReadonlyArray<RecordedRequest>>([])
  const loads = yield* Ref.make<ReadonlyArray<ModelSpec>>([])
  const openHandles = yield* Ref.make(0)
  const cached = yield* Ref.make<ReadonlyArray<CachedFile>>(script.cached ?? [])

  const load = Effect.fnUntraced(function* (spec: ModelSpec) {
    yield* Ref.update(loads, append(spec))
    yield* Ref.update(openHandles, count => count + 1)
    yield* Effect.addFinalizer(() =>
      Ref.update(openHandles, count => count - 1),
    )
    for (const event of script.progress ?? []) {
      yield* PubSub.publish(pubsub, { ...event, modelId: spec.modelId })
    }
    const info = resolveInfo(script, spec)
    yield* PubSub.publish(pubsub, {
      _tag: 'ModelReady',
      modelId: spec.modelId,
      info,
    })
    return info
  })

  const generate = Effect.fnUntraced(function* (request: GenerateRequest) {
    yield* Ref.update(requests, record({ _tag: 'Generate', request }))
    const result = script.generate(request)
    return result instanceof TransformersError
      ? Stream.fail(result)
      : Stream.fromIterable(generateEvents(request, result))
  }, Stream.unwrap)

  const embed = Effect.fnUntraced(function* (request: EmbedRequest) {
    yield* Ref.update(requests, record({ _tag: 'Embed', request }))
    const result = script.embed?.(request) ?? unscripted('embed')
    return result instanceof TransformersError
      ? yield* Effect.fail(result)
      : result
  })

  const tokenize = Effect.fnUntraced(function* (request: TokenizeRequest) {
    yield* Ref.update(requests, record({ _tag: 'Tokenize', request }))
    const result = script.tokenize?.(request) ?? unscripted('tokenize')
    return result instanceof TransformersError
      ? yield* Effect.fail(result)
      : result
  })

  const decide = Effect.fnUntraced(function* (request: DecideRequest) {
    yield* Ref.update(requests, record({ _tag: 'Decide', request }))
    const result = script.decide?.(request) ?? unscripted('decide')
    return result instanceof TransformersError
      ? yield* Effect.fail(result)
      : result
  })

  const client = TransformersClient.of({
    info: Effect.succeed({ ...defaultRuntime, ...script.runtime }),
    progress: PubSub.subscribe(pubsub).pipe(
      Effect.map(Stream.fromSubscription),
    ),
    load,
    generate,
    embed,
    tokenize,
    decide,
    isCached: spec =>
      Effect.map(Ref.get(cached), files => files.some(ofModel(spec.modelId))),
    cachedFiles: modelId =>
      Effect.map(Ref.get(cached), files => files.filter(ofModel(modelId))),
    removeCached: modelId =>
      Ref.update(cached, files =>
        files.filter(file => !ofModel(modelId)(file)),
      ),
  })

  return { client, requests, loads, openHandles, cached } satisfies FakeClient
})

/** Provides a fake `TransformersClient` built from the script. */
export const layer = (script: Script): Layer.Layer<TransformersClient> =>
  Layer.effect(
    TransformersClient,
    Effect.map(make(script), fake => fake.client),
  )
