import { describe, expect, it } from 'vitest'

import {
  DECISION_MODEL_IDS,
  DEFAULTS,
  DEFAULT_DECISION_MODEL_ID,
  businessDescription,
  decisionModelId,
  modelName,
  withBusinessDescription,
  withDecisionModel,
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
