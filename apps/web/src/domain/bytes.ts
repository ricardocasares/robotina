import { Array, Option, pipe } from 'effect'

/**
 * Byte counts the way people read them. Model cards and Hugging Face quote
 * sizes in decimal units (`273 MB`, `3.4 GB`), so this module does too.
 */

const UNITS: ReadonlyArray<string> = ['B', 'KB', 'MB', 'GB', 'TB']

const STEP = 1000

const LARGEST_EXPONENT = UNITS.length - 1

const roundTo = (value: number, digits: number): number =>
  Number(value.toFixed(digits))

const digitsFor = (value: number, exponent: number): number =>
  exponent > 0 && roundTo(value, 1) < 10 ? 1 : 0

const render = (bytes: number, exponent: number): string => {
  const value = bytes / STEP ** exponent
  const digits = digitsFor(value, exponent)
  if (exponent < LARGEST_EXPONENT && roundTo(value, digits) >= STEP) {
    return render(bytes, exponent + 1)
  }
  const unit = pipe(
    Array.get(UNITS, exponent),
    Option.getOrElse(() => 'B'),
  )
  return `${value.toFixed(digits)} ${unit}`
}

/**
 * `0 B`, `12 KB`, `273 MB`, `3.4 GB`: one decimal below ten, none above. A
 * size that rounds up to 1000 moves to the next unit, so 999,500 bytes read
 * `1.0 MB`, never `1000 KB`. Anything below one byte, and anything that is not
 * a finite number, reads `0 B`.
 */
export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 1) {
    return '0 B'
  }
  return render(
    bytes,
    Math.min(Math.floor(Math.log(bytes) / Math.log(STEP)), LARGEST_EXPONENT),
  )
}
