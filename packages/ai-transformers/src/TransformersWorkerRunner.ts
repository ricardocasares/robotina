import { Deferred, Effect, Layer, Queue, Stream } from 'effect'
import type { Cause } from 'effect'
import { RpcServer, RpcWorker } from 'effect/rpc'
import { WorkerError } from 'effect/workers'

import * as BrowserRuntime from '@effect/platform-browser/BrowserRuntime'
import * as BrowserWorkerRunner from '@effect/platform-browser/BrowserWorkerRunner'

import type { ModelSpec, ProgressEvent } from './Protocol'
import { InitialMessage, TransformersRpcs } from './Rpc'
import { TransformersClient } from './TransformersClient'
import type { TransformersClientService } from './TransformersClient'
import { TransformersConfig } from './TransformersConfig'
import type { TransformersError } from './TransformersError'
import {
  isExtendableEvent,
  isServiceWorkerGlobalScope,
} from './internal/globals'
import * as ServiceWorkerRunner from './internal/serviceWorkerRunner'

/**
 * The worker half of the worker transports: serves a `TransformersClient`
 * (normally `TransformersEngine.layer`) over RPC to the pages that use
 * `TransformersWorker`. A worker entry file builds the engine, hands it to
 * `run` or `runServiceWorker` and is done:
 *
 * ```ts
 * // worker.ts
 * import { TransformersWorkerRunner } from '@robotina/ai-transformers'
 * import { TransformersEngine } from '@robotina/ai-transformers/engine'
 *
 * TransformersWorkerRunner.run(TransformersEngine.layer)
 * ```
 *
 * @module
 */

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/**
 * Runs one `Load` request. The subscription to `progress` is made before the
 * load starts, so no event of this load is missed, and a forked fiber moves
 * the model's events into `queue` while the load runs. The engine publishes a
 * `ModelReady` for the model on every successful `load`, after the file
 * events of that load, so waiting until one has been forwarded puts
 * `ModelReady` after the last progress event without relying on timing.
 */
const forwardLoad = Effect.fnUntraced(function* (
  client: TransformersClientService,
  spec: ModelSpec,
  queue: Queue.Queue<ProgressEvent, TransformersError | Cause.Done>,
) {
  const progress = yield* client.progress
  const ready = yield* Deferred.make<void>()
  yield* progress.pipe(
    Stream.filter(event => event.modelId === spec.modelId),
    Stream.runForEach(event =>
      Queue.offer(queue, event).pipe(
        Effect.andThen(
          event._tag === 'ModelReady'
            ? Deferred.succeed(ready, undefined)
            : Effect.void,
        ),
      ),
    ),
    Effect.forkScoped,
  )
  yield* client.load(spec)
  yield* Deferred.await(ready)
})

/**
 * The `Load` stream of one model: its progress events, then `ModelReady`
 * once the model is resident, then silence until the client interrupts the
 * request. The model stays loaded for exactly that long, because the load
 * handle lives in the stream's scope. A failed load fails the stream.
 */
const loadStream = (
  client: TransformersClientService,
  spec: ModelSpec,
): Stream.Stream<ProgressEvent, TransformersError> =>
  Stream.callback<ProgressEvent, TransformersError>(queue =>
    forwardLoad(client, spec, queue).pipe(
      Effect.onError(cause => Queue.failCause(queue, cause)),
    ),
  )

/** The RPC handlers: each one delegates to the `TransformersClient` the layer is built with. */
const handlers = TransformersRpcs.toLayer(
  Effect.map(Effect.service(TransformersClient), client =>
    TransformersRpcs.of({
      Info: () => client.info,
      Progress: () => Stream.unwrap(client.progress),
      Load: ({ spec }) => loadStream(client, spec),
      Generate: request => client.generate(request),
      Embed: request => client.embed(request),
      Tokenize: request => client.tokenize(request),
      Decide: request => client.decide(request),
      IsCached: ({ spec }) => client.isCached(spec),
      CachedFiles: ({ modelId }) => client.cachedFiles(modelId),
      RemoveCached: ({ modelId }) => client.removeCached(modelId),
    }),
  ),
)

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

/** The server protocol over the dedicated or shared worker global. */
const workerProtocol = Layer.effect(RpcServer.Protocol)(
  RpcServer.makeProtocolWorkerRunner,
).pipe(Layer.provide(BrowserWorkerRunner.layer))

/** The server protocol over the ports that pages hand to a service worker. */
const serviceWorkerProtocol = Layer.effect(RpcServer.Protocol)(
  RpcServer.makeProtocolWorkerRunner,
).pipe(Layer.provide(ServiceWorkerRunner.layer))

const invalidInitialMessage = (cause: unknown): WorkerError.WorkerError =>
  new WorkerError.WorkerError({
    reason: new WorkerError.WorkerReceiveError({
      message: 'The page did not send a valid TransformersConfig',
      cause,
    }),
  })

/** Builds the layer that decodes the page's configuration from the protocol's initial message. */
const configFrom = (
  protocol: Layer.Layer<RpcServer.Protocol, WorkerError.WorkerError>,
): Layer.Layer<never, WorkerError.WorkerError> =>
  Layer.effect(TransformersConfig)(
    RpcWorker.initialMessage(InitialMessage).pipe(
      Effect.map(message => message.config),
      Effect.mapError(invalidInitialMessage),
    ),
  ).pipe(Layer.provide(protocol))

/** Builds the layer that serves `TransformersRpcs` over the protocol. */
const serverFrom = (
  protocol: Layer.Layer<RpcServer.Protocol, WorkerError.WorkerError>,
): Layer.Layer<never, WorkerError.WorkerError, TransformersClient> =>
  RpcServer.layer(TransformersRpcs, { disableFatalDefects: true }).pipe(
    Layer.provide(handlers),
    Layer.provide(protocol),
  )

/**
 * Serves `TransformersRpcs` on the global scope of a dedicated or shared
 * worker, delegating every call to the `TransformersClient` it is built with.
 * Provide the engine layer underneath it, configured with `layerConfig`;
 * `run` does both.
 */
export const layer: Layer.Layer<
  never,
  WorkerError.WorkerError,
  TransformersClient
> = serverFrom(workerProtocol)

/**
 * Serves `TransformersRpcs` to every page that connects to a service worker,
 * delegating every call to the `TransformersClient` it is built with.
 * `runServiceWorker` composes it with the engine.
 */
export const layerServiceWorker: Layer.Layer<
  never,
  WorkerError.WorkerError,
  TransformersClient
> = serverFrom(serviceWorkerProtocol)

/**
 * Provides `TransformersConfig` from the initial message the page sent when it
 * spawned this worker, so the layers built on top of it (the engine) are
 * configured exactly as the page's `TransformersConfig` says. Building it
 * waits until the message arrives. Use it with `layer` (and `run`).
 */
export const layerConfig: Layer.Layer<never, WorkerError.WorkerError> =
  configFrom(workerProtocol)

/**
 * Like `layerConfig`, for a service worker. A service worker serves several
 * pages; the configuration of the first page that connects wins.
 */
export const layerServiceWorkerConfig: Layer.Layer<
  never,
  WorkerError.WorkerError
> = configFrom(serviceWorkerProtocol)

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/**
 * The body of a dedicated or shared worker entry file. Builds `engine` with
 * the page's configuration (`layerConfig`) and serves it over RPC until the
 * worker is terminated.
 *
 * `engine` is normally `TransformersEngine.layer`; any layer providing a
 * `TransformersClient` works, which is how tests substitute a fake.
 */
export const run = (engine: Layer.Layer<TransformersClient>): void =>
  BrowserRuntime.runMain(
    Layer.launch(
      layer.pipe(Layer.provide(engine.pipe(Layer.provide(layerConfig)))),
    ),
  )

/** What a service worker does on its own lifecycle events. */
export interface ServiceWorkerRunOptions {
  /** Call `skipWaiting()` on `install`, so an updated worker takes over without waiting for old pages to close. */
  readonly skipWaiting?: boolean
  /** Call `clients.claim()` on `activate`, so pages that were open before the worker activated are controlled by it. */
  readonly claimClients?: boolean
}

/**
 * Registers the lifecycle listeners synchronously: a service worker only
 * honours listeners that exist when its script is first evaluated.
 */
const installLifecycle = (options: ServiceWorkerRunOptions): void => {
  const scope = globalThis
  if (!isServiceWorkerGlobalScope(scope)) return
  const extend = (event: Event, promise: Promise<unknown>): void => {
    if (isExtendableEvent(event)) event.waitUntil(promise)
  }
  if (options.skipWaiting === true) {
    scope.addEventListener('install', event =>
      extend(event, scope.skipWaiting()),
    )
  }
  if (options.claimClients === true) {
    scope.addEventListener('activate', event =>
      extend(event, scope.clients.claim()),
    )
  }
}

/**
 * The body of a service worker entry file. Builds `engine` with the
 * configuration of the first page that connects (`layerServiceWorkerConfig`)
 * and serves it over RPC to every page that connects, for as long as the
 * browser keeps the worker alive.
 *
 * Call it at the top level of the script, not from a callback: the lifecycle
 * and message listeners must exist when the script is first evaluated.
 * Transformers.js does not know where to load its WASM files in a service
 * worker, so the page must set `wasmPaths` in `TransformersConfig`.
 */
export const runServiceWorker = (
  engine: Layer.Layer<TransformersClient>,
  options: ServiceWorkerRunOptions = {},
): void => {
  installLifecycle(options)
  BrowserRuntime.runMain(
    Layer.launch(
      layerServiceWorker.pipe(
        Layer.provide(engine.pipe(Layer.provide(layerServiceWorkerConfig))),
      ),
    ),
  )
}
