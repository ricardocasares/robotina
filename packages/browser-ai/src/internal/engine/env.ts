import { Effect } from 'effect'

import { LogLevel, env } from '@huggingface/transformers'

import type { Device, Dtype, ModelSpec, RuntimeInfo } from '../../Protocol'
import type { TransformersConfigService } from '../../TransformersConfig'
import { wasmFiles } from './wasmPaths'

/**
 * The runtime around Transformers.js: writing `TransformersConfig` onto the
 * library's global `env`, probing WebGPU once, and resolving the device and
 * dtype a spec loads with.
 *
 * @module
 */

const logLevels = {
  debug: LogLevel.DEBUG,
  info: LogLevel.INFO,
  warning: LogLevel.WARNING,
  error: LogLevel.ERROR,
  none: LogLevel.NONE,
} satisfies Record<TransformersConfigService['logLevel'], number>

/**
 * Writes the configuration onto Transformers.js `env`. The settings are
 * global to the library, so this runs before any model loads; applying the
 * same configuration again is harmless.
 */
export const applyConfig = (config: TransformersConfigService): void => {
  env.remoteHost = config.remoteHost
  env.remotePathTemplate = config.remotePathTemplate
  env.allowRemoteModels = config.allowRemoteModels
  env.allowLocalModels = config.allowLocalModels
  env.localModelPath = config.localModelPath
  env.useBrowserCache = config.useBrowserCache
  env.cacheKey = config.cacheKey
  env.logLevel = logLevels[config.logLevel]
  const wasm = env.backends.onnx.wasm
  if (wasm === undefined) return
  const serviceWorker = environment() === 'service-worker'
  if (config.wasmPaths !== undefined) {
    wasm.wasmPaths = wasmFiles(
      config.wasmPaths,
      serviceWorker ? 'service-worker' : 'other',
    )
  }
  if (config.wasmNumThreads !== undefined) {
    wasm.numThreads = config.wasmNumThreads
  } else if (serviceWorker) {
    // Threads would make the runtime import its factory, which a service
    // worker cannot do; see `wasmPaths.ts`.
    wasm.numThreads = 1
  }
}

const isInstanceOfGlobal = (name: string): boolean => {
  const constructor: unknown = Reflect.get(globalThis, name)
  return typeof constructor === 'function' && globalThis instanceof constructor
}

const isNode = (): boolean => {
  const process: unknown = Reflect.get(globalThis, 'process')
  if (typeof process !== 'object' || process === null) return false
  const versions: unknown = Reflect.get(process, 'versions')
  return (
    typeof versions === 'object' &&
    versions !== null &&
    typeof Reflect.get(versions, 'node') === 'string'
  )
}

const environment = (): RuntimeInfo['environment'] => {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    return 'window'
  }
  if (isInstanceOfGlobal('ServiceWorkerGlobalScope')) return 'service-worker'
  if (isInstanceOfGlobal('WorkerGlobalScope')) return 'worker'
  if (isNode()) return 'node'
  return 'unknown'
}

const requestAdapter = Effect.tryPromise(() =>
  typeof navigator !== 'undefined' && 'gpu' in navigator
    ? navigator.gpu.requestAdapter()
    : Promise.resolve(null),
).pipe(Effect.orElseSucceed(() => null))

const adapterInfo = (adapter: GPUAdapter): RuntimeInfo['adapter'] =>
  'info' in adapter
    ? {
        vendor: adapter.info.vendor,
        architecture: adapter.info.architecture,
        description: adapter.info.description,
      }
    : undefined

const toRuntimeInfo = (adapter: GPUAdapter | null): RuntimeInfo => {
  const info = adapter === null ? undefined : adapterInfo(adapter)
  return {
    version: env.version,
    environment: environment(),
    webgpu: adapter !== null,
    fp16: adapter?.features.has('shader-f16') ?? false,
    ...(info === undefined ? {} : { adapter: info }),
  }
}

/**
 * Asks the browser for a WebGPU adapter and reports what the runtime offers.
 * Never fails: a missing or failing `navigator.gpu` reports `webgpu: false`.
 */
export const probeRuntime: Effect.Effect<RuntimeInfo> = Effect.map(
  requestAdapter,
  toRuntimeInfo,
)

/** What a spec loads with once `TransformersConfig` defaults are applied. */
export interface Placement {
  readonly device: Exclude<Device, 'auto'>
  readonly dtype: Dtype | Readonly<Record<string, Dtype>>
}

/**
 * Resolves the device and dtype: the spec wins, then the configuration.
 * `auto` devices become `webgpu` when an adapter exists and `wasm`
 * otherwise; an `auto` dtype is left for Transformers.js to choose per file.
 */
export const placement = (
  spec: ModelSpec,
  config: TransformersConfigService,
  runtime: RuntimeInfo,
): Placement => {
  const device = spec.device ?? config.device
  return {
    device: device !== 'auto' ? device : runtime.webgpu ? 'webgpu' : 'wasm',
    dtype: spec.dtype ?? config.dtype,
  }
}
