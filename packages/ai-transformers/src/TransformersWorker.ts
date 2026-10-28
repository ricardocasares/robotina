import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  PubSub,
  Scope,
  Stream,
} from 'effect'
import { RpcClient, RpcWorker } from 'effect/rpc'
import type { RpcClientError } from 'effect/rpc'

import * as BrowserWorker from '@effect/platform-browser/BrowserWorker'

import type { ModelInfo, ModelSpec, ProgressEvent } from './Protocol'
import { InitialMessage, TransformersRpcs } from './Rpc'
import { TransformersClient } from './TransformersClient'
import { TransformersConfig } from './TransformersConfig'
import { TransformersError, transformersError } from './TransformersError'
import { connectMessageType, pingMessageType } from './internal/globals'

/**
 * `TransformersClient` over a dedicated worker, a shared worker or a service
 * worker. The page keeps the UI thread free while the worker runs
 * Transformers.js: the layers here talk to `TransformersWorkerRunner`, which
 * serves the engine on the other side. Programs written against
 * `TransformersClient` need no change when the transport does.
 *
 * @module
 */

type Rpcs = RpcClient.FromGroup<
  typeof TransformersRpcs,
  RpcClientError.RpcClientError
>

/**
 * The worker pool serves one request per worker at a time by default, and
 * `Progress` and `Load` requests stay open for as long as the layer lives, so
 * the single worker must take every request at once.
 */
const maxConcurrentRequests = Number.MAX_SAFE_INTEGER

/** How long to wait before asking the worker for its progress stream again. */
const progressRetryDelay = Duration.seconds(1)

/** How often a service worker is pinged unless the options say otherwise. */
const defaultKeepAliveInterval = Duration.seconds(20)

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Failures of the typed server handlers travel through the RPC error schema
 * and stay `TransformersError`s. Everything else is the channel itself
 * breaking: the worker died, a message could not be sent or decoded.
 */
const toTransformersError = (
  error: TransformersError | RpcClientError.RpcClientError,
): TransformersError =>
  error._tag === 'TransformersError'
    ? error
    : transformersError('Transport', { detail: error.message, cause: error })

const endedEarly = (spec: ModelSpec): TransformersError =>
  transformersError('Transport', {
    modelId: spec.modelId,
    detail: 'The worker ended the load stream before the model was ready',
  })

// ---------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------

/**
 * Keeps a local `PubSub` fed with the worker's progress events. The stream
 * ends when the worker restarts or the channel breaks, so it is asked for
 * again after a pause for as long as the layer lives.
 */
const forwardProgress = (
  rpc: Rpcs,
  events: PubSub.PubSub<ProgressEvent>,
): Effect.Effect<void, never, Scope.Scope> =>
  rpc.Progress().pipe(
    Stream.runForEach(event => PubSub.publish(events, event)),
    Effect.ignore,
    Effect.andThen(Effect.sleep(progressRetryDelay)),
    Effect.forever,
    Effect.forkScoped,
    Effect.asVoid,
  )

/**
 * Opens a `Load` stream in the caller's scope. The effect completes with the
 * `ModelReady` info (or the stream's failure); the forked fiber then keeps the
 * stream open, which keeps the handle open in the worker, until the scope
 * closes and interrupts it.
 */
const load = Effect.fn('TransformersWorker.load')(function* (
  rpc: Rpcs,
  spec: ModelSpec,
) {
  const scope = yield* Scope.Scope
  const ready = yield* Deferred.make<ModelInfo, TransformersError>()
  const settle = (exit: Exit.Exit<void, TransformersError>) =>
    Exit.isFailure(exit)
      ? Deferred.failCause(ready, exit.cause)
      : Deferred.fail(ready, endedEarly(spec))
  const fiber = yield* rpc.Load({ spec }).pipe(
    Stream.mapError(toTransformersError),
    Stream.runForEach(event =>
      event._tag === 'ModelReady'
        ? Deferred.succeed(ready, event.info)
        : Effect.void,
    ),
    Effect.onExit(settle),
    Effect.forkIn(scope),
  )
  return yield* Deferred.await(ready).pipe(
    Effect.onError(() => Fiber.interrupt(fiber)),
  )
})

const makeClient = Effect.gen(function* () {
  const rpc = yield* RpcClient.make(TransformersRpcs)
  const events = yield* PubSub.unbounded<ProgressEvent>()
  yield* forwardProgress(rpc, events)
  return TransformersClient.of({
    info: rpc.Info().pipe(Effect.mapError(toTransformersError)),
    progress: PubSub.subscribe(events).pipe(
      Effect.map(Stream.fromSubscription),
    ),
    load: spec => load(rpc, spec),
    generate: request =>
      rpc.Generate(request).pipe(Stream.mapError(toTransformersError)),
    embed: request =>
      rpc.Embed(request).pipe(Effect.mapError(toTransformersError)),
    tokenize: request =>
      rpc.Tokenize(request).pipe(Effect.mapError(toTransformersError)),
    decide: request =>
      rpc.Decide(request).pipe(Effect.mapError(toTransformersError)),
    isCached: spec =>
      rpc.IsCached({ spec }).pipe(Effect.mapError(toTransformersError)),
    cachedFiles: modelId =>
      rpc.CachedFiles({ modelId }).pipe(Effect.mapError(toTransformersError)),
    removeCached: modelId =>
      rpc.RemoveCached({ modelId }).pipe(Effect.mapError(toTransformersError)),
  })
})

/**
 * The RPC protocol over the spawned worker. A worker that cannot be set up
 * (the script failed to load, the port is closed) is a `Transport` failure of
 * the layer rather than a defect.
 */
const protocol = Layer.effect(RpcClient.Protocol)(
  RpcClient.makeProtocolWorker({
    size: 1,
    concurrency: maxConcurrentRequests,
  }).pipe(
    Effect.mapError(error =>
      transformersError('Transport', {
        detail: 'The worker transport could not be set up',
        cause: error,
      }),
    ),
  ),
)

/**
 * The current `TransformersConfig`, sent to the worker as the RPC initial
 * message so the engine there is configured like a local one would be.
 */
const initialMessage = RpcWorker.layerInitialMessage(
  InitialMessage,
  Effect.map(Effect.service(TransformersConfig), config => ({ config })),
)

/**
 * A `TransformersClient` served by the worker `spawn` returns.
 *
 * `spawn` creates the endpoint: `() => new Worker(new URL('./worker.ts',
 * import.meta.url), { type: 'module' })`, a `SharedWorker`, or any
 * `MessagePort` whose other end runs `TransformersWorkerRunner`. It is called
 * when the layer is built, and again if the connection has to be
 * re-established. The `TransformersConfig` in context at that
 * moment is sent to the worker, so provide `TransformersConfig.layer(...)`
 * under this layer to configure the engine that runs there.
 *
 * Closing the layer's scope interrupts every request, which releases the
 * models the page had loaded. The layer does not terminate a dedicated
 * worker: call `terminate()` on it if the page spawned it just for this layer.
 *
 * Every failure is a `TransformersError`: reason `Transport` when the channel
 * could not be set up or broke, and whatever the engine reported otherwise.
 */
export const layer = (
  spawn: () => Worker | SharedWorker | MessagePort,
): Layer.Layer<TransformersClient, TransformersError> =>
  Layer.effect(TransformersClient)(makeClient).pipe(
    Layer.provide(protocol),
    Layer.provide(BrowserWorker.layer(spawn)),
    Layer.provide(initialMessage),
  )

// ---------------------------------------------------------------------------
// Service worker
// ---------------------------------------------------------------------------

/** How to reach a service worker that runs `TransformersWorkerRunner.runServiceWorker`. */
export interface ServiceWorkerOptions {
  /**
   * Obtains the registration, for example
   * `navigator.serviceWorker.register(new URL('./sw.ts', import.meta.url), { type: 'module' })`.
   * Calling it again for a script that is already registered returns the same
   * registration.
   */
  readonly register: () => Promise<ServiceWorkerRegistration>
  /**
   * How often the page pings the worker so Chromium does not stop it while
   * work is in flight. Chromium stops a service worker after 30 seconds
   * without events. Default 20 seconds.
   */
  readonly keepAliveInterval?: Duration.Input
}

const transportFailure = (detail: string) => (cause: unknown) =>
  transformersError('Transport', { detail, cause })

/** The worker a new connection should talk to: the active one, else the one still starting. */
const pickWorker = (
  registration: ServiceWorkerRegistration,
): Effect.Effect<ServiceWorker, TransformersError> => {
  const worker =
    registration.active ?? registration.installing ?? registration.waiting
  return worker === null
    ? Effect.fail(
        transformersError('Transport', {
          detail: 'The service worker registration has no worker',
        }),
      )
    : Effect.succeed(worker)
}

/** Completes when `worker` reaches the `activated` state. */
const awaitActivated = (
  worker: ServiceWorker,
): Effect.Effect<ServiceWorker, TransformersError> =>
  Effect.callback<ServiceWorker, TransformersError>(resume => {
    const check = (): void => {
      if (worker.state === 'activated') resume(Effect.succeed(worker))
      if (worker.state === 'redundant') {
        resume(
          Effect.fail(
            transformersError('Transport', {
              detail: 'The service worker became redundant before it activated',
            }),
          ),
        )
      }
    }
    worker.addEventListener('statechange', check)
    check()
    return Effect.sync(() => worker.removeEventListener('statechange', check))
  })

/**
 * Posts pings for as long as the scope lives. Each ping is an event for the
 * worker, which restarts the browser's idle timer, and the registration's
 * current active worker is used so an update does not leave the ping behind.
 */
const keepAlive = (
  registration: ServiceWorkerRegistration,
  worker: ServiceWorker,
  interval: Duration.Input,
) =>
  Effect.try({
    try: () =>
      (registration.active ?? worker).postMessage({ type: pingMessageType }),
    catch: transportFailure('Pinging the service worker failed'),
  }).pipe(
    Effect.ignore,
    Effect.delay(interval),
    Effect.forever,
    Effect.forkScoped,
  )

/**
 * Registers the service worker, waits for it to activate, hands it one end of
 * a `MessageChannel` and returns the other end, with the pings running in the
 * scope.
 */
const connect = Effect.fn('TransformersWorker.connect')(function* (
  options: ServiceWorkerOptions,
) {
  const registration = yield* Effect.tryPromise({
    try: () => options.register(),
    catch: transportFailure('Registering the service worker failed'),
  })
  const worker = yield* pickWorker(registration).pipe(
    Effect.flatMap(awaitActivated),
  )
  const channel = new MessageChannel()
  yield* Effect.try({
    try: () =>
      worker.postMessage({ type: connectMessageType }, [channel.port2]),
    catch: transportFailure('Connecting to the service worker failed'),
  })
  yield* keepAlive(
    registration,
    worker,
    options.keepAliveInterval ?? defaultKeepAliveInterval,
  )
  return channel.port1
})

/**
 * A `TransformersClient` served by a service worker.
 *
 * Building the layer registers the worker (through `options.register`), waits
 * until it is active, opens a `MessageChannel` to it and speaks the same RPC
 * protocol as `layer` over that port; registration or activation failures
 * fail the layer with a `TransformersError` of reason `Transport`. While the
 * layer lives the page pings the worker every `keepAliveInterval`.
 *
 * The browser decides when a service worker stops. The pings cover the idle
 * timeout, but a worker the browser terminates loses its models and the
 * channel with them: requests in flight never complete, so build the layer
 * again to reconnect. The worker needs `wasmPaths` in `TransformersConfig`
 * because Transformers.js skips its CDN default inside a service worker.
 */
export const layerServiceWorker = (
  options: ServiceWorkerOptions,
): Layer.Layer<TransformersClient, TransformersError> =>
  Layer.unwrap(connect(options).pipe(Effect.map(port => layer(() => port))))
