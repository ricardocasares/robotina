import { Array, Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

import { type Classifier, ClassifierId, Kind, findById } from './classifier'
import { type Verdict, topLabelOf } from './verdict'

/**
 * What the chat list asks of a chat's latest verdict: a classifier and the
 * answer it should give the highest probability (an option, a level, yes or
 * no). The list holds at most one filter per classifier, and a chat has to
 * match all of them. The same filters pick the messages `Next match` steps
 * through in the open thread.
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
  /** The option, the level, or `yes` / `no`. */
  answer: Schema.String,
})
export type ClassifierFilter = typeof ClassifierFilter.Type

export const YES = 'yes'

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

/** The answer the filters look for from a classifier. */
export const maybeAnswerOf = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
): Option.Option<string> =>
  Option.map(
    Array.findFirst(filters, filter => filter.classifierId === classifierId),
    filter => filter.answer,
  )

/** The filters without the classifier's. */
export const without = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
): ReadonlyArray<ClassifierFilter> =>
  Array.filter(filters, filter => filter.classifierId !== classifierId)

/** The filters looking for `answer` from the classifier, in place of what they looked for before. */
export const withAnswer = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifierId: ClassifierId,
  answer: string,
): ReadonlyArray<ClassifierFilter> =>
  Array.append(without(filters, classifierId), { classifierId, answer })

/** The filters that still mean something: their classifier is among `classifiers` and can still give their answer. */
export const applicableOf = (
  filters: ReadonlyArray<ClassifierFilter>,
  classifiers: ReadonlyArray<Classifier>,
): ReadonlyArray<ClassifierFilter> =>
  Array.filter(filters, filter =>
    Option.exists(findById(classifiers, filter.classifierId), classifier =>
      Array.contains(answersOf(classifier), filter.answer),
    ),
  )

/** Whether a verdict of the filter's classifier gives the filter's answer the highest probability. */
export const matches = (filter: ClassifierFilter, verdict: Verdict): boolean =>
  verdict.classifierId === filter.classifierId &&
  topLabelOf(verdict.answer) === filter.answer
