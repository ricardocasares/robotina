import { Array, Option, Schema, pipe } from 'effect'
import { modifyFields } from 'foldkit/struct'

import * as ModelCatalogue from './modelCatalogue'

/**
 * The app's own settings, one value the settings store keeps: which decision
 * model scores the messages, and a line about the business for the language
 * model that writes test examples. Every field has a default, so a browser
 * that has saved nothing is set up like one that saved the defaults.
 */

export const AppSettings = Schema.Struct({
  classification: Schema.Struct({
    /** A catalogue id; one of `DECISION_MODEL_IDS`. */
    modelId: Schema.String,
  }),
  business: Schema.Struct({
    /** What the business is and how its customers write: `a dental clinic in Buenos Aires; patients write in Spanish`. */
    description: Schema.String,
  }),
})
export type AppSettings = typeof AppSettings.Type

export const DEFAULT_DECISION_MODEL_ID = 'onnx-community/kev-0.6b-ONNX'

/** The decision models the pipeline is built for: the catalogue's kev entries, as they are listed there. */
export const DECISION_MODEL_IDS: ReadonlyArray<string> = pipe(
  ModelCatalogue.ofKind('decision'),
  Array.filter(entry => entry.name.startsWith('kev')),
  Array.map(entry => entry.id),
)

export const DEFAULTS: AppSettings = {
  classification: { modelId: DEFAULT_DECISION_MODEL_ID },
  business: { description: '' },
}

export const decisionModelId = (settings: AppSettings): string =>
  settings.classification.modelId

export const businessDescription = (settings: AppSettings): string =>
  settings.business.description

export const withDecisionModel = (
  settings: AppSettings,
  modelId: string,
): AppSettings =>
  modifyFields(settings, {
    classification: classification =>
      modifyFields(classification, { modelId: () => modelId }),
  })

/** The description, trimmed. */
export const withBusinessDescription = (
  settings: AppSettings,
  description: string,
): AppSettings =>
  modifyFields(settings, {
    business: business =>
      modifyFields(business, { description: () => description.trim() }),
  })

/** The catalogue's name for a model id, or the id itself for one it does not list. */
export const modelName = (modelId: string): string =>
  Option.match(ModelCatalogue.findById(modelId), {
    onNone: () => modelId,
    onSome: entry => entry.name,
  })
