import { firstMarker, partialMarkerLength } from './internal/markers'

/**
 * Separates a model's reasoning from its answer. Reasoning models wrap their
 * chain of thought in delimiters inside the generated text (`<think>…</think>`
 * for Qwen3 and DeepSeek-R1 distillations, `<|channel>…<channel|>` for Gemma);
 * this module splits a finished response with `split` and a streamed one with
 * the pure state machine (`emptyState`, `push`, `flush`).
 *
 * Both paths share one implementation, so a response yields the same segments
 * however it is chunked. Every function is total: text that does not follow
 * the convention comes back as ordinary `Text`.
 *
 * - An open delimiter that is never closed makes the rest of the output
 *   reasoning.
 * - Newlines directly after a close delimiter are dropped from the following
 *   text (models separate the answer from the thoughts with a blank line).
 * - A block holding only whitespace yields no segment, which covers the
 *   `<think>\n\n</think>\n\n` that Qwen3 emits when thinking is disabled.
 * - Whitespace inside a block is otherwise kept as generated.
 *
 * @module
 */

/** A pair of strings that open and close a block of reasoning. */
export interface Delimiters {
  readonly open: string
  readonly close: string
}

/** `<think>…</think>` (Qwen3, DeepSeek-R1) and `<|channel>…<channel|>` (Gemma). */
export const defaultDelimiters: ReadonlyArray<Delimiters> = [
  { open: '<think>', close: '</think>' },
  { open: '<|channel>', close: '<channel|>' },
]

/** A stretch of the output that is either part of the answer or of the reasoning. */
export interface Segment {
  readonly _tag: 'Text' | 'Reasoning'
  readonly text: string
}

/**
 * The streaming parser's state. It is plain data: keep it between chunks and
 * hand it back to `push`; never read its fields.
 */
export interface State {
  readonly delimiters: ReadonlyArray<Delimiters>
  /** Close delimiter of the open reasoning block, `undefined` outside one. */
  readonly closing: string | undefined
  /** Tail of the input held back because a later chunk may complete a delimiter. */
  readonly held: string
  /** Whether a non-whitespace character of the open block has been emitted. */
  readonly started: boolean
  /** Whitespace at the start of the open block, withheld until the block has content. */
  readonly blank: string
  /** Whether the next text still has leading newlines to drop (just after a close delimiter). */
  readonly trimNewlines: boolean
}

/**
 * The state before any input, parsing with `delimiters` (default
 * `defaultDelimiters`). Pairs with an empty `open` or `close` are ignored.
 */
export const emptyState = (
  delimiters: ReadonlyArray<Delimiters> = defaultDelimiters,
): State => ({
  delimiters: delimiters.filter(pair => pair.open !== '' && pair.close !== ''),
  closing: undefined,
  held: '',
  started: false,
  blank: '',
  trimNewlines: false,
})

/** Appends a segment, merging it into the previous one when both have the same kind. */
const append = (
  segments: Array<Segment>,
  tag: Segment['_tag'],
  text: string,
): void => {
  if (text === '') return
  const last = segments.at(-1)
  if (last !== undefined && last._tag === tag) {
    segments[segments.length - 1] = { _tag: tag, text: last.text + text }
  } else {
    segments.push({ _tag: tag, text })
  }
}

const leadingNewlines = /^[\r\n]+/

/**
 * Consumes `held + chunk`. With `final` the input is complete: held text is
 * released instead of waiting for more.
 */
const advance = (
  state: State,
  chunk: string,
  final: boolean,
): readonly [State, ReadonlyArray<Segment>] => {
  const segments: Array<Segment> = []
  const opens = state.delimiters.map(delimiters => delimiters.open)
  let closing = state.closing
  let started = state.started
  let blank = state.blank
  let trimNewlines = state.trimNewlines
  let data = state.held + chunk

  const emitText = (text: string): void => {
    const visible = trimNewlines ? text.replace(leadingNewlines, '') : text
    if (visible !== '') trimNewlines = false
    append(segments, 'Text', visible)
  }

  const emitReasoning = (text: string): void => {
    const pending = started ? text : blank + text
    if (!started && pending.trim() === '') {
      blank = pending
    } else {
      started = true
      blank = ''
      append(segments, 'Reasoning', pending)
    }
  }

  for (;;) {
    if (closing === undefined) {
      const found = firstMarker(data, opens)
      if (found !== undefined) {
        emitText(data.slice(0, found.index))
        closing = state.delimiters.find(
          delimiters => delimiters.open === found.marker,
        )?.close
        started = false
        blank = ''
        data = data.slice(found.index + found.marker.length)
        continue
      }
      const held = final ? 0 : partialMarkerLength(data, opens)
      emitText(data.slice(0, data.length - held))
      data = data.slice(data.length - held)
      break
    }

    const index = data.indexOf(closing)
    if (index !== -1) {
      emitReasoning(data.slice(0, index))
      data = data.slice(index + closing.length)
      closing = undefined
      started = false
      blank = ''
      trimNewlines = true
      continue
    }
    const held = final ? 0 : partialMarkerLength(data, [closing])
    emitReasoning(data.slice(0, data.length - held))
    data = data.slice(data.length - held)
    break
  }

  return [
    {
      delimiters: state.delimiters,
      closing,
      held: data,
      started,
      blank,
      trimNewlines,
    },
    segments,
  ]
}

/**
 * Feeds one chunk of streamed output. Returns the new state and the segments
 * that are complete enough to emit now: text that might start a delimiter is
 * held back until a later chunk settles it, and a block's leading whitespace
 * waits for the block's first visible character. Adjacent segments of one kind
 * within a call are merged; segments of consecutive calls are not.
 */
export const push = (
  state: State,
  chunk: string,
): readonly [State, ReadonlyArray<Segment>] => advance(state, chunk, false)

/**
 * Ends the stream and returns what was held back: a partial delimiter
 * becomes ordinary text (or reasoning, inside an unclosed block).
 */
export const flush = (state: State): ReadonlyArray<Segment> =>
  advance(state, '', true)[1]

/**
 * Splits a finished response into answer and reasoning segments, in order.
 * Concatenating `Text` segments gives the answer; the `Reasoning` segments are
 * the thoughts. Adjacent segments of one kind are merged.
 */
export const split = (
  text: string,
  delimiters: ReadonlyArray<Delimiters> = defaultDelimiters,
): ReadonlyArray<Segment> => {
  const [state, segments] = push(emptyState(delimiters), text)
  return mergeAdjacent([...segments, ...flush(state)])
}

/** Merges neighbouring segments of the same kind. */
const mergeAdjacent = (
  segments: ReadonlyArray<Segment>,
): ReadonlyArray<Segment> => {
  const merged: Array<Segment> = []
  for (const segment of segments) append(merged, segment._tag, segment.text)
  return merged
}
