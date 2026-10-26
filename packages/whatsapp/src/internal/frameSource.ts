import { Effect } from 'effect'

import { makeDecoder } from '../FrameCodec'

/**
 * Turns a socket's `pull` (batches of arbitrarily chunked bytes) into a
 * sequence of complete frames. A WebSocket message may hold several frames or
 * half of one, so every consumer of a `Socket` goes through the stateful
 * length-prefix decoder.
 *
 * @module
 */

export interface FrameSource<E> {
  /** The next complete frame, waiting for more bytes when none is buffered. */
  readonly next: Effect.Effect<Uint8Array, E>
}

/**
 * `initial` chunks are decoded before anything is pulled: a server that had to
 * peek at the first bytes (for the intro header) hands the rest back this way.
 */
export const makeFrameSource = <E>(
  pull: Effect.Effect<ReadonlyArray<Uint8Array>, E>,
  initial: ReadonlyArray<Uint8Array> = [],
): FrameSource<E> => {
  const decoder = makeDecoder()
  const ready: Array<Uint8Array> = []
  const feed = (chunks: ReadonlyArray<Uint8Array>) => {
    for (const chunk of chunks) ready.push(...decoder.feed(chunk))
  }
  feed(initial)

  const next: Effect.Effect<Uint8Array, E> = Effect.suspend(() => {
    const frame = ready.shift()
    if (frame !== undefined) return Effect.succeed(frame)
    return pull.pipe(
      Effect.tap(chunks => Effect.sync(() => feed(chunks))),
      Effect.andThen(next),
    )
  })
  return { next }
}
