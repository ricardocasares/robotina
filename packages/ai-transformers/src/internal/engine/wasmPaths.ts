/**
 * How `TransformersConfig.wasmPaths` (a directory) becomes the `wasmPaths`
 * value ONNX Runtime accepts. Pure, so it can be tested without the library.
 *
 * ONNX Runtime loads two files: the WASM binary and a JavaScript factory
 * (`.mjs`) that instantiates it. Given a directory it picks the factory by
 * feature detection and loads it with a dynamic `import()`, which in recent
 * Chromium chose a build that never finished initialising; Transformers.js
 * therefore names the asyncify build explicitly, and so does the engine.
 *
 * Service workers forbid dynamic `import()` altogether (HTML specification;
 * w3c/ServiceWorker#1356). ONNX Runtime's bundle embeds the factory and uses
 * it when neither a factory URL nor a directory is given, so there only the
 * binary is named, and WASM threads are kept off because the embedded factory
 * is used for a single-threaded, binary-overridden setup unconditionally.
 *
 * @module
 */

/** The `wasmPaths` shape ONNX Runtime accepts. */
export interface WasmFiles {
  readonly wasm: string
  readonly mjs?: string
}

const BUILD = 'ort-wasm-simd-threaded.asyncify'

/** The runtime files under a directory, for a window or dedicated worker. */
export const wasmFiles = (
  directory: string,
  context: 'service-worker' | 'other',
): WasmFiles => {
  const prefix = directory.endsWith('/') ? directory : `${directory}/`
  const wasm = `${prefix}${BUILD}.wasm`
  return context === 'service-worker'
    ? { wasm }
    : { wasm, mjs: `${prefix}${BUILD}.mjs` }
}
