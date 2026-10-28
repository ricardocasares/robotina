import { Context, Effect, Layer } from 'effect'

import type { CachedFile, ModelSpec } from './Protocol'
import { TransformersClient } from './TransformersClient'
import type { TransformersClientService } from './TransformersClient'
import type { TransformersError } from './TransformersError'

/**
 * The model files the browser keeps in the Cache API, per model: this service
 * lists them, reports their sizes and deletes them. Use it for a storage
 * settings page, or to check whether a model will load offline before
 * offering it.
 *
 * The work is done by the engine, through `TransformersClient.isCached`,
 * `cachedFiles` and `removeCached`: the engine holds the configuration that
 * named the cache and wrote the files, and it runs Transformers.js, which
 * knows which files a model needs. This module therefore loads no runtime
 * and lives on the root entry; with a worker transport the operations run in
 * the worker, on the same origin-wide Cache API the page sees.
 *
 * Entries that are not model files (the ONNX Runtime WASM binaries share the
 * cache) are left alone. Where the Cache API is missing (Node, insecure
 * contexts) every operation fails with `Cache`.
 *
 * @module
 */

export type { CachedFile } from './Protocol'

/** The operations of `ModelCache`. */
export interface ModelCacheService {
  /**
   * Whether every file the spec loads is cached, resolved with the
   * `TransformersConfig` defaults for device and dtype exactly as the engine
   * resolves them.
   */
  readonly isCached: (
    spec: ModelSpec,
  ) => Effect.Effect<boolean, TransformersError>
  /** Ids of the models with at least one cached file, sorted. */
  readonly models: Effect.Effect<ReadonlyArray<string>, TransformersError>
  /** The cached files of one model, across revisions. */
  readonly files: (
    modelId: string,
  ) => Effect.Effect<ReadonlyArray<CachedFile>, TransformersError>
  /** Total bytes of a model's cached files whose size is known. */
  readonly size: (modelId: string) => Effect.Effect<number, TransformersError>
  /** Deletes every cached file of a model. */
  readonly remove: (modelId: string) => Effect.Effect<void, TransformersError>
  /** Deletes the cached files of every model. */
  readonly clear: Effect.Effect<void, TransformersError>
}

const knownBytes = (files: ReadonlyArray<CachedFile>): number =>
  files.reduce((total, file) => total + (file.size ?? 0), 0)

const modelIds = (files: ReadonlyArray<CachedFile>): ReadonlyArray<string> =>
  [...new Set(files.map(file => file.modelId))].sort()

/** The service over a client: `models` and `size` derive from `cachedFiles`, the rest passes through. */
const fromClient = (client: TransformersClientService): ModelCacheService => ({
  isCached: spec => client.isCached(spec),
  models: Effect.map(client.cachedFiles(), modelIds),
  files: modelId => client.cachedFiles(modelId),
  size: modelId => Effect.map(client.cachedFiles(modelId), knownBytes),
  remove: modelId => client.removeCached(modelId),
  clear: client.removeCached(),
})

/**
 * Cache API inspection and eviction of model files, over the
 * `TransformersClient` in context. See the module documentation for what is
 * listed and removed.
 */
export class ModelCache extends Context.Service<
  ModelCache,
  ModelCacheService
>()('@robotina/ai-transformers/ModelCache') {
  /**
   * Built on the client the engine or worker layer provides; never fails,
   * the operations report a missing Cache API.
   */
  static readonly layer: Layer.Layer<ModelCache, never, TransformersClient> =
    Layer.effect(
      ModelCache,
      Effect.map(TransformersClient, client =>
        ModelCache.of(fromClient(client)),
      ),
    )
}
