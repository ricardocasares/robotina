import { assert, describe, it } from '@effect/vitest'

import * as StopSequences from './stopSequences'

const feed = (
  sequences: ReadonlyArray<string>,
  chunks: ReadonlyArray<string>,
) => {
  let state = StopSequences.make(sequences)
  const emitted: Array<string> = []
  for (const chunk of chunks) {
    const [next, text] = StopSequences.push(state, chunk)
    state = next
    emitted.push(text)
  }
  const [last, rest] = StopSequences.flush(state)
  emitted.push(rest)
  return { emitted, hit: last.hit, text: emitted.join('') }
}

describe('stopSequences', () => {
  it('passes everything through without sequences', () => {
    const result = feed([], ['Hello', ' world'])
    assert.deepStrictEqual(result.emitted, ['Hello', ' world', ''])
    assert.isFalse(result.hit)
  })

  it('cuts at a match inside one chunk', () => {
    const result = feed(['STOP'], ['abc STOP def'])
    assert.strictEqual(result.text, 'abc ')
    assert.isTrue(result.hit)
  })

  it('holds back a possible prefix until it is decided', () => {
    const result = feed(['STOP'], ['abc ST', 'OP and more'])
    assert.deepStrictEqual(result.emitted, ['abc ', '', ''])
    assert.isTrue(result.hit)
  })

  it('releases a held prefix that did not match', () => {
    const result = feed(['STOP'], ['abc ST', 'ILL here'])
    assert.deepStrictEqual(result.emitted, ['abc ', 'STILL here', ''])
    assert.isFalse(result.hit)
  })

  it('flushes a held prefix at the end', () => {
    const result = feed(['\n\n'], ['line\n'])
    assert.deepStrictEqual(result.emitted, ['line', '\n'])
    assert.isFalse(result.hit)
  })

  it('cuts at the earliest of several sequences and drops the rest', () => {
    const result = feed(['bar', 'o b'], ['foo bar', ' baz'])
    assert.strictEqual(result.text, 'fo')
    assert.isTrue(result.hit)
  })

  it('ignores empty sequences', () => {
    const result = feed(['', 'x'], ['abc'])
    assert.strictEqual(result.text, 'abc')
  })

  it('reports containment and the longest sequence', () => {
    assert.isTrue(StopSequences.contains('a STOP b', ['STOP']))
    assert.isFalse(StopSequences.contains('a STO', ['STOP']))
    assert.strictEqual(StopSequences.longest(['ab', 'abcd', '']), 4)
  })
})
