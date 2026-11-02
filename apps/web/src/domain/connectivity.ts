import { Effect, Queue, Schema, Stream } from 'effect'

/**
 * Whether the browser believes it has a network. The app reads it once at
 * boot and then follows the `online` and `offline` events; the Models page
 * uses it to hold downloads back and to say why.
 *
 * `navigator.onLine` is `true` whenever some network interface is up, so
 * `Online` means "not known to be offline": a download can still fail.
 */

export const Connectivity = Schema.Literals(['Online', 'Offline'])
export type Connectivity = typeof Connectivity.Type

export const fromNavigator = (isOnline: boolean): Connectivity =>
  isOnline ? 'Online' : 'Offline'

export const isOnline = (connectivity: Connectivity): boolean =>
  connectivity === 'Online'

/** The browser's current verdict, for the boot Flags. */
export const readConnectivity: Effect.Effect<Connectivity> = Effect.sync(() =>
  fromNavigator(navigator.onLine),
)

/**
 * Emits on every change, for a Subscription that keeps the Model current.
 * Both events feed one queue, so the values leave in the order the events
 * arrived; two streams merged would not keep the order of events that pile up
 * while the tab is not running.
 */
export const streamConnectivity = (): Stream.Stream<Connectivity> =>
  Stream.callback<Connectivity>(queue =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const handleOnline = (): void => {
          Queue.offerUnsafe(queue, fromNavigator(true))
        }
        const handleOffline = (): void => {
          Queue.offerUnsafe(queue, fromNavigator(false))
        }
        window.addEventListener('online', handleOnline)
        window.addEventListener('offline', handleOffline)
        return { handleOnline, handleOffline }
      }),
      ({ handleOnline, handleOffline }) =>
        Effect.sync(() => {
          window.removeEventListener('online', handleOnline)
          window.removeEventListener('offline', handleOffline)
        }),
    ).pipe(Effect.flatMap(() => Effect.never)),
  )
