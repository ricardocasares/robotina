import { Clock, Deferred, Effect, Layer, Predicate, Schema } from 'effect'
import type { Scope } from 'effect'
import { ManagedResource } from 'foldkit'

/**
 * Robotina runs in one tab at a time. Otherwise every tab opens its own
 * PGlite on the one IndexedDB directory, each flushing its own memory over
 * the others', and its own WhatsApp connection, which replaces the others'
 * or links as another device. Two Web Locks keep it to one tab:
 *
 * - `robotina-tab` names the tab Robotina runs in. The `TabLock` resource
 *   asks for it only if it is free, so a tab opened while another holds it
 *   says so and waits for the person. `evictOtherTab` steals it, and the
 *   tab that held it learns through `lost` and lets go of everything.
 * - `robotina-database` is held for as long as PGlite is open:
 *   `databaseLock` sits under the PGlite client in the memoised database
 *   layer, so it is released only after PGlite closes, and the WhatsApp
 *   client, built over that layer, connects only while it is held. Nobody
 *   steals it, so a tab that takes over opens the database and dials
 *   WhatsApp only once the evicted tab has closed both, whatever its Model
 *   says.
 */

const TAB_LOCK = 'robotina-tab'
const DATABASE_LOCK = 'robotina-database'

/** Another tab holds the tab lock. */
export class TabLockHeld extends Schema.TaggedError<TabLockHeld>()(
  'TabLockHeld',
  {},
) {}

/** The browser could not give out a lock: no Web Locks, or a request it rejected. */
export class TabLockError extends Schema.TaggedError<TabLockError>()(
  'TabLockError',
  { message: Schema.String },
) {}

const describeCause = (cause: unknown): string =>
  Predicate.hasProperty(cause, 'message') && Predicate.isString(cause.message)
    ? cause.message
    : String(cause)

type Request = Readonly<{
  /** `false` when `ifAvailable` found the lock held by another tab. */
  isGranted: boolean
  /** Completes once another tab steals the granted lock. */
  lost: Deferred.Deferred<void>
  /** Completing it lets the lock go. */
  done: Deferred.Deferred<void>
  /** Completes once the browser has settled the request, so the lock is no longer this page's. */
  settled: Deferred.Deferred<void>
}>

/**
 * Asks the browser for the lock `name` and holds it until the scope
 * closes. The Web Locks API keeps a lock until the promise its callback
 * returns settles, so the callback waits on `done`, which the finalizer
 * completes. The browser lets the lock go a little after that, so the
 * finalizer also waits for the request to settle: once the scope has
 * closed, the lock is free for the next request, this page's own included.
 * A steal rejects the request with an `AbortError`, which completes `lost`;
 * a request rejected before it was granted fails.
 */
const request = (
  name: string,
  options: LockOptions,
): Effect.Effect<Request, TabLockError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.callback<Request, TabLockError>(resume => {
      if (!('locks' in navigator)) {
        resume(
          Effect.fail(
            new TabLockError({ message: 'This browser has no Web Locks.' }),
          ),
        )
        return
      }

      const lost = Deferred.makeUnsafe<void>()
      const done = Deferred.makeUnsafe<void>()
      const settled = Deferred.makeUnsafe<void>()

      void navigator.locks
        .request(name, options, lock => {
          resume(
            Effect.succeed({ isGranted: lock !== null, lost, done, settled }),
          )
          return lock === null
            ? undefined
            : Effect.runPromise(Deferred.await(done))
        })
        .catch((cause: unknown) => {
          Deferred.doneUnsafe(lost, Effect.void)
          resume(
            Effect.fail(new TabLockError({ message: describeCause(cause) })),
          )
        })
        .finally(() => {
          Deferred.doneUnsafe(settled, Effect.void)
        })
    }),
    ({ done, settled }) =>
      Deferred.succeed(done, undefined).pipe(
        Effect.andThen(Deferred.await(settled)),
      ),
  )

export type TabLock = Readonly<{
  /** When the browser granted the lock, in epoch milliseconds. */
  since: number
  /** Completes once another tab takes the lock over. */
  lost: Effect.Effect<void>
}>

/** Asks for the tab lock if it is free and holds it until the resource is released; `TabLockHeld` when another tab holds it. */
export const acquire: Effect.Effect<
  TabLock,
  TabLockHeld | TabLockError,
  Scope.Scope
> = Effect.gen(function* () {
  const { isGranted, lost } = yield* request(TAB_LOCK, { ifAvailable: true })

  if (!isGranted) {
    return yield* new TabLockHeld()
  }

  const since = yield* Clock.currentTimeMillis

  return { since, lost: Deferred.await(lost) }
})

export const TabLock = ManagedResource.tag<TabLock>()('TabLock')

/** The requirement a Command or Subscription that calls `TabLock.get` carries. */
export type TabLockService = ManagedResource.ServiceOf<typeof TabLock>

/**
 * Steals the tab lock from the tab that holds it and lets it go at once:
 * that tab stops, and this one asks for the lock again as it does at boot.
 */
export const evictOtherTab: Effect.Effect<void, TabLockError> = Effect.scoped(
  Effect.asVoid(request(TAB_LOCK, { steal: true })),
)

/** Holds the database lock for as long as the layer lives, waiting while another tab (or a PGlite of this page still closing) holds it. */
export const databaseLock: Layer.Layer<never, TabLockError> =
  Layer.effectDiscard(request(DATABASE_LOCK, {}))
