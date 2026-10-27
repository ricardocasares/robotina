import { Effect, Layer, Schema, Stream } from 'effect'
import { Model as AiModel, LanguageModel, Tool, Toolkit } from 'effect/ai'
import type { Response } from 'effect/ai'
import { describe, expect, it } from 'vitest'

import type { TransformersClient } from '../../src/TransformersClient'
import * as TransformersEngine from '../../src/TransformersEngine'
import * as TransformersLanguageModel from '../../src/TransformersLanguageModel'
import { QWEN3, smokeOnly } from '../../src/testing/models'

/**
 * The language model provider end to end on real models: `effect/ai`'s
 * `LanguageModel` service backed by the engine. Qwen3 has a chat template with
 * tools and thinking; forcing `toolCalling: 'prompt'` on it exercises the
 * prompted fallback. Assertions are loose on purpose: small models are not
 * reliable, so they check shapes, parts and clearly steered behaviour.
 */

const Engine = TransformersEngine.layer

const GetWeather = Tool.make('get_weather', {
  description: 'Get the current weather for a city',
  parameters: Schema.Struct({
    city: Schema.String.annotate({ description: 'The city name' }),
  }),
  success: Schema.Struct({ city: Schema.String, temperatureC: Schema.Number }),
})

const WeatherToolkit = Toolkit.make(GetWeather)

const WeatherToolkitLayer = WeatherToolkit.toLayer(
  Effect.succeed(
    WeatherToolkit.of({
      get_weather: ({ city }) => Effect.succeed({ city, temperatureC: 21 }),
    }),
  ),
)

/** Qwen3 thinks unless told not to; most tests want the answer straight away. */
const Qwen = TransformersLanguageModel.model(QWEN3, {
  dtype: 'q4f16',
  enableThinking: false,
  generation: { maxNewTokens: 160 },
})

/**
 * Thinking mode with greedy decoding loops ("17 + 25. Let me add 17 and
 * 25…" until the token limit); Qwen recommends sampling for it.
 */
const QwenThinking = TransformersLanguageModel.model(QWEN3, {
  dtype: 'q4f16',
  enableThinking: true,
  generation: {
    maxNewTokens: 1024,
    doSample: true,
    temperature: 0.6,
    topP: 0.95,
    topK: 20,
  },
})

/** The same model told to call tools through the system prompt, not its template. */
const QwenPrompted = TransformersLanguageModel.model(QWEN3, {
  dtype: 'q4f16',
  enableThinking: false,
  toolCalling: 'prompt',
  generation: { maxNewTokens: 160 },
})

type Provided =
  | LanguageModel.LanguageModel
  | AiModel.ProviderName
  | AiModel.ModelName
  | Tool.HandlersFor<(typeof WeatherToolkit)['tools']>

const run = <A, E>(
  effect: Effect.Effect<A, E, Provided>,
  model: Layer.Layer<
    LanguageModel.LanguageModel | AiModel.ProviderName | AiModel.ModelName,
    never,
    TransformersClient
  >,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.merge(Layer.provide(model, Engine), WeatherToolkitLayer),
      ),
      Effect.scoped,
    ),
  )

describe.skipIf(smokeOnly())('TransformersLanguageModel with Qwen3', () => {
  it('generates text', async () => {
    const response = await run(
      LanguageModel.generateText({
        prompt:
          'What is the capital city of France? Answer with the city name.',
      }),
      Qwen,
    )
    expect(response.text.toLowerCase()).toContain('paris')
    expect(response.finishReason).toBe('stop')
    expect(response.usage.inputTokens.total).toBeGreaterThan(0)
    expect(response.usage.outputTokens.total).toBeGreaterThan(0)
  })

  it('streams text parts in order', async () => {
    const parts = await run(
      LanguageModel.streamText({
        prompt: 'Count from one to five, separated by commas.',
      }).pipe(Stream.runCollect),
      Qwen,
    )
    const types = parts.map(part => part.type)
    expect(types[0]).toBe('response-metadata')
    expect(types.at(-1)).toBe('finish')
    expect(types).toContain('text-start')
    expect(types).toContain('text-delta')
    expect(types).toContain('text-end')
    const text = parts
      .filter(
        (part): part is Response.TextDeltaPart => part.type === 'text-delta',
      )
      .map(part => part.delta)
      .join('')
    expect(text).toMatch(/3|three/i)
  })

  it('separates reasoning from the answer when thinking is enabled', async () => {
    const response = await run(
      LanguageModel.generateText({
        prompt: 'What is 17 + 25? Answer with the number only.',
      }),
      QwenThinking,
    )
    const reasoning = response.content.filter(part => part.type === 'reasoning')
    expect(reasoning.length).toBeGreaterThan(0)
    expect(response.text).toContain('42')
    expect(response.text).not.toContain('<think>')
  })

  it('calls a tool through the chat template and resolves it', async () => {
    const response = await run(
      LanguageModel.generateText({
        prompt: 'What is the weather in Paris right now? Use the tool.',
        toolkit: WeatherToolkit,
      }),
      Qwen,
    )
    expect(response.toolCalls.length).toBeGreaterThan(0)
    expect(response.toolCalls[0]?.name).toBe('get_weather')
    expect(
      JSON.stringify(response.toolCalls[0]?.params).toLowerCase(),
    ).toContain('paris')
    expect(response.toolResults.length).toBe(response.toolCalls.length)
    expect(response.toolResults[0]?.isFailure).toBe(false)
    expect(response.finishReason).toBe('tool-calls')
  })

  it('generates a structured object with constrained decoding', async () => {
    const Person = Schema.Struct({
      name: Schema.String,
      age: Schema.Number,
      city: Schema.String,
    })
    const response = await run(
      LanguageModel.generateObject({
        prompt:
          'Extract the person: "Marie is a 34 year old engineer who lives in Lyon."',
        schema: Person,
        objectName: 'person',
      }),
      Qwen,
    )
    expect(response.value.name.toLowerCase()).toContain('marie')
    expect(response.value.age).toBe(34)
    expect(response.value.city.toLowerCase()).toContain('lyon')
  })
})

describe.skipIf(smokeOnly())('TransformersLanguageModel prompted tools', () => {
  it('calls a tool through the prompted fallback', async () => {
    const response = await run(
      LanguageModel.generateText({
        prompt:
          'What is the weather in Berlin? You must use the get_weather tool.',
        toolkit: WeatherToolkit,
        toolChoice: 'required',
      }),
      QwenPrompted,
    )
    expect(response.toolCalls[0]?.name).toBe('get_weather')
    expect(
      JSON.stringify(response.toolCalls[0]?.params).toLowerCase(),
    ).toContain('berlin')
  })
})
