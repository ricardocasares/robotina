import { Option, Predicate, Record, Result, Schema } from 'effect'
import type { Decision } from 'effect/ai'
import { defineTaggedUnion } from 'foldkit/schema'

import { ChatJid } from './chatJid'
import { type Classifier, ClassifierId, Kind } from './classifier'

/**
 * What a decision model answered for one message and one classifier: the
 * whole distribution, so a filter can ask for any option at any
 * probability, plus which classifier version and model produced it.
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

export const isStale = (verdict: Verdict, classifier: Classifier): boolean =>
  verdict.version < classifier.version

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
