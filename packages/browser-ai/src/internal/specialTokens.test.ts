import { assert, describe, it } from '@effect/vitest'

import { filterDelta } from './specialTokens'

describe('specialTokens.filterDelta', () => {
  it('drops end-of-turn and end-of-sequence tokens', () => {
    for (const token of [
      '<|im_end|>',
      '<|im_start|>',
      '<|eot_id|>',
      '<|endoftext|>',
      '<end_of_turn>',
      '<eos>',
      '</s>',
      '<|assistant|>',
      '<|start_header_id|>',
      ' <|im_end|>\n',
    ]) {
      assert.isUndefined(filterDelta(token), token)
    }
  })

  it('keeps reasoning and tool-call markers', () => {
    for (const token of [
      '<think>',
      '</think>',
      '<tool_call>',
      '</tool_call>',
      '<|tool_call_start|>',
      '<|tool_call_end|>',
      '<|tool_call>',
      '<tool_call|>',
      '<|channel>',
      '<channel|>',
      '<think>\n',
    ]) {
      assert.strictEqual(filterDelta(token), token)
    }
  })

  it('passes ordinary text through, including angle brackets inside text', () => {
    for (const delta of [
      'Hello',
      ' world<',
      'a <b> c',
      '<not a token',
      '2 < 3 > 1',
      '',
    ]) {
      assert.strictEqual(filterDelta(delta), delta)
    }
  })
})
