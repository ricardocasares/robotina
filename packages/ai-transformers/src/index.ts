// `@robotina/ai-transformers`: what a page imports. Nothing exported here may
// import `@huggingface/transformers`, directly or through another module, or
// every page bundle carries the runtime (tens of megabytes) even when the
// model runs in a worker. `index.test.ts` checks it. The module that loads
// the runtime (`TransformersEngine`) is exported from `./engine` instead.

// The engine boundary and its configuration
export { TransformersClient } from './TransformersClient'
export type { TransformersClientService } from './TransformersClient'
export {
  TransformersConfig,
  TransformersConfigSchema,
  defaultConfig,
  withConfig,
} from './TransformersConfig'
export type { TransformersConfigService } from './TransformersConfig'
export * as TransformersConfigLayer from './TransformersConfig'
export {
  TransformersError,
  fromUnknown,
  transformersError,
} from './TransformersError'
export type { TransformersErrorReason } from './TransformersError'

// The wire protocol (model specs, messages, events) shared by every transport
export * as Protocol from './Protocol'

// Engines behind a worker or a service worker (page side) and their entry
// points (worker side); the in-process engine lives in `./engine`
export * as TransformersWorker from './TransformersWorker'
export * as TransformersWorkerRunner from './TransformersWorkerRunner'

// `effect/ai` providers
export * as TransformersLanguageModel from './TransformersLanguageModel'
export * as TransformersEmbeddingModel from './TransformersEmbeddingModel'
export * as TransformersDecisionModel from './TransformersDecisionModel'
export * as TransformersTokenizer from './TransformersTokenizer'

// Download progress and the model file cache (over the client, so a page
// manages the cache without loading the runtime)
export * as ModelProgress from './ModelProgress'
export { ModelCache } from './ModelCache'
export type { CachedFile, ModelCacheService } from './ModelCache'

// The text conventions of local models, for programs that need them directly
export * as ChatMessages from './ChatMessages'
export * as DecisionQuestions from './DecisionQuestions'
export * as Reasoning from './Reasoning'
export * as ToolCalls from './ToolCalls'
