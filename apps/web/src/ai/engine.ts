import { Context, Duration, Effect, Layer, Schema } from 'effect'
import type { Scope } from 'effect'
import { ManagedResource } from 'foldkit'
import { defineTaggedUnion } from 'foldkit/schema'

import {
  ModelCache,
  Protocol,
  TransformersClient,
  TransformersConfigLayer,
  TransformersWorker,
} from '@robotina/ai-transformers'
import type {
  ModelCacheService,
  TransformersClientService,
  TransformersError,
} from '@robotina/ai-transformers'

/**
 * The in-browser model engine, as the app holds it: a `TransformersClient`
 * served by a dedicated worker, the `ModelCache` over it, and what the probe
 * learnt about the runtime. The root Model asks for it at boot through a
 * Foldkit Managed Resource (`EngineState` is the lifecycle the Model keeps),
 * and Commands reach it with `Engine.get`, which fails with
 * `ResourceNotAvailable` while it is starting or after it failed.
 *
 * Transformers.js keeps every model file it fetches in the browser's Cache
 * API and reads it back before trying the network, so a model downloaded once
 * loads again without downloading. The ONNX Runtime WASM build comes from
 * the library's CDN default and the browser caches it the same way.
 */

/** How long a model stays in memory after its last user lets go, so a second request does not load it again. */
const MODEL_IDLE_TIME_TO_LIVE = Duration.minutes(5)

export type Engine = Readonly<{
  client: TransformersClientService
  cache: ModelCacheService
  runtime: Protocol.RuntimeInfo
}>

/** The services, built in the given scope: the worker lives as long as the scope does. */
export const layer: Layer.Layer<
  ModelCache | TransformersClient,
  TransformersError
> = ModelCache.layer.pipe(
  Layer.provideMerge(
    TransformersWorker.layer(
      () =>
        new Worker(new URL('./worker.ts', import.meta.url), {
          type: 'module',
        }),
    ),
  ),
  Layer.provide(
    TransformersConfigLayer.layer({
      modelIdleTimeToLiveMillis: Duration.toMillis(MODEL_IDLE_TIME_TO_LIVE),
    }),
  ),
)

/**
 * Builds the engine in the resource scope and probes the runtime, for the
 * Managed Resource's `acquire`. A worker that cannot be reached, or an engine
 * that cannot describe its runtime, fails the acquisition.
 */
export const acquire: Effect.Effect<Engine, TransformersError, Scope.Scope> =
  Effect.gen(function* () {
    const context = yield* Layer.build(layer)
    const client = Context.get(context, TransformersClient)
    const cache = Context.get(context, ModelCache)
    const runtime = yield* client.info
    return { client, cache, runtime }
  })

export const Engine = ManagedResource.tag<Engine>()('Engine')

/** The requirement a Command or Subscription that calls `Engine.get` carries. */
export type EngineService = ManagedResource.ServiceOf<typeof Engine>

/** The lifecycle the root Model keeps for the Managed Resource. */
export const EngineState = defineTaggedUnion({
  Starting: {},
  Ready: { runtime: Protocol.RuntimeInfo },
  Failed: { reason: Schema.String },
})
export type EngineState = typeof EngineState.Type

/** A line for the UI: which backend the engine runs on. */
export const describeRuntime = (runtime: Protocol.RuntimeInfo): string =>
  runtime.webgpu
    ? `WebGPU${runtime.fp16 ? ' with fp16' : ''}`
    : 'WebAssembly (no WebGPU adapter)'
