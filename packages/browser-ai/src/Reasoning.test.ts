import { assert, describe, it } from '@effect/vitest'

import * as Reasoning from './Reasoning'
import type { Segment } from './Reasoning'

const text = (value: string): Segment => ({ _tag: 'Text', text: value })
const reasoning = (value: string): Segment => ({
  _tag: 'Reasoning',
  text: value,
})

/** Qwen3 with thinking enabled. */
const QWEN_THINK =
  '<think>\nThe user greets me. I should answer briefly.\n</think>\n\nHello! How can I help?'

/** Qwen3 with thinking disabled: the template makes it emit an empty block. */
const QWEN_EMPTY_THINK = '<think>\n\n</think>\n\nHello! How can I help?'

/** Generation that hit the token limit in the middle of the thoughts. */
const QWEN_UNCLOSED = '<think>\nLet me think about this. First, the user'

/** Gemma's channel delimiters. */
const GEMMA_CHANNEL =
  '<|channel>thought\nTwo plus two is four.<channel|>The answer is 4.'

/** Several blocks interleaved with answer text. */
const INTERLEAVED =
  'Intro. <think>first</think>\n\nMiddle <think>second</think> End.'

/** Angle brackets that are not delimiters. */
const PLAIN = 'Use a < b and <div> tags; </think is not a delimiter.'

const fixtures: ReadonlyArray<readonly [string, string]> = [
  ['qwen think', QWEN_THINK],
  ['qwen empty think', QWEN_EMPTY_THINK],
  ['qwen unclosed', QWEN_UNCLOSED],
  ['gemma channel', GEMMA_CHANNEL],
  ['interleaved', INTERLEAVED],
  ['plain', PLAIN],
  ['empty', ''],
]

const merge = (segments: ReadonlyArray<Segment>): ReadonlyArray<Segment> => {
  const merged: Array<Segment> = []
  for (const segment of segments) {
    const last = merged.at(-1)
    if (segment.text === '') continue
    if (last !== undefined && last._tag === segment._tag) {
      merged[merged.length - 1] = {
        _tag: last._tag,
        text: last.text + segment.text,
      }
    } else {
      merged.push(segment)
    }
  }
  return merged
}

/** Streams `chunks` through the state machine and returns the merged segments. */
const stream = (
  chunks: ReadonlyArray<string>,
  delimiters?: ReadonlyArray<Reasoning.Delimiters>,
): ReadonlyArray<Segment> => {
  let state = Reasoning.emptyState(delimiters)
  const segments: Array<Segment> = []
  for (const chunk of chunks) {
    const [next, emitted] = Reasoning.push(state, chunk)
    state = next
    segments.push(...emitted)
  }
  segments.push(...Reasoning.flush(state))
  return merge(segments)
}

const chunksOf = (value: string, size: number): ReadonlyArray<string> => {
  const chunks: Array<string> = []
  for (let index = 0; index < value.length; index += size) {
    chunks.push(value.slice(index, index + size))
  }
  return chunks
}

/** Deterministic pseudo-random numbers in `[0, 1)` (mulberry32). */
const random = (seed: number): (() => number) => {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const randomChunks = (value: string, seed: number): ReadonlyArray<string> => {
  const next = random(seed)
  const chunks: Array<string> = []
  let index = 0
  while (index < value.length) {
    const size = 1 + Math.floor(next() * 9)
    chunks.push(value.slice(index, index + size))
    index += size
  }
  return chunks
}

describe('Reasoning.split', () => {
  it('separates a closed think block from the answer', () => {
    assert.deepStrictEqual(Reasoning.split(QWEN_THINK), [
      reasoning('\nThe user greets me. I should answer briefly.\n'),
      text('Hello! How can I help?'),
    ])
  })

  it('yields no reasoning and no leading blank lines for an empty block', () => {
    assert.deepStrictEqual(Reasoning.split(QWEN_EMPTY_THINK), [
      text('Hello! How can I help?'),
    ])
  })

  it('makes everything after an unclosed open delimiter reasoning', () => {
    assert.deepStrictEqual(Reasoning.split(QWEN_UNCLOSED), [
      reasoning('\nLet me think about this. First, the user'),
    ])
  })

  it('treats a block holding only whitespace as no reasoning, even unclosed', () => {
    assert.deepStrictEqual(Reasoning.split('<think>\n  \n'), [])
    assert.deepStrictEqual(Reasoning.split('<think>'), [])
  })

  it('understands the channel delimiters', () => {
    assert.deepStrictEqual(Reasoning.split(GEMMA_CHANNEL), [
      reasoning('thought\nTwo plus two is four.'),
      text('The answer is 4.'),
    ])
  })

  it('keeps the order of interleaved blocks and trims only newlines after a close', () => {
    assert.deepStrictEqual(Reasoning.split(INTERLEAVED), [
      text('Intro. '),
      reasoning('first'),
      text('Middle '),
      reasoning('second'),
      text(' End.'),
    ])
  })

  it('returns text without delimiters unchanged', () => {
    assert.deepStrictEqual(Reasoning.split(PLAIN), [text(PLAIN)])
    assert.deepStrictEqual(Reasoning.split(''), [])
  })

  it('trims all kinds of leading newlines after a close, but not spaces', () => {
    assert.deepStrictEqual(Reasoning.split('<think>x</think>\r\n\n\n  Hi'), [
      reasoning('x'),
      text('  Hi'),
    ])
  })

  it('merges text on both sides of a dropped empty block', () => {
    assert.deepStrictEqual(Reasoning.split('A<think>\n</think>B'), [text('AB')])
  })

  it('accepts custom delimiters', () => {
    const delimiters = [{ open: '[[', close: ']]' }]
    assert.deepStrictEqual(Reasoning.split('x [[why]]y <think>z', delimiters), [
      text('x '),
      reasoning('why'),
      text('y <think>z'),
    ])
  })

  it('ignores delimiter pairs with an empty side', () => {
    assert.deepStrictEqual(Reasoning.split('abc', [{ open: '', close: 'x' }]), [
      text('abc'),
    ])
    assert.deepStrictEqual(Reasoning.split('abc', [{ open: 'a', close: '' }]), [
      text('abc'),
    ])
  })
})

describe('Reasoning streaming', () => {
  it('matches split for every fixture at chunk sizes 1, 3 and 7', () => {
    for (const [name, fixture] of fixtures) {
      const expected = Reasoning.split(fixture)
      for (const size of [1, 3, 7, fixture.length + 1]) {
        assert.deepStrictEqual(
          stream(chunksOf(fixture, size)),
          expected,
          `${name} at chunk size ${size}`,
        )
      }
    }
  })

  it('matches split at random chunk boundaries', () => {
    for (const [name, fixture] of fixtures) {
      const expected = Reasoning.split(fixture)
      for (let seed = 1; seed <= 25; seed++) {
        assert.deepStrictEqual(
          stream(randomChunks(fixture, seed)),
          expected,
          `${name} with seed ${seed}`,
        )
      }
    }
  })

  it('holds back a split delimiter and emits nothing until it settles', () => {
    let [state, segments] = Reasoning.push(Reasoning.emptyState(), 'Hi <thi')
    assert.deepStrictEqual(segments, [text('Hi ')])
    ;[state, segments] = Reasoning.push(state, 'nk>pondering')
    assert.deepStrictEqual(segments, [reasoning('pondering')])
    ;[state, segments] = Reasoning.push(state, '</thi')
    assert.deepStrictEqual(segments, [])
    ;[state, segments] = Reasoning.push(state, 'nk>\n\nDone')
    assert.deepStrictEqual(segments, [text('Done')])
    assert.deepStrictEqual(Reasoning.flush(state), [])
  })

  it('releases a held partial delimiter as text when the stream ends', () => {
    const [state] = Reasoning.push(Reasoning.emptyState(), 'a <thi')
    assert.deepStrictEqual(Reasoning.flush(state), [text('<thi')])
  })

  it('releases a held partial close delimiter as reasoning when the stream ends', () => {
    const [state] = Reasoning.push(Reasoning.emptyState(), '<think>abc</thi')
    assert.deepStrictEqual(Reasoning.flush(state), [reasoning('</thi')])
  })

  it('withholds the whitespace of a block until it has content', () => {
    let [state, segments] = Reasoning.push(Reasoning.emptyState(), '<think>\n')
    assert.deepStrictEqual(segments, [])
    ;[state, segments] = Reasoning.push(state, '\n')
    assert.deepStrictEqual(segments, [])
    ;[state, segments] = Reasoning.push(state, 'Okay')
    assert.deepStrictEqual(segments, [reasoning('\n\nOkay')])
    ;[state, segments] = Reasoning.push(state, ', so')
    assert.deepStrictEqual(segments, [reasoning(', so')])
  })

  it('keeps trimming newlines across chunks after a close delimiter', () => {
    let [state, segments] = Reasoning.push(
      Reasoning.emptyState(),
      '<think>x</think>\n',
    )
    assert.deepStrictEqual(segments, [reasoning('x')])
    ;[state, segments] = Reasoning.push(state, '\n')
    assert.deepStrictEqual(segments, [])
    ;[state, segments] = Reasoning.push(state, '\nHello\n')
    assert.deepStrictEqual(segments, [text('Hello\n')])
  })

  it('does not lose or duplicate characters of text without delimiters', () => {
    const tokens = ['a', 'b', ' ', '<', '>', '<th', '/', '\n', 'x<', '</']
    for (let seed = 1; seed <= 40; seed++) {
      const next = random(seed * 7919)
      let input = ''
      for (let index = 0; index < 30; index++) {
        input += tokens[Math.floor(next() * tokens.length)]
      }
      const output = stream(randomChunks(input, seed))
      assert.deepStrictEqual(output, input === '' ? [] : [text(input)])
    }
  })

  it('gives the same segments for any chunking of random delimiter soup', () => {
    const tokens = [
      '<think>',
      '</think>',
      '<|channel>',
      '<channel|>',
      'a',
      ' ',
      '\n',
      '<th',
      '</',
      'ink>',
    ]
    for (let seed = 1; seed <= 60; seed++) {
      const next = random(seed * 104729)
      let input = ''
      for (let index = 0; index < 25; index++) {
        input += tokens[Math.floor(next() * tokens.length)]
      }
      const expected = Reasoning.split(input)
      assert.deepStrictEqual(
        stream(randomChunks(input, seed)),
        expected,
        `seed ${seed}: ${JSON.stringify(input)}`,
      )
      assert.deepStrictEqual(stream(chunksOf(input, 1)), expected)
    }
  })
})
