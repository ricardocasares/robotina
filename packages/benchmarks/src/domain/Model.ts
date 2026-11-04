import { Schema } from 'effect'

import { Protocol } from '@robotina/ai-transformers'

/**
 * What a `benchmarks/<id>/model.json` declares: one model on WebGPU, pinned to
 * a commit of its repository so a result always says which weights it
 * measured. `runtime` says what runs it: `engine` is the app's own
 * `TransformersClient`, `kev-rows` is `src/measure/KevRows.ts`, for the
 * exports whose graph the engine cannot run yet.
 *
 * @module
 */

const identity = {
  id: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9.-]*$/)),
  name: Schema.String,
  /** Hugging Face repository id. */
  repo: Schema.String,
  /** The commit the files come from. */
  revision: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
}

const engineOptions = {
  dtype: Schema.optionalKey(Protocol.Dtype),
  subfolder: Schema.optionalKey(Schema.String),
  modelFileName: Schema.optionalKey(Schema.String),
}

export const DecisionEngineModel = Schema.Struct({
  ...identity,
  ...engineOptions,
  kind: Schema.tag('decision'),
  runtime: Schema.tag('engine'),
})
export type DecisionEngineModel = typeof DecisionEngineModel.Type

export const DecisionKevRowsModel = Schema.Struct({
  ...identity,
  kind: Schema.tag('decision'),
  runtime: Schema.tag('kev-rows'),
})
export type DecisionKevRowsModel = typeof DecisionKevRowsModel.Type

export const DecisionModel = Schema.Union([
  DecisionEngineModel,
  DecisionKevRowsModel,
])
export type DecisionModel = typeof DecisionModel.Type

export const LanguageModel = Schema.Struct({
  ...identity,
  ...engineOptions,
  kind: Schema.tag('language'),
  runtime: Schema.tag('engine'),
  architecture: Schema.optionalKey(Protocol.Architecture),
  /** `enable_thinking` for the chat template, for the models that take it. */
  enableThinking: Schema.optionalKey(Schema.Boolean),
})
export type LanguageModel = typeof LanguageModel.Type

export const Model = Schema.Union([DecisionModel, LanguageModel])
export type Model = typeof Model.Type

/** The `ModelSpec` an `engine` model loads: always WebGPU, always pinned. */
export const toSpec = (
  model: DecisionEngineModel | LanguageModel,
  task: Protocol.Task,
): Protocol.ModelSpec => ({
  modelId: model.repo,
  task,
  device: 'webgpu',
  revision: model.revision,
  ...(model.dtype === undefined ? {} : { dtype: model.dtype }),
  ...(model.subfolder === undefined ? {} : { subfolder: model.subfolder }),
  ...(model.modelFileName === undefined
    ? {}
    : { modelFileName: model.modelFileName }),
  ...(model.kind === 'language' && model.architecture !== undefined
    ? { architecture: model.architecture }
    : {}),
})

/** The workspace name of a model; `--filter` takes it. */
export const packageName = (id: string): string => `@robotina/bench-${id}`

/** The Turbo task of a kind, and so the script its workspace declares. */
export const taskName = (kind: Model['kind']): string => `bench:${kind}`
