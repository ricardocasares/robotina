import { Array, Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { FIXTURE_CLASSIFIERS } from '../classification/fixture'
import {
  DEFAULT_RANGE,
  RANGES,
  Range,
  Status,
  bucketsOf,
  byStart,
  describeDuration,
  distribution,
  doneOf,
  estimateSeconds,
  findRange,
  finish,
  isRunning,
  rangeKey,
  rangeLabel,
  sinceOf,
  start,
  stop,
  totalOf,
} from './classificationRun'

const area = Option.getOrThrow(Array.get(FIXTURE_CLASSIFIERS, 0))
const urgent = Option.getOrThrow(Array.get(FIXTURE_CLASSIFIERS, 1))

const NOW = 1_700_000_000

describe('ranges', () => {
  test('offers from an hour up to everything, the hour by default', () => {
    expect(RANGES.map(rangeLabel)).toEqual([
      'Last hour',
      'Last 6 hours',
      'Last day',
      'Last week',
      'Last month',
      'Everything',
    ])
    expect(DEFAULT_RANGE).toEqual(Range.Hours({ hours: 1 }))
  })

  test('a span not offered still reads in days', () => {
    expect(rangeLabel(Range.Days({ days: 90 }))).toBe('Last 90 days')
  })

  test('a key names a range and finds it again', () => {
    expect(rangeKey(Range.Hours({ hours: 6 }))).toBe('hours:6')
    expect(rangeKey(Range.Days({ days: 30 }))).toBe('days:30')
    expect(rangeKey(Range.All())).toBe('all')
    expect(findRange('hours:6')).toEqual(Option.some(Range.Hours({ hours: 6 })))
    expect(findRange('days:30')).toEqual(Option.some(Range.Days({ days: 30 })))
    expect(findRange('hours:3')).toEqual(Option.none())
    expect(findRange('days:3')).toEqual(Option.none())
  })

  test('covers from now back the given hours or days, or all time', () => {
    expect(sinceOf(Range.Hours({ hours: 6 }), NOW)).toBe(NOW - 6 * 3_600)
    expect(sinceOf(Range.Days({ days: 7 }), NOW)).toBe(NOW - 7 * 86_400)
    expect(sinceOf(Range.All(), NOW)).toBe(0)
    expect(sinceOf(Range.Hours({ hours: 1 }), 100)).toBe(0)
    expect(sinceOf(Range.Days({ days: 7 }), 100)).toBe(0)
  })
})

describe('run', () => {
  const run = start({
    id: 'r1',
    range: Range.Days({ days: 7 }),
    nowSeconds: NOW,
    total: 40,
  })

  test('starts running over the range since now', () => {
    expect(run).toEqual({
      id: 'r1',
      range: Range.Days({ days: 7 }),
      since: NOW - 7 * 86_400,
      startedAt: NOW,
      total: 40,
      status: Status.Running(),
    })
    expect(isRunning(run)).toBe(true)
  })

  test('counts what is done from what is left, within the total', () => {
    expect(doneOf(run, 15)).toBe(25)
    expect(doneOf(run, 0)).toBe(40)
    expect(doneOf(run, 99)).toBe(0)
  })

  test('finishes or stops at a time', () => {
    expect(finish(run, NOW + 60).status).toEqual(
      Status.Done({ finishedAt: NOW + 60 }),
    )
    expect(stop(run, NOW + 30).status).toEqual(
      Status.Stopped({ stoppedAt: NOW + 30 }),
    )
    expect(isRunning(finish(run, NOW + 60))).toBe(false)
  })

  test('orders the latest first', () => {
    const earlier = start({ ...run, nowSeconds: NOW - 10, id: 'r0' })

    expect(Array.sort([earlier, run], byStart).map(({ id }) => id)).toEqual([
      'r1',
      'r0',
    ])
  })
})

describe('distribution', () => {
  test('lists every answer of the kind in its order, zero when unseen, and appends unknown ones by count', () => {
    expect(
      distribution(
        [
          { label: 'ventas', count: 12 },
          { label: 'viejo', count: 2 },
          { label: 'contabilidad', count: 3 },
          { label: 'antiguo', count: 5 },
        ],
        area.kind,
      ),
    ).toEqual([
      { label: 'contabilidad', count: 3 },
      { label: 'soporte', count: 0 },
      { label: 'ventas', count: 12 },
      { label: 'antiguo', count: 5 },
      { label: 'viejo', count: 2 },
    ])
  })

  test('a yes or no reads yes then no', () => {
    const buckets = distribution([{ label: 'no', count: 4 }], urgent.kind)

    expect(buckets).toEqual([
      { label: 'yes', count: 0 },
      { label: 'no', count: 4 },
    ])
    expect(totalOf(buckets)).toBe(4)
  })
})

describe('answers', () => {
  const answers = [
    { classifierId: 'area', buckets: [{ label: 'ventas', count: 3 }] },
    { classifierId: 'urgent', buckets: [{ label: 'yes', count: 1 }] },
  ]

  test('finds the buckets of a classifier read', () => {
    expect(bucketsOf(answers, 'urgent')).toEqual([{ label: 'yes', count: 1 }])
  })

  test('has none for a classifier that was not read', () => {
    expect(bucketsOf(answers, 'needs-human')).toEqual([])
    expect(bucketsOf([], 'area')).toEqual([])
  })
})

describe('estimate', () => {
  test('reads a rough duration in words', () => {
    expect(describeDuration(estimateSeconds(20))).toBe('under a minute')
    expect(describeDuration(estimateSeconds(150))).toBe('about a minute')
    expect(describeDuration(estimateSeconds(600))).toBe('about 5 minutes')
    expect(describeDuration(estimateSeconds(7_200))).toBe('about an hour')
    expect(describeDuration(estimateSeconds(30_000))).toBe('about 4 hours')
  })
})
