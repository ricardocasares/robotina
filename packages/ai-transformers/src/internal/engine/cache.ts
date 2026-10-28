import { Effect } from 'effect'

import { ModelRegistry } from '@huggingface/transformers'

import type { CachedFile, ModelSpec, RuntimeInfo } from '../../Protocol'
import type { TransformersConfigService } from '../../TransformersConfig'
import { fromUnknown, transformersError } from '../../TransformersError'
import type { TransformersError } from '../../TransformersError'
import { contentLength, keyPattern, parseKey } from './cacheEntries'
import { placement } from './env'

/**
 * The engine's side of `TransformersClient.isCached`, `cachedFiles` and
 * `removeCached`: the model files Transformers.js stored in the Cache API
 * cache named `TransformersConfig.cacheKey`. Listing and deletion walk that
 * cache's keys and keep the ones `cacheEntries` attributes to a model, so the
 * ONNX Runtime binaries that share the cache are never touched; `isCached`
 * asks the library itself, which knows which files a model needs.
 *
 * Where the Cache API is missing (Node, insecure contexts) every operation
 * fails with `Cache`.
 *
 * @module
 */

/** What `isCached` needs from the engine: the configuration and the probed runtime. */
export interface CacheContext {
  readonly config: TransformersConfigService
  readonly runtime: RuntimeInfo
}

const unavailable = (): TransformersError =>
  transformersError('Cache', {
    detail: 'the Cache API is not available in this context',
  })

const openCache = (name: string): Effect.Effect<Cache, TransformersError> =>
  typeof caches === 'undefined'
    ? Effect.fail(unavailable())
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

/** A cache key attributed to a model. */
interface Entry {
  readonly modelId: string
  readonly file: string
  readonly request: Request
}

interface Entries {
  readonly cache: Cache
  readonly list: ReadonlyArray<Entry>
}

/** The model-file entries of the cache: those of `modelId`, or all of them. */
const entries = (
  config: TransformersConfigService,
  modelId: string | undefined,
): Effect.Effect<Entries, TransformersError> => {
  const pattern = keyPattern(config)
  const keep = (request: Request): Array<Entry> => {
    const parsed = parseKey(pattern, request.url)
    return parsed === undefined ||
      (modelId !== undefined && parsed.modelId !== modelId)
      ? []
      : [{ ...parsed, request }]
  }
  return openCache(config.cacheKey).pipe(
    Effect.flatMap(cache =>
      cacheCall(modelId, () => cache.keys()).pipe(
        Effect.map(requests => ({ cache, list: requests.flatMap(keep) })),
      ),
    ),
  )
}

/** Reads the size of one entry from the headers of its cached response. */
const toCachedFile = (
  cache: Cache,
  entry: Entry,
): Effect.Effect<CachedFile, TransformersError> =>
  cacheCall(entry.modelId, () => cache.match(entry.request)).pipe(
    Effect.map(response => ({
      modelId: entry.modelId,
      url: entry.request.url,
      file: entry.file,
      size: contentLength(response),
    })),
  )

/** The cached files of `modelId`, or of every model when it is `undefined`. */
export const cachedFiles = (
  config: TransformersConfigService,
  modelId: string | undefined,
): Effect.Effect<ReadonlyArray<CachedFile>, TransformersError> =>
  entries(config, modelId).pipe(
    Effect.flatMap(({ cache, list }) =>
      Effect.forEach(list, entry => toCachedFile(cache, entry), {
        concurrency: 8,
      }),
    ),
  )

/** Deletes the cached files of `modelId`, or of every model when it is `undefined`. */
export const removeCached = (
  config: TransformersConfigService,
  modelId: string | undefined,
): Effect.Effect<void, TransformersError> =>
  entries(config, modelId).pipe(
    Effect.flatMap(({ cache, list }) =>
      Effect.forEach(
        list,
        entry => cacheCall(entry.modelId, () => cache.delete(entry.request)),
        { concurrency: 8, discard: true },
      ),
    ),
  )

/**
 * Whether every file `spec` loads is cached, asked of
 * `ModelRegistry.is_cached` with the device and dtype resolved exactly as the
 * loader resolves them (`placement`), since they select the ONNX files.
 */
export const isCached = (
  spec: ModelSpec,
  context: CacheContext,
): Effect.Effect<boolean, TransformersError> => {
  if (typeof caches === 'undefined') return Effect.fail(unavailable())
  const place = placement(spec, context.config, context.runtime)
  return cacheCall(spec.modelId, () =>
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
}
