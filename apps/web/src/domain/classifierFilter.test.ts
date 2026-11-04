import { Array, Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { FIXTURE_CLASSIFIERS } from '../classification/fixture'
import { type ChatJid, decode } from './chatJid'
import { type Classifier, Kind } from './classifier'
import {
  DEFAULT_MIN_PROBABILITY,
  Target,
  describe as describeFilter,
  findTarget,
  fresh,
  matches,
  targetKey,
  targetLabel,
  targetsOf,
  withMinProbability,
  withTarget,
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

describe('fresh', () => {
  test('is the first target at the default minimum', () => {
    expect(fresh(area)).toEqual({
      classifierId: area.id,
      target: Target.Label({ label: 'contabilidad' }),
      minProbability: DEFAULT_MIN_PROBABILITY,
    })
    expect(fresh(priority).target).toEqual(Target.AtLeast({ level: 'baja' }))
  })

  test('changes its target and its minimum in place', () => {
    const filter = fresh(area)

    expect(
      withTarget(filter, Target.Label({ label: 'ventas' })).target,
    ).toEqual(Target.Label({ label: 'ventas' }))
    expect(withMinProbability(filter, 0.8).minProbability).toBe(0.8)
    expect(filter.minProbability).toBe(DEFAULT_MIN_PROBABILITY)
  })
})

describe('matches', () => {
  test('a choice option at or above the minimum', () => {
    const ventas = withTarget(fresh(area), Target.Label({ label: 'ventas' }))

    expect(matches(ventas, sales, area.kind)).toBe(true)
    expect(matches(withMinProbability(ventas, 0.7), sales, area.kind)).toBe(
      true,
    )
    expect(matches(withMinProbability(ventas, 0.71), sales, area.kind)).toBe(
      false,
    )
    expect(matches(fresh(area), sales, area.kind)).toBe(false)
  })

  test('yes with p(yes), no with 1 − p(yes)', () => {
    const yes = fresh(urgent)
    const no = withTarget(yes, Target.Label({ label: 'no' }))

    expect(matches(yes, likelyYes, urgent.kind)).toBe(true)
    expect(matches(no, likelyYes, urgent.kind)).toBe(false)
    expect(matches(withMinProbability(no, 0.25), likelyYes, urgent.kind)).toBe(
      true,
    )
  })

  test('a level or above with the probability mass from that level up', () => {
    const atLeastMedia = withTarget(
      fresh(priority),
      Target.AtLeast({ level: 'media' }),
    )

    expect(matches(atLeastMedia, middling, priority.kind)).toBe(true)
    expect(
      matches(withMinProbability(atLeastMedia, 0.81), middling, priority.kind),
    ).toBe(false)
    expect(matches(fresh(priority), middling, priority.kind)).toBe(true)
    expect(
      matches(
        withTarget(fresh(priority), Target.Label({ label: 'alta' })),
        middling,
        priority.kind,
      ),
    ).toBe(false)
  })

  test('a level or above never matches a kind that has no levels, nor an unknown level', () => {
    expect(
      matches(
        withTarget(fresh(area), Target.AtLeast({ level: 'ventas' })),
        sales,
        area.kind,
      ),
    ).toBe(false)
    expect(
      matches(
        withTarget(fresh(priority), Target.AtLeast({ level: 'urgente' })),
        middling,
        priority.kind,
      ),
    ).toBe(false)
  })

  test('never matches a verdict of another classifier', () => {
    expect(matches(fresh(urgent), sales, urgent.kind)).toBe(false)
  })
})

describe('describe', () => {
  test('names the classifier, the target and the minimum as a percentage', () => {
    expect(
      describeFilter(
        withTarget(fresh(area), Target.Label({ label: 'ventas' })),
        area,
      ),
    ).toBe('Área: ventas ≥ 60%')
    expect(
      describeFilter(
        withMinProbability(
          withTarget(fresh(priority), Target.AtLeast({ level: 'media' })),
          0.75,
        ),
        priority,
      ),
    ).toBe('Prioridad: media or above ≥ 75%')
    expect(describeFilter(fresh(urgent), urgent)).toBe('Urgente: yes ≥ 60%')
  })

  test('targetLabel says or above for a level that is not the top one', () => {
    expect(targetLabel(Target.AtLeast({ level: 'baja' }))).toBe('baja or above')
    expect(targetLabel(Target.Label({ label: 'alta' }))).toBe('alta')
  })
})
