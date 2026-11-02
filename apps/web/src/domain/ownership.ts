import { Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

/**
 * Whether Robotina runs in this tab. One tab at a time holds the tab lock
 * (`src/whatsapp/tabLock.ts`), and only that tab opens the database and
 * connects to WhatsApp; any other tab says Robotina is open elsewhere and
 * offers to take it over.
 *
 * - `Claiming`: asking for the lock, at boot and once the other tab has
 *   been evicted.
 * - `Owned { since }`: this tab holds the lock, granted at `since` (epoch
 *   milliseconds). A Model restored after a dev reload carries the old
 *   page's `since`, so the grant the new page receives changes it, which
 *   restarts the watch for a takeover.
 * - `Elsewhere`: another tab holds the lock.
 * - `TakingOver`: the person asked to use Robotina here and the other tab
 *   is being evicted.
 * - `Failed { reason }`: the browser gave this tab no lock at all; a reload
 *   asks again.
 */
export const Ownership = defineTaggedUnion({
  Claiming: {},
  Owned: { since: Schema.Number },
  Elsewhere: {},
  TakingOver: {},
  Failed: { reason: Schema.String },
})
export type Ownership = typeof Ownership.Type

export const isOwned = (ownership: Ownership): boolean =>
  ownership._tag === 'Owned'

export const maybeSince = (ownership: Ownership): Option.Option<number> =>
  Ownership.matchOrElse<Option.Option<number>>(
    ownership,
    { Owned: ({ since }) => Option.some(since) },
    () => Option.none(),
  )

/**
 * `Some` while the tab asks for the lock or keeps it: the tab lock
 * resource's requirements. `Elsewhere` keeps asking, so a Model restored
 * after a reload checks the lock again; after a takeover the resource
 * still holds the request the other tab stole, which holds nothing.
 * `TakingOver` lets go of it, so `Claiming` asks afresh once the other tab
 * is evicted, and `Failed` has given up.
 */
export const maybeLockRequirements = (
  ownership: Ownership,
): Option.Option<null> =>
  Ownership.match<Option.Option<null>>(ownership, {
    Claiming: () => Option.some(null),
    Owned: () => Option.some(null),
    Elsewhere: () => Option.some(null),
    TakingOver: () => Option.none(),
    Failed: () => Option.none(),
  })
