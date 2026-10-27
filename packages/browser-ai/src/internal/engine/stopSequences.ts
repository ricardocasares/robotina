/**
 * Stop sequences over streamed text. Generation must stop as soon as the
 * output contains one of the sequences, and neither the sequence nor anything
 * after it may reach the consumer. Deltas therefore pass through a small state
 * machine that emits text only once it can no longer be the start of a stop
 * sequence: it holds back the longest suffix that is a prefix of some
 * sequence, and cuts the output at the first complete match.
 *
 * @module
 */

/** What the filter has seen so far. */
export interface State {
  /** The sequences to stop at; empty strings are dropped. */
  readonly sequences: ReadonlyArray<string>
  /** Text received but not emitted yet, because it could start a sequence. */
  readonly pending: string
  /** Whether a sequence has matched; nothing is emitted afterwards. */
  readonly hit: boolean
}

/** A filter for the given stop sequences. */
export const make = (sequences: ReadonlyArray<string>): State => ({
  sequences: sequences.filter(sequence => sequence.length > 0),
  pending: '',
  hit: false,
})

/** Index of the earliest complete match in `text`, or `-1`. */
const firstMatch = (text: string, sequences: ReadonlyArray<string>): number =>
  sequences.reduce((earliest, sequence) => {
    const index = text.indexOf(sequence)
    return index !== -1 && (earliest === -1 || index < earliest)
      ? index
      : earliest
  }, -1)

/** Length of the longest suffix of `text` that is a proper prefix of a sequence. */
const heldBack = (text: string, sequences: ReadonlyArray<string>): number =>
  sequences.reduce((longest, sequence) => {
    const limit = Math.min(sequence.length - 1, text.length)
    for (let length = limit; length > longest; length--) {
      if (text.endsWith(sequence.slice(0, length))) return length
    }
    return longest
  }, 0)

/**
 * Feeds one chunk of output. Returns the new state and the text that is safe
 * to emit now (possibly empty). After a match the rest of the output is
 * discarded.
 */
export const push = (state: State, chunk: string): readonly [State, string] => {
  if (state.hit) return [state, '']
  const text = state.pending + chunk
  if (state.sequences.length === 0) return [{ ...state, pending: '' }, text]
  const match = firstMatch(text, state.sequences)
  if (match !== -1) {
    return [{ ...state, pending: '', hit: true }, text.slice(0, match)]
  }
  const hold = heldBack(text, state.sequences)
  return [
    { ...state, pending: text.slice(text.length - hold) },
    text.slice(0, text.length - hold),
  ]
}

/** Ends the output: whatever is still held back is emitted. */
export const flush = (state: State): readonly [State, string] =>
  state.hit ? [state, ''] : [{ ...state, pending: '' }, state.pending]

/** Whether `text` contains any of the sequences. */
export const contains = (
  text: string,
  sequences: ReadonlyArray<string>,
): boolean => firstMatch(text, sequences) !== -1

/** Length of the longest sequence, `0` when there are none. */
export const longest = (sequences: ReadonlyArray<string>): number =>
  sequences.reduce((max, sequence) => Math.max(max, sequence.length), 0)
