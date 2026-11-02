import type { Schema } from 'effect'
import type { Decision, DecisionModel } from 'effect/ai'

import type { DecisionQuestion } from './Protocol'

/**
 * How `effect/ai` decisions become the questions a decision model scores,
 * and how its distributions become answers again. The conventions are the
 * ones kev's TypeSafe-compatible server applies to TypeSafe requests, which
 * `DecisionModel` mirrors:
 *
 * - The state is JSON rendered as text (`render`): strings as they are,
 *   objects as `key: value` lines and arrays as `- item` lines. Instructions
 *   and descriptions, which may be structured too, are rendered the same way.
 * - A `Classify` option reads `label`, or `label: description` when its
 *   criterion has a description.
 * - A `Rate` option is the level's description, lowest first.
 * - A `Probability` question has the options `no` and `yes`, the ones the
 *   models were trained with, each followed by `: description` when the
 *   decision describes its outcomes.
 *
 * Answers carry the model's full distribution. `Classify` picks the most
 * likely label and `Rate` reports the expected level; both report the
 * confidence TypeSafe's reference adapter computes. `Probability` is the
 * probability of `yes`.
 *
 * Pure; `TransformersDecisionModel` uses it and programs may too.
 *
 * @module
 */

const scalar = (value: string | number | boolean): string =>
  // kev renders booleans the way Python prints them.
  typeof value === 'boolean' ? (value ? 'True' : 'False') : String(value)

const isContainer = (
  value: Schema.Json,
): value is Schema.JsonArray | Schema.JsonObject =>
  typeof value === 'object' && value !== null

/**
 * Text for a JSON value, as kev renders TypeSafe states: `null` is empty,
 * other scalars are written as they are (booleans as `True`/`False`), array
 * items become `- item` lines and object fields `key: value` lines, a nested
 * container going on the lines after its key, indented by two spaces.
 *
 * ```ts
 * render({ subject: 'Refund', tags: ['billing', 'urgent'] })
 * // subject: Refund
 * // tags:
 * //   - billing
 * //   - urgent
 * ```
 */
export const render = (value: Schema.Json, indent = 0): string => {
  if (!isContainer(value)) return value === null ? '' : scalar(value)
  const pad = '  '.repeat(indent)
  if (Array.isArray(value)) {
    return value
      .map(item => `${pad}- ${render(item, indent + 1).trimStart()}`)
      .join('\n')
  }
  return Object.entries(value)
    .map(([key, item]) =>
      isContainer(item)
        ? `${pad}${key}:\n${render(item, indent + 1)}`
        : `${pad}${key}: ${render(item)}`,
    )
    .join('\n')
}

/** `label`, or `label: description` when the description is not empty. */
export const optionText = (
  label: string,
  description: Decision.Description | null | undefined,
): string =>
  description === undefined || description === null || description === ''
    ? label
    : `${label}: ${render(description)}`

/**
 * The decisions that become questions: every kind but `Locate`, which
 * `DecisionModel` only hands to providers that opt in to it.
 */
export type ScoredDecision = Exclude<Decision.Any, Decision.Locate>

/** The question the model scores for one decision. */
export const toQuestion = (decision: ScoredDecision): DecisionQuestion => {
  switch (decision._tag) {
    case 'Classify':
      return {
        instructions: render(decision.instructions),
        options: Object.entries(decision.criteria).map(([label, description]) =>
          optionText(label, description),
        ),
      }
    case 'Rate':
      return {
        instructions: render(decision.instructions),
        options: decision.criteria.map(level => render(level.description)),
      }
    case 'Probability':
      return {
        instructions: render(decision.instructions),
        options: [
          optionText('no', decision.criteria?.false),
          optionText('yes', decision.criteria?.true),
        ],
      }
  }
}

/** The questions for a set of named decisions, in `Object.entries` order. */
export const toQuestions = (
  decisions: Readonly<Record<string, ScoredDecision>>,
): Array<DecisionQuestion> =>
  Object.values(decisions).map(decision => toQuestion(decision))

/** Index of the largest value, the first one on ties. */
const argmax = (values: ReadonlyArray<number>): number =>
  values.reduce(
    (best, value, index) =>
      value > (values[best] ?? -Infinity) ? index : best,
    0,
  )

const clampUnit = (value: number): number => Math.min(1, Math.max(0, value))

/**
 * TypeSafe's choice confidence, `(p_max - 1/K) / (1 - 1/K)`: 0 for a uniform
 * distribution over the K options, 1 for certainty, 1 for a single option.
 */
export const choiceConfidence = (
  probabilities: ReadonlyArray<number>,
): number => {
  const options = probabilities.length
  if (options <= 1) return 1
  const max = probabilities[argmax(probabilities)] ?? 0
  return clampUnit((max - 1 / options) / (1 - 1 / options))
}

/**
 * TypeSafe's score confidence, `max(0, 1 - E|level - mode| / D)` where the
 * mode is the first most likely level and D is the mean distance of a uniform
 * distribution's levels from its middle: 1 when all the mass is on one level,
 * 0 for a uniform distribution or anything as spread.
 */
export const scoreConfidence = (
  probabilities: ReadonlyArray<number>,
): number => {
  const levels = probabilities.length
  if (levels <= 1) return 1
  const mode = argmax(probabilities)
  const middle = (levels - 1) / 2
  const spread =
    probabilities.reduce((sum, _, level) => sum + Math.abs(level - middle), 0) /
    levels
  const distance = probabilities.reduce(
    (sum, probability, level) => sum + probability * Math.abs(level - mode),
    0,
  )
  return clampUnit(1 - distance / spread)
}

/** The probability-weighted level, kept inside `[0, levels - 1]` against rounding. */
export const expectedLevel = (probabilities: ReadonlyArray<number>): number =>
  Math.min(
    Math.max(0, probabilities.length - 1),
    Math.max(
      0,
      probabilities.reduce(
        (sum, probability, level) => sum + probability * level,
        0,
      ),
    ),
  )

/** Probabilities keyed by label; a missing one is `NaN`, which validation rejects. */
const byLabel = (
  labels: ReadonlyArray<string>,
  probabilities: ReadonlyArray<number>,
): Record<string, number> =>
  Object.fromEntries(
    labels.map((label, index) => [label, probabilities[index] ?? Number.NaN]),
  )

/**
 * The provider answer for one decision from the distribution over the
 * options `toQuestion` gave it. A distribution of the wrong length yields an
 * answer that `DecisionModel` rejects as invalid output.
 */
export const toAnswer = (
  decision: ScoredDecision,
  probabilities: ReadonlyArray<number>,
): DecisionModel.ProviderAnswer => {
  switch (decision._tag) {
    case 'Classify': {
      const labels = Object.keys(decision.criteria)
      return {
        _tag: 'Classify',
        label: labels[argmax(probabilities)] ?? '',
        probabilities: byLabel(labels, probabilities),
        confidence: choiceConfidence(probabilities),
      }
    }
    case 'Rate':
      return {
        _tag: 'Rate',
        rating: expectedLevel(probabilities),
        probabilities: byLabel(
          decision.criteria.map(level => level.label),
          probabilities,
        ),
        confidence: scoreConfidence(probabilities),
      }
    case 'Probability':
      return {
        _tag: 'Probability',
        probability: probabilities[1] ?? Number.NaN,
      }
  }
}

/**
 * Answers keyed like `decisions`, from distributions in the order of
 * `toQuestions(decisions)`.
 */
export const toAnswers = (
  decisions: Readonly<Record<string, ScoredDecision>>,
  probabilities: ReadonlyArray<ReadonlyArray<number>>,
): Record<string, DecisionModel.ProviderAnswer> =>
  Object.fromEntries(
    Object.entries(decisions).map(([key, decision], index) => [
      key,
      toAnswer(decision, probabilities[index] ?? []),
    ]),
  )
