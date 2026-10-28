import { Context, Effect, Layer, Schema } from 'effect'

/**
 * Runtime settings for Transformers.js. They are applied to the library's
 * `env` object when the engine is built, so they must be set before any model
 * loads. Over a worker transport the client ships them to the worker as the
 * RPC initial message, which is why everything here is plain data.
 */
export const TransformersConfigSchema = Schema.Struct({
  /** Base URL model files are fetched from. */
  remoteHost: Schema.String,
  /** Path template appended to `remoteHost`; `{model}` and `{revision}` are substituted. */
  remotePathTemplate: Schema.String,
  /** Whether missing files may be downloaded. */
  allowRemoteModels: Schema.Boolean,
  /** Whether `localModelPath` is tried before the remote host. */
  allowLocalModels: Schema.Boolean,
  /** Where local model directories live, relative to the page origin. */
  localModelPath: Schema.String,
  /** Whether downloads are stored in the Cache API. */
  useBrowserCache: Schema.Boolean,
  /** Name of the Cache API cache that holds the model files. */
  cacheKey: Schema.String,
  /**
   * Directory URL that serves the `onnxruntime-web` `dist` files; the engine
   * loads `ort-wasm-simd-threaded.asyncify.{mjs,wasm}` from it, the build
   * Transformers.js itself selects. `undefined` keeps the library default,
   * which is the jsDelivr CDN (and nothing at all inside a service worker,
   * where the default is skipped and this must be set).
   */
  wasmPaths: Schema.UndefinedOr(Schema.String),
  /** Threads for the WASM backend; `undefined` lets the runtime decide. */
  wasmNumThreads: Schema.UndefinedOr(Schema.Int),
  /** Log level forwarded to Transformers.js and ONNX Runtime. */
  logLevel: Schema.Literals(['debug', 'info', 'warning', 'error', 'none']),
  /** Device used when a model does not name one. */
  device: Schema.Literals([
    'auto',
    'gpu',
    'cpu',
    'wasm',
    'webgpu',
    'webnn',
    'webnn-npu',
    'webnn-gpu',
    'webnn-cpu',
  ]),
  /** Quantisation used when a model does not name one. */
  dtype: Schema.Literals([
    'auto',
    'fp32',
    'fp16',
    'q8',
    'int8',
    'uint8',
    'q4',
    'bnb4',
    'q4f16',
    'q2',
    'q2f16',
    'q1',
  ]),
  /**
   * How long an unused model stays in memory after its last handle is
   * released, in milliseconds. `undefined` disposes it as soon as the last
   * handle goes away.
   */
  modelIdleTimeToLiveMillis: Schema.UndefinedOr(Schema.Int),
})

export type TransformersConfigService = typeof TransformersConfigSchema.Type

export const defaultConfig: TransformersConfigService = {
  remoteHost: 'https://huggingface.co/',
  remotePathTemplate: '{model}/resolve/{revision}/',
  allowRemoteModels: true,
  allowLocalModels: false,
  localModelPath: '/models/',
  useBrowserCache: true,
  cacheKey: 'transformers-cache',
  wasmPaths: undefined,
  wasmNumThreads: undefined,
  logLevel: 'warning',
  device: 'auto',
  dtype: 'auto',
  modelIdleTimeToLiveMillis: undefined,
}

/**
 * Transformers.js runtime configuration with browser defaults. Read it with
 * `yield* TransformersConfig` and override pieces with `withConfig` or
 * `TransformersConfig.layer`.
 */
export const TransformersConfig = Context.Reference<TransformersConfigService>(
  '@robotina/ai-transformers/TransformersConfig',
  { defaultValue: () => defaultConfig },
)

/**
 * Runs `self` with the given configuration fields replaced.
 *
 * ```ts
 * program.pipe(withConfig({ wasmPaths: '/ort/' }))
 * ```
 */
export const withConfig =
  (patch: Partial<TransformersConfigService>) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.updateService(self, TransformersConfig, current => ({
      ...current,
      ...patch,
    }))

/**
 * A layer that replaces the given configuration fields for everything built
 * on top of it. Provide it below the engine or worker layer.
 */
export const layer = (
  patch: Partial<TransformersConfigService>,
): Layer.Layer<never> =>
  Layer.succeed(TransformersConfig, { ...defaultConfig, ...patch })
