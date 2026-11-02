import { TransformersWorkerRunner } from '@robotina/ai-transformers'
import { TransformersEngine } from '@robotina/ai-transformers/engine'

// The dedicated worker that runs Transformers.js. The page spawns it from
// `./engine.ts`, sends its `TransformersConfig` when it starts, and talks to
// it over RPC; nothing else imports the engine entry, so the page bundle stays
// free of the runtime.
TransformersWorkerRunner.run(TransformersEngine.layer)
