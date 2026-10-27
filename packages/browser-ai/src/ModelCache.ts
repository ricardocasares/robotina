import { Context, Effect, Layer } from 'effect'

import { ModelRegistry } from '@huggingface/transformers'

import type { ModelSpec } from './Protocol'
import { TransformersConfig } from './TransformersConfig'
import type { TransformersConfigService } from './TransformersConfig'
import { fromUnknown, transformersError } from './TransformersError'
import type { TransformersError } from './TransformersError'
import { applyConfig, placement, probeRuntime } from './internal/engine/env'

/**
 * The model files the browser keeps in the Cache API. Transformers.js stores
 * every downloaded file under its remote URL in the cache named
 * `TransformersConfig.cacheKey`; this service lists those entries per model,
 * reports their sizes and deletes them. Use it for a storage settings page,
 * or to check whether a model will load offline before offering it.
 *
 * Entries that are not model files (the ONNX Runtime WASM binaries share the
 * cache) are left alone. Where the Cache API is missing (Node, insecure
 * contexts) every operation fails with `Cache`.
 *
 * @module
 */

/** One cached file of a model. */
export interface CachedFile {
  /** The cache key: the URL the file was downloaded from. */
  readonly url: string
  /** Path inside the repository (`onnx/model_q4f16.onnx`). */
  readonly file: string
  /** Bytes, from the cached `content-length`; `undefined` when unknown. */
  readonly size: number | undefined
}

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

// ---------------------------------------------------------------------------
// Cache keys
// ---------------------------------------------------------------------------

interface ParsedKey {
  readonly modelId: string
  readonly file: string
}

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `remoteHost` and the path template joined the way Transformers.js joins them. */
const keyPrefix = (config: TransformersConfigService): string =>
  `${config.remoteHost.replace(/\/$/, '')}/${config.remotePathTemplate
    .replace(/^\//, '')
    .replace(/\/$/, '')}/`

/**
 * Matches `${remoteHost}${remotePathTemplate}${file}` with `{model}` and
 * `{revision}` captured; `undefined` when the template names no model.
 */
const keyPattern = (config: TransformersConfigService): RegExp | undefined => {
  const prefix = keyPrefix(config)
  if (!prefix.includes('{model}')) return undefined
  const source = escapeRegExp(prefix)
    .replace(escapeRegExp('{model}'), '(?<model>.+?)')
    .replaceAll(escapeRegExp('{revision}'), '[^/]+')
  return new RegExp(`^${source}(?<file>.+)$`)
}

const decode = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const parseKey = (
  pattern: RegExp | undefined,
  url: string,
): ParsedKey | undefined => {
  const groups = pattern?.exec(url)?.groups
  const modelId = groups?.['model']
  const file = groups?.['file']
  return modelId === undefined || file === undefined
    ? undefined
    : { modelId: decode(modelId), file: decode(file) }
}

const contentLength = (response: Response | undefined): number | undefined => {
  const header = response?.headers.get('content-length')
  const size =
    header === null || header === undefined ? Number.NaN : Number(header)
  return Number.isFinite(size) && size >= 0 ? size : undefined
}

// ---------------------------------------------------------------------------
// Cache API
// ---------------------------------------------------------------------------

const cacheError = (detail: string, cause?: unknown): TransformersError =>
  transformersError('Cache', { detail, cause })

const openCache = (name: string): Effect.Effect<Cache, TransformersError> =>
  typeof caches === 'undefined'
    ? Effect.fail(cacheError('the Cache API is not available in this context'))
    : Effect.tryPromise({
        try: () => caches.open(name),
        catch: cause => fromUnknown(cause, { stage: 'cache' }),
      })

const cacheCall = <A>(
  modelId: string | undefined,
  run: () => Promise<A>,
): Effect.Effect<A, TransformersError> =>
  Effect.tryPromise({
    try: run,
    catch: cause => fromUnknown(cause, { modelId, stage: 'cache' }),
  })

interface Entry extends ParsedKey {
  readonly request: Request
}

const make = Effect.gen(function* () {
  const config = yield* TransformersConfig
  applyConfig(config)
  const runtime = yield* Effect.cached(probeRuntime)
  const pattern = keyPattern(config)

  const entries = openCache(config.cacheKey).pipe(
    Effect.flatMap(cache =>
      cacheCall(undefined, () => cache.keys()).pipe(
        Effect.map(requests =>
          requests.flatMap((request): Array<Entry> => {
            const parsed = parseKey(pattern, request.url)
            return parsed === undefined ? [] : [{ ...parsed, request }]
          }),
        ),
        Effect.map(list => ({ cache, list })),
      ),
    ),
  )

  const entriesOf = (modelId: string) =>
    Effect.map(entries, ({ cache, list }) => ({
      cache,
      list: list.filter(entry => entry.modelId === modelId),
    }))

  const deleteAll = (
    cache: Cache,
    list: ReadonlyArray<Entry>,
    modelId?: string,
  ): Effect.Effect<void, TransformersError> =>
    Effect.forEach(
      list,
      entry => cacheCall(modelId, () => cache.delete(entry.request)),
      { concurrency: 8, discard: true },
    )

  const files = (modelId: string) =>
    entriesOf(modelId).pipe(
      Effect.flatMap(({ cache, list }) =>
        Effect.forEach(
          list,
          entry =>
            cacheCall(modelId, () => cache.match(entry.request)).pipe(
              Effect.map((response): CachedFile => ({
                url: entry.request.url,
                file: entry.file,
                size: contentLength(response),
              })),
            ),
          { concurrency: 8 },
        ),
      ),
    )

  const isCached = Effect.fn('ModelCache.isCached')(function* (
    spec: ModelSpec,
  ) {
    if (typeof caches === 'undefined') {
      return yield* cacheError('the Cache API is not available in this context')
    }
    const place = placement(spec, config, yield* runtime)
    return yield* cacheCall(spec.modelId, () =>
      ModelRegistry.is_cached(spec.modelId, {
        device: place.device,
        dtype: place.dtype,
        ...(spec.revision === undefined ? {} : { revision: spec.revision }),
        ...(spec.subfolder === undefined ? {} : { subfolder: spec.subfolder }),
        ...(spec.modelFileName === undefined
          ? {}
          : { model_file_name: spec.modelFileName }),
      }),
    )
  })

  return ModelCache.of({
    isCached,
    models: Effect.map(entries, ({ list }) =>
      [...new Set(list.map(entry => entry.modelId))].sort(),
    ),
    files,
    size: modelId =>
      Effect.map(files(modelId), list =>
        list.reduce((total, file) => total + (file.size ?? 0), 0),
      ),
    remove: modelId =>
      entriesOf(modelId).pipe(
        Effect.flatMap(({ cache, list }) => deleteAll(cache, list, modelId)),
      ),
    clear: entries.pipe(
      Effect.flatMap(({ cache, list }) => deleteAll(cache, list)),
    ),
  })
})

/**
 * Cache API inspection and eviction of model files. See the module
 * documentation for what is listed and removed.
 */
export class ModelCache extends Context.Service<
  ModelCache,
  ModelCacheService
>()('@robotina/browser-ai/ModelCache') {
  /**
   * Reads `TransformersConfig` (cache name, host and path template) when
   * built; never fails, the operations report a missing Cache API.
   */
  static readonly layer: Layer.Layer<ModelCache> = Layer.effect(
    ModelCache,
    make,
  )
}
