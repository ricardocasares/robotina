import { Context, Effect, Scope, Stream } from 'effect'

import type {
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
 * The engine boundary. `TransformersLanguageModel`, `TransformersEmbeddingModel`
 * and `TransformersTokenizer` are written against this service only, so the
 * same program runs with the in-process engine (`TransformersEngine.layer`), a
 * dedicated worker (`TransformersWorker.layer`) or a service worker
 * (`TransformersWorker.layerServiceWorker`).
 *
 * Models load on demand: `generate`, `embed` and `tokenize` load the model they
 * name if it is not resident. `load` acquires a handle that keeps the model
 * resident until the scope closes, and is how a program pre-downloads a model
 * while showing `progress`.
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
}

export class TransformersClient extends Context.Service<
  TransformersClient,
  TransformersClientService
>()('@whatsabi/browser-ai/TransformersClient') {}
