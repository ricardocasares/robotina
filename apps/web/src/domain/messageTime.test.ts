import { describe, expect, test } from 'vitest'

import { clock, dayKey, dayLabel, listLabel, longDate } from './messageTime'
import type { Options } from './messageTime'

const UTC: Options = { locale: 'en-GB', timeZone: 'UTC' }
const BUENOS_AIRES: Options = {
  locale: 'en-GB',
  timeZone: 'America/Argentina/Buenos_Aires',
}

const at = (iso: string): number => Date.parse(iso) / 1000

/** Friday 2024-01-05, 15:30 UTC. */
const NOW = at('2024-01-05T15:30:00Z')

describe('clock', () => {
  test('is HH:MM on a 24-hour clock', () => {
    expect(clock(at('2024-01-05T14:05:09Z'), UTC)).toBe('14:05')
  })

  test('pads the hour and the minute', () => {
    expect(clock(at('2024-01-05T03:07:00Z'), UTC)).toBe('03:07')
  })

  test('renders midnight as 00:00, never 24:00', () => {
    expect(clock(at('2024-01-05T00:00:00Z'), UTC)).toBe('00:00')
    expect(clock(at('2024-01-05T00:59:00Z'), UTC)).toBe('00:59')
  })

  test('renders the last minute of the day as 23:59', () => {
    expect(clock(at('2024-01-05T23:59:59Z'), UTC)).toBe('23:59')
  })

  test('stays on a 24-hour clock in a 12-hour locale', () => {
    expect(
      clock(at('2024-01-05T14:05:00Z'), { locale: 'en-US', timeZone: 'UTC' }),
    ).toBe('14:05')
  })

  test('follows the zone', () => {
    expect(clock(at('2024-01-05T14:05:00Z'), BUENOS_AIRES)).toBe('11:05')
  })
})

describe('dayKey', () => {
  test('is YYYY-MM-DD', () => {
    expect(dayKey(at('2024-01-05T14:05:00Z'), UTC)).toBe('2024-01-05')
    expect(dayKey(at('2024-12-31T23:59:59Z'), UTC)).toBe('2024-12-31')
  })

  test('pads the month and the day', () => {
    expect(dayKey(at('2024-03-02T10:00:00Z'), UTC)).toBe('2024-03-02')
  })

  test('changes at midnight of the zone', () => {
    expect(dayKey(at('2024-01-05T23:59:59Z'), UTC)).toBe('2024-01-05')
    expect(dayKey(at('2024-01-06T00:00:00Z'), UTC)).toBe('2024-01-06')
  })

  test('follows the zone for the day boundary', () => {
    const seconds = at('2024-01-06T01:00:00Z')

    expect(dayKey(seconds, UTC)).toBe('2024-01-06')
    expect(dayKey(seconds, BUENOS_AIRES)).toBe('2024-01-05')
  })

  test('does not depend on the locale', () => {
    const seconds = at('2024-01-05T14:05:00Z')

    expect(dayKey(seconds, { locale: 'en-US', timeZone: 'UTC' })).toBe(
      '2024-01-05',
    )
    expect(dayKey(seconds, { locale: 'de-DE', timeZone: 'UTC' })).toBe(
      '2024-01-05',
    )
  })

  test('sorts the way the days do', () => {
    const keys = [
      at('2023-12-31T12:00:00Z'),
      at('2024-01-01T12:00:00Z'),
      at('2024-02-01T12:00:00Z'),
    ].map(seconds => dayKey(seconds, UTC))

    expect(keys).toEqual([...keys].sort())
  })
})

describe('listLabel', () => {
  test('today is the clock', () => {
    expect(listLabel(at('2024-01-05T09:41:00Z'), NOW, UTC)).toBe('09:41')
  })

  test('just after midnight is still today, just before is yesterday', () => {
    expect(listLabel(at('2024-01-05T00:00:00Z'), NOW, UTC)).toBe('00:00')
    expect(listLabel(at('2024-01-04T23:59:59Z'), NOW, UTC)).toBe('Yesterday')
  })

  test('yesterday', () => {
    expect(listLabel(at('2024-01-04T09:41:00Z'), NOW, UTC)).toBe('Yesterday')
  })

  test('two to six days ago is a short weekday', () => {
    expect(listLabel(at('2024-01-03T09:00:00Z'), NOW, UTC)).toBe('Wed')
    expect(listLabel(at('2024-01-02T09:00:00Z'), NOW, UTC)).toBe('Tue')
    expect(listLabel(at('2023-12-30T09:00:00Z'), NOW, UTC)).toBe('Sat')
  })

  test('six days ago is the last weekday label and seven is a date', () => {
    expect(listLabel(at('2023-12-30T09:00:00Z'), NOW, UTC)).toBe('Sat')
    expect(listLabel(at('2023-12-29T09:00:00Z'), NOW, UTC)).toBe('29/12/2023')
  })

  test('older is DD/MM/YYYY', () => {
    expect(listLabel(at('2023-03-02T09:00:00Z'), NOW, UTC)).toBe('02/03/2023')
  })

  test('a timestamp after now counts as today', () => {
    expect(listLabel(at('2024-01-05T18:00:00Z'), NOW, UTC)).toBe('18:00')
    expect(listLabel(at('2024-01-07T18:00:00Z'), NOW, UTC)).toBe('18:00')
  })

  test('the days are counted in the zone', () => {
    const seconds = at('2024-01-06T01:00:00Z')
    const now = at('2024-01-06T12:00:00Z')

    expect(listLabel(seconds, now, UTC)).toBe('01:00')
    expect(listLabel(seconds, now, BUENOS_AIRES)).toBe('Yesterday')
  })

  test('counts local days across a daylight saving change', () => {
    const newYork: Options = { locale: 'en-GB', timeZone: 'America/New_York' }
    const now = at('2024-03-11T16:00:00Z')

    expect(listLabel(at('2024-03-10T12:00:00Z'), now, newYork)).toBe(
      'Yesterday',
    )
    expect(listLabel(at('2024-03-09T12:00:00Z'), now, newYork)).toBe('Sat')
  })
})

describe('dayLabel', () => {
  test('today', () => {
    expect(dayLabel(at('2024-01-05T09:41:00Z'), NOW, UTC)).toBe('Today')
  })

  test('yesterday', () => {
    expect(dayLabel(at('2024-01-04T23:59:59Z'), NOW, UTC)).toBe('Yesterday')
  })

  test('two to six days ago is a long weekday', () => {
    expect(dayLabel(at('2024-01-03T09:00:00Z'), NOW, UTC)).toBe('Wednesday')
    expect(dayLabel(at('2023-12-30T09:00:00Z'), NOW, UTC)).toBe('Saturday')
  })

  test('seven days ago and older is D Month YYYY', () => {
    expect(dayLabel(at('2023-12-29T09:00:00Z'), NOW, UTC)).toBe(
      '29 December 2023',
    )
    expect(dayLabel(at('2023-03-02T09:00:00Z'), NOW, UTC)).toBe('2 March 2023')
  })

  test('a timestamp after now counts as today', () => {
    expect(dayLabel(at('2024-01-09T09:00:00Z'), NOW, UTC)).toBe('Today')
  })

  test('the days are counted in the zone', () => {
    const seconds = at('2024-01-06T01:00:00Z')
    const now = at('2024-01-06T12:00:00Z')

    expect(dayLabel(seconds, now, UTC)).toBe('Today')
    expect(dayLabel(seconds, now, BUENOS_AIRES)).toBe('Yesterday')
  })

  test('the long date follows the locale', () => {
    expect(
      dayLabel(at('2023-03-02T09:00:00Z'), NOW, {
        locale: 'es-AR',
        timeZone: 'UTC',
      }),
    ).toBe('2 de marzo de 2023')
  })
})

describe('longDate', () => {
  /** Friday 2025-03-14, 12:00 UTC. */
  const LINKED_AT = at('2025-03-14T12:00:00Z')

  test('writes the day, the month in words and the year in the named locale', () => {
    expect(longDate(LINKED_AT, { locale: 'en-US', timeZone: 'UTC' })).toBe(
      'March 14, 2025',
    )
    expect(longDate(LINKED_AT, UTC)).toBe('14 March 2025')
    expect(longDate(LINKED_AT, { locale: 'es-AR', timeZone: 'UTC' })).toBe(
      '14 de marzo de 2025',
    )
  })

  test('names the day in the named time zone', () => {
    expect(
      longDate(LINKED_AT, { locale: 'en-US', timeZone: 'Pacific/Kiritimati' }),
    ).toBe('March 15, 2025')
    expect(
      longDate(LINKED_AT, { locale: 'en-US', timeZone: 'Pacific/Pago_Pago' }),
    ).toBe('March 14, 2025')
  })
})
