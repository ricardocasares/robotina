import { Array, Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

import { type Classifier, ClassifierId, Kind, findById } from './classifier'
import { type Verdict, strengthOf, topLabelOf } from './verdict'

/**
 * What the chat list asks of a message's verdict: a classifier, the answer it
 * should give the highest probability (an option, a level, yes or no; any of
 * them when none is named) and how sure it should be of its answer, read as
 * the figure the verdict shows (`Verdict.strengthOf`). The list holds at most
 * one filter per classifier, and a message has to match all of them. The same
 * filters pick the messages `Next match` steps through in the open thread.
 *
 * `Target` names an answer from outside the list: a test's expected answer
 * (a level or anything above it counts there) and the key an address carries.
 */

export const Target = defineTaggedUnion({
  /** A choice's option, a scale's one level, or `yes` / `no`. */
  Label: { label: Schema.String },
  /** A scale's level or any level above it. */
  AtLeast: { level: Schema.String },
})
export type Target = typeof Target.Type

export const ClassifierFilter = Schema.Struct({
  classifierId: ClassifierId,
  /** The option, the level, or `yes` / `no`; `None` takes any answer. */
  maybeAnswer: Schema.Option(Schema.String),
  /** From 0 to 1; 0 takes any verdict. */
  minConfidence: Schema.Number,
})
export type ClassifierFilter = typeof ClassifierFilter.Type

/** A filter that looks for the answer however sure the classifier is of it. */
export const ofAnswer = (
  classifierId: ClassifierId,
  answer: string,
): ClassifierFilter => ({
  classifierId,
  maybeAnswer: Option.some(answer),
  minConfidence: 0,
})

const YES = 'yes'

const NO = 'no'

const OR_ABOVE = ' or above'

/** The targets a classifier offers, in its own order: every option; every level or above, the highest on its own; yes, then no. */
export const targetsOf = (classifier: Classifier): ReadonlyArray<Target> =>
  Kind.match<ReadonlyArray<Target>>(classifier.kind, {
    Choice: ({ options }) =>
      Array.map(options, option => Target.Label({ label: option.label })),
    Score: ({ levels }) =>
      Array.map(levels, (level, index) =>
        index === levels.length - 1
          ? Target.Label({ label: level.label })
          : Target.AtLeast({ level: level.label }),
      ),
    YesNo: () => [Target.Label({ label: YES }), Target.Label({ label: NO })],
  })

/** The answer a target names: the label, or for a scale's `AtLeast` the level it starts at. */
export const targetAnswer = (target: Target): string =>
  Target.match(target, {
    Label: ({ label }) => label,
    AtLeast: ({ level }) => level,
  })

/** A stable string for a target, so a `<select>` or an address can carry it. */
export const targetKey = (target: Target): string =>
  Target.match(target, {
    Label: ({ label }) => `label:${label}`,
    AtLeast: ({ level }) => `atLeast:${level}`,
  })

export const findTarget = (
  classifier: Classifier,
  key: string,
): Option.Option<Target> =>
  Array.findFirst(targetsOf(classifier), target => targetKey(target) === key)

export const targetLabel = (target: Target): string =>
  Target.match(target, {
    Label: ({ label }) => label,
    AtLeast: ({ level }) => `${level}${OR_ABOVE}`,
  })

/** The answers a classifier can give, in its own order. */
export const answersOf = (classifier: Classifier): ReadonlyArray<string> =>
  Array.map(targetsOf(classifier), targetAnswer)

/** What the filters ask of a classifier. */
export const maybeFilterOf = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
): Option.Option<ClassifierFilter> =>
  Array.findFirst(filters, filter => filter.classifierId === classifierId)

/** The answer the filters look for from a classifier. */
export const maybeAnswerOf = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
): Option.Option<string> =>
  Option.flatMap(
    maybeFilterOf(filters, classifierId),
    filter => filter.maybeAnswer,
  )

/** How sure the filters want a classifier to be; 0 when they ask nothing of it. */
export const minConfidenceOf = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
): number =>
  Option.match(maybeFilterOf(filters, classifierId), {
    onNone: () => 0,
    onSome: filter => filter.minConfidence,
  })

/** The filters without the classifier's. */
export const without = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
): ReadonlyArray<ClassifierFilter> =>
  Array.filter(filters, filter => filter.classifierId !== classifierId)

/** The filters with `filter` in place of what they asked of its classifier; one that asks nothing is left out. */
const withFilter = (
  filters: ReadonlyArray<ClassifierFilter>,
  filter: ClassifierFilter,
): ReadonlyArray<ClassifierFilter> =>
  Option.isNone(filter.maybeAnswer) && filter.minConfidence === 0
    ? without(filters, filter.classifierId)
    : Array.append(without(filters, filter.classifierId), filter)

/** The filters looking for `answer` from the classifier, in place of the answer they looked for before. */
export const withAnswer = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
  answer: string,
): ReadonlyArray<ClassifierFilter> =>
  withFilter(filters, {
    classifierId,
    maybeAnswer: Option.some(answer),
    minConfidence: minConfidenceOf(filters, classifierId),
  })

/** The filters taking any answer from the classifier. */
export const withoutAnswer = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
): ReadonlyArray<ClassifierFilter> =>
  withFilter(filters, {
    classifierId,
    maybeAnswer: Option.none(),
    minConfidence: minConfidenceOf(filters, classifierId),
  })

/** The filters wanting the classifier at least this sure. */
export const withMinConfidence = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
  minConfidence: number,
): ReadonlyArray<ClassifierFilter> =>
  withFilter(filters, {
    classifierId,
    maybeAnswer: maybeAnswerOf(filters, classifierId),
    minConfidence,
  })

/** The filters a yes/no's button moves on a step: off, yes, no, off again. */
export const withNextYesNo = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
): ReadonlyArray<ClassifierFilter> => {
  const maybeAnswer = maybeAnswerOf(filters, classifierId)

  if (Option.contains(maybeAnswer, YES)) {
    return withAnswer(filters, classifierId, NO)
  } else if (Option.contains(maybeAnswer, NO)) {
    return without(filters, classifierId)
  } else {
    return withAnswer(filters, classifierId, YES)
  }
}

/** The filters that still mean something: their classifier is among `classifiers` and can still give the answer they name. */
export const applicableOf = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifiers: ReadonlyArray<Classifier>,
): ReadonlyArray<ClassifierFilter> =>
  Array.filter(filters, filter =>
    Option.exists(findById(classifiers, filter.classifierId), classifier =>
      Option.match(filter.maybeAnswer, {
        onNone: () => true,
        onSome: answer => Array.contains(answersOf(classifier), answer),
      }),
    ),
  )

/** Whether a verdict of the filter's classifier gives the filter's answer the highest probability, as sure as the filter wants. */
export const matches = (filter: ClassifierFilter, verdict: Verdict): boolean =>
  verdict.classifierId === filter.classifierId &&
  strengthOf(verdict.answer) >= filter.minConfidence &&
  Option.match(filter.maybeAnswer, {
    onNone: () => true,
    onSome: answer => topLabelOf(verdict.answer) === answer,
  })
