/**
 * Helpers for scanning streamed text for markers that may arrive split across
 * chunks (`<think>`, `<tool_call>`, fences). The streaming parsers hold back
 * the tail of a chunk while it could still turn into a marker, which is what
 * `partialMarkerLength` measures.
 *
 * @module
 */

/** A marker found in a text and where it starts. */
export interface MarkerMatch {
  readonly index: number
  readonly marker: string
}

/**
 * Finds the marker that starts earliest in `text`. When two markers start at
 * the same index the longer one wins.
 */
export const firstMarker = (
  text: string,
  markers: ReadonlyArray<string>,
): MarkerMatch | undefined => {
  let best: MarkerMatch | undefined
  for (const marker of markers) {
    const index = text.indexOf(marker)
    if (index === -1) continue
    if (
      best === undefined ||
      index < best.index ||
      (index === best.index && marker.length > best.marker.length)
    ) {
      best = { index, marker }
    }
  }
  return best
}

/**
 * Length of the longest suffix of `text` that is a proper prefix of one of
 * `markers`, that is the part of the tail that a later chunk could complete
 * into a marker. `0` when the tail cannot start any marker.
 */
export const partialMarkerLength = (
  text: string,
  markers: ReadonlyArray<string>,
): number => {
  let longest = 0
  for (const marker of markers) {
    for (
      let length = Math.min(marker.length - 1, text.length);
      length > longest;
      length--
    ) {
      if (text.endsWith(marker.slice(0, length))) {
        longest = length
        break
      }
    }
  }
  return longest
}
