import { Array, Match, MutableHashMap, Option, pipe } from 'effect'

/**
 * Message timestamps (seconds since the epoch) as the chat list and the
 * thread show them, in the reader's zone and locale unless the caller names
 * others.
 */

export type Options = Readonly<{
  locale?: string | undefined
  timeZone?: string | undefined
}>

const SECONDS_PER_DAY = 86_400

const toDate = (seconds: number): Date => new Date(seconds * 1000)

const formatters = MutableHashMap.empty<string, Intl.DateTimeFormat>()

const createFormatter = (
  options: Options,
  format: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat(options.locale, {
    ...format,
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
  })

/** Building a formatter costs far more than using one, and a chat list asks for hundreds per render, so each (locale, zone, format) is built once. */
const formatter = (
  options: Options,
  format: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat => {
  const cacheKey = JSON.stringify([options.locale, options.timeZone, format])

  return pipe(
    MutableHashMap.get(formatters, cacheKey),
    Option.getOrElse(() => {
      const created = createFormatter(options, format)
      MutableHashMap.set(formatters, cacheKey, created)

      return created
    }),
  )
}

const datePart = (
  parts: ReadonlyArray<Intl.DateTimeFormatPart>,
  type: Intl.DateTimeFormatPartTypes,
): string =>
  pipe(
    parts,
    Array.findFirst(part => part.type === type),
    Option.match({ onNone: () => '', onSome: part => part.value }),
  )

/** `YYYY-MM-DD` in the zone, for grouping messages by day. */
export const dayKey = (seconds: number, options: Options = {}): string => {
  const parts = formatter(
    { timeZone: options.timeZone, locale: 'en-US' },
    { year: 'numeric', month: '2-digit', day: '2-digit' },
  ).formatToParts(toDate(seconds))

  return `${datePart(parts, 'year')}-${datePart(parts, 'month')}-${datePart(parts, 'day')}`
}

const dayNumber = (key: string): number => {
  const [year, month, day] = key.split('-').map(Number)

  return (
    Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1) / 1000 / SECONDS_PER_DAY
  )
}

/** Whole local days from `seconds` to `nowSeconds`; a timestamp in the future counts as today. */
const daysAgo = (
  seconds: number,
  nowSeconds: number,
  options: Options,
): number =>
  Math.max(
    0,
    dayNumber(dayKey(nowSeconds, options)) -
      dayNumber(dayKey(seconds, options)),
  )

/** `HH:MM` on a 24-hour clock (midnight is `00:00`). */
export const clock = (seconds: number, options: Options = {}): string =>
  formatter(options, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(toDate(seconds))

const weekday = (
  seconds: number,
  options: Options,
  length: 'short' | 'long',
): string => formatter(options, { weekday: length }).format(toDate(seconds))

const shortDate = (seconds: number, options: Options): string =>
  formatter(options, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(toDate(seconds))

/** A date such as `14 March 2025`: the day, the month in words and the year, in the reader's locale and time zone unless `options` names others. */
export const longDate = (seconds: number, options: Options = {}): string =>
  formatter(options, { day: 'numeric', month: 'long', year: 'numeric' }).format(
    toDate(seconds),
  )

const WEEK_DAYS = 6

/** The time column of the chat list: the clock today, `Yesterday`, a weekday within the week, else a short date. */
export const listLabel = (
  seconds: number,
  nowSeconds: number,
  options: Options = {},
): string =>
  Match.value(daysAgo(seconds, nowSeconds, options)).pipe(
    Match.withReturnType<string>(),
    Match.when(0, () => clock(seconds, options)),
    Match.when(1, () => 'Yesterday'),
    Match.when(
      ago => ago <= WEEK_DAYS,
      () => weekday(seconds, options, 'short'),
    ),
    Match.orElse(() => shortDate(seconds, options)),
  )

/** The separator above a day's messages: `Today`, `Yesterday`, a weekday within the week, else a long date. */
export const dayLabel = (
  seconds: number,
  nowSeconds: number,
  options: Options = {},
): string =>
  Match.value(daysAgo(seconds, nowSeconds, options)).pipe(
    Match.withReturnType<string>(),
    Match.when(0, () => 'Today'),
    Match.when(1, () => 'Yesterday'),
    Match.when(
      ago => ago <= WEEK_DAYS,
      () => weekday(seconds, options, 'long'),
    ),
    Match.orElse(() => longDate(seconds, options)),
  )
