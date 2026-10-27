import { Effect, Layer } from 'effect'
import { LanguageModel, Prompt } from 'effect/ai'
import { describe, expect, it } from 'vitest'

import type { TransformersClient } from '../../src/TransformersClient'
import * as TransformersEngine from '../../src/TransformersEngine'
import * as TransformersLanguageModel from '../../src/TransformersLanguageModel'
import { SMOLVLM, TINY_MULTIMODAL, smokeOnly } from '../../src/testing/models'

/**
 * Vision and audio through the provider: a real small VLM describes a
 * generated image, and the tiny random Gemma 3n exercises the audio path.
 */

/** A PNG of a solid colour, drawn with `OffscreenCanvas`. */
const solidPng = async (color: string, size = 96): Promise<Uint8Array> => {
  const canvas = new OffscreenCanvas(size, size)
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('no 2d context')
  context.fillStyle = color
  context.fillRect(0, 0, size, size)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new Uint8Array(await blob.arrayBuffer())
}

/** One second of a 440 Hz sine as 16-bit PCM WAV at 16 kHz. */
const sineWav = (): Uint8Array => {
  const rate = 16000
  const samples = rate
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++)
      view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, samples * 2, true)
  for (let i = 0; i < samples; i++) {
    view.setInt16(
      44 + i * 2,
      Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000),
      true,
    )
  }
  return bytes
}

const run = <A, E>(
  effect: Effect.Effect<A, E, LanguageModel.LanguageModel>,
  model: Layer.Layer<LanguageModel.LanguageModel, never, TransformersClient>,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(Layer.provide(model, TransformersEngine.layer)),
      Effect.scoped,
    ),
  )

describe.skipIf(smokeOnly())('TransformersLanguageModel with SmolVLM', () => {
  it('describes an image', async () => {
    const image = await solidPng('#ff0000')
    const response = await run(
      LanguageModel.generateText({
        prompt: Prompt.make([
          {
            role: 'user',
            content: [
              { type: 'file', mediaType: 'image/png', data: image },
              {
                type: 'text',
                text: 'What colour is this image? Answer in one word.',
              },
            ],
          },
        ]),
      }),
      TransformersLanguageModel.model(SMOLVLM, {
        // The per-file quantisation the Hugging Face demo uses; q4f16 for
        // every file makes this model emit blank lines.
        dtype: {
          embed_tokens: 'fp16',
          vision_encoder: 'q4',
          decoder_model_merged: 'q4',
        },
        generation: { maxNewTokens: 24 },
      }),
    )
    expect(response.text.toLowerCase()).toContain('red')
    expect(response.finishReason).toBe('stop')
  })
})

describe('TransformersLanguageModel with the tiny multimodal model', () => {
  const Tiny = TransformersLanguageModel.model(TINY_MULTIMODAL, {
    // The fp16 files of this repository fail to create a session (mixed
    // float16 and float32 inputs in one node); fp32 works everywhere.
    dtype: 'fp32',
    generation: { maxNewTokens: 4 },
  })

  it('accepts an image and audio in one prompt', async () => {
    const image = await solidPng('#00ff00', 32)
    const response = await run(
      LanguageModel.generateText({
        prompt: Prompt.make([
          {
            role: 'user',
            content: [
              { type: 'file', mediaType: 'image/png', data: image },
              { type: 'file', mediaType: 'audio/wav', data: sineWav() },
              { type: 'text', text: 'Describe what you see and hear.' },
            ],
          },
        ]),
      }),
      Tiny,
    )
    expect(['stop', 'length']).toContain(response.finishReason)
    expect(response.usage.inputTokens.total).toBeGreaterThan(0)
  })

  it('rejects media a text-only model cannot take', async () => {
    const image = await solidPng('#0000ff', 32)
    const error = await run(
      LanguageModel.generateText({
        prompt: Prompt.make([
          {
            role: 'user',
            content: [
              { type: 'file', mediaType: 'image/png', data: image },
              { type: 'text', text: 'What is this?' },
            ],
          },
        ]),
      }).pipe(Effect.flip),
      TransformersLanguageModel.model(
        'hf-internal-testing/tiny-random-LlamaForCausalLM',
        {
          dtype: 'fp32',
        },
      ),
    )
    expect(error._tag).toBe('AiError')
    expect(error.reason._tag).toBe('InvalidRequestError')
  })
})
