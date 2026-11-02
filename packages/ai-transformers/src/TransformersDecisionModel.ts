import { Context, Effect, Layer } from 'effect'
import type { Schema, Scope } from 'effect'
import { dual } from 'effect/Function'
import { Model as AiModel, DecisionModel } from 'effect/ai'
import type { AiError } from 'effect/ai'

import * as DecisionQuestions from './DecisionQuestions'
import type { DecisionOptions, ModelInfo } from './Protocol'
import { TransformersClient } from './TransformersClient'
import type { TransformersClientService } from './TransformersClient'
import type { TransformersError } from './TransformersError'
import { toSpec } from './internal/modelSpec'
import type { SpecConfig } from './internal/modelSpec'
import * as Residency from './internal/residency'

/**
 * The `effect/ai` `DecisionModel` backed by a typed-decision model running
 * in Transformers.js: kev (Qwen3 with a pointer head, `kev-0.6b` and
 * `kev-4b`) or open-jev (DeBERTa-v3-large), open reproductions of the shape
 * of TypeSafe's Jev. It is the on-device counterpart of
 * `@effect/ai-typesafe`: the same `Decision` definitions run unchanged.
 *
 * ```ts
 * const Triage = Decision.make({
 *   input: Schema.String,
 *   decisions: {
 *     refund: Decision.probability({ instructions: 'The customer asks for a refund' }),
 *   },
 * })
 *
 * DecisionModel.decide(Triage, { input: 'I was charged twice, give me my money back' }).pipe(
 *   Effect.provide(TransformersDecisionModel.model('kev-0.6b')),
 *   Effect.provide(TransformersEngine.layer),
 * )
 * ```
 *
 * One `decide` is one forward pass: every decision of the definition is
 * scored at once and nothing is generated, so an answer is always one of
 * the given options. The encoded input becomes the state text through
 * `DecisionQuestions.render` (or `renderState`); see `DecisionQuestions` for
 * how decisions become questions and distributions become answers. A state
 * longer than the model's budget is cut unless `truncation` is `error`.
 *
 * Build it like the other providers: `model(...)` for an `AiModel` to
 * `Effect.provide`, `layer(...)` when composing layers, `withConfigOverride`
 * for scoped request tweaks. Everything runs through `TransformersClient`, so
 * the engine may live in the page, a worker or a service worker.
 *
 * @module
 */

/** The built-in model aliases and the repositories they load. */
export const models = {
  /** 0.34 GB (q4f16). Qwen3-0.6B-Base; small and fast. */
  'kev-0.6b': 'onnx-community/kev-0.6b-ONNX',
  /** 2.3 GB (q4f16). Qwen3-4B-Base; the most accurate, needs a capable GPU. */
  'kev-4b': 'onnx-community/kev-4b-ONNX',
  /** 0.35 GB (q4f16), 0.88 GB (fp16, its default). DeBERTa-v3-large; 512-token context. */
  'open-jev': 'onnx-community/open-jev-deberta-v3-large-ONNX',
} as const

export type Model = keyof typeof models

const isModel = (model: string): model is Model => Object.hasOwn(models, model)

/** The repository an alias stands for; any other string is used as the repository id. */
export const resolveModel = (model: Model | (string & {})): string =>
  isModel(model) ? models[model] : model

/** Loading and decision options. */
export interface ConfigService extends Omit<SpecConfig, 'architecture'> {
  /** Softmax temperature; the model's calibrated one by default (open-jev 1.05, kev 1). */
  readonly temperature?: number | undefined
  /** State tokens kept at most; the model's limit by default (open-jev 256, kev 8192). */
  readonly maxStateTokens?: number | undefined
  /** Context limit: the whole sequence for open-jev (512), the state plus one question for kev (8192). */
  readonly maxLength?: number | undefined
  /** `cut` (the default) drops the state tokens that do not fit; `error` fails the request instead. */
  readonly truncation?: 'cut' | 'error' | undefined
  /** The state text for the JSON-encoded input; `DecisionQuestions.render` by default. */
  readonly renderState?: ((state: Schema.Json) => string) | undefined
}

/**
 * Scoped configuration overrides for decision requests, merged over the
 * constructor config at request time. Provide it with `withConfigOverride`.
 */
export class Config extends Context.Service<Config, ConfigService>()(
  '@robotina/ai-transformers/TransformersDecisionModel/Config',
) {}

/** What `make`, `layer` and `load` need to know about the model. */
export interface Options {
  /** An alias from `models`, a Hugging Face repository id, or a path under `TransformersConfig.localModelPath`. */
  readonly model: Model | (string & {})
  readonly config?: ConfigService | undefined
}

const MODULE = 'TransformersDecisionModel'

const resolveConfig = (
  providerConfig: ConfigService | undefined,
): Effect.Effect<ConfigService> =>
  Effect.contextWith((services: Context.Context<never>) =>
    Effect.succeed({
      ...providerConfig,
      ...Context.getOrUndefined(services, Config),
    }),
  )

/** The request options the config sets, without `undefined` keys. */
const decisionOptions = (config: ConfigService): DecisionOptions => ({
  ...(config.temperature === undefined
    ? {}
    : { temperature: config.temperature }),
  ...(config.maxStateTokens === undefined
    ? {}
    : { maxStateTokens: config.maxStateTokens }),
  ...(config.maxLength === undefined ? {} : { maxLength: config.maxLength }),
  ...(config.truncation === undefined ? {} : { truncation: config.truncation }),
})

const toAiError =
  (method: string) =>
  (error: TransformersError): AiError.AiError =>
    error.toAiError(MODULE, method)

/** What every request needs from the provider that was built. */
interface Provider {
  readonly client: TransformersClientService
  readonly modelId: string
  readonly config: ConfigService | undefined
}

const decide = Effect.fnUntraced(
  function* (
    provider: Provider,
    {
      state,
      decisions,
    }: DecisionModel.ProviderOptions<DecisionQuestions.ScoredDecision>,
  ) {
    const config = yield* resolveConfig(provider.config)
    const renderState = config.renderState ?? DecisionQuestions.render
    const response = yield* provider.client.decide({
      model: toSpec(provider.modelId, 'decision', config),
      state: renderState(state),
      questions: DecisionQuestions.toQuestions(decisions),
      options: decisionOptions(config),
    })
    yield* Effect.annotateCurrentSpan({
      'transformers.decision.state_tokens': response.stateTokens,
      'transformers.decision.state_truncated': response.stateTruncated,
    })
    return {
      answers: DecisionQuestions.toAnswers(decisions, response.probabilities),
      // A forward pass reads the sequence and generates nothing.
      usage: { inputTokens: response.inputTokens, outputTokens: 0 },
    } satisfies DecisionModel.ProviderResponse
  },
  Effect.mapError(toAiError('decide')),
)

/**
 * Creates the decision model service. The model starts loading at once and
 * stays resident while the scope lives; the first `decide` waits for it.
 * Each request merges the `Config` service in its context over the
 * constructor config. Fails with `AiError`: engine failures map through
 * `TransformersError.toAiError` (input that does not fit the model is an
 * `InvalidRequestError`), and answers `DecisionModel` cannot validate are an
 * `InvalidOutputError`.
 */
export const make = Effect.fnUntraced(function* ({ model, config }: Options) {
  const client = yield* TransformersClient
  const provider: Provider = { client, modelId: resolveModel(model), config }
  yield* Residency.hold(
    client,
    toSpec(provider.modelId, 'decision', config ?? {}),
  )
  return yield* DecisionModel.make({
    decide: options => decide(provider, options),
  })
})

/** Provides `DecisionModel.DecisionModel` from a `TransformersClient`. */
export const layer = (
  options: Options,
): Layer.Layer<DecisionModel.DecisionModel, never, TransformersClient> =>
  Layer.effect(DecisionModel.DecisionModel, make(options))

/**
 * An `AiModel` for `Effect.provide`, exposing `ProviderName` (`transformers`)
 * and `ModelName` (the alias or repository as given).
 */
export const model = (
  model: Model | (string & {}),
  config?: ConfigService,
): AiModel.Model<
  'transformers',
  DecisionModel.DecisionModel,
  TransformersClient
> => AiModel.make('transformers', model, layer({ model, config }))

/**
 * Loads the model now, for pre-downloading while showing progress. The handle
 * lives in the scope; the returned info says what was loaded (its
 * `architecture` is the family, `kev` or `open-jev`).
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
    client.load(toSpec(resolveModel(model), 'decision', config ?? {})),
  )

/**
 * Runs an effect with decision config overrides. Overrides merge over the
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
