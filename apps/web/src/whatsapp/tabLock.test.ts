// @vitest-environment node
import { Context, Effect, Exit, Fiber, Layer, Scope } from 'effect'
import { describe, expect, it } from 'vitest'

import { TabLockHeld, acquire, databaseLock, evictOtherTab } from './tabLock'

// NOTE: these run against the runtime's own Web Locks (Node 24 and later).
// Bun, which CI runs the tests on, has none, so there they are skipped.
const hasWebLocks = 'locks' in globalThis.navigator

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromise(effect)

/** One tab's hold on the lock, as the Managed Resource scope keeps it. */
const holdTabLock = Effect.gen(function* () {
  const scope = yield* Scope.make()
  const exit = yield* Effect.exit(Scope.provide(acquire, scope))
  return { scope, exit }
})

describe.skipIf(!hasWebLocks)('the tab lock', () => {
  it('is denied to a second tab, and an eviction tells the holder and frees it', async () => {
    const first = await run(holdTabLock)
    const second = await run(holdTabLock)

    expect(Exit.isSuccess(first.exit)).toBe(true)
    expect(second.exit).toStrictEqual(Exit.fail(new TabLockHeld()))

    const held = await run(first.exit)
    const lostWatch = Effect.runFork(held.lost)
    await run(evictOtherTab)
    await run(Fiber.join(lostWatch))

    const third = await run(holdTabLock)
    expect(Exit.isSuccess(third.exit)).toBe(true)

    await run(
      Effect.forEach([first, second, third], ({ scope }) =>
        Scope.close(scope, Exit.void),
      ),
    )
    const { held: stillHeld = [] } = await navigator.locks.query()
    expect(stillHeld).toStrictEqual([])
  })

  it('is free the moment an eviction completes, so the evicting tab can take it', async () => {
    const holder = await run(holdTabLock)
    const takeover = await run(
      Effect.gen(function* () {
        yield* evictOtherTab
        return yield* holdTabLock
      }),
    )

    expect(Exit.isSuccess(takeover.exit)).toBe(true)

    await run(
      Effect.forEach([holder, takeover], ({ scope }) =>
        Scope.close(scope, Exit.void),
      ),
    )
  })
})

describe.skipIf(!hasWebLocks)('the database lock', () => {
  class Database extends Context.Service<Database, { readonly name: string }>()(
    'Database',
  ) {}

  it('opens a database only after the previous one closed', async () => {
    const events: Array<string> = []
    const database = (name: string) =>
      Layer.effect(
        Database,
        Effect.acquireRelease(
          Effect.sync(() => {
            events.push(`open ${name}`)
            return { name }
          }),
          () => Effect.sync(() => events.push(`close ${name}`)),
        ),
      ).pipe(Layer.provide(databaseLock))

    const firstScope = await run(Scope.make())
    await run(Layer.buildWithScope(database('first'), firstScope))

    const secondScope = await run(Scope.make())
    const second = Effect.runFork(
      Layer.buildWithScope(database('second'), secondScope),
    )
    await run(Effect.sleep('50 millis'))
    expect(events).toStrictEqual(['open first'])

    await run(Scope.close(firstScope, Exit.void))
    await run(Fiber.join(second))
    expect(events).toStrictEqual(['open first', 'close first', 'open second'])

    await run(Scope.close(secondScope, Exit.void))
    const { held = [] } = await navigator.locks.query()
    expect(held).toStrictEqual([])
  })
})
