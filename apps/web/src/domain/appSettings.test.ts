import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import {
  AppSettings,
  DECISION_MODEL_IDS,
  DEFAULTS,
  DEFAULT_DECISION_MODEL_ID,
  businessDescription,
  decisionModelId,
  maybeGeneratorModelId,
  modelName,
  withBusinessDescription,
  withDecisionModel,
  withGeneratorModel,
} from './appSettings'

describe('AppSettings', () => {
  it('lists the two kev entries of the catalogue, the default first', () => {
    expect(DECISION_MODEL_IDS).toEqual([
      'onnx-community/kev-0.6b-ONNX',
      'onnx-community/kev-4b-ONNX',
    ])
    expect(DECISION_MODEL_IDS[0]).toBe(DEFAULT_DECISION_MODEL_ID)
  })

  it('defaults to kev 0.6B and no business description', () => {
    expect(decisionModelId(DEFAULTS)).toBe(DEFAULT_DECISION_MODEL_ID)
    expect(businessDescription(DEFAULTS)).toBe('')
  })

  it('changes the model and keeps the rest', () => {
    const changed = withDecisionModel(
      withBusinessDescription(DEFAULTS, 'a clinic'),
      'onnx-community/kev-4b-ONNX',
    )

    expect(decisionModelId(changed)).toBe('onnx-community/kev-4b-ONNX')
    expect(businessDescription(changed)).toBe('a clinic')
  })

  it('leaves the language model to the automatic choice by default', () => {
    expect(maybeGeneratorModelId(DEFAULTS)).toEqual(Option.none())
  })

  it('chooses a language model and goes back to automatic, keeping the rest', () => {
    const base = withDecisionModel(
      withBusinessDescription(DEFAULTS, 'a clinic'),
      'onnx-community/kev-4b-ONNX',
    )
    const chosen = withGeneratorModel(base, Option.some('someone/gemma'))

    expect(maybeGeneratorModelId(chosen)).toEqual(Option.some('someone/gemma'))
    expect(decisionModelId(chosen)).toBe('onnx-community/kev-4b-ONNX')
    expect(businessDescription(chosen)).toBe('a clinic')
    expect(
      maybeGeneratorModelId(withGeneratorModel(chosen, Option.none())),
    ).toEqual(Option.none())
  })

  it('keeps the language model when the decision model or the description changes', () => {
    const chosen = withGeneratorModel(DEFAULTS, Option.some('someone/gemma'))
    const changed = withDecisionModel(
      withBusinessDescription(chosen, 'a clinic'),
      'onnx-community/kev-4b-ONNX',
    )

    expect(maybeGeneratorModelId(changed)).toEqual(Option.some('someone/gemma'))
  })

  describe('as stored JSON', () => {
    const codec = Schema.fromJsonString(Schema.toCodecJson(AppSettings))

    it('decodes a row saved before the language model choice, keeping its decision model and description', () => {
      const decoded = Schema.decodeSync(codec)(
        '{"classification":{"modelId":"onnx-community/kev-4b-ONNX"},"business":{"description":"a dental clinic"}}',
      )

      expect(decisionModelId(decoded)).toBe('onnx-community/kev-4b-ONNX')
      expect(businessDescription(decoded)).toBe('a dental clinic')
      expect(maybeGeneratorModelId(decoded)).toEqual(Option.none())
    })

    it('round-trips a language model choice', () => {
      const chosen = withGeneratorModel(DEFAULTS, Option.some('someone/gemma'))
      const encoded = Schema.encodeSync(codec)(chosen)

      expect(Schema.decodeSync(codec)(encoded)).toEqual(chosen)
    })

    it('round-trips the automatic choice', () => {
      const encoded = Schema.encodeSync(codec)(DEFAULTS)

      expect(Schema.decodeSync(codec)(encoded)).toEqual(DEFAULTS)
    })
  })

  it('trims the business description', () => {
    expect(
      businessDescription(
        withBusinessDescription(DEFAULTS, '  a dental clinic \n'),
      ),
    ).toBe('a dental clinic')
  })

  it('names a model from the catalogue and falls back to the id', () => {
    expect(modelName('onnx-community/kev-4b-ONNX')).toBe('kev 4B')
    expect(modelName('someone/else')).toBe('someone/else')
  })
})
