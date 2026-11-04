import { Effect } from 'effect'

/** Runs `effect` and says how long it took, in milliseconds. */
export const timed = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<{ readonly value: A; readonly millis: number }, E, R> =>
  Effect.suspend(() => {
    const start = performance.now()
    return Effect.map(effect, value => ({
      value,
      millis: performance.now() - start,
    }))
  })

/**
 * Runs `effect` once to warm up, then `iterations` times, and gives back the
 * times of the runs that count and the last value.
 */
export const repeatTimed = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  iterations: number,
): Effect.Effect<
  { readonly value: A; readonly millis: ReadonlyArray<number> },
  E,
  R
> =>
  Effect.gen(function* () {
    let value = yield* effect
    const millis: Array<number> = []
    for (let iteration = 0; iteration < iterations; iteration++) {
      const run = yield* timed(effect)
      value = run.value
      millis.push(run.millis)
    }
    return { value, millis }
  })
