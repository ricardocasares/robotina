import { Effect, Layer, Ref } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import { ModelCache } from './ModelCache'
import type { CachedFile } from './Protocol'
import { TransformersClient } from './TransformersClient'
import * as FakeClient from './testing/FakeClient'

const cachedFile = (
  modelId: string,
  file: string,
  size: number | undefined,
): CachedFile => ({
  modelId,
  url: `https://huggingface.co/${modelId}/resolve/main/${file}`,
  file,
  size,
})

/** Two models, interleaved and unsorted, one file of unknown size. */
const cached: ReadonlyArray<CachedFile> = [
  cachedFile('org/b', 'config.json', 10),
  cachedFile('org/a', 'onnx/model.onnx', 1_000),
  cachedFile('org/b', 'onnx/model.onnx', undefined),
  cachedFile('org/a', 'config.json', 5),
]

/** Builds the service over a fake client seeded with `cached`. */
const withCache = Effect.fnUntraced(function* () {
  const fake = yield* FakeClient.make({ generate: () => [], cached })
  const cache = yield* ModelCache.pipe(
    Effect.provide(
      ModelCache.layer.pipe(
        Layer.provide(Layer.succeed(TransformersClient, fake.client)),
      ),
    ),
  )
  return { cache, fake }
})

describe('ModelCache', () => {
  it.effect('lists each model once, sorted', () =>
    Effect.gen(function* () {
      const { cache } = yield* withCache()
      assert.deepStrictEqual(yield* cache.models, ['org/a', 'org/b'])
    }),
  )

  it.effect('lists the files of one model in cache order', () =>
    Effect.gen(function* () {
      const { cache } = yield* withCache()
      assert.deepStrictEqual(
        (yield* cache.files('org/b')).map(file => file.file),
        ['config.json', 'onnx/model.onnx'],
      )
      assert.deepStrictEqual(yield* cache.files('org/c'), [])
    }),
  )

  it.effect('sums the known sizes only', () =>
    Effect.gen(function* () {
      const { cache } = yield* withCache()
      assert.strictEqual(yield* cache.size('org/a'), 1_005)
      assert.strictEqual(yield* cache.size('org/b'), 10)
      assert.strictEqual(yield* cache.size('org/c'), 0)
    }),
  )

  it.effect('asks the client whether a spec is cached', () =>
    Effect.gen(function* () {
      const { cache } = yield* withCache()
      assert.isTrue(
        yield* cache.isCached({ modelId: 'org/a', task: 'text-generation' }),
      )
      assert.isFalse(
        yield* cache.isCached({ modelId: 'org/c', task: 'text-generation' }),
      )
    }),
  )

  it.effect('removes one model and clears the rest', () =>
    Effect.gen(function* () {
      const { cache, fake } = yield* withCache()
      yield* cache.remove('org/a')
      assert.deepStrictEqual(yield* cache.models, ['org/b'])
      assert.strictEqual((yield* Ref.get(fake.cached)).length, 2)
      yield* cache.clear
      assert.deepStrictEqual(yield* cache.models, [])
      assert.deepStrictEqual(yield* Ref.get(fake.cached), [])
    }),
  )
})
