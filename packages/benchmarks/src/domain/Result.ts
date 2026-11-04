import { Schema } from 'effect'

import { Model } from './Model'
import { DecisionSuite, LanguageSuite } from './Suite'

/**
 * What a run stores in `results/result.json`: the raw measurements and a copy
 * of what was asked, and nothing derived. Scoring happens when the report is
 * read (`src/report`), so a new metric or a fixed formula never costs a run on
 * the GPU, and the file is enough to read a result on its own.
 *
 * @module
 */

export const SCHEMA_VERSION = 1

/** Where the model ran. */
export const Device = Schema.Struct({
  adapter: Schema.Struct({
    vendor: Schema.String,
    architecture: Schema.String,
    description: Schema.String,
  }),
  shaderF16: Schema.Boolean,
  onnxRuntime: Schema.String,
  transformers: Schema.String,
})
export type Device = typeof Device.Type

export const Environment = Schema.Struct({
  device: Device,
  browser: Schema.String,
  platform: Schema.String,
  cpu: Schema.String,
  commit: Schema.String,
  startedAt: Schema.String,
  wallSeconds: Schema.Finite,
})
export type Environment = typeof Environment.Type

/** One load in a fresh worker, and the first answer it gave. */
export const ColdRun = Schema.Struct({
  loadMillis: Schema.Finite,
  /** The first pass or the first generated text after the load, with its shader compiles. */
  firstMillis: Schema.Finite,
})
export type ColdRun = typeof ColdRun.Type

// DECISION

export const DecisionPass = Schema.Struct({
  sample: Schema.String,
  millis: Schema.Finite,
  inputTokens: Schema.Int,
  stateTokens: Schema.Int,
  stateTruncated: Schema.Boolean,
  /** Per question id, the probability of each option. */
  probabilities: Schema.Record(Schema.String, Schema.Array(Schema.Finite)),
})
export type DecisionPass = typeof DecisionPass.Type

export const StatePoint = Schema.Struct({
  lines: Schema.Int,
  stateTokens: Schema.Int,
  inputTokens: Schema.Int,
  stateTruncated: Schema.Boolean,
  millis: Schema.Array(Schema.Finite),
})
export type StatePoint = typeof StatePoint.Type

export const QuestionPoint = Schema.Struct({
  questions: Schema.Int,
  inputTokens: Schema.Int,
  millis: Schema.Array(Schema.Finite),
})
export type QuestionPoint = typeof QuestionPoint.Type

export const DecisionSuiteRun = Schema.Struct({
  suite: DecisionSuite,
  /** Every sample once per round; two rounds tell whether the model is deterministic. */
  rounds: Schema.Array(Schema.Array(DecisionPass)),
  stateSweep: Schema.Array(StatePoint),
  questionSweep: Schema.Array(QuestionPoint),
})
export type DecisionSuiteRun = typeof DecisionSuiteRun.Type

export const ReferenceRun = Schema.Struct({
  name: Schema.String,
  /** From the original checkpoint. */
  expected: Schema.Array(Schema.Finite),
  /** From this export, on WebGPU. */
  actual: Schema.Array(Schema.Finite),
})
export type ReferenceRun = typeof ReferenceRun.Type

export const DecisionMeasurements = Schema.Struct({
  kind: Schema.tag('decision'),
  downloadBytes: Schema.Int,
  cold: Schema.Array(ColdRun),
  suites: Schema.Array(DecisionSuiteRun),
  reference: Schema.Array(ReferenceRun),
})
export type DecisionMeasurements = typeof DecisionMeasurements.Type

// LANGUAGE

export const Generation = Schema.Struct({
  inputTokens: Schema.Int,
  outputTokens: Schema.Int,
  /** Until the first text came back. */
  firstTextMillis: Schema.Finite,
  totalMillis: Schema.Finite,
  reason: Schema.String,
  text: Schema.String,
})
export type Generation = typeof Generation.Type

export const SpeedPoint = Schema.Struct({
  contextRepeats: Schema.Int,
  generations: Schema.Array(Generation),
})
export type SpeedPoint = typeof SpeedPoint.Type

export const TaskRun = Schema.Struct({
  task: Schema.String,
  generation: Generation,
})
export type TaskRun = typeof TaskRun.Type

export const LanguageSuiteRun = Schema.Struct({
  suite: LanguageSuite,
  speed: Schema.Array(SpeedPoint),
  tasks: Schema.Array(TaskRun),
})
export type LanguageSuiteRun = typeof LanguageSuiteRun.Type

export const LanguageMeasurements = Schema.Struct({
  kind: Schema.tag('language'),
  downloadBytes: Schema.Int,
  cold: Schema.Array(ColdRun),
  suites: Schema.Array(LanguageSuiteRun),
})
export type LanguageMeasurements = typeof LanguageMeasurements.Type

export const Measurements = Schema.Union([
  DecisionMeasurements,
  LanguageMeasurements,
])
export type Measurements = typeof Measurements.Type

// RESULT

export const Result = Schema.Struct({
  schemaVersion: Schema.Literal(SCHEMA_VERSION),
  /** The Turbo task hash this run answered; `null` when run outside Turbo. */
  turboHash: Schema.NullOr(Schema.String),
  model: Model,
  environment: Environment,
  measurements: Measurements,
})
export type Result = typeof Result.Type
