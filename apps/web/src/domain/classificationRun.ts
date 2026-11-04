import { Array, Match, Option, Order, Record, Schema, pipe } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { ClassifierId, Kind } from './classifier'

/**
 * A run over history: the person asks for the messages of a range to be
 * scored. The run is a row plus the jobs queued under its id; the worker
 * drains them like any other, scoring every enabled classifier for each, so
 * a run belongs to no classifier in particular and its progress is how many
 * of its jobs are left.
 */

export const RunId = Schema.String
export type RunId = typeof RunId.Type

export const Range = defineTaggedUnion({
  Hours: { hours: Schema.Int },
  Days: { days: Schema.Int },
  All: {},
})
export type Range = typeof Range.Type

export const RANGES: ReadonlyArray<Range> = [
  Range.Hours({ hours: 1 }),
  Range.Hours({ hours: 6 }),
  Range.Days({ days: 1 }),
  Range.Days({ days: 7 }),
  Range.Days({ days: 30 }),
  Range.All(),
]

export const DEFAULT_RANGE: Range = Range.Hours({ hours: 1 })

const SECONDS_PER_HOUR = 3_600

const SECONDS_PER_DAY = 86_400

/** A stable string for a range, so a `<select>` can carry it as its value. */
export const rangeKey = (range: Range): string =>
  Range.match(range, {
    Hours: ({ hours }) => `hours:${hours}`,
    Days: ({ days }) => `days:${days}`,
    All: () => 'all',
  })

export const findRange = (key: string): Option.Option<Range> =>
  Array.findFirst(RANGES, range => rangeKey(range) === key)

export const rangeLabel = (range: Range): string =>
  Range.match(range, {
    Hours: ({ hours }) => (hours === 1 ? 'Last hour' : `Last ${hours} hours`),
    Days: ({ days }) =>
      Match.value(days).pipe(
        Match.when(1, () => 'Last day'),
        Match.when(7, () => 'Last week'),
        Match.when(30, () => 'Last month'),
        Match.orElse(() => `Last ${days} days`),
      ),
    All: () => 'Everything',
  })

/** The earliest timestamp (seconds) a range covers, from now; everything is 0. */
export const sinceOf = (range: Range, nowSeconds: number): number =>
  Range.match(range, {
    Hours: ({ hours }) => Math.max(0, nowSeconds - hours * SECONDS_PER_HOUR),
    Days: ({ days }) => Math.max(0, nowSeconds - days * SECONDS_PER_DAY),
    All: () => 0,
  })

export const Status = defineTaggedUnion({
  Running: {},
  Done: { finishedAt: Schema.Int },
  Stopped: { stoppedAt: Schema.Int },
})
export type Status = typeof Status.Type

export const Run = Schema.Struct({
  id: RunId,
  range: Range,
  /** The range's earliest timestamp when the run started, seconds. */
  since: Schema.Int,
  /** Seconds. */
  startedAt: Schema.Int,
  /** How many messages were queued. */
  total: Schema.Int,
  status: Status,
})
export type Run = typeof Run.Type

export type Fields = Readonly<{
  id: RunId
  range: Range
  nowSeconds: number
  total: number
}>

/** A run that has just queued its messages. */
export const start = (fields: Fields): Run => ({
  id: fields.id,
  range: fields.range,
  since: sinceOf(fields.range, fields.nowSeconds),
  startedAt: fields.nowSeconds,
  total: fields.total,
  status: Status.Running(),
})

export const isRunning = (run: Run): boolean =>
  Status.matchOrElse<boolean>(run.status, { Running: () => true }, () => false)

export const finish = (run: Run, nowSeconds: number): Run =>
  modifyFields(run, {
    status: () => Status.Done({ finishedAt: nowSeconds }),
  })

export const stop = (run: Run, nowSeconds: number): Run =>
  modifyFields(run, {
    status: () => Status.Stopped({ stoppedAt: nowSeconds }),
  })

/** How many of the run's messages are scored, given how many of its jobs are still queued. */
export const doneOf = (run: Run, remaining: number): number =>
  Math.min(run.total, Math.max(0, run.total - remaining))

/** The latest first. */
export const byStart: Order.Order<Run> = Order.mapInput(
  Order.Number,
  (run: Run) => -run.startedAt,
)

/** One answer of a classifier and how many messages of the range got it. */
export const Bucket = Schema.Struct({
  label: Schema.String,
  count: Schema.Int,
})
export type Bucket = typeof Bucket.Type

const YES = 'yes'
const NO = 'no'

const labelsOf = (kind: Kind): ReadonlyArray<string> =>
  Kind.match<ReadonlyArray<string>>(kind, {
    Choice: ({ options }) => Array.map(options, option => option.label),
    Score: ({ levels }) => Array.map(levels, level => level.label),
    YesNo: () => [YES, NO],
  })

/**
 * The counts in the kind's own order (the options as listed, the levels
 * lowest first, `yes` then `no`), every listed answer present even at zero,
 * and any answer the kind no longer lists appended after them.
 */
export const distribution = (
  counts: ReadonlyArray<Bucket>,
  kind: Kind,
): ReadonlyArray<Bucket> => {
  const byLabel = Record.fromEntries(
    Array.map(counts, bucket => [bucket.label, bucket.count] as const),
  )
  const labels = labelsOf(kind)

  return Array.appendAll(
    Array.map(labels, label => ({
      label,
      count: Option.getOrElse(Record.get(byLabel, label), () => 0),
    })),
    pipe(
      counts,
      Array.filter(bucket => !Array.contains(labels, bucket.label)),
      Array.sort(
        Order.mapInput(Order.Number, (bucket: Bucket) => -bucket.count),
      ),
    ),
  )
}

export const totalOf = (buckets: ReadonlyArray<Bucket>): number =>
  Array.reduce(buckets, 0, (sum, bucket) => sum + bucket.count)

/** How one classifier answered the messages of a range. */
export const Answers = Schema.Struct({
  classifierId: ClassifierId,
  buckets: Schema.Array(Bucket),
})
export type Answers = typeof Answers.Type

/** The buckets of a classifier among the answers read; none when it was not read (it was off, or is new). */
export const bucketsOf = (
  answers: ReadonlyArray<Answers>,
  classifierId: ClassifierId,
): ReadonlyArray<Bucket> =>
  pipe(
    Array.findFirst(answers, entry => entry.classifierId === classifierId),
    Option.match({
      onNone: () => Array.empty<Bucket>(),
      onSome: entry => entry.buckets,
    }),
  )

/** A rough cost of a message on a GPU, before a run has measured anything. */
export const SECONDS_PER_MESSAGE = 0.5

const SECONDS_PER_MINUTE = 60

const MINUTES_PER_HOUR = 60

export const estimateSeconds = (count: number): number =>
  count * SECONDS_PER_MESSAGE

/** A duration in words: `under a minute`, `about 3 minutes`, `about 2 hours`. */
export const describeDuration = (seconds: number): string => {
  const minutes = Math.round(seconds / SECONDS_PER_MINUTE)
  const hours = Math.round(minutes / MINUTES_PER_HOUR)

  return Match.value(minutes).pipe(
    Match.when(
      value => value < 1,
      () => 'under a minute',
    ),
    Match.when(
      value => value === 1,
      () => 'about a minute',
    ),
    Match.when(
      value => value < MINUTES_PER_HOUR,
      value => `about ${value} minutes`,
    ),
    Match.orElse(() =>
      hours === 1 ? 'about an hour' : `about ${hours} hours`,
    ),
  )
}
