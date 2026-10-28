import { Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import * as DecisionSequence from './decisionSequence'
import type { Layout, SequenceInput } from './decisionSequence'

const openJev: Layout = {
  _tag: 'OpenJev',
  markers: { cls: 1, sep: 2, state: 3, question: 4, option: 5 },
}

const kev: Layout = {
  _tag: 'Kev',
  delimiters: {
    state: 1,
    question: 2,
    optionStart: 3,
    optionEnd: 4,
    decide: 5,
  },
}

const encoded = (layout: Layout, input: SequenceInput) => {
  const result = DecisionSequence.encode(layout, input)
  if (Result.isFailure(result)) throw new Error(result.failure)
  return result.success
}

describe('decisionSequence', () => {
  describe('open-jev', () => {
    const input: SequenceInput = {
      state: [10, 11, 12],
      questions: [
        { instructions: [20], options: [[30], [31, 32]] },
        { instructions: [21, 22], options: [[33], [34]] },
      ],
      maxStateTokens: 256,
      maxLength: 512,
    }

    it('lays out markers, span slots and pairs', () => {
      const sequence = encoded(openJev, input)
      assert.deepStrictEqual(
        sequence.inputIds,
        [1, 3, 10, 11, 12, 4, 20, 5, 30, 5, 31, 32, 4, 21, 22, 5, 33, 5, 34, 2],
      )
      assert.deepStrictEqual(sequence.extraInputs, {
        // Options hold their pair index; instructions `pairs + question index`.
        seg: [
          -1, -1, -1, -1, -1, -1, 4, -1, 0, -1, 1, 1, -1, 5, 5, -1, 2, -1, 3,
          -1,
        ],
        pair_q: [4, 4, 5, 5],
        pair_opt: [0, 1, 2, 3],
      })
      assert.deepStrictEqual(sequence.groups, [
        [0, 1],
        [2, 3],
      ])
      assert.strictEqual(sequence.stateTokens, 3)
      assert.isFalse(sequence.stateTruncated)
    })

    it('cuts the state to what the questions leave of the context', () => {
      const sequence = encoded(openJev, { ...input, maxLength: 19 })
      assert.deepStrictEqual(sequence.inputIds.slice(0, 4), [1, 3, 10, 11])
      assert.strictEqual(sequence.inputIds.length, 19)
      assert.strictEqual(sequence.stateTokens, 2)
      assert.isTrue(sequence.stateTruncated)
    })

    it('cuts the state to maxStateTokens', () => {
      const sequence = encoded(openJev, { ...input, maxStateTokens: 1 })
      assert.strictEqual(sequence.stateTokens, 1)
      assert.isTrue(sequence.stateTruncated)
    })

    it('fails when the questions alone overflow the context', () => {
      const result = DecisionSequence.encode(openJev, {
        ...input,
        maxLength: 16,
      })
      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.include(result.failure, '17 tokens')
      }
    })
  })

  describe('kev', () => {
    const input: SequenceInput = {
      state: [10, 11],
      questions: [
        { instructions: [20], options: [[30], [31, 32]] },
        { instructions: [21], options: [[33]] },
      ],
      maxStateTokens: 8192,
      maxLength: 8192,
    }

    it('lays out one branch per question and reads at each </opt>', () => {
      const sequence = encoded(kev, input)
      assert.deepStrictEqual(
        sequence.inputIds,
        [1, 10, 11, 2, 20, 3, 30, 4, 3, 31, 32, 4, 5, 2, 21, 3, 33, 4, 5],
      )
      assert.deepStrictEqual(sequence.extraInputs, {})
      assert.deepStrictEqual(sequence.groups, [[7, 11], [17]])
      for (const position of sequence.groups.flat()) {
        assert.strictEqual(sequence.inputIds[position], 4)
      }
    })

    it('budgets the state against the longest branch only', () => {
      // <state> + 2 state tokens + the 10-token first branch.
      assert.isFalse(encoded(kev, { ...input, maxLength: 13 }).stateTruncated)
      const cut = encoded(kev, { ...input, maxLength: 12 })
      assert.strictEqual(cut.stateTokens, 1)
      assert.isTrue(cut.stateTruncated)
    })

    it('fails when one question overflows the context', () => {
      const result = DecisionSequence.encode(kev, { ...input, maxLength: 10 })
      assert.isTrue(Result.isFailure(result))
    })
  })

  describe('softmax', () => {
    it('normalises within the group', () => {
      assert.deepStrictEqual(DecisionSequence.softmax([0, 0], 1), [0.5, 0.5])
      const [high, low] = DecisionSequence.softmax([Math.log(3), 0], 1)
      assert.closeTo(high ?? 0, 0.75, 1e-12)
      assert.closeTo(low ?? 0, 0.25, 1e-12)
    })

    it('divides the logits by the temperature', () => {
      const [high] = DecisionSequence.softmax([Math.log(9), 0], 2)
      assert.closeTo(high ?? 0, 0.75, 1e-12)
    })

    it('stays finite for large logits', () => {
      const probabilities = DecisionSequence.softmax([1000, 999], 1)
      assert.isTrue(probabilities.every(Number.isFinite))
      assert.closeTo(
        probabilities.reduce((sum, value) => sum + value, 0),
        1,
        1e-12,
      )
    })
  })
})
