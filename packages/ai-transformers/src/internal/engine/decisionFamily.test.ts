import { Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import * as DecisionFamily from './decisionFamily'
import type { TokenId } from './decisionFamily'

/** A tokenizer that knows the given markers. */
const vocabulary =
  (ids: Readonly<Record<string, number>>): TokenId =>
  marker =>
    ids[marker]

const noTokens: TokenId = () => undefined

/** The `kev` section of `onnx-community/kev-0.6b-ONNX`'s config.json, abridged. */
const kevConfig = {
  model_type: 'qwen3',
  kev: {
    delimiters: {
      state: '<|fim_prefix|>',
      question: '<|fim_middle|>',
      option_start: '<|box_start|>',
      option_end: '<|box_end|>',
      decide: '<|fim_suffix|>',
    },
    delimiter_ids: {
      state: 151659,
      question: 151660,
      option_start: 151648,
      option_end: 151649,
      decide: 151661,
    },
    max_state_tokens: 8192,
    max_branch_tokens: 8192,
    max_options: 255,
  },
}

/** The `open_jev` section of `onnx-community/open-jev-deberta-v3-large-ONNX`'s config.json, abridged. */
const openJevConfig = {
  model_type: 'deberta-v2',
  open_jev: {
    markers: ['[STATE]', '[Q]', '[OPT]'],
    max_state_tokens: 256,
    max_len: 512,
    temperature: 1.05,
  },
}

const family = (
  config: Record<string, unknown>,
  tokenId: TokenId,
): Result.Result<DecisionFamily.Family, string> => {
  const name = DecisionFamily.familyName(config)
  if (name === undefined) throw new Error('not a decision model')
  return DecisionFamily.family(name, config, tokenId)
}

const success = <A>(result: Result.Result<A, string>): A => {
  if (Result.isFailure(result)) throw new Error(result.failure)
  return result.success
}

describe('decisionFamily', () => {
  it('names the family from its configuration section', () => {
    assert.strictEqual(DecisionFamily.familyName(kevConfig), 'kev')
    assert.strictEqual(DecisionFamily.familyName(openJevConfig), 'open-jev')
    assert.isUndefined(DecisionFamily.familyName({ model_type: 'qwen3' }))
  })

  it('reads kev delimiter ids and limits from the configuration', () => {
    const kev = success(family(kevConfig, noTokens))
    assert.strictEqual(kev.name, 'kev')
    assert.deepStrictEqual(kev.layout, {
      _tag: 'Kev',
      delimiters: {
        state: 151659,
        question: 151660,
        optionStart: 151648,
        optionEnd: 151649,
        decide: 151661,
      },
    })
    assert.strictEqual(kev.temperature, 1)
    assert.strictEqual(kev.maxLength, 8192)
    assert.strictEqual(kev.maxStateTokens, 8192)
    assert.strictEqual(kev.maxOptions, 255)
  })

  it('looks kev delimiters up by name when their ids are missing', () => {
    const kev = success(
      family(
        { kev: { delimiters: { state: '<s>' }, max_options: 16 } },
        vocabulary({
          '<s>': 1,
          '<|fim_middle|>': 2,
          '<|box_start|>': 3,
          '<|box_end|>': 4,
          '<|fim_suffix|>': 5,
        }),
      ),
    )
    assert.deepStrictEqual(kev.layout, {
      _tag: 'Kev',
      delimiters: {
        state: 1,
        question: 2,
        optionStart: 3,
        optionEnd: 4,
        decide: 5,
      },
    })
    assert.strictEqual(kev.maxOptions, 16)
  })

  it('reads open-jev markers through the tokenizer', () => {
    const openJev = success(
      family(
        openJevConfig,
        vocabulary({
          '[CLS]': 1,
          '[SEP]': 2,
          '[STATE]': 3,
          '[Q]': 4,
          '[OPT]': 5,
        }),
      ),
    )
    assert.strictEqual(openJev.name, 'open-jev')
    assert.deepStrictEqual(openJev.layout, {
      _tag: 'OpenJev',
      markers: { cls: 1, sep: 2, state: 3, question: 4, option: 5 },
    })
    assert.strictEqual(openJev.temperature, 1.05)
    assert.strictEqual(openJev.maxLength, 512)
    assert.strictEqual(openJev.maxStateTokens, 256)
  })

  it('fails naming the marker the tokenizer lacks', () => {
    const result = family(
      openJevConfig,
      vocabulary({ '[CLS]': 1, '[SEP]': 2, '[STATE]': 3, '[OPT]': 5 }),
    )
    assert.isTrue(Result.isFailure(result))
    if (Result.isFailure(result)) assert.include(result.failure, '[Q]')
  })

  it('escapes kev delimiters in caller text and leaves open-jev text alone', () => {
    const text = 'say <|fim_prefix|> and <|box_end|> but not <|a b|>'
    assert.strictEqual(
      DecisionFamily.escape('kev', text),
      'say <¦fim_prefix¦> and <¦box_end¦> but not <|a b|>',
    )
    assert.strictEqual(DecisionFamily.escape('open-jev', text), text)
  })
})
