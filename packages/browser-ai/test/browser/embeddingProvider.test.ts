import { Effect, Layer } from 'effect'
import { Model as AiModel, EmbeddingModel } from 'effect/ai'
import { describe, expect, it } from 'vitest'

import * as TransformersEmbeddingModel from '../../src/TransformersEmbeddingModel'
import * as TransformersEngine from '../../src/TransformersEngine'
import { MINILM, MINILM_DIMENSIONS } from '../../src/testing/models'

/**
 * The embedding provider end to end: `effect/ai`'s `EmbeddingModel` service,
 * backed by the real engine and a real (small) sentence-embedding model.
 */

const cosine = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number =>
  a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0)

const Model = TransformersEmbeddingModel.modelWithDimensions(
  MINILM,
  MINILM_DIMENSIONS,
  { dtype: 'q8' },
)

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    | EmbeddingModel.EmbeddingModel
    | EmbeddingModel.Dimensions
    | AiModel.ProviderName
    | AiModel.ModelName
  >,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(Model.pipe(Layer.provide(TransformersEngine.layer))),
      Effect.scoped,
    ),
  )

describe('TransformersEmbeddingModel with the engine', () => {
  it('embeds sentences that compare sensibly', async () => {
    const result = await run(
      Effect.gen(function* () {
        const model = yield* EmbeddingModel.EmbeddingModel
        const response = yield* model.embedMany([
          'The cat sits on the mat',
          'A kitten rests on a rug',
          'Quarterly revenue grew 12%',
        ])
        const dimensions = yield* EmbeddingModel.Dimensions
        const provider = yield* AiModel.ProviderName
        return { response, dimensions, provider }
      }),
    )
    expect(result.provider).toBe('transformers')
    expect(result.dimensions).toBe(MINILM_DIMENSIONS)
    const vectors = result.response.embeddings.map(e => e.vector)
    expect(vectors).toHaveLength(3)
    for (const vector of vectors) {
      expect(vector).toHaveLength(MINILM_DIMENSIONS)
      expect(Math.abs(cosine(vector, vector) - 1)).toBeLessThan(1e-3)
    }
    const [cat, kitten, revenue] = vectors
    expect(cosine(cat!, kitten!)).toBeGreaterThan(cosine(cat!, revenue!))
    expect(result.response.usage.inputTokens).toBeGreaterThan(0)
  })

  it('batches single embeds and matches embedMany', async () => {
    const { single, many } = await run(
      Effect.gen(function* () {
        const model = yield* EmbeddingModel.EmbeddingModel
        const single = yield* Effect.all(
          [model.embed('hello world'), model.embed('goodbye world')],
          { concurrency: 'unbounded' },
        )
        const many = yield* model.embedMany(['hello world', 'goodbye world'])
        return { single, many }
      }),
    )
    expect(single[0].vector).toEqual(many.embeddings[0]?.vector)
    expect(single[1].vector).toEqual(many.embeddings[1]?.vector)
  })
})
