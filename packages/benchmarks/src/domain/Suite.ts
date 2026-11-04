import { Schema } from 'effect'

import { Protocol } from '@robotina/ai-transformers'

/**
 * The suites under `suites/<kind>/*.json`: what a model is asked and what a
 * right answer is. Every model of a kind runs every suite of that kind, and a
 * suite is an input of the kind's Turbo task, so editing one re-runs that
 * kind's models and no others.
 *
 * @module
 */

// DECISION

export const ClassifyQuestion = Schema.Struct({
  kind: Schema.tag('classify'),
  instructions: Schema.String,
  /** Label to description, in the order the model reads them. */
  criteria: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
})

export const RateQuestion = Schema.Struct({
  kind: Schema.tag('rate'),
  instructions: Schema.String,
  /** The levels, lowest first. */
  criteria: Schema.Array(
    Schema.Struct({ label: Schema.String, description: Schema.String }),
  ),
})

export const ProbabilityQuestion = Schema.Struct({
  kind: Schema.tag('probability'),
  instructions: Schema.String,
  criteria: Schema.optionalKey(
    Schema.Struct({ true: Schema.String, false: Schema.String }),
  ),
})

export const Question = Schema.Union([
  ClassifyQuestion,
  RateQuestion,
  ProbabilityQuestion,
])
export type Question = typeof Question.Type

export const DecisionSample = Schema.Struct({
  id: Schema.String,
  /** The JSON state, rendered the way the app renders it. */
  state: Schema.Json,
  /** The right option per question; a question left out does not apply to this sample. */
  labels: Schema.Record(Schema.String, Schema.String),
})
export type DecisionSample = typeof DecisionSample.Type

export const DecisionSweeps = Schema.Struct({
  /** Earlier lines the state carries, to time a pass against state length. */
  stateLines: Schema.Array(Schema.Int),
  /** Questions per request, to time a pass against the questions asked. */
  questionCounts: Schema.Array(Schema.Int),
  /** Timed passes per point, after one that is thrown away. */
  iterations: Schema.Int,
})

export const DecisionSuite = Schema.Struct({
  id: Schema.String,
  description: Schema.String,
  sweeps: DecisionSweeps,
  questions: Schema.Record(Schema.String, Question),
  samples: Schema.Array(DecisionSample),
})
export type DecisionSuite = typeof DecisionSuite.Type

/** A question's options in the order their probabilities come back. */
export const optionLabels = (question: Question): ReadonlyArray<string> => {
  switch (question.kind) {
    case 'classify':
      return Object.keys(question.criteria)
    case 'rate':
      return question.criteria.map(level => level.label)
    case 'probability':
      return ['no', 'yes']
  }
}

// LANGUAGE

export const Message = Schema.Struct({
  role: Schema.Literals(['system', 'user', 'assistant']),
  content: Schema.String,
})
export type Message = typeof Message.Type

export const ContainsCheck = Schema.Struct({
  kind: Schema.tag('contains'),
  /** Passes when the answer holds any of these, ignoring case. */
  anyOf: Schema.Array(Schema.String),
  /** Fails when it holds any of these: the prompt's own words, so echoing it does not pass. */
  noneOf: Schema.optionalKey(Schema.Array(Schema.String)),
})

export const JsonCheck = Schema.Struct({
  kind: Schema.tag('json'),
  /** Passes when the answer holds a JSON object with these keys. */
  keys: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Passes when the answer's JSON object has these values. */
  equals: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
})

export const ToolCheck = Schema.Struct({
  kind: Schema.tag('tool'),
  /** Passes when the answer calls this tool. */
  name: Schema.String,
})

export const Check = Schema.Union([ContainsCheck, JsonCheck, ToolCheck])
export type Check = typeof Check.Type

export const LanguageTask = Schema.Struct({
  id: Schema.String,
  messages: Schema.Array(Message),
  maxNewTokens: Schema.Int,
  responseFormat: Schema.optionalKey(Protocol.ResponseFormat),
  tools: Schema.optionalKey(Schema.Array(Protocol.ToolDefinition)),
  check: Check,
})
export type LanguageTask = typeof LanguageTask.Type

export const LanguageSpeed = Schema.Struct({
  system: Schema.String,
  /** One exchange, repeated to grow the prompt. */
  context: Schema.String,
  question: Schema.String,
  /** How many times the context repeats, per point. */
  contextRepeats: Schema.Array(Schema.Int),
  maxNewTokens: Schema.Int,
  /** Timed generations per point, after one that is thrown away. */
  iterations: Schema.Int,
})
export type LanguageSpeed = typeof LanguageSpeed.Type

export const LanguageSuite = Schema.Struct({
  id: Schema.String,
  description: Schema.String,
  speed: LanguageSpeed,
  tasks: Schema.Array(LanguageTask),
})
export type LanguageSuite = typeof LanguageSuite.Type

// REFERENCE

/**
 * A case whose probabilities come from the model's original checkpoint, for a
 * model that has a `reference.json` next to its `model.json`: how far the
 * browser export lands from it says whether the export and its runtime are
 * right, independently of how well the model does on a suite.
 */
export const ReferenceCase = Schema.Struct({
  name: Schema.String,
  state: Schema.String,
  instructions: Schema.String,
  options: Schema.Array(Schema.String),
  probabilities: Schema.Array(Schema.Finite),
})
export type ReferenceCase = typeof ReferenceCase.Type

export const ReferenceFile = Schema.Struct({
  source: Schema.String,
  cases: Schema.Array(ReferenceCase),
})
export type ReferenceFile = typeof ReferenceFile.Type
