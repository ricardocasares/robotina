import { assert, describe, it } from '@effect/vitest'

import { firstMarker, partialMarkerLength } from './markers'

describe('markers.firstMarker', () => {
  it('returns the marker that starts earliest', () => {
    assert.deepStrictEqual(firstMarker('a <b> <a> c', ['<a>', '<b>']), {
      index: 2,
      marker: '<b>',
    })
  })

  it('prefers the longer marker at the same index', () => {
    assert.deepStrictEqual(firstMarker('<<think>', ['<', '<<think>']), {
      index: 0,
      marker: '<<think>',
    })
  })

  it('returns undefined when no marker occurs', () => {
    assert.isUndefined(firstMarker('plain text', ['<think>', '```json']))
    assert.isUndefined(firstMarker('', ['<think>']))
  })
})

describe('markers.partialMarkerLength', () => {
  const markers = ['<tool_call>', '```json']

  it('measures the longest tail that can still become a marker', () => {
    assert.strictEqual(partialMarkerLength('hello <tool_c', markers), 7)
    assert.strictEqual(partialMarkerLength('hello <', markers), 1)
    assert.strictEqual(partialMarkerLength('hello ``', markers), 2)
    assert.strictEqual(partialMarkerLength('```jso', markers), 6)
  })

  it('is zero when the tail starts no marker', () => {
    assert.strictEqual(partialMarkerLength('hello', markers), 0)
    assert.strictEqual(partialMarkerLength('', markers), 0)
    assert.strictEqual(partialMarkerLength('a > b', markers), 0)
  })

  it('never counts a complete marker as partial', () => {
    assert.strictEqual(partialMarkerLength('<tool_call>', ['<tool_call>']), 0)
    assert.strictEqual(partialMarkerLength('x<tool_call', ['<tool_call>']), 10)
  })

  it('takes the longest overlap across markers', () => {
    assert.strictEqual(partialMarkerLength('a<', ['<b>', 'a<c>']), 2)
  })
})
