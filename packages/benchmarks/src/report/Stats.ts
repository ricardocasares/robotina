/**
 * The arithmetic of a report, pure.
 *
 * @module
 */

export type Summary = Readonly<{
  n: number
  mean: number
  stddev: number
  min: number
  p50: number
  p95: number
  max: number
}>

/** Linear interpolation between the two closest ranks. */
const quantile = (sorted: ReadonlyArray<number>, q: number): number => {
  const position = (sorted.length - 1) * q
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  const low = sorted[lower] ?? 0
  const high = sorted[upper] ?? low
  return low + (high - low) * (position - lower)
}

export const summarize = (values: ReadonlyArray<number>): Summary => {
  const sorted = [...values].sort((left, right) => left - right)
  const n = sorted.length
  const mean = sorted.reduce((sum, value) => sum + value, 0) / (n === 0 ? 1 : n)
  const variance =
    n < 2
      ? 0
      : sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1)
  return {
    n,
    mean,
    stddev: Math.sqrt(variance),
    min: sorted[0] ?? 0,
    p50: quantile(sorted, 0.5),
    p95: quantile(sorted, 0.95),
    max: sorted[n - 1] ?? 0,
  }
}

/**
 * The 95% Wilson interval of a proportion. On twenty samples it is wide, which
 * is the point: a difference of one or two answers is not a difference.
 */
export const wilson = (
  successes: number,
  total: number,
): readonly [low: number, high: number] => {
  if (total === 0) return [0, 1]
  const z = 1.959964
  const p = successes / total
  const denominator = 1 + z ** 2 / total
  const centre = (p + z ** 2 / (2 * total)) / denominator
  const margin =
    (z * Math.sqrt((p * (1 - p)) / total + z ** 2 / (4 * total ** 2))) /
    denominator
  return [Math.max(0, centre - margin), Math.min(1, centre + margin)]
}

/** Index of the largest value, the first one on ties. */
export const argmax = (values: ReadonlyArray<number>): number =>
  values.reduce(
    (best, value, index) =>
      value > (values[best] ?? -Infinity) ? index : best,
    0,
  )

/** The multi-class Brier score of one answer: 0 is certain and right, 2 certain and wrong. */
export const brier = (
  probabilities: ReadonlyArray<number>,
  expected: number,
): number =>
  probabilities.reduce(
    (sum, probability, index) =>
      sum + (probability - (index === expected ? 1 : 0)) ** 2,
    0,
  )

/** How far apart two lists of numbers get anywhere. */
export const maxDifference = (
  left: ReadonlyArray<number>,
  right: ReadonlyArray<number>,
): number =>
  left.reduce(
    (max, value, index) =>
      Math.max(max, Math.abs(value - (right[index] ?? Number.NaN))),
    0,
  )
