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
  maybeFilterOf,
  minConfidenceOf,
  ofAnswer,
  targetKey,
  targetLabel,
  targetsOf,
  withAnswer,
  withMinConfidence,
  withNextYesNo,
  without,
  withoutAnswer,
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

    expect(without(filters, area.id)).toEqual([ofAnswer(urgent.id, 'yes')])
    expect(without(filters, 'gone')).toEqual(filters)
  })
})

describe('withNextYesNo', () => {
  test('goes from off to yes, to no, and off again', () => {
    const atYes = withNextYesNo([], urgent.id)
    const atNo = withNextYesNo(atYes, urgent.id)
    const off = withNextYesNo(atNo, urgent.id)

    expect(maybeAnswerOf(atYes, urgent.id)).toEqual(Option.some('yes'))
    expect(maybeAnswerOf(atNo, urgent.id)).toEqual(Option.some('no'))
    expect(off).toEqual([])
    expect(withNextYesNo(off, urgent.id)).toEqual(atYes)
  })

  test('leaves the other classifiers', () => {
    const filters = withAnswer([], area.id, 'ventas')

    expect(maybeAnswerOf(withNextYesNo(filters, urgent.id), area.id)).toEqual(
      Option.some('ventas'),
    )
  })

  test('starts at yes from an answer a yes/no does not give', () => {
    expect(
      maybeAnswerOf(
        withNextYesNo(withAnswer([], urgent.id, 'ventas'), urgent.id),
        urgent.id,
      ),
    ).toEqual(Option.some('yes'))
  })
})

describe('how sure a filter wants the classifier', () => {
  const atLeastEighty = withMinConfidence([], area.id, 0.8)

  test('asks nothing of a classifier without a filter', () => {
    expect(minConfidenceOf([], area.id)).toBe(0)
    expect(maybeFilterOf([], area.id)).toEqual(Option.none())
  })

  test('starts a filter that takes any answer', () => {
    expect(atLeastEighty).toEqual([
      {
        classifierId: area.id,
        maybeAnswer: Option.none(),
        minConfidence: 0.8,
      },
    ])
  })

  test('stays when the answer changes, and the answer stays when it changes', () => {
    const withVentas = withAnswer(atLeastEighty, area.id, 'ventas')

    expect(minConfidenceOf(withVentas, area.id)).toBe(0.8)
    expect(
      maybeAnswerOf(withMinConfidence(withVentas, area.id, 0.5), area.id),
    ).toEqual(Option.some('ventas'))
    expect(minConfidenceOf(withoutAnswer(withVentas, area.id), area.id)).toBe(
      0.8,
    )
  })

  test('leaves no filter once nothing is asked of the classifier', () => {
    expect(withMinConfidence(atLeastEighty, area.id, 0)).toEqual([])
    expect(withoutAnswer(withAnswer([], area.id, 'ventas'), area.id)).toEqual(
      [],
    )
  })

  test('is asked of one classifier, leaving the others', () => {
    const filters = withMinConfidence(
      withAnswer([], urgent.id, 'yes'),
      area.id,
      0.8,
    )

    expect(minConfidenceOf(filters, urgent.id)).toBe(0)
    expect(maybeAnswerOf(filters, urgent.id)).toEqual(Option.some('yes'))
  })
})

describe('applicableOf', () => {
  const ventas = ofAnswer(area.id, 'ventas')

  test('keeps a filter whose classifier can give its answer', () => {
    expect(applicableOf([ventas], [area, urgent])).toEqual([ventas])
  })

  test('keeps a filter that takes any answer while its classifier is there', () => {
    const atLeastEighty = withMinConfidence([], area.id, 0.8)

    expect(applicableOf(atLeastEighty, [area])).toEqual(atLeastEighty)
    expect(applicableOf(atLeastEighty, [urgent])).toEqual([])
  })

  test('drops a filter whose classifier is gone', () => {
    expect(applicableOf([ventas], [urgent])).toEqual([])
  })

  test('drops a filter whose answer the classifier no longer lists', () => {
    expect(applicableOf([ofAnswer(area.id, 'otro')], [area])).toEqual([])
  })
})

describe('matches', () => {
  test('a verdict at least as sure as the filter wants, by the figure it shows', () => {
    const asking = (minConfidence: number) => ({
      classifierId: area.id,
      maybeAnswer: Option.some('ventas'),
      minConfidence,
    })

    expect(matches(asking(0.7), sales)).toBe(true)
    expect(matches(asking(0.75), sales)).toBe(false)
  })

  test('any answer of its classifier when the filter names none', () => {
    const anyAnswer = (classifierId: string, minConfidence: number) => ({
      classifierId,
      maybeAnswer: Option.none(),
      minConfidence,
    })

    expect(matches(anyAnswer(area.id, 0.7), sales)).toBe(true)
    expect(matches(anyAnswer(area.id, 0.75), sales)).toBe(false)
    expect(matches(anyAnswer(urgent.id, 0), sales)).toBe(false)
  })

  test('a yes/no by how sure it is of the answer it gives', () => {
    const likelyNo = verdictOf(urgent.id, Answer.YesNo({ probability: 0.1 }))

    expect(
      matches(
        {
          classifierId: urgent.id,
          maybeAnswer: Option.some('no'),
          minConfidence: 0.9,
        },
        likelyNo,
      ),
    ).toBe(true)
  })

  test('a choice whose highest probability is the option', () => {
    expect(matches(ofAnswer(area.id, 'ventas'), sales)).toBe(true)
    expect(matches(ofAnswer(area.id, 'soporte'), sales)).toBe(false)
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

    expect(matches(ofAnswer(area.id, 'ventas'), pickedAgainstTheOdds)).toBe(
      true,
    )
    expect(matches(ofAnswer(area.id, 'soporte'), pickedAgainstTheOdds)).toBe(
      false,
    )
  })

  test('a scale whose highest probability is that one level, not the ones above it', () => {
    expect(matches(ofAnswer(priority.id, 'media'), middling)).toBe(true)
    expect(matches(ofAnswer(priority.id, 'baja'), middling)).toBe(false)
    expect(matches(ofAnswer(priority.id, 'alta'), middling)).toBe(false)
  })

  test('yes above one half, no below it', () => {
    const likelyNo = verdictOf(urgent.id, Answer.YesNo({ probability: 0.25 }))

    expect(matches(ofAnswer(urgent.id, 'yes'), likelyYes)).toBe(true)
    expect(matches(ofAnswer(urgent.id, 'no'), likelyYes)).toBe(false)
    expect(matches(ofAnswer(urgent.id, 'yes'), likelyNo)).toBe(false)
    expect(matches(ofAnswer(urgent.id, 'no'), likelyNo)).toBe(true)
  })

  test('never a verdict of another classifier', () => {
    expect(matches(ofAnswer(urgent.id, 'ventas'), sales)).toBe(false)
  })
})
