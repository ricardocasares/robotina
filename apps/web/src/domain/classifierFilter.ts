import { Array, Option, Record, Schema, pipe } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { type Classifier, ClassifierId, Kind } from './classifier'
import { Answer, type Probabilities, type Verdict } from './verdict'

/**
 * What the chat list asks of a chat's latest verdict: one classifier, an
 * answer to look for (an option, a level or anything above it, yes or no)
 * and the least probability that counts. The same filter picks the
 * messages `Next match` steps through in the open thread.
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
  target: Target,
  /** 0 to 1. */
  minProbability: Schema.Number,
})
export type ClassifierFilter = typeof ClassifierFilter.Type

export const DEFAULT_MIN_PROBABILITY = 0.6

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

/** A stable string for a target, so a `<select>` can carry it as its value. */
/** The answer a target names: the label, or for a scale's `AtLeast` the level it starts at. */
export const targetAnswer = (target: Target): string =>
  Target.match(target, {
    Label: ({ label }) => label,
    AtLeast: ({ level }) => level,
  })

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

/** The classifier's first target at the default minimum. */
export const fresh = (classifier: Classifier): ClassifierFilter => ({
  classifierId: classifier.id,
  target: Option.getOrElse(Array.head(targetsOf(classifier)), () =>
    Target.Label({ label: '' }),
  ),
  minProbability: DEFAULT_MIN_PROBABILITY,
})

export const withTarget = (
  filter: ClassifierFilter,
  target: Target,
): ClassifierFilter => modifyFields(filter, { target: () => target })

export const withMinProbability = (
  filter: ClassifierFilter,
  minProbability: number,
): ClassifierFilter =>
  modifyFields(filter, { minProbability: () => minProbability })

const probabilityOf = (probabilities: Probabilities, label: string): number =>
  Option.getOrElse(Record.get(probabilities, label), () => 0)

const labelProbability = (answer: Answer, label: string): number =>
  Answer.match<number>(answer, {
    Choice: ({ probabilities }) => probabilityOf(probabilities, label),
    Score: ({ probabilities }) => probabilityOf(probabilities, label),
    YesNo: ({ probability }) => {
      if (label === YES) {
        return probability
      }

      if (label === NO) {
        return 1 - probability
      }

      return 0
    },
  })

/** The probability mass of `level` and every level above it, for a scale; 0 for any other kind or an unknown level. */
const massFrom = (answer: Answer, kind: Kind, level: string): number =>
  Kind.matchOrElse<number>(
    kind,
    {
      Score: ({ levels }) =>
        pipe(
          Array.findFirstIndex(levels, each => each.label === level),
          Option.match({
            onNone: () => 0,
            onSome: index =>
              pipe(
                Array.drop(levels, index),
                Array.map(each => labelProbability(answer, each.label)),
                Array.reduce(0, (sum, probability) => sum + probability),
              ),
          }),
        ),
    },
    () => 0,
  )

/** Whether a verdict of the filter's classifier answers what the filter looks for, at least as surely as it asks. */
export const matches = (
  filter: ClassifierFilter,
  verdict: Verdict,
  kind: Kind,
): boolean =>
  verdict.classifierId === filter.classifierId &&
  Target.match(filter.target, {
    Label: ({ label }) =>
      labelProbability(verdict.answer, label) >= filter.minProbability,
    AtLeast: ({ level }) =>
      massFrom(verdict.answer, kind, level) >= filter.minProbability,
  })

export const targetLabel = (target: Target): string =>
  Target.match(target, {
    Label: ({ label }) => label,
    AtLeast: ({ level }) => `${level}${OR_ABOVE}`,
  })

const percent = (probability: number): string =>
  `${Math.round(probability * 100)}%`

/** The filter in words, for its chip: `Área: ventas ≥ 60%`. */
export const describe = (
  filter: ClassifierFilter,
  classifier: Classifier,
): string =>
  `${classifier.name}: ${targetLabel(filter.target)} ≥ ${percent(filter.minProbability)}`
