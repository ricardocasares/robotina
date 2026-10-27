/**
 * A `WorkerRunnerPlatform` for a `ServiceWorkerGlobalScope`.
 *
 * A dedicated worker has one parent and the platform from
 * `@effect/platform-browser` talks to `self`. A service worker has no parent
 * to talk to: pages reach it by posting a connect message that carries one end
 * of a `MessageChannel`, and every such port is a client of the RPC server.
 * This platform registers those ports and speaks the same wire protocol on
 * each of them as the dedicated-worker platform does: `[0]` announces the
 * port is ready, requests arrive as `[0, message]`, replies go out as
 * `[1, message]`, and `[1]` from the page closes the port.
 *
 * Service worker lifetime is the browser's to decide. The page keeps the
 * worker running with ping messages (each one is an event that restarts the
 * browser's idle timer); additionally the connect event is held open with
 * `event.waitUntil` for a bounded time, which covers the first minutes when
 * the page's timers are throttled. The hold is bounded because Chromium stops
 * a worker whose single event has been running for five minutes.
 *
 * @module
 */

import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Queue,
  Scope,
} from 'effect'
import { WorkerError, WorkerRunner } from 'effect/workers'

import {
  connectMessageType,
  isExtendableMessageEvent,
  isMessageOfType,
  isServiceWorkerGlobalScope,
} from './globals'
import type { ExtendableMessageEventLike } from './globals'

/** How long a connect event is held open; Chromium stops events that run for five minutes. */
const holdLimit = Duration.minutes(4)

/** A page that connected: its end of the channel and the way to let go of the connect event. */
interface Connection {
  readonly port: MessagePort
  readonly release: () => void
}

/** A client port the runner is serving. */
interface ClientPort {
  readonly port: MessagePort
  readonly dispose: () => void
}

/**
 * Keeps the worker alive for the connect event's `waitUntil`. The promise is
 * what the browser needs; Effect resolves it when the port disconnects or the
 * limit passes.
 */
const hold = (event: ExtendableMessageEventLike): (() => void) => {
  const released = Deferred.makeUnsafe<void>()
  event.waitUntil(
    Effect.runPromise(
      Deferred.await(released).pipe(Effect.timeoutOption(holdLimit)),
    ),
  )
  return () => Deferred.doneUnsafe(released, Exit.void)
}

/**
 * Connections that arrived before a runner was listening. A service worker
 * must register its event listeners while its script is first evaluated, but
 * the runner starts a moment later, inside a fiber, so the listener below is
 * installed when this module is imported and parks the ports until then.
 */
const pending: Array<Connection> = []

/** The listener of the running platform, if any. */
let accept: ((connection: Connection) => void) | undefined

const onGlobalMessage = (event: Event): void => {
  if (!isExtendableMessageEvent(event)) return
  if (!isMessageOfType(event.data, connectMessageType)) return
  const port = event.ports[0]
  if (port === undefined) return
  const connection: Connection = { port, release: hold(event) }
  if (accept === undefined) pending.push(connection)
  else accept(connection)
}

if (isServiceWorkerGlobalScope(globalThis)) {
  globalThis.addEventListener('message', onGlobalMessage)
}

/** Transferables are objects; the platform rejects the invalid ones when posting. */
const isTransferable = (value: unknown): value is Transferable =>
  typeof value === 'object' && value !== null

const post = (
  port: MessagePort,
  message: unknown,
  transfers: ReadonlyArray<unknown> | undefined,
): void => {
  if (transfers === undefined) port.postMessage(message)
  else port.postMessage(message, { transfer: transfers.filter(isTransferable) })
}

const isPlatformMessage = (
  data: unknown,
): data is WorkerRunner.PlatformMessage<unknown> =>
  Array.isArray(data) && (data[0] === 0 || data[0] === 1)

const makeRunner = <O, I>(
  disconnects: Queue.Queue<number>,
): WorkerRunner.WorkerRunner<O, I> => {
  const ports = new Map<number, ClientPort>()
  let nextPortId = 0

  const sendUnsafe = (
    portId: number,
    message: O,
    transfers?: ReadonlyArray<unknown>,
  ): void => {
    const client = ports.get(portId)
    if (client !== undefined) post(client.port, [1, message], transfers)
  }

  const send = (
    portId: number,
    message: O,
    transfers?: ReadonlyArray<unknown>,
  ): Effect.Effect<void> =>
    Effect.sync(() => sendUnsafe(portId, message, transfers))

  const run = <A, E, R>(
    handler: (portId: number, message: I) => Effect.Effect<A, E, R> | void,
  ): Effect.Effect<void, WorkerError.WorkerError, R> =>
    Effect.scopedWith(
      Effect.fnUntraced(function* (scope) {
        const services = yield* Effect.context<R>()
        const runFork = Effect.runForkWith(services)
        const trackFiber = Fiber.runIn(scope)

        const onExit = (exit: Exit.Exit<A, E>): void => {
          if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
            runFork(Effect.logError('unhandled error in worker', exit.cause))
          }
        }

        const detach = (portId: number): void => {
          const client = ports.get(portId)
          if (client === undefined) return
          ports.delete(portId)
          client.dispose()
          Queue.offerUnsafe(disconnects, portId)
        }

        const attach = ({ port, release }: Connection): void => {
          const portId = nextPortId++
          const onMessage = (event: MessageEvent<unknown>): void => {
            const message = event.data
            if (!isPlatformMessage(message)) return
            if (message[0] === 1) return detach(portId)
            // The payload type is the caller's contract (`start<O, I>`);
            // the wire protocol cannot check it.
            const result = handler(portId, message[1] as I)
            if (!Effect.isEffect(result)) return
            const fiber = runFork(result)
            fiber.addObserver(onExit)
            trackFiber(fiber)
          }
          const onMessageError = (): void => {
            runFork(Effect.logWarning('messageerror on a client port'))
          }
          ports.set(portId, {
            port,
            dispose: () => {
              port.removeEventListener('message', onMessage)
              port.removeEventListener('messageerror', onMessageError)
              port.close()
              release()
            },
          })
          port.addEventListener('message', onMessage)
          port.addEventListener('messageerror', onMessageError)
          port.start()
          port.postMessage([0])
        }

        accept = attach
        for (const connection of pending.splice(0)) attach(connection)

        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => {
            if (accept === attach) accept = undefined
            for (const portId of Array.from(ports.keys())) detach(portId)
          }),
        )

        // A service worker outlives its clients: the latch that ends a
        // dedicated worker's `run` when its last port closes never opens.
        return yield* Effect.never
      }),
    )

  return { run, send, sendUnsafe, disconnects }
}

const start = <O = unknown, I = unknown>(): Effect.Effect<
  WorkerRunner.WorkerRunner<O, I>,
  WorkerError.WorkerError
> =>
  Effect.map(Queue.make<number>(), disconnects => makeRunner<O, I>(disconnects))

/**
 * Provides the `WorkerRunnerPlatform` for a service worker. Pair it with
 * `RpcServer.layerProtocolWorkerRunner` to serve an `RpcGroup` to every page
 * that connects.
 */
export const layer: Layer.Layer<WorkerRunner.WorkerRunnerPlatform> =
  Layer.succeed(WorkerRunner.WorkerRunnerPlatform)(
    WorkerRunner.WorkerRunnerPlatform.of({ start }),
  )
