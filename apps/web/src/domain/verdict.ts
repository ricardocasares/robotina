import { Array, Option, Predicate, Record, Result, Schema, pipe } from 'effect'
import type { Decision } from 'effect/ai'
import { defineTaggedUnion } from 'foldkit/schema'

import { ChatJid } from './chatJid'
import { type Classifier, ClassifierId, Kind } from './classifier'

/**
 * What a decision model answered for one message and one classifier: the
 * whole distribution, so a chip or a test can read any option's probability,
 * plus which classifier version and model produced it.
 */

export const Probabilities = Schema.Record(Schema.String, Schema.Number)
export type Probabilities = typeof Probabilities.Type

export const Answer = defineTaggedUnion({
  Choice: {
    label: Schema.String,
    probabilities: Probabilities,
    confidence: Schema.Number,
  },
  /** `rating` is the expected level (may fall between levels); `label` the most likely one. */
  Score: {
    rating: Schema.Number,
    label: Schema.String,
    probabilities: Probabilities,
    confidence: Schema.Number,
  },
  /** p(yes). */
  YesNo: { probability: Schema.Number },
})
export type Answer = typeof Answer.Type

export const Verdict = Schema.Struct({
  chatJid: ChatJid,
  /** `ChatMessage.idOf` the message's key. */
  messageId: Schema.String,
  /** The message's, seconds. */
  timestamp: Schema.Int,
  classifierId: ClassifierId,
  version: Schema.Int,
  modelId: Schema.String,
  answer: Answer,
  /** Seconds. */
  decidedAt: Schema.Int,
})
export type Verdict = typeof Verdict.Type

const YES = 'yes'
const NO = 'no'

/** The chip's text: the option, the level, or yes / no. */
export const labelOf = (answer: Answer): string =>
  Answer.match(answer, {
    Choice: ({ label }) => label,
    Score: ({ label }) => label,
    YesNo: ({ probability }) => (probability >= 0.5 ? YES : NO),
  })

/** The chip's figure: the probability of the answer shown. */
export const strengthOf = (answer: Answer): number =>
  Answer.match(answer, {
    Choice: ({ label, probabilities }) => probabilityOf(probabilities, label),
    Score: ({ label, probabilities }) => probabilityOf(probabilities, label),
    YesNo: ({ probability }) =>
      probability >= 0.5 ? probability : 1 - probability,
  })

const probabilityOf = (probabilities: Probabilities, label: string): number =>
  Option.getOrElse(Record.get(probabilities, label), () => 0)

const mostLikelyFrom = (label: string, probabilities: Probabilities): string =>
  Array.reduce(
    Record.toEntries(probabilities),
    label,
    (mostLikely, [candidate, probability]) =>
      probability > probabilityOf(probabilities, mostLikely)
        ? candidate
        : mostLikely,
  )

/** The answer with the highest probability. A provider may pick a choice's `label` by other means, so the probabilities decide and `label` keeps a tie. */
export const topLabelOf = (answer: Answer): string =>
  Answer.match(answer, {
    Choice: ({ label, probabilities }) => mostLikelyFrom(label, probabilities),
    Score: ({ label, probabilities }) => mostLikelyFrom(label, probabilities),
    YesNo: () => labelOf(answer),
  })

export const isStale = (verdict: Verdict, classifier: Classifier): boolean =>
  verdict.version < classifier.version

/** One row of a distribution: an option, a level, or `yes` / `no`, with its probability. */
export type Bar = Readonly<{ label: string; probability: number }>

/**
 * The whole distribution in the kind's own order (the options as listed,
 * the levels lowest first, then `yes` and `no`), so a chart reads the way
 * the classifier was written. A label the kind does not list is appended.
 */
export const distribution = (answer: Answer, kind: Kind): ReadonlyArray<Bar> =>
  Answer.match<ReadonlyArray<Bar>>(answer, {
    Choice: ({ probabilities }) => orderedBars(probabilities, labelsOf(kind)),
    Score: ({ probabilities }) => orderedBars(probabilities, labelsOf(kind)),
    YesNo: ({ probability }) => [
      { label: YES, probability },
      { label: NO, probability: 1 - probability },
    ],
  })

const labelsOf = (kind: Kind): ReadonlyArray<string> =>
  Kind.match<ReadonlyArray<string>>(kind, {
    Choice: ({ options }) => Array.map(options, option => option.label),
    Score: ({ levels }) => Array.map(levels, level => level.label),
    YesNo: () => [YES, NO],
  })

const orderedBars = (
  probabilities: Probabilities,
  labels: ReadonlyArray<string>,
): ReadonlyArray<Bar> =>
  Array.appendAll(
    Array.map(labels, label => ({
      label,
      probability: probabilityOf(probabilities, label),
    })),
    pipe(
      Record.toEntries(probabilities),
      Array.filter(([label]) => !Array.contains(labels, label)),
      Array.map(([label, probability]) => ({ label, probability })),
    ),
  )

/** The confidence a choice or a scale reports; a yes/no has none beyond its probability. */
export const maybeConfidence = (answer: Answer): Option.Option<number> =>
  Answer.match<Option.Option<number>>(answer, {
    Choice: ({ confidence }) => Option.some(confidence),
    Score: ({ confidence }) => Option.some(confidence),
    YesNo: () => Option.none(),
  })

/** The expected level a scale reports, between 0 and the number of levels minus one. */
export const maybeRating = (answer: Answer): Option.Option<number> =>
  Answer.matchOrElse<Option.Option<number>>(
    answer,
    { Score: ({ rating }) => Option.some(rating) },
    () => Option.none(),
  )

const confidenceOf = (answer: unknown): number =>
  Predicate.hasProperty(answer, 'confidence') &&
  Predicate.isNumber(answer.confidence)
    ? answer.confidence
    : 0

const isProbabilities = (value: unknown): value is Probabilities =>
  Predicate.isObject(value) && Object.values(value).every(Predicate.isNumber)

/**
 * The answer of a settled decision as the classifier's kind expects it, or
 * `None` when the decision went unanswered or the provider answered
 * another kind than the classifier asked.
 */
export const fromOutcome = (
  kind: Kind,
  outcome: Result.Result<unknown, Decision.Unanswered>,
): Option.Option<Answer> =>
  Result.match(outcome, {
    onFailure: () => Option.none(),
    onSuccess: answer => fromAnswer(kind, answer),
  })

const fromAnswer = (kind: Kind, answer: unknown): Option.Option<Answer> =>
  Kind.match<Option.Option<Answer>>(kind, {
    Choice: () =>
      Predicate.hasProperty(answer, 'label') &&
      Predicate.isString(answer.label) &&
      Predicate.hasProperty(answer, 'probabilities') &&
      isProbabilities(answer.probabilities) &&
      !Predicate.hasProperty(answer, 'rating')
        ? Option.some(
            Answer.Choice({
              label: answer.label,
              probabilities: answer.probabilities,
              confidence: confidenceOf(answer),
            }),
          )
        : Option.none(),
    Score: () =>
      Predicate.hasProperty(answer, 'rating') &&
      Predicate.isNumber(answer.rating) &&
      Predicate.hasProperty(answer, 'label') &&
      Predicate.isString(answer.label) &&
      Predicate.hasProperty(answer, 'probabilities') &&
      isProbabilities(answer.probabilities)
        ? Option.some(
            Answer.Score({
              rating: answer.rating,
              label: answer.label,
              probabilities: answer.probabilities,
              confidence: confidenceOf(answer),
            }),
          )
        : Option.none(),
    YesNo: () =>
      Predicate.hasProperty(answer, 'probability') &&
      Predicate.isNumber(answer.probability)
        ? Option.some(Answer.YesNo({ probability: answer.probability }))
        : Option.none(),
  })
