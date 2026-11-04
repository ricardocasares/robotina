import { Array, Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { FIXTURE_CLASSIFIERS } from '../classification/fixture'
import { type Classifier, Kind } from './classifier'
import { Target } from './classifierFilter'
import {
  Outcome,
  type TestCase,
  byCreation,
  currentOutcome,
  describePassRate,
  describeSummary,
  hasText,
  judge,
  make,
  markErrored,
  passRate,
  passes,
  summarize,
  testsOf,
  toSample,
} from './classifierTest'
import { Answer } from './verdict'

const area = Option.getOrThrow(Array.get(FIXTURE_CLASSIFIERS, 0))
const urgent = Option.getOrThrow(Array.get(FIXTURE_CLASSIFIERS, 1))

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

const caseOf = (
  id: string,
  classifierId: string,
  expected: Target,
  createdAt = 100,
): TestCase =>
  make({
    id,
    classifierId,
    text: `  mensaje ${id}  `,
    context: '',
    expected,
    source: 'Typed',
    createdAt,
  })

const sales = Answer.Choice({
  label: 'ventas',
  probabilities: { contabilidad: 0.1, soporte: 0.2, ventas: 0.7 },
  confidence: 0.5,
})

const high = Answer.Score({
  rating: 1.8,
  label: 'alta',
  probabilities: { baja: 0.1, media: 0.2, alta: 0.7 },
  confidence: 0.5,
})

const low = Answer.Score({
  rating: 0.3,
  label: 'baja',
  probabilities: { baja: 0.7, media: 0.2, alta: 0.1 },
  confidence: 0.5,
})

describe('make', () => {
  test('trims the text and the context and starts without an outcome', () => {
    const made = make({
      id: 't',
      classifierId: 'area',
      text: '  hola  ',
      context: ' You: hola\nContact: chau \n',
      expected: Target.Label({ label: 'ventas' }),
      source: 'FromChat',
      createdAt: 1,
    })

    expect(made.text).toBe('hola')
    expect(made.context).toBe('You: hola\nContact: chau')
    expect(made.maybeOutcome).toEqual(Option.none())
    expect(toSample(made)).toEqual({
      text: 'hola',
      context: 'You: hola\nContact: chau',
    })
  })

  test('a text of spaces is no text', () => {
    expect(hasText('   ')).toBe(false)
    expect(hasText(' hola ')).toBe(true)
  })
})

describe('passes', () => {
  test('a label passes when the answer is that label', () => {
    expect(passes(Target.Label({ label: 'ventas' }), sales, area.kind)).toBe(
      true,
    )
    expect(passes(Target.Label({ label: 'soporte' }), sales, area.kind)).toBe(
      false,
    )
  })

  test('a yes or no passes on the side the probability falls', () => {
    const yes = Answer.YesNo({ probability: 0.8 })

    expect(passes(Target.Label({ label: 'yes' }), yes, urgent.kind)).toBe(true)
    expect(passes(Target.Label({ label: 'no' }), yes, urgent.kind)).toBe(false)
  })

  test('a level or above passes from that level up', () => {
    const atLeastMedia = Target.AtLeast({ level: 'media' })

    expect(passes(atLeastMedia, high, priority.kind)).toBe(true)
    expect(passes(atLeastMedia, low, priority.kind)).toBe(false)
    expect(passes(Target.AtLeast({ level: 'baja' }), low, priority.kind)).toBe(
      true,
    )
  })

  test('a level or above never passes for a kind without levels', () => {
    expect(passes(Target.AtLeast({ level: 'ventas' }), sales, area.kind)).toBe(
      false,
    )
  })
})

describe('judge', () => {
  test('files a pass, a failure or an unanswered outcome at the classifier`s version', () => {
    const testCase = caseOf('t', 'area', Target.Label({ label: 'ventas' }))
    const versioned = { ...area, version: 3 }

    expect(judge(testCase, versioned, Option.some(sales)).maybeOutcome).toEqual(
      Option.some(Outcome.Passed({ version: 3, answer: sales })),
    )
    expect(
      judge(
        caseOf('t', 'area', Target.Label({ label: 'soporte' })),
        versioned,
        Option.some(sales),
      ).maybeOutcome,
    ).toEqual(Option.some(Outcome.Failed({ version: 3, answer: sales })))
    expect(judge(testCase, versioned, Option.none()).maybeOutcome).toEqual(
      Option.some(Outcome.Unanswered({ version: 3 })),
    )
    expect(markErrored(testCase, versioned, 'down').maybeOutcome).toEqual(
      Option.some(Outcome.Errored({ version: 3, reason: 'down' })),
    )
  })
})

describe('currentOutcome', () => {
  test('is the outcome while the classifier is at the version it was scored under', () => {
    const scored = judge(
      caseOf('t', 'area', Target.Label({ label: 'ventas' })),
      area,
      Option.some(sales),
    )

    expect(currentOutcome(scored, area)).toEqual(
      Option.some(Outcome.Passed({ version: area.version, answer: sales })),
    )
    expect(currentOutcome(scored, { ...area, version: 2 })).toEqual(
      Option.none(),
    )
  })
})

describe('passRate', () => {
  const cases = [
    judge(
      caseOf('a', 'area', Target.Label({ label: 'ventas' })),
      area,
      Option.some(sales),
    ),
    judge(
      caseOf('b', 'area', Target.Label({ label: 'soporte' })),
      area,
      Option.some(sales),
    ),
    caseOf('c', 'area', Target.Label({ label: 'ventas' })),
    caseOf('d', 'urgent', Target.Label({ label: 'yes' })),
  ]

  test('counts the classifier`s own cases, the ones run at its version and the ones that passed', () => {
    expect(passRate(cases, area)).toEqual({ passed: 1, ran: 2, total: 3 })
    expect(passRate(cases, urgent)).toEqual({ passed: 0, ran: 0, total: 1 })
    expect(passRate(cases, { ...area, version: 2 })).toEqual({
      passed: 0,
      ran: 0,
      total: 3,
    })
    expect(testsOf(cases, 'urgent').map(({ id }) => id)).toEqual(['d'])
  })

  test('reads as a rate once run, as a count before, and as nothing without cases', () => {
    expect(describePassRate({ passed: 14, ran: 16, total: 16 })).toEqual(
      Option.some('14 of 16 pass'),
    )
    expect(describePassRate({ passed: 0, ran: 0, total: 1 })).toEqual(
      Option.some('1 test, not run'),
    )
    expect(describePassRate({ passed: 0, ran: 0, total: 3 })).toEqual(
      Option.some('3 tests, not run'),
    )
    expect(describePassRate({ passed: 0, ran: 0, total: 0 })).toEqual(
      Option.none(),
    )
  })
})

describe('byCreation', () => {
  test('orders oldest first, then by id', () => {
    const sorted = Array.sort(
      [
        caseOf('b', 'area', Target.Label({ label: 'ventas' }), 200),
        caseOf('c', 'area', Target.Label({ label: 'ventas' }), 100),
        caseOf('a', 'area', Target.Label({ label: 'ventas' }), 100),
      ],
      byCreation,
    )

    expect(sorted.map(({ id }) => id)).toEqual(['a', 'c', 'b'])
  })
})

describe('summarize', () => {
  const sales = Answer.Choice({
    label: 'ventas',
    probabilities: { contabilidad: 0.1, soporte: 0.2, ventas: 0.7 },
    confidence: 0.4,
  })
  const yes = Answer.YesNo({ probability: 0.9 })

  const cases = [
    judge(
      caseOf('a', 'area', Target.Label({ label: 'ventas' })),
      area,
      Option.some(sales),
    ),
    judge(
      caseOf('b', 'area', Target.Label({ label: 'soporte' })),
      area,
      Option.some(sales),
    ),
    caseOf('c', 'area', Target.Label({ label: 'ventas' })),
    judge(
      caseOf('d', 'urgent', Target.Label({ label: 'yes' })),
      urgent,
      Option.some(yes),
    ),
    caseOf('orphan', 'gone', Target.Label({ label: 'yes' })),
  ]

  test('counts the cases of every classifier it is given, each under its own version', () => {
    expect(summarize(cases, [area, urgent])).toEqual({
      passed: 2,
      ran: 3,
      total: 4,
    })
  })

  test('leaves out a case whose classifier is not in the list', () => {
    expect(summarize(cases, [area])).toEqual({ passed: 1, ran: 2, total: 3 })
    expect(summarize(cases, [])).toEqual({ passed: 0, ran: 0, total: 0 })
  })

  test('reads a case as not run once its classifier changed', () => {
    expect(summarize(cases, [{ ...area, version: 2 }, urgent])).toEqual({
      passed: 1,
      ran: 1,
      total: 4,
    })
  })

  test('agrees with passRate for one classifier', () => {
    expect(summarize(cases, [area])).toEqual(passRate(cases, area))
  })
})

describe('describeSummary', () => {
  test('says how many pass and how many have not run', () => {
    expect(describeSummary({ passed: 12, ran: 12, total: 15 })).toBe(
      '12 of 15 pass · 3 not run',
    )
    expect(describeSummary({ passed: 10, ran: 14, total: 15 })).toBe(
      '10 of 15 pass · 1 not run',
    )
  })

  test('is only the rate once every case has run', () => {
    expect(describeSummary({ passed: 14, ran: 16, total: 16 })).toBe(
      '14 of 16 pass',
    )
    expect(describeSummary({ passed: 0, ran: 1, total: 1 })).toBe('0 of 1 pass')
  })

  test('says the cases have not run before any run', () => {
    expect(describeSummary({ passed: 0, ran: 0, total: 1 })).toBe(
      '1 test · not run yet',
    )
    expect(describeSummary({ passed: 0, ran: 0, total: 15 })).toBe(
      '15 tests · not run yet',
    )
  })

  test('says there are no tests without a case', () => {
    expect(describeSummary({ passed: 0, ran: 0, total: 0 })).toBe('No tests')
  })
})
