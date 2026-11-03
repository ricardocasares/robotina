import { describe, expect, test } from 'vitest'

import { fromBytes, levels } from './waveform'

describe('fromBytes', () => {
  test('one sample per byte', () => {
    expect(fromBytes(new Uint8Array([0, 42, 100]))).toEqual([0, 42, 100])
  })

  test('no bytes, no samples', () => {
    expect(fromBytes(undefined)).toEqual([])
  })
})

describe('levels', () => {
  test('averages the samples into the bars and scales the loudest to full height', () => {
    expect(levels([10, 30, 50, 50], 2)).toEqual([0.4, 1])
  })

  test('a waveform shorter than the bars repeats its samples', () => {
    expect(levels([25, 50], 4)).toEqual([0.5, 0.5, 1, 1])
  })

  test('an empty or silent waveform is flat', () => {
    expect(levels([], 3)).toEqual([0, 0, 0])
    expect(levels([0, 0], 3)).toEqual([0, 0, 0])
  })
})
