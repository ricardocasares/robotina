import { Context, Effect, Layer, Ref } from 'effect'
import { Model as AiModel, EmbeddingModel } from 'effect/ai'

import { assert, describe, it } from '@effect/vitest'

import { TransformersClient } from './TransformersClient'
import * as TransformersEmbeddingModel from './TransformersEmbeddingModel'
import { transformersError } from './TransformersError'
import * as FakeClient from './testing/FakeClient'

const MODEL = 'Xenova/all-MiniLM-L6-v2'

/** A fake whose vectors encode the input length, so order can be checked. */
const script: FakeClient.Script = {
  generate: () => [],
  embed: request =>
    request.model.modelId === 'broken'
      ? transformersError('Generation', { detail: 'boom' })
      : {
          embeddings: request.inputs.map(input => [input.length, 1]),
          inputTokens: request.inputs.length * 3,
        },
}

class Fake extends Context.Service<Fake, FakeClient.FakeClient>()(
  'test/Fake',
) {}

/** Runs the effect against a fresh fake client, also exposed as `Fake`. */
const withFake = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.flatMap(FakeClient.make(script), fake =>
    self.pipe(
      Effect.provideService(TransformersClient, fake.client),
      Effect.provideService(Fake, fake),
    ),
  )

describe('TransformersEmbeddingModel', () => {
  it.effect('embeds in order and sums usage', () =>
    Effect.gen(function* () {
      const model = yield* EmbeddingModel.EmbeddingModel
      const response = yield* model.embedMany(['a', 'bb', 'ccc'])
      assert.deepStrictEqual(
        response.embeddings.map(embedding => embedding.vector),
        [
          [1, 1],
          [2, 1],
          [3, 1],
        ],
      )
      assert.strictEqual(response.usage.inputTokens, 9)
    }).pipe(
      Effect.provide(TransformersEmbeddingModel.layer({ model: MODEL })),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('chunks requests by maxBatchSize and passes pooling options', () =>
    Effect.gen(function* () {
      const model = yield* EmbeddingModel.EmbeddingModel
      yield* model.embedMany(['a', 'bb', 'ccc'])
      const fake = yield* Fake
      const requests = yield* Ref.get(fake.requests)
      const embeds = requests.flatMap(request =>
        request._tag === 'Embed' ? [request.request] : [],
      )
      assert.deepStrictEqual(
        embeds.map(request => request.inputs),
        [['a', 'bb'], ['ccc']],
      )
      assert.strictEqual(embeds[0]?.pooling, 'cls')
      assert.strictEqual(embeds[0]?.normalize, false)
      assert.strictEqual(embeds[0]?.model.dtype, 'q8')
    }).pipe(
      Effect.provide(
        TransformersEmbeddingModel.layer({
          model: MODEL,
          config: {
            maxBatchSize: 2,
            pooling: 'cls',
            normalize: false,
            dtype: 'q8',
          },
        }),
      ),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('batches single embeds through the resolver', () =>
    Effect.gen(function* () {
      const model = yield* EmbeddingModel.EmbeddingModel
      const [first, second] = yield* Effect.all(
        [model.embed('a'), model.embed('bbbb')],
        { concurrency: 'unbounded' },
      )
      assert.deepStrictEqual(first.vector, [1, 1])
      assert.deepStrictEqual(second.vector, [4, 1])
    }).pipe(
      Effect.provide(TransformersEmbeddingModel.layer({ model: MODEL })),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('applies scoped config overrides', () =>
    Effect.gen(function* () {
      const model = yield* EmbeddingModel.EmbeddingModel
      yield* model.embedMany(['a']).pipe(
        TransformersEmbeddingModel.withConfigOverride({
          pooling: 'last_token',
        }),
      )
      const fake = yield* Fake
      const requests = yield* Ref.get(fake.requests)
      const last = requests.at(-1)
      assert.strictEqual(
        last?._tag === 'Embed' ? last.request.pooling : undefined,
        'last_token',
      )
    }).pipe(
      Effect.provide(TransformersEmbeddingModel.layer({ model: MODEL })),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('keeps the model resident while the layer lives', () =>
    Effect.gen(function* () {
      const fake = yield* Fake
      const handles = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(TransformersEmbeddingModel.layer({ model: MODEL }))
          yield* Effect.yieldNow
          yield* Effect.yieldNow
          return yield* Ref.get(fake.openHandles)
        }),
      )
      assert.strictEqual(handles, 1)
      yield* Effect.yieldNow
      assert.strictEqual(yield* Ref.get(fake.openHandles), 0)
      const loads = yield* Ref.get(fake.loads)
      assert.strictEqual(loads[0]?.modelId, MODEL)
      assert.strictEqual(loads[0]?.task, 'feature-extraction')
    }).pipe(withFake, Effect.scoped),
  )

  it.effect('maps engine failures to AiError', () =>
    Effect.gen(function* () {
      const model = yield* EmbeddingModel.EmbeddingModel
      const error = yield* model.embedMany(['a']).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'AiError')
      assert.strictEqual(error.module, 'TransformersEmbeddingModel')
      assert.strictEqual(error.method, 'embedMany')
      assert.strictEqual(error.reason._tag, 'InternalProviderError')
    }).pipe(
      Effect.provide(TransformersEmbeddingModel.layer({ model: 'broken' })),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('model exposes provider and model names and dimensions', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* AiModel.ProviderName, 'transformers')
      assert.strictEqual(yield* AiModel.ModelName, MODEL)
      assert.strictEqual(yield* EmbeddingModel.Dimensions, 384)
    }).pipe(
      Effect.provide(
        TransformersEmbeddingModel.modelWithDimensions(MODEL, 384),
      ),
      withFake,
      Effect.scoped,
    ),
  )
})
