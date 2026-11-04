import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { type Classifier, Kind } from './classifier'
import { Target } from './classifierFilter'
import {
  DEFAULT_LENGTH,
  GENERATOR_PREFERENCE,
  LENGTHS,
  type Length,
  answersOf,
  candidatesOf,
  keptOf,
  lengthLabel,
  maxTokensFor,
  messagesOf,
  outputOf,
  parseLength,
  parsePerAnswer,
  prompt,
  resolveGenerator,
  setAllKept,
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
  hue: 200,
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

const ventas = {
  label: 'ventas',
  maybeDescription: Option.some('Precios y turnos'),
}

const briefFor = (
  overrides: Partial<{
    classifier: Classifier
    answer: { label: string; maybeDescription: Option.Option<string> }
    business: string
    count: number
    length: Length
  }> = {},
): string =>
  prompt({
    classifier: area,
    answer: ventas,
    business: '',
    count: 3,
    length: 'Medium',
    ...overrides,
  })

describe('lengths', () => {
  it('offers short, a few sentences and a paragraph, medium by default', () => {
    expect(LENGTHS).toEqual(['Short', 'Medium', 'Long'])
    expect(DEFAULT_LENGTH).toBe('Medium')
    expect(LENGTHS.map(lengthLabel)).toEqual([
      'Short',
      'A few sentences',
      'A paragraph',
    ])
  })

  it('reads the Select value back, or none for anything else', () => {
    expect(parseLength('Long')).toEqual(Option.some('Long'))
    expect(parseLength('long')).toEqual(Option.none())
    expect(parseLength('')).toEqual(Option.none())
  })
})

describe('maxTokensFor', () => {
  it('grows with the count', () => {
    expect(maxTokensFor(1, 'Medium')).toBeLessThan(maxTokensFor(2, 'Medium'))
    expect(maxTokensFor(5, 'Medium')).toBeLessThan(maxTokensFor(10, 'Medium'))
  })

  it('grows with the length', () => {
    expect(maxTokensFor(3, 'Short')).toBeLessThan(maxTokensFor(3, 'Medium'))
    expect(maxTokensFor(3, 'Medium')).toBeLessThan(maxTokensFor(3, 'Long'))
  })

  it('leaves room for a normal reply: an overhead and a generous share per message', () => {
    expect(maxTokensFor(1, 'Short')).toBe(140)
    expect(maxTokensFor(3, 'Medium')).toBe(560)
    expect(maxTokensFor(10, 'Long')).toBe(3680)
  })
})

describe('outputOf and messagesOf', () => {
  it('decodes exactly count keys, message1 to messageN', () => {
    const decode = Schema.decodeUnknownOption(outputOf(2))

    expect(Option.isSome(decode({ message1: 'hola', message2: 'chau' }))).toBe(
      true,
    )
    expect(Option.isNone(decode({ message1: 'hola' }))).toBe(true)
    expect(Option.isNone(decode({ message1: 'hola', message2: 4 }))).toBe(true)
    expect(Option.isNone(decode({}))).toBe(true)
  })

  it('gives the schema one required text field per message', () => {
    const properties = Schema.toJsonSchemaDocument(outputOf(3)).schema

    expect(properties).toMatchObject({
      type: 'object',
      required: ['message1', 'message2', 'message3'],
    })
  })

  it('lists the messages in key order, however the object was built', () => {
    expect(
      messagesOf({ message3: 'c', message1: 'a', message2: 'b' }, 3),
    ).toEqual(['a', 'b', 'c'])
  })

  it('leaves out a key the reply lacks and ignores extra ones', () => {
    expect(messagesOf({ message1: 'a', message3: 'c' }, 3)).toEqual(['a', 'c'])
    expect(messagesOf({ message1: 'a', message2: 'b' }, 1)).toEqual(['a'])
  })
})

describe('prompt', () => {
  it('names the answer the messages must get and how many', () => {
    const brief = briefFor({ count: 4 })

    expect(brief).toContain('Write 4 different messages')
    expect(brief).toContain('the answer "ventas"')
  })

  it('carries the question and lists every answer, the others too, with their descriptions', () => {
    const brief = briefFor()

    expect(brief).toContain(area.question)
    expect(brief).toContain('- ventas: Precios y turnos')
    expect(brief).toContain('- soporte')
    expect(brief).toContain('not any of the others')
  })

  it('names the business only when there is one', () => {
    expect(briefFor({ business: ' una clínica dental ' })).toContain(
      'The business: una clínica dental.',
    )
    expect(briefFor({ business: '' })).not.toContain('The business')
    expect(briefFor({ business: '   ' })).not.toContain('The business')
  })

  it('asks for the language of the question, unless the business says otherwise', () => {
    expect(briefFor()).toContain('in the language of the question')
    expect(briefFor()).not.toContain('unless')
    expect(briefFor({ business: 'una clínica dental' })).toContain(
      'in the language of the question above, unless the business description',
    )
  })

  it('says how long a message is, for each length', () => {
    expect(briefFor({ length: 'Short' })).toContain('under 15 words')
    expect(briefFor({ length: 'Medium' })).toContain(
      'two or three sentences long',
    )
    expect(briefFor({ length: 'Long' })).toContain(
      'paragraph of four to six sentences',
    )
  })

  it('describes a scale and a yes or no', () => {
    expect(
      briefFor({ classifier: priority, answer: option('alta') }),
    ).toContain('lowest first')
    expect(
      briefFor({
        classifier: urgent,
        answer: {
          label: 'yes',
          maybeDescription: Option.some('Un dolor fuerte'),
        },
      }),
    ).toContain('- yes: Un dolor fuerte')
    expect(
      briefFor({
        classifier: urgent,
        answer: { label: 'no', maybeDescription: Option.none() },
      }),
    ).toContain('should get the answer "no"')
  })
})

describe('candidatesOf', () => {
  it('starts every candidate kept, under the answer, numbered from startIndex', () => {
    expect(
      candidatesOf({
        answer: 'ventas',
        messages: ['cuánto sale una limpieza?', 'quiero un presupuesto'],
        startIndex: 4,
        seen: [],
      }),
    ).toEqual([
      {
        index: 4,
        text: 'cuánto sale una limpieza?',
        expected: Target.Label({ label: 'ventas' }),
        isKept: true,
      },
      {
        index: 5,
        text: 'quiero un presupuesto',
        expected: Target.Label({ label: 'ventas' }),
        isKept: true,
      },
    ])
  })

  it('trims, and drops an empty text, a text seen before and a text written twice', () => {
    const candidates = candidatesOf({
      answer: 'ventas',
      messages: ['  hola  ', '', '   ', 'visto', 'hola', 'otro'],
      startIndex: 0,
      seen: ['visto'],
    })

    expect(candidates.map(({ index, text }) => [index, text])).toEqual([
      [0, 'hola'],
      [1, 'otro'],
    ])
  })

  it('is empty when nothing is usable', () => {
    expect(
      candidatesOf({ answer: 'ventas', messages: [], startIndex: 0, seen: [] }),
    ).toEqual([])
    expect(
      candidatesOf({
        answer: 'ventas',
        messages: [' '],
        startIndex: 0,
        seen: [],
      }),
    ).toEqual([])
  })
})

const written = (answer: string, ...messages: ReadonlyArray<string>) =>
  candidatesOf({ answer, messages, startIndex: 0, seen: [] })

describe('the review', () => {
  it('toggles one candidate and lists the kept ones', () => {
    const candidates = setAllKept(written('ventas', 'a', 'b'), false)
    const kept = toggle(candidates, 1, true)

    expect(keptOf(candidates)).toEqual([])
    expect(keptOf(kept).map(candidate => candidate.text)).toEqual(['b'])
    expect(keptOf(toggle(kept, 1, false))).toEqual([])
  })
})

describe('setAllKept', () => {
  const candidates = setAllKept(written('ventas', 'a', 'b'), false)

  it('keeps every candidate, or drops every one', () => {
    const all = setAllKept(candidates, true)

    expect(all.map(candidate => candidate.isKept)).toEqual([true, true])
    expect(keptOf(all)).toHaveLength(2)
    expect(keptOf(setAllKept(all, false))).toEqual([])
    expect(setAllKept([], true)).toEqual([])
  })

  it('changes nothing else about a candidate', () => {
    expect(
      setAllKept(candidates, true).map(({ index, text, expected }) => ({
        index,
        text,
        expected,
      })),
    ).toEqual(
      candidates.map(({ index, text, expected }) => ({
        index,
        text,
        expected,
      })),
    )
  })
})

describe('resolveGenerator', () => {
  const [best, middle, last] = GENERATOR_PREFERENCE

  it('is the chosen model when it is downloaded', () => {
    expect(
      resolveGenerator(Option.some(last ?? ''), [best ?? '', last ?? '']),
    ).toEqual(Option.some(last))
  })

  it('falls back to the best downloaded one for no choice', () => {
    expect(resolveGenerator(Option.none(), [last ?? '', middle ?? ''])).toEqual(
      Option.some(middle),
    )
  })

  it('falls back to the best downloaded one when the chosen is not downloaded', () => {
    expect(
      resolveGenerator(Option.some(best ?? ''), [last ?? '', middle ?? '']),
    ).toEqual(Option.some(middle))
  })

  it('ignores a downloaded model that is not a language model to write with', () => {
    expect(resolveGenerator(Option.none(), ['some/other-model'])).toEqual(
      Option.none(),
    )
  })

  it('is none when nothing is downloaded', () => {
    expect(resolveGenerator(Option.none(), [])).toEqual(Option.none())
    expect(resolveGenerator(Option.some(best ?? ''), [])).toEqual(Option.none())
  })
})
