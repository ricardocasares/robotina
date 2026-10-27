import { Effect, Layer, Schema, Stream } from 'effect'
import { LanguageModel, Prompt, Tool, Toolkit } from 'effect/ai'

import * as TransformersEngine from '../../../src/TransformersEngine'
import * as TransformersLanguageModel from '../../../src/TransformersLanguageModel'

/**
 * The code of the README's "Examples with Gemma 4" section, verbatim apart
 * from the import paths, so the README is proven by `gemma4.test.ts`. Edit
 * both together.
 */

export const Gemma = TransformersLanguageModel.model(
  'onnx-community/gemma-4-E2B-it-ONNX',
  {
    dtype: 'q4f16',
    enableThinking: false, // the chat template thinks unless told not to
    generation: { maxNewTokens: 256 },
  },
)

export const withGemma = <A, E>(
  program: Effect.Effect<A, E, LanguageModel.LanguageModel>,
) =>
  program.pipe(
    Effect.provide(Layer.provide(Gemma, TransformersEngine.layer)),
    Effect.scoped,
  )

// --- Tool calling ----------------------------------------------------------

const GetWeather = Tool.make('get_weather', {
  description: 'Get the current weather for a city',
  parameters: Schema.Struct({ city: Schema.String }),
  success: Schema.Struct({ city: Schema.String, temperatureC: Schema.Number }),
})
const Weather = Toolkit.make(GetWeather)
const WeatherLive = Weather.toLayer(
  Weather.of({
    get_weather: ({ city }) => Effect.succeed({ city, temperatureC: 21 }),
  }),
)

export const weather = LanguageModel.generateText({
  prompt: 'What is the weather in Paris right now? Use the tool.',
  toolkit: Weather,
}).pipe(
  Effect.map(response => ({
    calls: response.toolCalls.map(call => call.params), // [{ city: 'Paris' }]
    results: response.toolResults.map(result => result.result),
    finishReason: response.finishReason, // 'tool-calls'
  })),
  Effect.provide(WeatherLive),
  withGemma,
)

// --- Thinking ----------------------------------------------------------------

export const GemmaThinking = TransformersLanguageModel.model(
  'onnx-community/gemma-4-E2B-it-ONNX',
  {
    dtype: 'q4f16',
    enableThinking: true,
    generation: { maxNewTokens: 1024 },
  },
)

export const trip = LanguageModel.streamText({
  prompt:
    'A train leaves at 9:40 and arrives at 11:05. How many minutes is the trip?',
}).pipe(
  Stream.runForEach(part =>
    part.type === 'reasoning-delta'
      ? Effect.log(`thinking: ${part.delta}`)
      : part.type === 'text-delta'
        ? Effect.log(`answer: ${part.delta}`)
        : Effect.void,
  ),
  Effect.provide(Layer.provide(GemmaThinking, TransformersEngine.layer)),
  Effect.scoped,
)

// --- Images and audio --------------------------------------------------------

export const describeImage = (png: Uint8Array) =>
  LanguageModel.generateText({
    prompt: Prompt.make([
      {
        role: 'user',
        content: [
          { type: 'file', mediaType: 'image/png', data: png },
          {
            type: 'text',
            text: 'What colour is this image? Answer in one word.',
          },
        ],
      },
    ]),
  }).pipe(
    Effect.map(response => response.text),
    withGemma,
  )

export const transcribe = LanguageModel.generateText({
  prompt: Prompt.make([
    {
      role: 'user',
      content: [
        {
          type: 'file',
          mediaType: 'audio/wav',
          data: new URL(
            'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav',
          ),
        },
        { type: 'text', text: 'Transcribe this audio verbatim.' },
      ],
    },
  ]),
}).pipe(
  Effect.map(response => response.text),
  withGemma,
)

// --- Structured output -------------------------------------------------------

const Person = Schema.Struct({
  name: Schema.String,
  age: Schema.Number,
  city: Schema.String,
})

export const person = LanguageModel.generateObject({
  prompt:
    'Extract the person: "Marie is a 34 year old engineer who lives in Lyon."',
  schema: Person,
  objectName: 'person',
}).pipe(
  Effect.map(response => response.value),
  withGemma,
)
