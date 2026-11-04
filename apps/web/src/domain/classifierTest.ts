import { Array, Option, Order, Schema, String, pipe } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { type Classifier, ClassifierId, Kind, findById } from './classifier'
import { Target } from './classifierFilter'
import type { Sample } from './classifierSample'
import { Answer, labelOf } from './verdict'

/**
 * One example the person expects a classifier to answer a certain way: a
 * sample message with its earlier lines, the answer it should get, where
 * the example came from, and what the model said the last time the cases
 * were run. An outcome remembers the classifier version it was scored
 * under, so a case reads as not run again once the question changes.
 */

export const TestCaseId = Schema.String
export type TestCaseId = typeof TestCaseId.Type

/** Typed by hand, taken from a real chat, or written by a language model. */
export const Source = Schema.Literals(['Typed', 'FromChat', 'Generated'])
export type Source = typeof Source.Type

/** The answer the person expects: the same shape the chat filter looks for. */
export const Expected = Target
export type Expected = typeof Expected.Type

export const Outcome = defineTaggedUnion({
  Passed: { version: Schema.Int, answer: Answer },
  Failed: { version: Schema.Int, answer: Answer },
  /** The model read the case but could not score the question. */
  Unanswered: { version: Schema.Int },
  Errored: { version: Schema.Int, reason: Schema.String },
})
export type Outcome = typeof Outcome.Type

export const TestCase = Schema.Struct({
  id: TestCaseId,
  classifierId: ClassifierId,
  /** The sample message. */
  text: Schema.String,
  /** The earlier lines, one per line as `from: text`; empty when there are none. */
  context: Schema.String,
  expected: Expected,
  source: Source,
  /** From the last run; the version it carries says whether it still applies. */
  maybeOutcome: Schema.Option(Outcome),
  /** Seconds. */
  createdAt: Schema.Int,
})
export type TestCase = typeof TestCase.Type

export type Fields = Readonly<{
  id: TestCaseId
  classifierId: ClassifierId
  text: string
  context: string
  expected: Expected
  source: Source
  createdAt: number
}>

/** A case that has not run yet, its text trimmed. */
export const make = (fields: Fields): TestCase => ({
  id: fields.id,
  classifierId: fields.classifierId,
  text: fields.text.trim(),
  context: fields.context.trim(),
  expected: fields.expected,
  source: fields.source,
  maybeOutcome: Option.none(),
  createdAt: fields.createdAt,
})

export const hasText = (text: string): boolean => !String.isEmpty(text.trim())

/** The case as the try-it panel would read it, so a run scores what the panel shows. */
export const toSample = (test: TestCase): Sample => ({
  text: test.text,
  context: test.context,
})

/** Oldest first, then by id, so a table keeps its order across runs. */
export const byCreation: Order.Order<TestCase> = Order.combine(
  Order.mapInput(Order.Number, (test: TestCase) => test.createdAt),
  Order.mapInput(Order.String, (test: TestCase) => test.id),
)

export const testsOf = (
  tests: ReadonlyArray<TestCase>,
  classifierId: ClassifierId,
): ReadonlyArray<TestCase> =>
  Array.filter(tests, test => test.classifierId === classifierId)

const levelIndex = (kind: Kind, label: string): Option.Option<number> =>
  Kind.matchOrElse<Option.Option<number>>(
    kind,
    {
      Score: ({ levels }) =>
        Array.findFirstIndex(levels, level => level.label === label),
    },
    () => Option.none(),
  )

/** Whether an answer is what the case expects: the label itself, or for a scale that level or any above it. */
export const passes = (
  expected: Expected,
  answer: Answer,
  kind: Kind,
): boolean =>
  Target.match(expected, {
    Label: ({ label }) => labelOf(answer) === label,
    AtLeast: ({ level }) =>
      Option.match(
        Option.all([
          levelIndex(kind, level),
          levelIndex(kind, labelOf(answer)),
        ]),
        {
          onNone: () => false,
          onSome: ([wanted, got]) => got >= wanted,
        },
      ),
  })

/** The case with the outcome of a run under `classifier`: passed, failed, or unanswered when the model gave nothing. */
export const judge = (
  test: TestCase,
  classifier: Classifier,
  maybeAnswer: Option.Option<Answer>,
): TestCase =>
  modifyFields(test, {
    maybeOutcome: () =>
      Option.some(
        Option.match(maybeAnswer, {
          onNone: () => Outcome.Unanswered({ version: classifier.version }),
          onSome: answer =>
            passes(test.expected, answer, classifier.kind)
              ? Outcome.Passed({ version: classifier.version, answer })
              : Outcome.Failed({ version: classifier.version, answer }),
        }),
      ),
  })

/** The case with a run that could not score it, with the reason. */
export const markErrored = (
  test: TestCase,
  classifier: Classifier,
  reason: string,
): TestCase =>
  modifyFields(test, {
    maybeOutcome: () =>
      Option.some(Outcome.Errored({ version: classifier.version, reason })),
  })

const versionOf = (outcome: Outcome): number =>
  Outcome.match(outcome, {
    Passed: ({ version }) => version,
    Failed: ({ version }) => version,
    Unanswered: ({ version }) => version,
    Errored: ({ version }) => version,
  })

/** The outcome, when it was scored under the classifier as it is now; a changed question makes the case read as not run. */
export const currentOutcome = (
  test: TestCase,
  classifier: Classifier,
): Option.Option<Outcome> =>
  Option.filter(
    test.maybeOutcome,
    outcome => versionOf(outcome) === classifier.version,
  )

export const isPassed = (outcome: Outcome): boolean =>
  Outcome.matchOrElse<boolean>(outcome, { Passed: () => true }, () => false)

/** How a classifier's cases stand: how many passed, how many have run under its current version, and how many there are. */
export type PassRate = Readonly<{
  passed: number
  ran: number
  total: number
}>

export const passRate = (
  tests: ReadonlyArray<TestCase>,
  classifier: Classifier,
): PassRate => {
  const own = testsOf(tests, classifier.id)
  const outcomes = pipe(
    own,
    Array.map(test => currentOutcome(test, classifier)),
    Array.getSomes,
  )

  return {
    passed: Array.filter(outcomes, isPassed).length,
    ran: outcomes.length,
    total: own.length,
  }
}

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? '' : 's'}`

/** The rate in words for the list: `14 of 16 pass`, `3 tests, not run`; nothing without a case. */
export const describePassRate = (rate: PassRate): Option.Option<string> => {
  if (rate.total === 0) {
    return Option.none()
  }

  if (rate.ran === 0) {
    return Option.some(`${plural(rate.total, 'test')}, not run`)
  }

  return Option.some(`${rate.passed} of ${rate.ran} pass`)
}

/** How the cases of several classifiers stand together, each read under its own classifier's current version; a case whose classifier is not in the list is left out. */
export const summarize = (
  tests: ReadonlyArray<TestCase>,
  classifiers: ReadonlyArray<Classifier>,
): PassRate => {
  const known = pipe(
    tests,
    Array.map(test =>
      Option.map(findById(classifiers, test.classifierId), classifier =>
        currentOutcome(test, classifier),
      ),
    ),
    Array.getSomes,
  )
  const outcomes = Array.getSomes(known)

  return {
    passed: Array.filter(outcomes, isPassed).length,
    ran: outcomes.length,
    total: known.length,
  }
}

/** The summary of what a table shows, in words: `12 of 15 pass · 3 not run`, `15 tests · not run yet`, `No tests`. */
export const describeSummary = (rate: PassRate): string => {
  if (rate.total === 0) {
    return 'No tests'
  }

  if (rate.ran === 0) {
    return `${plural(rate.total, 'test')} · not run yet`
  }

  const passing = `${rate.passed} of ${rate.total} pass`
  const notRun = rate.total - rate.ran

  return notRun === 0 ? passing : `${passing} · ${notRun} not run`
}
