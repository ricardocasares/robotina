import { Array, Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { FIXTURE_CLASSIFIERS } from '../classification/fixture'
import { type ChatJid, decode } from './chatJid'
import { type Classifier, Kind } from './classifier'
import {
  Target,
  answersOf,
  applicableOf,
  findTarget,
  matches,
  maybeAnswerOf,
  targetKey,
  targetLabel,
  targetsOf,
  withAnswer,
  without,
} from './classifierFilter'
import { Answer, type Verdict } from './verdict'

const area = Option.getOrThrow(Array.get(FIXTURE_CLASSIFIERS, 0))
const urgent = Option.getOrThrow(Array.get(FIXTURE_CLASSIFIERS, 1))

const ANN: ChatJid = Option.getOrThrow(decode('5491112345678@s.whatsapp.net'))

const priority: Classifier = {
  id: 'priority',
  name: 'Prioridad',
  question: '¿Qué prioridad tiene message?',
  kind: Kind.Score({
    levels: [
      { label: 'baja', maybeDescription: Option.none() },
      { label: 'media', maybeDescription: Option.none() },
      { label: 'alta', maybeDescription: Option.none() },
    ],
  }),
  isEnabled: true,
  showsInChat: true,
  hue: 200,
  version: 1,
  updatedAt: 0,
}

const verdictOf = (classifierId: string, answer: Answer): Verdict => ({
  chatJid: ANN,
  messageId: 'them-1',
  timestamp: 100,
  classifierId,
  version: 1,
  modelId: 'kev',
  answer,
  decidedAt: 200,
})

const sales = verdictOf(
  area.id,
  Answer.Choice({
    label: 'ventas',
    probabilities: { contabilidad: 0.1, soporte: 0.2, ventas: 0.7 },
    confidence: 0.5,
  }),
)

const likelyYes = verdictOf(urgent.id, Answer.YesNo({ probability: 0.75 }))

const middling = verdictOf(
  priority.id,
  Answer.Score({
    rating: 1.2,
    label: 'media',
    probabilities: { baja: 0.2, media: 0.5, alta: 0.3 },
    confidence: 0.4,
  }),
)

describe('targetsOf', () => {
  test('offers every option of a choice', () => {
    expect(targetsOf(area)).toEqual([
      Target.Label({ label: 'contabilidad' }),
      Target.Label({ label: 'soporte' }),
      Target.Label({ label: 'ventas' }),
    ])
  })

  test('offers every level of a scale or above, and the highest on its own', () => {
    expect(targetsOf(priority)).toEqual([
      Target.AtLeast({ level: 'baja' }),
      Target.AtLeast({ level: 'media' }),
      Target.Label({ label: 'alta' }),
    ])
  })

  test('offers yes and no for a yes/no', () => {
    expect(targetsOf(urgent)).toEqual([
      Target.Label({ label: 'yes' }),
      Target.Label({ label: 'no' }),
    ])
  })
})

describe('targetKey and findTarget', () => {
  test('round-trip every target a classifier offers', () => {
    for (const classifier of [area, priority, urgent]) {
      for (const target of targetsOf(classifier)) {
        expect(findTarget(classifier, targetKey(target))).toEqual(
          Option.some(target),
        )
      }
    }
  })

  test('find nothing for a key the classifier does not offer', () => {
    expect(findTarget(area, 'label:otro')).toEqual(Option.none())
    expect(findTarget(area, 'atLeast:ventas')).toEqual(Option.none())
  })
})

describe('targetLabel', () => {
  test('says or above for a level that is not the top one', () => {
    expect(targetLabel(Target.AtLeast({ level: 'baja' }))).toBe('baja or above')
    expect(targetLabel(Target.Label({ label: 'alta' }))).toBe('alta')
  })
})

describe('answersOf', () => {
  test('lists the options, the levels and yes then no, in the order of the classifier', () => {
    expect(answersOf(area)).toEqual(['contabilidad', 'soporte', 'ventas'])
    expect(answersOf(priority)).toEqual(['baja', 'media', 'alta'])
    expect(answersOf(urgent)).toEqual(['yes', 'no'])
  })
})

describe('maybeAnswerOf, withAnswer and without', () => {
  test('find no answer for a classifier without a filter', () => {
    expect(maybeAnswerOf([], area.id)).toEqual(Option.none())
    expect(maybeAnswerOf(withAnswer([], urgent.id, 'yes'), area.id)).toEqual(
      Option.none(),
    )
  })

  test('hold one answer per classifier, the latest', () => {
    const filters = withAnswer(
      withAnswer(withAnswer([], area.id, 'ventas'), urgent.id, 'yes'),
      area.id,
      'soporte',
    )

    expect(filters).toHaveLength(2)
    expect(maybeAnswerOf(filters, area.id)).toEqual(Option.some('soporte'))
    expect(maybeAnswerOf(filters, urgent.id)).toEqual(Option.some('yes'))
  })

  test('remove a classifier and leave the others', () => {
    const filters = withAnswer(
      withAnswer([], area.id, 'ventas'),
      urgent.id,
      'yes',
    )

    expect(without(filters, area.id)).toEqual([
      { classifierId: urgent.id, answer: 'yes' },
    ])
    expect(without(filters, 'gone')).toEqual(filters)
  })
})

describe('applicableOf', () => {
  const ventas = { classifierId: area.id, answer: 'ventas' }

  test('keeps a filter whose classifier can give its answer', () => {
    expect(applicableOf([ventas], [area, urgent])).toEqual([ventas])
  })

  test('drops a filter whose classifier is gone', () => {
    expect(applicableOf([ventas], [urgent])).toEqual([])
  })

  test('drops a filter whose answer the classifier no longer lists', () => {
    expect(
      applicableOf([{ classifierId: area.id, answer: 'otro' }], [area]),
    ).toEqual([])
  })
})

describe('matches', () => {
  test('a choice whose highest probability is the option', () => {
    expect(matches({ classifierId: area.id, answer: 'ventas' }, sales)).toBe(
      true,
    )
    expect(matches({ classifierId: area.id, answer: 'soporte' }, sales)).toBe(
      false,
    )
  })

  test('the highest probability, whichever label the provider picked', () => {
    const pickedAgainstTheOdds = verdictOf(
      area.id,
      Answer.Choice({
        label: 'soporte',
        probabilities: { contabilidad: 0.1, soporte: 0.2, ventas: 0.7 },
        confidence: 0.5,
      }),
    )

    expect(
      matches(
        { classifierId: area.id, answer: 'ventas' },
        pickedAgainstTheOdds,
      ),
    ).toBe(true)
    expect(
      matches(
        { classifierId: area.id, answer: 'soporte' },
        pickedAgainstTheOdds,
      ),
    ).toBe(false)
  })

  test('a scale whose highest probability is that one level, not the ones above it', () => {
    expect(
      matches({ classifierId: priority.id, answer: 'media' }, middling),
    ).toBe(true)
    expect(
      matches({ classifierId: priority.id, answer: 'baja' }, middling),
    ).toBe(false)
    expect(
      matches({ classifierId: priority.id, answer: 'alta' }, middling),
    ).toBe(false)
  })

  test('yes above one half, no below it', () => {
    const likelyNo = verdictOf(urgent.id, Answer.YesNo({ probability: 0.25 }))

    expect(matches({ classifierId: urgent.id, answer: 'yes' }, likelyYes)).toBe(
      true,
    )
    expect(matches({ classifierId: urgent.id, answer: 'no' }, likelyYes)).toBe(
      false,
    )
    expect(matches({ classifierId: urgent.id, answer: 'yes' }, likelyNo)).toBe(
      false,
    )
    expect(matches({ classifierId: urgent.id, answer: 'no' }, likelyNo)).toBe(
      true,
    )
  })

  test('never a verdict of another classifier', () => {
    expect(matches({ classifierId: urgent.id, answer: 'ventas' }, sales)).toBe(
      false,
    )
  })
})
