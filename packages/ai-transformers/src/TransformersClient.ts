import { Context, Effect, Scope, Stream } from 'effect'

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
} from './Protocol'
import type { TransformersError } from './TransformersError'

/**
 * The engine boundary. `TransformersLanguageModel`, `TransformersEmbeddingModel`,
 * `TransformersDecisionModel` and `TransformersTokenizer` are written against
 * this service only, so the same program runs with the in-process engine
 * (`TransformersEngine.layer`), a dedicated worker (`TransformersWorker.layer`)
 * or a service worker (`TransformersWorker.layerServiceWorker`).
 *
 * Models load on demand: `generate`, `embed`, `tokenize` and `decide` load the
 * model they name if it is not resident. `load` acquires a handle that keeps the model
 * resident until the scope closes, and is how a program pre-downloads a model
 * while showing `progress`.
 *
 * The model files live in the browser's Cache API, which every context of the
 * origin shares. `isCached`, `cachedFiles` and `removeCached` inspect and
 * evict them from where the engine runs, because the engine holds the
 * configuration that named the cache and runs Transformers.js, which knows
 * which files a model needs; `ModelCache` is the page-side service over them.
 */
export interface TransformersClientService {
  /** Facts about the runtime the engine executes in. */
  readonly info: Effect.Effect<RuntimeInfo, TransformersError>

  /**
   * Subscribes to the loading events of every model, for progress UIs. The
   * subscription exists once this effect completes and lives in the scope;
   * the stream then carries every later event and never ends. Events
   * published before the subscription are not seen, so subscribe before
   * starting the load to observe (`ModelProgress.snapshots` does this).
   */
  readonly progress: Effect.Effect<
    Stream.Stream<ProgressEvent>,
    never,
    Scope.Scope
  >

  /**
   * Loads a model (downloading what the cache lacks) and keeps it resident
   * until the scope closes. Concurrent and repeated loads of one spec share
   * the sessions.
   */
  readonly load: (
    spec: ModelSpec,
  ) => Effect.Effect<ModelInfo, TransformersError, Scope.Scope>

  /**
   * Runs one generation. The stream emits `Start`, then `TextDelta`s, then one
   * `Finish`. Interrupting the stream stops the model after the token in
   * flight. Generations for one model run one at a time.
   */
  readonly generate: (
    request: GenerateRequest,
  ) => Stream.Stream<GenerateEvent, TransformersError>

  readonly embed: (
    request: EmbedRequest,
  ) => Effect.Effect<EmbedResponse, TransformersError>

  readonly tokenize: (
    request: TokenizeRequest,
  ) => Effect.Effect<TokenizeResponse, TransformersError>

  /**
   * Answers typed questions about one state with a decision model (`task:
   * 'decision'`): one forward pass scores every option of every question and
   * a softmax within each question gives its distribution. Nothing is
   * generated. Requests for one model run one at a time, and a pass that has
   * started finishes before an interruption takes effect.
   */
  readonly decide: (
    request: DecideRequest,
  ) => Effect.Effect<DecideResponse, TransformersError>

  /**
   * Whether every file `spec` would load is cached, so the model loads
   * without a download. Device and dtype are resolved against
   * `TransformersConfig` exactly as `load` resolves them, since they select
   * the ONNX files.
   */
  readonly isCached: (
    spec: ModelSpec,
  ) => Effect.Effect<boolean, TransformersError>

  /**
   * The cached files of `modelId`, or of every model when it is omitted, with
   * their sizes. Entries that are not model files (the ONNX Runtime binaries
   * share the cache) are left out. Where the Cache API is missing (Node,
   * insecure contexts) it fails with `Cache`.
   */
  readonly cachedFiles: (
    modelId?: string,
  ) => Effect.Effect<ReadonlyArray<CachedFile>, TransformersError>

  /**
   * Deletes the cached files of `modelId`, or of every model when it is
   * omitted. A resident model keeps running; its next load downloads again.
   */
  readonly removeCached: (
    modelId?: string,
  ) => Effect.Effect<void, TransformersError>
}

export class TransformersClient extends Context.Service<
  TransformersClient,
  TransformersClientService
>()('@robotina/ai-transformers/TransformersClient') {}
