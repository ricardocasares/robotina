// `@robotina/ai-transformers/engine`: the module that loads the Transformers.js
// runtime (`@huggingface/transformers` and, through it, ONNX Runtime). A worker
// or service worker entry imports the engine from here. A page imports this
// entry only to run models in its own thread, and bundles the runtime when it
// does; the root entry stays free of it.
export * as TransformersEngine from './TransformersEngine'
