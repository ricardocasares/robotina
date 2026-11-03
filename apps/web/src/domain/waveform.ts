import { Array, Schema } from 'effect'

/**
 * The loudness of a voice note over its length, as WhatsApp records it: one
 * byte per sample (64 of them, from 0 to 100) sent with the message, so the
 * player can draw the note before a single byte of audio is downloaded.
 */

export const Waveform = Schema.Array(Schema.Int)
export type Waveform = typeof Waveform.Type

export const fromBytes = (maybeBytes: Uint8Array | undefined): Waveform =>
  maybeBytes === undefined ? [] : globalThis.Array.from(maybeBytes)

const average = (samples: ReadonlyArray<number>): number =>
  Array.isReadonlyArrayNonEmpty(samples)
    ? Array.reduce(samples, 0, (sum, sample) => sum + sample) / samples.length
    : 0

/** The samples of bar `index` out of `count`: at least one, so a short waveform repeats rather than leaving gaps. */
const bucketOf = (
  waveform: Waveform,
  count: number,
  index: number,
): ReadonlyArray<number> => {
  const start = Math.floor((index * waveform.length) / count)
  const end = Math.max(
    start + 1,
    Math.floor(((index + 1) * waveform.length) / count),
  )

  return waveform.slice(start, end)
}

/**
 * `count` bar heights between 0 and 1: the samples averaged into as many
 * buckets, scaled so the loudest bar is full height. A waveform that is
 * empty or silent is all zeros.
 */
export const levels = (
  waveform: Waveform,
  count: number,
): ReadonlyArray<number> => {
  if (Array.isReadonlyArrayEmpty(waveform)) {
    return Array.replicate(0, count)
  }

  const buckets = Array.makeBy(count, index =>
    average(bucketOf(waveform, count, index)),
  )
  const loudest = Math.max(...buckets)

  return loudest === 0
    ? Array.replicate(0, count)
    : Array.map(buckets, bucket => bucket / loudest)
}
