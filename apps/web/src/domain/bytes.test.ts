import { describe, expect, test } from 'vitest'

import { formatBytes } from './bytes'

describe('formatBytes', () => {
  describe('values that are not a size', () => {
    test('zero is 0 B', () => {
      expect(formatBytes(0)).toBe('0 B')
    })

    test('a negative number is 0 B', () => {
      expect(formatBytes(-1)).toBe('0 B')
      expect(formatBytes(-273e6)).toBe('0 B')
    })

    test('NaN is 0 B', () => {
      expect(formatBytes(NaN)).toBe('0 B')
    })

    test('infinity is 0 B', () => {
      expect(formatBytes(Infinity)).toBe('0 B')
      expect(formatBytes(-Infinity)).toBe('0 B')
    })

    test('a fraction of a byte is 0 B, not a larger unit', () => {
      expect(formatBytes(0.5)).toBe('0 B')
      expect(formatBytes(0.001)).toBe('0 B')
    })
  })

  describe('bytes', () => {
    test('one byte has no decimals', () => {
      expect(formatBytes(1)).toBe('1 B')
    })

    test('999 stays in bytes', () => {
      expect(formatBytes(999)).toBe('999 B')
    })
  })

  describe('kilobytes', () => {
    test('1000 is 1.0 KB, because units are decimal', () => {
      expect(formatBytes(1000)).toBe('1.0 KB')
    })

    test('a value below ten keeps one decimal', () => {
      expect(formatBytes(1500)).toBe('1.5 KB')
      expect(formatBytes(9400)).toBe('9.4 KB')
    })

    test('a value of ten or more has no decimals', () => {
      expect(formatBytes(10_000)).toBe('10 KB')
      expect(formatBytes(12_345)).toBe('12 KB')
      expect(formatBytes(999_400)).toBe('999 KB')
    })

    test('a value that rounds up to ten drops the decimal', () => {
      expect(formatBytes(9_960)).toBe('10 KB')
      expect(formatBytes(9_999)).toBe('10 KB')
    })
  })

  describe('megabytes', () => {
    test('a million bytes is 1.0 MB', () => {
      expect(formatBytes(1_000_000)).toBe('1.0 MB')
    })

    test('a model download reads like its model card', () => {
      expect(formatBytes(273e6)).toBe('273 MB')
      expect(formatBytes(570e6)).toBe('570 MB')
    })

    test('a size that rounds up to 1000 KB moves to the next unit', () => {
      expect(formatBytes(999_500)).toBe('1.0 MB')
      expect(formatBytes(999_999)).toBe('1.0 MB')
    })
  })

  describe('gigabytes', () => {
    test('a billion bytes is 1.0 GB', () => {
      expect(formatBytes(1e9)).toBe('1.0 GB')
    })

    test('a large model download keeps one decimal', () => {
      expect(formatBytes(3.4e9)).toBe('3.4 GB')
      expect(formatBytes(2.3e9)).toBe('2.3 GB')
    })

    test('a size that rounds up to 1000 MB moves to the next unit', () => {
      expect(formatBytes(999_500_000)).toBe('1.0 GB')
    })
  })

  describe('terabytes', () => {
    test('a trillion bytes is 1.0 TB', () => {
      expect(formatBytes(1e12)).toBe('1.0 TB')
    })

    test('a value in the tens has no decimals', () => {
      expect(formatBytes(12.4e12)).toBe('12 TB')
    })

    test('terabytes are the largest unit', () => {
      expect(formatBytes(5e15)).toBe('5000 TB')
    })
  })

  test('the unit changes exactly at each power of 1000', () => {
    expect(formatBytes(999)).toBe('999 B')
    expect(formatBytes(1e3)).toBe('1.0 KB')
    expect(formatBytes(1e6 - 1_000)).toBe('999 KB')
    expect(formatBytes(1e6)).toBe('1.0 MB')
    expect(formatBytes(1e9 - 1e6)).toBe('999 MB')
    expect(formatBytes(1e9)).toBe('1.0 GB')
    expect(formatBytes(1e12 - 1e9)).toBe('999 GB')
    expect(formatBytes(1e12)).toBe('1.0 TB')
  })
})
