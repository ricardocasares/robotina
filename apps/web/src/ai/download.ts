import { Context, Effect, Layer, PubSub, Stream } from 'effect'
import type { Scope } from 'effect'

import {
  Protocol,
  TransformersClient,
  TransformersWorker,
} from '@robotina/ai-transformers'
import type { TransformersError } from '@robotina/ai-transformers'

/**
 * Downloading a model is loading it once, in a worker of its own.
 *
 * Transformers.js cannot abort a `from_pretrained` once it has started and
 * the engine keeps an unreferenced load going for its idle time-to-live, so a
 * download that shares the app engine cannot be cancelled. `download` spawns
 * a dedicated worker for one model instead and terminates it when its scope
 * closes: interrupting the Command that runs it stops the files mid-flight,
 * and nothing else the app engine is doing is touched. The files it did
 * finish sit in the Cache API like any other, where the app engine finds
 * them.
 *
 * The worker's progress is published on the `DownloadBus`, an app-lifetime
 * resource the Models page subscribes to beside the engine's own progress,
 * so the page renders a download and a load alike.
 */

// BUS

export type DownloadBusService = Readonly<{
  publish: (event: Protocol.ProgressEvent) => Effect.Effect<void>
  /** The subscription exists once the effect completes and lives in the scope. */
  subscribe: Effect.Effect<
    Stream.Stream<Protocol.ProgressEvent>,
    never,
    Scope.Scope
  >
}>

export class DownloadBus extends Context.Service<
  DownloadBus,
  DownloadBusService
>()('@robotina/web/DownloadBus') {
  static readonly layer: Layer.Layer<DownloadBus> = Layer.effect(
    DownloadBus,
    Effect.map(PubSub.unbounded<Protocol.ProgressEvent>(), pubsub =>
      DownloadBus.of({
        publish: event => PubSub.publish(pubsub, event).pipe(Effect.asVoid),
        subscribe: PubSub.subscribe(pubsub).pipe(
          Effect.map(Stream.fromSubscription),
        ),
      }),
    ),
  )
}

// DOWNLOAD

const spawnWorker = (): Worker =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })

/**
 * Loads `spec` in a worker spawned for it, publishing every progress event
 * on the bus, and completes with the model's info once every file is in and
 * the sessions were built (which is how a device that cannot run the model
 * is found out). Closing the scope terminates the worker, whether the load
 * finished, failed or was interrupted.
 */
export const download = (
  spec: Protocol.ModelSpec,
): Effect.Effect<
  Protocol.ModelInfo,
  TransformersError,
  DownloadBus | Scope.Scope
> =>
  Effect.gen(function* () {
    const bus = yield* DownloadBus
    const worker = yield* Effect.acquireRelease(
      Effect.sync(spawnWorker),
      spawned => Effect.sync(() => spawned.terminate()),
    )
    const context = yield* Layer.build(TransformersWorker.layer(() => worker))
    const client = Context.get(context, TransformersClient)
    const events = yield* client.progress
    yield* events.pipe(Stream.runForEach(bus.publish), Effect.forkScoped)
    return yield* client.load(spec)
  })
