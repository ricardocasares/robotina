import { Effect, Fiber, Layer, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { defaultGenerationOptions } from '../../src/Protocol'
import type {
  ChatMessage,
  GenerateEvent,
  GenerateRequest,
  ModelSpec,
  ProgressEvent,
} from '../../src/Protocol'
import { TransformersClient } from '../../src/TransformersClient'
import * as TransformersConfig from '../../src/TransformersConfig'
import * as TransformersEngine from '../../src/TransformersEngine'
import { TINY_MULTIMODAL, TINY_TEXT } from '../../src/testing/models'

// fp32: the fp16 ONNX files of this repository mix float16 and float32
// inputs in one node, so ONNX Runtime refuses to create their sessions.
const gemma: ModelSpec = {
  modelId: TINY_MULTIMODAL,
  task: 'text-generation',
  dtype: 'fp32',
  device: 'webgpu',
}

const tiny: ModelSpec = {
  modelId: TINY_TEXT,
  task: 'text-generation',
  dtype: 'fp32',
}

const run = <A, E>(effect: Effect.Effect<A, E, TransformersClient>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        TransformersEngine.layer.pipe(
          Layer.provide(TransformersConfig.layer({})),
        ),
      ),
    ),
  )

const request = (
  model: ModelSpec,
  messages: ReadonlyArray<ChatMessage>,
): GenerateRequest => ({
  model,
  messages,
  options: { ...defaultGenerationOptions, maxNewTokens: 4 },
  template: {},
})

const collect = (input: GenerateRequest) =>
  Effect.flatMap(TransformersClient, client =>
    Stream.runCollect(client.generate(input)),
  )

const finishOf = (events: ReadonlyArray<GenerateEvent>) => {
  expect(events.filter(event => event._tag === 'Finish')).toHaveLength(1)
  const last = events.at(-1)
  if (last?._tag !== 'Finish')
    throw new Error('the stream did not end with Finish')
  return last
}

/** A 32×32 PNG drawn in the test. */
const pngBytes = async (): Promise<Uint8Array<ArrayBuffer>> => {
  const canvas = new OffscreenCanvas(32, 32)
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('no 2d context')
  context.fillStyle = '#c33'
  context.fillRect(0, 0, 32, 32)
  context.fillStyle = '#33c'
  context.fillRect(8, 8, 16, 16)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new Uint8Array(await blob.arrayBuffer())
}

/** One second of a 440 Hz sine at 16 kHz. */
const tone = (): Float32Array =>
  Float32Array.from(
    { length: 16000 },
    (_, index) => Math.sin((2 * Math.PI * 440 * index) / 16000) * 0.5,
  )

describe('TransformersEngine with media', () => {
  it('loads a multimodal model as image-text-to-text', async () => {
    const progress = await run(
      Effect.gen(function* () {
        const client = yield* TransformersClient
        const events = yield* client.progress
        const fiber = yield* events.pipe(
          Stream.filter(event => event.modelId === TINY_MULTIMODAL),
          Stream.takeUntil(
            event =>
              event._tag === 'ModelReady' || event._tag === 'ModelFailed',
          ),
          Stream.runCollect,
          Effect.forkScoped,
        )
        yield* client.load(gemma)
        const progress: ReadonlyArray<ProgressEvent> = yield* Fiber.join(fiber)
        return progress
      }).pipe(Effect.scoped),
    )
    const ready = progress.at(-1)
    if (ready?._tag !== 'ModelReady') throw new Error('no ModelReady event')
    expect(ready.info).toMatchObject({
      architecture: 'image-text-to-text',
      modelType: 'gemma3n',
      modalities: { image: true, audio: true },
      chatTemplate: true,
    })
  })

  it('generates from an image', async () => {
    const data = await pngBytes()
    const events = await run(
      collect(
        request(gemma, [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: { kind: 'bytes', data, mediaType: 'image/png' },
              },
              { type: 'text', text: 'What is in this picture?' },
            ],
          },
        ]),
      ),
    )
    expect(events[0]?._tag).toBe('Start')
    const finish = finishOf(events)
    // The image expands to its soft tokens in the prompt.
    expect(finish.inputTokens).toBeGreaterThan(256)
    expect(finish.outputTokens).toBeLessThanOrEqual(4)
  })

  it('generates from audio', async () => {
    const events = await run(
      collect(
        request(gemma, [
          {
            role: 'user',
            content: [
              { type: 'audio', samples: tone(), sampleRate: 16000 },
              { type: 'text', text: 'What do you hear?' },
            ],
          },
        ]),
      ),
    )
    expect(events[0]?._tag).toBe('Start')
    const finish = finishOf(events)
    expect(finish.inputTokens).toBeGreaterThan(188)
  })

  it('rejects media for a text-only model', async () => {
    const data = await pngBytes()
    const result = await run(
      Effect.result(
        collect(
          request(tiny, [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: { kind: 'bytes', data, mediaType: 'image/png' },
                },
                { type: 'text', text: 'What is in this picture?' },
              ],
            },
          ]),
        ),
      ),
    )
    if (result._tag !== 'Failure') throw new Error('the request succeeded')
    expect(result.failure.message).toContain('does not accept images')
    expect(result.failure.reason).toBe('UnsupportedInput')
  })
})
