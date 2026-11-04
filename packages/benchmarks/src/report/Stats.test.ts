import { assert, describe, it } from '@effect/vitest'

import { argmax, brier, maxDifference, summarize, wilson } from './Stats'

describe('summarize', () => {
  it('reports the order statistics of unordered values', () => {
    const summary = summarize([4, 1, 3, 2, 5])
    assert.strictEqual(summary.n, 5)
    assert.strictEqual(summary.min, 1)
    assert.strictEqual(summary.max, 5)
    assert.strictEqual(summary.p50, 3)
    assert.closeTo(summary.p95, 4.8, 1e-9)
    assert.strictEqual(summary.mean, 3)
    assert.closeTo(summary.stddev, Math.sqrt(2.5), 1e-9)
  })

  it('survives no values and one value', () => {
    assert.strictEqual(summarize([]).p50, 0)
    assert.strictEqual(summarize([7]).p95, 7)
    assert.strictEqual(summarize([7]).stddev, 0)
  })
})

describe('wilson', () => {
  it('matches the published interval for 14 of 17', () => {
    const [low, high] = wilson(14, 17)
    assert.closeTo(low, 0.5897, 1e-3)
    assert.closeTo(high, 0.9381, 1e-3)
  })

  it('stays inside the unit interval at the extremes', () => {
    assert.strictEqual(wilson(0, 20)[0], 0)
    assert.strictEqual(wilson(20, 20)[1], 1)
    assert.deepStrictEqual(wilson(0, 0), [0, 1])
  })
})

describe('argmax', () => {
  it('takes the first on ties', () => {
    assert.strictEqual(argmax([0.2, 0.4, 0.4]), 1)
  })
})

describe('brier', () => {
  it('is 0 when certain and right, 2 when certain and wrong', () => {
    assert.strictEqual(brier([0, 1], 1), 0)
    assert.strictEqual(brier([1, 0], 1), 2)
  })
})

describe('maxDifference', () => {
  it('finds the largest gap, and treats a missing value as a difference', () => {
    assert.closeTo(maxDifference([0.1, 0.5], [0.1, 0.25]), 0.25, 1e-9)
    assert.isNaN(maxDifference([0.5], []))
  })
})
