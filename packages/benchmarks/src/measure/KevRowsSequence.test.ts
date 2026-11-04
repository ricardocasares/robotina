import { assert, describe, it } from '@effect/vitest'

import {
  cacheNames,
  emptyCacheShapes,
  escape,
  headByteLength,
  toDistribution,
  toHead,
  toRows,
} from './KevRowsSequence'
import type { KevConfig } from './KevRowsSequence'

const config: KevConfig = {
  temperature: 2,
  hidden_size: 2,
  head_dim: 1,
  head_file: 'head.bin',
  onnx: { model: 'onnx/model.onnx', data: 'onnx/model.onnx.data' },
  tokens: {
    state: 100,
    question: 101,
    option: 102,
    option_end: 103,
    decide: 104,
  },
  max_state_tokens: 8,
  max_row_tokens: 12,
  cache: {
    layer_types: ['linear_attention', 'full_attention'],
    num_key_value_heads: 2,
    attention_head_dim: 4,
    conv_dim: 6,
    conv_kernel: 3,
    linear_heads: 16,
    linear_key_dim: 8,
    linear_value_dim: 8,
  },
}

/** One token per word: its length. */
const encode = (text: string): ReadonlyArray<number> =>
  text === '' ? [] : text.split(' ').map(word => word.length)

describe('escape', () => {
  it('keeps caller text from forging a delimiter', () => {
    assert.strictEqual(escape('a <|box_end|> b'), 'a <¦box_end¦> b')
    assert.strictEqual(escape('a < b | c > d'), 'a < b | c > d')
  })
})

describe('toRows', () => {
  it('lays out the state and one row per question, and finds the options', () => {
    const { state, rows, stateTruncated } = toRows(config, encode, {
      state: 'hi there',
      questions: [{ instructions: 'why', options: ['no', 'yes'] }],
    })
    assert.deepStrictEqual(state, [100, 2, 5])
    assert.isFalse(stateTruncated)
    assert.deepStrictEqual(
      rows[0]?.ids,
      [101, 3, 102, 2, 103, 102, 3, 103, 104],
    )
    assert.deepStrictEqual(rows[0]?.options, [4, 7])
    assert.strictEqual(rows[0]?.decide, 8)
  })

  it('cuts a state that does not fit beside the longest question', () => {
    const { state, stateTruncated } = toRows(config, encode, {
      state: 'a b c d e f g h',
      questions: [{ instructions: 'why', options: ['no', 'yes'] }],
    })
    // Twelve tokens per row, nine of them the question.
    assert.strictEqual(state.length, 3)
    assert.isTrue(stateTruncated)
  })

  it('cuts a state to its own limit when the question leaves room', () => {
    const { state, stateTruncated } = toRows(config, encode, {
      state: 'a b c d e f g h i j',
      questions: [{ instructions: '', options: [] }],
    })
    assert.strictEqual(state.length, 8)
    assert.isTrue(stateTruncated)
  })
})

describe('toDistribution', () => {
  // q = [1, 0] · h + 0, k = [0, 1] · h + 0, in one dimension.
  const head = toHead(
    config,
    new Uint8Array(new Float32Array([1, 0, 0, 0, 1, 0]).buffer),
  )

  it('scores each option against the question through the head', () => {
    const hidden = new Float32Array([
      // The first option's `</opt>`: its key is 0.
      9, 0,
      // The second's: its key is 2.
      9, 2,
      // `<decide>`: the question is 1.
      1, 9,
    ])
    const distribution = toDistribution(config, head, hidden, {
      ids: [103, 103, 104],
      options: [0, 1],
      decide: 2,
    })
    // Logits 0 and 2 · 1 / √1 / 2 = 1, in temperature 2.
    const expected = Math.exp(1) / (1 + Math.exp(1))
    assert.closeTo(distribution[1] ?? 0, expected, 1e-9)
    assert.closeTo(distribution[0] ?? 0, 1 - expected, 1e-9)
  })

  it('reads the file size kev.json promises', () => {
    assert.strictEqual(headByteLength(config), 24)
  })
})

describe('the cache', () => {
  it('pairs every output with the input that reads it, by layer type', () => {
    assert.deepStrictEqual(cacheNames(config), [
      ['present.0.conv', 'past.0.conv'],
      ['present.0.recurrent', 'past.0.recurrent'],
      ['present.1.key', 'past_key_values.1.key'],
      ['present.1.value', 'past_key_values.1.value'],
    ])
  })

  it('starts empty: zero length attention, zeroed linear states', () => {
    assert.deepStrictEqual(emptyCacheShapes(config), [
      ['past.0.conv', [1, 6, 3]],
      ['past.0.recurrent', [1, 16, 8, 8]],
      ['past_key_values.1.key', [1, 2, 0, 4]],
      ['past_key_values.1.value', [1, 2, 0, 4]],
    ])
  })
})
