import { Context, Effect, Layer, Scope, Stream } from 'effect'

import {
  TransformersClient,
  TransformersConfigLayer,
} from '@robotina/ai-transformers'
import type { Protocol } from '@robotina/ai-transformers'
import { TransformersEngine } from '@robotina/ai-transformers/engine'

import { toSpec } from '../domain/Model'
import type { DecisionEngineModel, LanguageModel } from '../domain/Model'
import { MeasureError } from './MeasureError'
import type { DecisionRuntime, LanguageRuntime } from './Runtime'

/**
 * The app's own engine as a runtime: a model benchmarked here goes through
 * the code that serves it in the app, in a dedicated worker as it does there.
 *
 * @module
 */

const engine = TransformersEngine.layer.pipe(
  Layer.provide(
    TransformersConfigLayer.layer({
      wasmPaths: '/ort/',
      device: 'webgpu',
      logLevel: 'error',
    }),
  ),
)

const toMeasureError = (error: { readonly message: string }): MeasureError =>
  new MeasureError({ detail: error.message })

/** Builds the engine and loads the model; both live in the current scope. */
const acquire = Effect.fnUntraced(function* (spec: Protocol.ModelSpec) {
  const context = yield* Layer.build(engine)
  const client = Context.get(context, TransformersClient)
  yield* client.load(spec).pipe(Effect.mapError(toMeasureError))
  const downloadBytes = client.cachedFiles(spec.modelId).pipe(
    Effect.map(files =>
      files.reduce((total, file) => total + (file.size ?? 0), 0),
    ),
    Effect.mapError(toMeasureError),
  )
  return { client, downloadBytes }
})

export const decision = (
  model: DecisionEngineModel,
): Effect.Effect<DecisionRuntime, MeasureError, Scope.Scope> =>
  Effect.gen(function* () {
    const spec = toSpec(model, 'decision')
    const { client, downloadBytes } = yield* acquire(spec)
    return {
      downloadBytes,
      decide: ({ state, questions }) =>
        client
          .decide({ model: spec, state, questions, options: {} })
          .pipe(Effect.mapError(toMeasureError)),
    }
  })

export const language = (
  model: LanguageModel,
): Effect.Effect<LanguageRuntime, MeasureError, Scope.Scope> =>
  Effect.gen(function* () {
    const spec = toSpec(model, 'text-generation')
    const { client, downloadBytes } = yield* acquire(spec)
    const template =
      model.enableThinking === undefined
        ? {}
        : { enableThinking: model.enableThinking }
    return {
      downloadBytes,
      generate: request =>
        Effect.suspend(() => {
          const start = performance.now()
          let firstText: number | undefined
          return client.generate({ ...request, model: spec, template }).pipe(
            Stream.tap(event =>
              Effect.sync(() => {
                if (event._tag === 'TextDelta' && firstText === undefined) {
                  firstText = performance.now()
                }
              }),
            ),
            Stream.runLast,
            Effect.mapError(toMeasureError),
            Effect.flatMap(last =>
              last._tag === 'Some' && last.value._tag === 'Finish'
                ? Effect.succeed({
                    inputTokens: last.value.inputTokens,
                    outputTokens: last.value.outputTokens,
                    firstTextMillis: (firstText ?? performance.now()) - start,
                    totalMillis: performance.now() - start,
                    reason: last.value.reason,
                    text: last.value.text,
                  })
                : Effect.fail(
                    new MeasureError({
                      detail: 'the generation ended without a Finish event',
                    }),
                  ),
            ),
          )
        }),
    }
  })
