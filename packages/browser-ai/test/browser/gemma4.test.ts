import { Effect, Layer, Stream } from 'effect'
import { LanguageModel } from 'effect/ai'
import type { Response } from 'effect/ai'
import { describe, expect, it } from 'vitest'

import * as TransformersEngine from '../../src/TransformersEngine'
import { smokeOnly } from '../../src/testing/models'
import {
  Gemma,
  GemmaThinking,
  describeImage,
  person,
  transcribe,
  trip,
  weather,
  withGemma,
} from './fixtures/gemma4Examples'

/**
 * Gemma 4 E2B end to end: the README's examples (`fixtures/gemma4Examples.ts`
 * is their code), run for real. One model takes text, images and audio, calls
 * tools through its own `<|tool_call>` syntax and thinks in a `<|channel>`
 * block, so this file is the reference for what the provider handles on a
 * current multimodal model.
 */

/** A PNG of a solid colour, drawn with `OffscreenCanvas`. */
const solidPng = async (color: string, size = 128): Promise<Uint8Array> => {
  const canvas = new OffscreenCanvas(size, size)
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('no 2d context')
  context.fillStyle = color
  context.fillRect(0, 0, size, size)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new Uint8Array(await blob.arrayBuffer())
}

describe.skipIf(smokeOnly())('Gemma 4 E2B', () => {
  it('answers a plain question', async () => {
    const response = await Effect.runPromise(
      LanguageModel.generateText({
        prompt:
          'What is the capital city of France? Answer with the city name.',
      }).pipe(withGemma),
    )
    expect(response.text.toLowerCase()).toContain('paris')
    expect(response.finishReason).toBe('stop')
  }, 1_200_000)

  it('calls a tool with its native syntax and gets the result back', async () => {
    const result = await Effect.runPromise(weather)
    expect(result.finishReason).toBe('tool-calls')
    expect(JSON.stringify(result.calls).toLowerCase()).toContain('paris')
    expect(JSON.stringify(result.results)).toContain('21')
  }, 600_000)

  it('thinks before answering when thinking is enabled', async () => {
    // `trip` logs its parts; the same stream is collected here to assert on it.
    await Effect.runPromise(trip)
    const parts = await Effect.runPromise(
      LanguageModel.streamText({
        prompt:
          'A train leaves at 9:40 and arrives at 11:05. How many minutes is the trip? Answer with the number.',
      }).pipe(
        Stream.runCollect,
        Effect.provide(Layer.provide(GemmaThinking, TransformersEngine.layer)),
        Effect.scoped,
      ),
    )
    const types = parts.map(part => part.type)
    expect(types).toContain('reasoning-delta')
    expect(types.indexOf('reasoning-end')).toBeLessThan(
      types.indexOf('text-start'),
    )
    const text = parts
      .filter(
        (part): part is Response.TextDeltaPart => part.type === 'text-delta',
      )
      .map(part => part.delta)
      .join('')
    expect(text).toContain('85')
  }, 1_200_000)

  it('describes an image', async () => {
    const text = await Effect.runPromise(
      describeImage(await solidPng('#ff0000')),
    )
    expect(text.toLowerCase()).toContain('red')
  }, 600_000)

  it('transcribes audio given as a URL', async () => {
    const text = await Effect.runPromise(transcribe)
    expect(text.toLowerCase()).toContain('country')
  }, 600_000)

  it('extracts a structured object', async () => {
    const value = await Effect.runPromise(person)
    expect(value.name.toLowerCase()).toContain('marie')
    expect(value.age).toBe(34)
    expect(value.city.toLowerCase()).toContain('lyon')
  }, 600_000)

  it('keeps the shared model layer usable', async () => {
    const response = await Effect.runPromise(
      LanguageModel.generateText({ prompt: 'Say hi.' }).pipe(withGemma),
    )
    expect(response.text.length).toBeGreaterThan(0)
    expect(Gemma.provider).toBe('transformers')
  }, 600_000)
})
