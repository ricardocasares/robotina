import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import { ModelCache } from '../../src/ModelCache'
import type { ModelSpec } from '../../src/Protocol'
import { TransformersClient } from '../../src/TransformersClient'
import * as TransformersConfig from '../../src/TransformersConfig'
import * as TransformersEngine from '../../src/TransformersEngine'
import { TINY_TEXT } from '../../src/testing/models'

const tiny: ModelSpec = {
  modelId: TINY_TEXT,
  task: 'text-generation',
  dtype: 'fp32',
}

// A cache of its own, so `clear` does not evict the other tests' downloads.
const cacheKey = 'browser-ai-model-cache-test'

const run = <A, E>(
  effect: Effect.Effect<A, E, TransformersClient | ModelCache>,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(TransformersEngine.layer, ModelCache.layer).pipe(
          Layer.provide(TransformersConfig.layer({ cacheKey })),
        ),
      ),
    ),
  )

describe('ModelCache', () => {
  it('lists, measures and evicts the files of a loaded model', async () => {
    const result = await run(
      Effect.gen(function* () {
        const client = yield* TransformersClient
        const cache = yield* ModelCache
        yield* Effect.scoped(client.load(tiny))
        const before = {
          cached: yield* cache.isCached(tiny),
          models: yield* cache.models,
          files: yield* cache.files(TINY_TEXT),
          size: yield* cache.size(TINY_TEXT),
        }
        yield* cache.remove(TINY_TEXT)
        const removed = {
          cached: yield* cache.isCached(tiny),
          files: yield* cache.files(TINY_TEXT),
        }
        yield* Effect.scoped(client.load(tiny))
        const reloaded = yield* cache.models
        yield* cache.clear
        const cleared = yield* cache.models
        return { before, removed, reloaded, cleared }
      }),
    )
    expect(result.before.cached).toBe(true)
    expect(result.before.models).toContain(TINY_TEXT)
    expect(result.before.files.length).toBeGreaterThan(0)
    const files = result.before.files.map(file => file.file)
    expect(files).toContain('config.json')
    expect(files).toContain('onnx/model.onnx')
    for (const file of result.before.files) {
      expect(file.url).toContain(`/${TINY_TEXT}/resolve/main/`)
      expect(file.size).toBeGreaterThan(0)
    }
    expect(result.before.size).toBeGreaterThan(1_000_000)
    expect(result.removed.cached).toBe(false)
    expect(result.removed.files).toEqual([])
    expect(result.reloaded).toContain(TINY_TEXT)
    expect(result.cleared).toEqual([])
  })

  it('reports a model that was never loaded as not cached', async () => {
    const cached = await run(
      Effect.flatMap(ModelCache, cache =>
        cache.isCached({
          modelId: 'Xenova/all-MiniLM-L6-v2',
          task: 'feature-extraction',
          dtype: 'q8',
        }),
      ),
    )
    expect(cached).toBe(false)
  })
})
