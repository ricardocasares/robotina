import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

import { type Classifier, Kind } from './classifier'
import { Target } from './classifierFilter'
import {
  answersOf,
  keptOf,
  parsePerAnswer,
  prompt,
  toCandidates,
  toggle,
} from './testGeneration'

const option = (label: string, description?: string) => ({
  label,
  maybeDescription: Option.fromNullishOr(description),
})

const area: Classifier = {
  id: 'area',
  name: 'Área',
  question: '¿Para qué parte del negocio es message?',
  kind: Kind.Choice({
    options: [option('ventas', 'Precios y turnos'), option('soporte')],
  }),
  isEnabled: true,
  showsInChat: true,
  version: 1,
  updatedAt: 0,
}

const urgent: Classifier = {
  ...area,
  id: 'urgent',
  name: 'Urgente',
  question: '¿Necesita message una respuesta hoy?',
  kind: Kind.YesNo({
    maybeYes: Option.some('Un dolor fuerte'),
    maybeNo: Option.none(),
  }),
}

const priority: Classifier = {
  ...area,
  id: 'priority',
  kind: Kind.Score({ levels: [option('baja'), option('alta')] }),
}

describe('parsePerAnswer', () => {
  it('reads an integer within the bounds', () => {
    expect(parsePerAnswer('3')).toEqual(Option.some(3))
    expect(parsePerAnswer(' 10 ')).toEqual(Option.some(10))
    expect(parsePerAnswer('1')).toEqual(Option.some(1))
  })

  it('refuses zero, too many, fractions and words', () => {
    expect(parsePerAnswer('0')).toEqual(Option.none())
    expect(parsePerAnswer('11')).toEqual(Option.none())
    expect(parsePerAnswer('2.5')).toEqual(Option.none())
    expect(parsePerAnswer('three')).toEqual(Option.none())
    expect(parsePerAnswer('')).toEqual(Option.none())
  })
})

describe('answersOf', () => {
  it('lists the options, the levels, or yes and no with their descriptions', () => {
    expect(answersOf(area).map(answer => answer.label)).toEqual([
      'ventas',
      'soporte',
    ])
    expect(answersOf(priority).map(answer => answer.label)).toEqual([
      'baja',
      'alta',
    ])
    expect(answersOf(urgent)).toEqual([
      { label: 'yes', maybeDescription: Option.some('Un dolor fuerte') },
      { label: 'no', maybeDescription: Option.none() },
    ])
  })
})

describe('prompt', () => {
  it('carries the business, the question, every answer and the count', () => {
    const brief = prompt(area, 'una clínica dental en Buenos Aires', 3)

    expect(brief).toContain('The business: una clínica dental en Buenos Aires.')
    expect(brief).toContain(area.question)
    expect(brief).toContain('- ventas: Precios y turnos')
    expect(brief).toContain('- soporte')
    expect(brief).toContain('Write 3 messages for each answer')
  })

  it('falls back to a small business when the description is blank', () => {
    expect(prompt(area, '  ', 2)).toContain('The business: a small business.')
  })

  it('describes a scale and a yes or no', () => {
    expect(prompt(priority, '', 1)).toContain('lowest first')
    expect(prompt(urgent, '', 1)).toContain('- yes: Un dolor fuerte')
  })
})

describe('toCandidates', () => {
  it('keeps the examples that name an answer, unchecked and in order', () => {
    const candidates = toCandidates(area, [
      { text: 'Hola, cuánto sale una limpieza?', expected: 'Ventas ' },
      { text: 'se me cayó el empaste', expected: 'soporte' },
    ])

    expect(candidates).toEqual([
      {
        index: 0,
        text: 'Hola, cuánto sale una limpieza?',
        expected: Target.Label({ label: 'ventas' }),
        isKept: false,
      },
      {
        index: 1,
        text: 'se me cayó el empaste',
        expected: Target.Label({ label: 'soporte' }),
        isKept: false,
      },
    ])
  })

  it('drops an unknown answer, a blank text and a repeated text', () => {
    const candidates = toCandidates(area, [
      { text: 'hola', expected: 'otro' },
      { text: '   ', expected: 'ventas' },
      { text: 'hola', expected: 'ventas' },
      { text: 'hola', expected: 'soporte' },
    ])

    expect(candidates).toHaveLength(1)
    expect(candidates[0]?.expected).toEqual(Target.Label({ label: 'ventas' }))
  })

  it('matches yes and no for a yes or no', () => {
    expect(
      toCandidates(urgent, [{ text: 'me duele mucho', expected: 'YES' }])[0]
        ?.expected,
    ).toEqual(Target.Label({ label: 'yes' }))
  })
})

describe('the review', () => {
  it('toggles one candidate and lists the kept ones', () => {
    const candidates = toCandidates(area, [
      { text: 'a', expected: 'ventas' },
      { text: 'b', expected: 'soporte' },
    ])
    const kept = toggle(candidates, 1, true)

    expect(keptOf(candidates)).toEqual([])
    expect(keptOf(kept).map(candidate => candidate.text)).toEqual(['b'])
    expect(keptOf(toggle(kept, 1, false))).toEqual([])
  })
})
