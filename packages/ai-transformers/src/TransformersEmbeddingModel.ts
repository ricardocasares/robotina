import { Array as Arr, Context, Effect, Layer } from 'effect'
import type { Scope } from 'effect'
import { dual } from 'effect/Function'
import { Model as AiModel, EmbeddingModel } from 'effect/ai'
import type { AiError } from 'effect/ai'

import type { ModelInfo, Pooling } from './Protocol'
import { TransformersClient } from './TransformersClient'
import type { TransformersClientService } from './TransformersClient'
import type { TransformersError } from './TransformersError'
import { toSpec } from './internal/modelSpec'
import type { SpecConfig } from './internal/modelSpec'
import * as Residency from './internal/residency'

/**
 * The `effect/ai` `EmbeddingModel` backed by a Transformers.js
 * feature-extraction model (`Xenova/all-MiniLM-L6-v2`,
 * `onnx-community/embeddinggemma-300m-ONNX`, …). Build it like the OpenAI
 * provider: `model(...)` for an `AiModel` to `Effect.provide`, `layer(...)`
 * when composing layers, `withConfigOverride` for scoped request tweaks.
 * Everything runs through `TransformersClient`, so the engine may live in the
 * page, a worker or a service worker.
 *
 * @module
 */

/** Loading and embedding options. */
export interface ConfigService extends SpecConfig {
  /** How token vectors are pooled into one; `mean` by default. */
  readonly pooling?: Pooling | undefined
  /** L2-normalise the vectors (cosine similarity becomes a dot product); on by default. */
  readonly normalize?: boolean | undefined
  /** Inputs per engine call; longer `embedMany` inputs are chunked. 32 by default. */
  readonly maxBatchSize?: number | undefined
}

/**
 * Scoped configuration overrides for embedding requests, merged over the
 * constructor config at request time. Provide it with `withConfigOverride`.
 */
export class Config extends Context.Service<Config, ConfigService>()(
  '@robotina/ai-transformers/TransformersEmbeddingModel/Config',
) {}

export interface Options {
  /** Hugging Face repository id, or a path under `TransformersConfig.localModelPath`. */
  readonly model: string
  readonly config?: ConfigService | undefined
}

const MODULE = 'TransformersEmbeddingModel'
const DEFAULT_BATCH_SIZE = 32

const resolveConfig = (
  providerConfig: ConfigService | undefined,
): Effect.Effect<ConfigService> =>
  Effect.contextWith((services: Context.Context<never>) =>
    Effect.succeed({
      ...providerConfig,
      ...Context.getOrUndefined(services, Config),
    }),
  )

const embedBatches = (
  client: TransformersClientService,
  modelId: string,
  config: ConfigService,
  inputs: ReadonlyArray<string>,
) =>
  Effect.forEach(
    Arr.chunksOf(inputs, config.maxBatchSize ?? DEFAULT_BATCH_SIZE),
    batch =>
      client.embed({
        model: toSpec(modelId, 'feature-extraction', config),
        inputs: batch,
        pooling: config.pooling ?? 'mean',
        normalize: config.normalize ?? true,
      }),
  )

const toAiError =
  (method: string) =>
  (error: TransformersError): AiError.AiError =>
    error.toAiError(MODULE, method)

/**
 * Creates the embedding model service. The model starts loading at once and
 * stays resident while the scope lives; the first `embed` waits for it.
 */
export const make = Effect.fnUntraced(function* ({
  model,
  config: providerConfig,
}: Options) {
  const client = yield* TransformersClient
  yield* Residency.hold(
    client,
    toSpec(model, 'feature-extraction', providerConfig ?? {}),
  )
  return yield* EmbeddingModel.make({
    embedMany: Effect.fnUntraced(
      function* ({ inputs }) {
        const config = yield* resolveConfig(providerConfig)
        const responses = yield* embedBatches(client, model, config, inputs)
        return {
          results: responses.flatMap(response =>
            response.embeddings.map(vector => Array.from(vector)),
          ),
          usage: {
            inputTokens: responses.reduce(
              (total, response) => total + response.inputTokens,
              0,
            ),
          },
        }
      },
      Effect.mapError(toAiError('embedMany')),
    ),
  })
})

/** Provides `EmbeddingModel.EmbeddingModel` from a `TransformersClient`. */
export const layer = (
  options: Options,
): Layer.Layer<EmbeddingModel.EmbeddingModel, never, TransformersClient> =>
  Layer.effect(EmbeddingModel.EmbeddingModel, make(options))

/**
 * An `AiModel` for `Effect.provide`, exposing `ProviderName` (`transformers`)
 * and `ModelName`. Use `modelWithDimensions` when the program also needs
 * `EmbeddingModel.Dimensions`.
 */
export const model = (
  model: string,
  config?: ConfigService,
): AiModel.Model<
  'transformers',
  EmbeddingModel.EmbeddingModel,
  TransformersClient
> => AiModel.make('transformers', model, layer({ model, config }))

/** As `model`, also providing `EmbeddingModel.Dimensions`. */
export const modelWithDimensions = (
  model: string,
  dimensions: number,
  config?: ConfigService,
): AiModel.Model<
  'transformers',
  EmbeddingModel.EmbeddingModel | EmbeddingModel.Dimensions,
  TransformersClient
> =>
  AiModel.make(
    'transformers',
    model,
    Layer.merge(
      layer({ model, config }),
      Layer.succeed(EmbeddingModel.Dimensions, dimensions),
    ),
  )

/**
 * Loads the model now, for pre-downloading while showing progress. The handle
 * lives in the scope; the returned info says what was loaded.
 */
export const load = ({
  model,
  config,
}: Options): Effect.Effect<
  ModelInfo,
  TransformersError,
  TransformersClient | Scope.Scope
> =>
  Effect.flatMap(TransformersClient, client =>
    client.load(toSpec(model, 'feature-extraction', config ?? {})),
  )

/**
 * Runs an effect with embedding config overrides. Overrides merge over the
 * config already in scope, then over the constructor config.
 */
export const withConfigOverride: {
  (
    overrides: ConfigService,
  ): <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, Exclude<R, Config>>
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
    overrides: ConfigService,
  ): Effect.Effect<A, E, Exclude<R, Config>>
} = dual(2, <A, E, R>(self: Effect.Effect<A, E, R>, overrides: ConfigService) =>
  Effect.flatMap(Effect.serviceOption(Config), current =>
    Effect.provideService(self, Config, {
      ...(current._tag === 'Some' ? current.value : {}),
      ...overrides,
    }),
  ),
)
