/**
 * Streamed text arrives from the `TextStreamer` with `skip_special_tokens`
 * off, so that the markers models use for reasoning and tool calls (which some
 * tokenizers register as special tokens) survive. Every other special token
 * (`<|im_end|>`, `<end_of_turn>`, `</s>`, …) is control flow and must not reach
 * the output. The streamer flushes a special token as a delta of its own, so
 * a delta is dropped only when the whole delta is one such token.
 *
 * @module
 */

/** Markers that carry meaning for the parsers and must be kept. */
const keep: ReadonlySet<string> = new Set([
  '<think>',
  '</think>',
  '<tool_call>',
  '</tool_call>',
  '<|tool_call_start|>',
  '<|tool_call_end|>',
  '<|tool_call>',
  '<tool_call|>',
  '<|channel>',
  '<channel|>',
])

/** `<…>` with `|`, letters, digits, `_`, `/` and `-` inside: the shape of every special token. */
const specialToken = /^<[|A-Za-z0-9_/\-]+>$/

/**
 * Returns the delta to emit, or `undefined` when the delta is a special token
 * that must be swallowed. Deltas that are not a single token pass through
 * untouched, including the reasoning and tool-call markers.
 */
export const filterDelta = (delta: string): string | undefined => {
  const trimmed = delta.trim()
  if (keep.has(trimmed)) return delta
  return specialToken.test(trimmed) ? undefined : delta
}
