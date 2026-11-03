import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

import {
  type Classifier,
  Kind,
  enabledOf,
  setKeyOf,
  toDecision,
  toDecisions,
} from './classifier'

const area: Classifier = {
  id: 'area',
  name: 'Área',
  question: '¿A qué área del negocio corresponde message?',
  kind: Kind.Choice({
    options: [
      { label: 'contabilidad', maybeDescription: Option.some('Facturas') },
      { label: 'soporte', maybeDescription: Option.none() },
    ],
  }),
  isEnabled: true,
  showsInChat: true,
  version: 2,
  updatedAt: 0,
}

const urgency: Classifier = {
  id: 'urgency',
  name: 'Urgencia',
  question: '¿Qué tan urgente es message?',
  kind: Kind.Score({
    levels: [
      { label: 'baja', maybeDescription: Option.some('Puede esperar') },
      { label: 'alta', maybeDescription: Option.none() },
    ],
  }),
  isEnabled: false,
  showsInChat: false,
  version: 1,
  updatedAt: 0,
}

const human: Classifier = {
  id: 'human',
  name: 'Humano',
  question: '¿message necesita una persona?',
  kind: Kind.YesNo({
    maybeYes: Option.some('Pide hablar con alguien'),
    maybeNo: Option.none(),
  }),
  isEnabled: true,
  showsInChat: true,
  version: 1,
  updatedAt: 0,
}

describe('toDecision', () => {
  it('turns a choice into a classify decision with the descriptions as criteria', () => {
    const decision = toDecision(area)
    expect(decision._tag).toBe('Classify')
    expect(decision).toMatchObject({
      instructions: area.question,
      criteria: { contabilidad: 'Facturas', soporte: null },
    })
  })

  it('turns a scale into a rate decision, a level without a description described by its label', () => {
    const decision = toDecision(urgency)
    expect(decision._tag).toBe('Rate')
    expect(decision).toMatchObject({
      criteria: [
        { label: 'baja', description: 'Puede esperar' },
        { label: 'alta', description: 'alta' },
      ],
    })
  })

  it('turns a yes/no into a probability decision with criteria when a side is described', () => {
    const decision = toDecision(human)
    expect(decision._tag).toBe('Probability')
    expect(decision).toMatchObject({
      criteria: { true: 'Pide hablar con alguien', false: 'no' },
    })
  })

  it('leaves the criteria out of a yes/no that describes neither side', () => {
    const bare = toDecision({
      ...human,
      kind: Kind.YesNo({ maybeYes: Option.none(), maybeNo: Option.none() }),
    })
    expect(bare).toMatchObject({ _tag: 'Probability', criteria: undefined })
  })
})

describe('the enabled set', () => {
  it('keeps the enabled classifiers only, keyed by id', () => {
    expect(enabledOf([area, urgency, human])).toEqual([area, human])
    expect(Object.keys(toDecisions([area, urgency, human]))).toEqual([
      'area',
      'human',
    ])
  })

  it('names the set by its ids and versions, in a stable order', () => {
    expect(setKeyOf([human, area, urgency])).toBe('area@2,human@1')
    expect(setKeyOf([])).toBe('')
  })
})
