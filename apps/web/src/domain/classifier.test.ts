import { Array, Option } from 'effect'
import { describe, expect, it } from 'vitest'

import {
  type Classifier,
  KIND_TAGS,
  Kind,
  byName,
  enabledOf,
  isCatchAllLabel,
  isSameDefinition,
  setKeyOf,
  tagDescription,
  tagLabel,
  tagOf,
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
  hue: 200,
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
  hue: 200,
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
  hue: 200,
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
  it('keeps the enabled classifiers only; the decisions take whatever they are given, keyed by id', () => {
    expect(enabledOf([area, urgency, human])).toEqual([area, human])
    expect(Object.keys(toDecisions([area, urgency, human]))).toEqual([
      'area',
      'urgency',
      'human',
    ])
    expect(Object.keys(toDecisions(enabledOf([area, urgency, human])))).toEqual(
      ['area', 'human'],
    )
  })

  it('names the set by its ids and versions, in a stable order', () => {
    expect(setKeyOf([human, area, urgency])).toBe('area@2,human@1')
    expect(setKeyOf([])).toBe('')
  })
})

describe('isCatchAllLabel', () => {
  it('recognises catch-alls in English and Spanish, ignoring case and spaces', () => {
    expect(isCatchAllLabel('other')).toBe(true)
    expect(isCatchAllLabel('Other')).toBe(true)
    expect(isCatchAllLabel('  OTRO  ')).toBe(true)
    expect(isCatchAllLabel('ninguna')).toBe(true)
    expect(isCatchAllLabel('n/a')).toBe(true)
  })

  it('leaves real labels and near misses alone', () => {
    expect(isCatchAllLabel('soporte')).toBe(false)
    expect(isCatchAllLabel('other topics')).toBe(false)
    expect(isCatchAllLabel('')).toBe(false)
  })
})

describe('isSameDefinition', () => {
  it('ignores everything but the question and the kind', () => {
    expect(
      isSameDefinition(area, {
        ...area,
        id: 'copy',
        name: 'Otro nombre',
        isEnabled: false,
        showsInChat: false,
        hue: 300,
        version: 9,
        updatedAt: 99,
      }),
    ).toBe(true)
  })

  it('differs when the question changes', () => {
    expect(isSameDefinition(area, { ...area, question: 'otra pregunta' })).toBe(
      false,
    )
  })

  it('differs when an option, a description or the kind changes', () => {
    expect(
      isSameDefinition(area, {
        ...area,
        kind: Kind.Choice({
          options: [
            { label: 'contabilidad', maybeDescription: Option.none() },
            { label: 'soporte', maybeDescription: Option.none() },
          ],
        }),
      }),
    ).toBe(false)
    expect(
      isSameDefinition(area, {
        ...area,
        kind: Kind.Score({
          levels: [
            {
              label: 'contabilidad',
              maybeDescription: Option.some('Facturas'),
            },
            { label: 'soporte', maybeDescription: Option.none() },
          ],
        }),
      }),
    ).toBe(false)
  })
})

describe('byName', () => {
  it('sorts by name without regard to case, then by id', () => {
    const lower = { ...area, id: 'b', name: 'beta' }
    const upper = { ...area, id: 'a', name: 'BETA' }
    const zeta = { ...area, id: 'z', name: 'Zeta' }
    const alpha = { ...area, id: 'c', name: 'alpha' }

    expect(
      Array.map(Array.sort([zeta, lower, alpha, upper], byName), c => c.id),
    ).toEqual(['c', 'a', 'b', 'z'])
  })

  it('sets accents aside, so Área sits with area rather than after z', () => {
    const accented = { ...area, id: 'a', name: 'Área' }
    const urgent = { ...area, id: 'u', name: 'Urgente' }
    const zeta = { ...area, id: 'z', name: 'zeta' }

    expect(
      Array.map(Array.sort([zeta, urgent, accented], byName), c => c.id),
    ).toEqual(['a', 'u', 'z'])
  })
})

describe('the kind tags', () => {
  it('lists the three tags, each the _tag of its kind', () => {
    expect(KIND_TAGS).toEqual(['Choice', 'Score', 'YesNo'])
    expect(Array.map([area, urgency, human], c => tagOf(c.kind))).toEqual(
      KIND_TAGS,
    )
  })

  it('names every tag and says when it fits, each differently', () => {
    expect(Array.map(KIND_TAGS, tagLabel)).toEqual([
      'One of a list',
      'A level on a scale',
      'Yes or no',
    ])
    const descriptions = Array.map(KIND_TAGS, tagDescription)
    expect(new Set(descriptions).size).toBe(3)
    expect(Array.every(descriptions, text => text.endsWith('.'))).toBe(true)
  })
})
