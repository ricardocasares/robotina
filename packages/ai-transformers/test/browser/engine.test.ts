import { Effect, Fiber, Layer, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { defaultGenerationOptions } from '../../src/Protocol'
import type {
  GenerateEvent,
  GenerateRequest,
  ModelSpec,
  ProgressEvent,
} from '../../src/Protocol'
import { TransformersClient } from '../../src/TransformersClient'
import * as TransformersConfig from '../../src/TransformersConfig'
import type { TransformersConfigService } from '../../src/TransformersConfig'
import * as TransformersEngine from '../../src/TransformersEngine'
import { TransformersError } from '../../src/TransformersError'
import { MINILM, MINILM_DIMENSIONS, TINY_TEXT } from '../../src/testing/models'

const tiny: ModelSpec = {
  modelId: TINY_TEXT,
  task: 'text-generation',
  dtype: 'fp32',
}

const minilm: ModelSpec = {
  modelId: MINILM,
  task: 'feature-extraction',
  dtype: 'q8',
}

const run = <A, E>(
  effect: Effect.Effect<A, E, TransformersClient>,
  config: Partial<TransformersConfigService> = {},
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        TransformersEngine.layer.pipe(
          Layer.provide(TransformersConfig.layer(config)),
        ),
      ),
    ),
  )

const request = (
  options: Partial<GenerateRequest['options']> = {},
  rest: Partial<Omit<GenerateRequest, 'options'>> = {},
): GenerateRequest => ({
  model: tiny,
  messages: [{ role: 'user', content: 'Tell me a story about a cat.' }],
  options: { ...defaultGenerationOptions, ...options },
  template: {},
  ...rest,
})

const collect = (input: GenerateRequest) =>
  Effect.flatMap(TransformersClient, client =>
    Stream.runCollect(client.generate(input)),
  )

const deltas = (events: ReadonlyArray<GenerateEvent>): Array<string> =>
  events.flatMap(event => (event._tag === 'TextDelta' ? [event.text] : []))

const finishOf = (events: ReadonlyArray<GenerateEvent>) => {
  const finishes = events.filter(event => event._tag === 'Finish')
  expect(finishes).toHaveLength(1)
  const last = events.at(-1)
  if (last?._tag !== 'Finish')
    throw new Error('the stream did not end with Finish')
  return last
}

/** Subscribes, runs `effect`, and returns the events up to the load's end. */
const withProgress = <A, E>(
  modelId: string,
  effect: Effect.Effect<A, E, TransformersClient>,
) =>
  Effect.gen(function* () {
    const client = yield* TransformersClient
    const events = yield* client.progress
    const fiber = yield* events.pipe(
      Stream.filter(event => event.modelId === modelId),
      Stream.takeUntil(
        event => event._tag === 'ModelReady' || event._tag === 'ModelFailed',
      ),
      Stream.runCollect,
      Effect.forkScoped,
    )
    const result = yield* Effect.result(effect)
    const progress: ReadonlyArray<ProgressEvent> = yield* Fiber.join(fiber)
    return { result, progress }
  }).pipe(Effect.scoped)

const tags = (events: ReadonlyArray<ProgressEvent>): ReadonlySet<string> =>
  new Set(events.map(event => event._tag))

const norm = (vector: ReadonlyArray<number>) =>
  Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0))

const cosine = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
  a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0) /
  (norm(a) * norm(b))

describe('TransformersEngine', () => {
  it('reports the runtime', async () => {
    const info = await run(
      Effect.flatMap(TransformersClient, client => client.info),
    )
    expect(info.webgpu).toBe(true)
    expect(info.environment).toBe('window')
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/)
  })

  it('loads with progress and ends with ModelReady', async () => {
    const { result, progress } = await run(
      withProgress(
        TINY_TEXT,
        Effect.scoped(
          Effect.flatMap(TransformersClient, client => client.load(tiny)),
        ),
      ),
    )
    expect(result._tag).toBe('Success')
    const seen = tags(progress)
    for (const tag of [
      'FileInitiate',
      'FileDownload',
      'FileProgress',
      'FileDone',
    ]) {
      expect(seen.has(tag)).toBe(true)
    }
    const ready = progress.at(-1)
    if (ready?._tag !== 'ModelReady') throw new Error('no ModelReady event')
    expect(ready.info).toMatchObject({
      modelId: TINY_TEXT,
      architecture: 'causal-lm',
      modelType: 'llama',
      chatTemplate: true,
      toolsInChatTemplate: false,
      modalities: { image: false, audio: false },
      device: 'webgpu',
      dtype: 'fp32',
      hiddenSize: 16,
      contextLength: 2048,
    })
  })

  it('streams Start, deltas and one Finish', async () => {
    const events = await run(collect(request({ maxNewTokens: 3 })))
    expect(events[0]?._tag).toBe('Start')
    expect(deltas(events).length).toBeGreaterThanOrEqual(1)
    const finish = finishOf(events)
    expect(finish.text).toBe(deltas(events).join(''))
    expect(finish.outputTokens).toBeLessThanOrEqual(3)
    expect(finish.reason).toBe('length')
    expect(finish.inputTokens).toBeGreaterThan(0)
  })

  it('serialises concurrent generations of one model', async () => {
    const [a, b] = await run(
      Effect.scoped(
        Effect.gen(function* () {
          const client = yield* TransformersClient
          yield* client.load(tiny)
          return yield* Effect.all(
            [
              collect(request({ maxNewTokens: 8 })),
              collect(request({ maxNewTokens: 8 })),
            ],
            { concurrency: 'unbounded' },
          )
        }),
      ),
    )
    expect(finishOf(a).text).toBe(deltas(a).join(''))
    expect(finishOf(b).text).toBe(deltas(b).join(''))
    // Greedy decoding of the same prompt: both runs see the same model state.
    expect(finishOf(a).text).toBe(finishOf(b).text)
  })

  it('stops the model when the consumer interrupts', async () => {
    const { partial, elapsed, next } = await run(
      Effect.scoped(
        Effect.gen(function* () {
          const client = yield* TransformersClient
          yield* client.load(tiny)
          const started = performance.now()
          // About 15 s of tokens if the model kept running; the stream only
          // ends once the generation has actually stopped.
          const partial = yield* Stream.runCollect(
            client
              .generate(request({ maxNewTokens: 1500 }))
              .pipe(Stream.take(3)),
          )
          const elapsed = performance.now() - started
          const next = yield* collect(request({ maxNewTokens: 3 }))
          return { partial, elapsed, next }
        }),
      ),
    )
    expect(partial.map(event => event._tag)).toEqual([
      'Start',
      'TextDelta',
      'TextDelta',
    ])
    expect(elapsed).toBeLessThan(5000)
    expect(finishOf(next).reason).toBe('length')
  })

  it('stops at a stop sequence and cuts it from the output', async () => {
    const { first, stopped } = await run(
      Effect.scoped(
        Effect.gen(function* () {
          const client = yield* TransformersClient
          yield* client.load(tiny)
          const first = yield* collect(request({ maxNewTokens: 24 }))
          const [sequence] = deltas(first)
          if (sequence === undefined) throw new Error('no delta to stop at')
          const stopped = yield* collect(
            request({ maxNewTokens: 24, stopSequences: [sequence] }),
          )
          return { first, stopped: { events: stopped, sequence } }
        }),
      ),
    )
    expect(deltas(first).length).toBeGreaterThan(0)
    const finish = finishOf(stopped.events)
    expect(finish.reason).toBe('stop-sequence')
    expect(finish.text.endsWith(stopped.sequence)).toBe(false)
    expect(finish.text).toBe(deltas(stopped.events).join(''))
    expect(deltas(stopped.events).join('')).not.toContain(stopped.sequence)
  })

  // With random weights a greedy decoder never chooses to close an open
  // string, so the string is an enum: the grammar then has to finish it.
  it('constrains the output to a JSON schema', async () => {
    const events = await run(
      collect(
        request(
          { maxNewTokens: 128 },
          {
            responseFormat: {
              type: 'json_schema',
              schema: {
                type: 'object',
                properties: {
                  answer: { type: 'string', enum: ['yes', 'no', 'maybe'] },
                },
                required: ['answer'],
                additionalProperties: false,
              },
            },
          },
        ),
      ),
    )
    const finish = finishOf(events)
    expect(finish.reason).toBe('stop')
    const parsed: unknown = JSON.parse(finish.text)
    expect(parsed).toBeTypeOf('object')
    const answer: unknown =
      typeof parsed === 'object' && parsed !== null
        ? Reflect.get(parsed, 'answer')
        : undefined
    expect(answer).toBeTypeOf('string')
  })

  it('constrains the output to a regular expression', async () => {
    const events = await run(
      collect(
        request(
          { maxNewTokens: 32 },
          { responseFormat: { type: 'regex', regex: '(yes|no)' } },
        ),
      ),
    )
    const finish = finishOf(events)
    expect(['yes', 'no']).toContain(finish.text)
    expect(finish.reason).toBe('stop')
  })

  it('rejects a response format it cannot enforce', async () => {
    const result = await run(
      Effect.result(
        collect(
          request(
            { maxNewTokens: 8 },
            {
              responseFormat: {
                type: 'json_schema',
                schema: { type: 'string', pattern: '^[a-z]+$' },
              },
            },
          ),
        ),
      ),
    )
    if (result._tag !== 'Failure') throw new Error('the request succeeded')
    expect(result.failure.reason).toBe('UnsupportedInput')
  })

  it('tokenizes text and conversations', async () => {
    const { text, messages } = await run(
      Effect.gen(function* () {
        const client = yield* TransformersClient
        const text = yield* client.tokenize({
          model: tiny,
          input: { _tag: 'Text', text: 'Hello world' },
        })
        const messages = yield* client.tokenize({
          model: tiny,
          input: {
            _tag: 'Messages',
            messages: [{ role: 'user', content: 'Hello world' }],
          },
        })
        return { text, messages }
      }),
    )
    expect(text.ids.length).toBeGreaterThan(0)
    expect(messages.ids.length).toBeGreaterThan(text.ids.length)
    expect(messages.ids.every(Number.isInteger)).toBe(true)
  })

  it('publishes ModelReady for every load, resident or not', async () => {
    const progress = await run(
      Effect.gen(function* () {
        const client = yield* TransformersClient
        const events = yield* client.progress
        let ready = 0
        const fiber = yield* events.pipe(
          Stream.filter(event => event.modelId === TINY_TEXT),
          Stream.takeUntil(
            event => event._tag === 'ModelReady' && ++ready === 2,
          ),
          Stream.runCollect,
          Effect.forkScoped,
        )
        yield* client.load(tiny)
        // Still resident: the first handle is open in this scope.
        yield* client.load(tiny)
        return yield* Fiber.join(fiber)
      }).pipe(Effect.scoped),
    )
    const first = progress.findIndex(event => event._tag === 'ModelReady')
    expect(first).toBeGreaterThan(0)
    // The second, resident load publishes nothing but its ModelReady.
    expect(progress.slice(first).map(event => event._tag)).toEqual([
      'ModelReady',
      'ModelReady',
    ])
  })

  it('fails a missing model with ModelNotFound and publishes ModelFailed', async () => {
    const modelId =
      'hf-internal-testing/ai-transformers-this-model-does-not-exist'
    const { result, progress } = await run(
      withProgress(
        modelId,
        Effect.scoped(
          Effect.flatMap(TransformersClient, client =>
            client.load({ modelId, task: 'text-generation' }),
          ),
        ),
      ),
    )
    if (result._tag !== 'Failure') throw new Error('the load succeeded')
    expect(result.failure).toBeInstanceOf(TransformersError)
    expect(result.failure.reason).toBe('ModelNotFound')
    const failed = progress.at(-1)
    expect(failed?._tag).toBe('ModelFailed')
  })

  it('disposes a released model and loads it again', async () => {
    const second = await run(
      Effect.gen(function* () {
        const client = yield* TransformersClient
        yield* Effect.scoped(client.load(tiny))
        return yield* withProgress(TINY_TEXT, Effect.scoped(client.load(tiny)))
      }),
      { modelIdleTimeToLiveMillis: undefined },
    )
    expect(second.result._tag).toBe('Success')
    expect(tags(second.progress).has('FileInitiate')).toBe(true)
    expect(second.progress.at(-1)?._tag).toBe('ModelReady')
  })

  it('embeds sentences', async () => {
    const response = await run(
      Effect.flatMap(TransformersClient, client =>
        client.embed({
          model: minilm,
          inputs: [
            'The cat sits on the mat',
            'A kitten rests on a rug',
            'Quarterly revenue grew 12%',
          ],
          pooling: 'mean',
          normalize: true,
        }),
      ),
    )
    expect(response.embeddings).toHaveLength(3)
    for (const vector of response.embeddings) {
      expect(vector).toHaveLength(MINILM_DIMENSIONS)
      expect(Math.abs(norm(vector) - 1)).toBeLessThan(1e-3)
    }
    expect(response.inputTokens).toBeGreaterThan(0)
    const [cat, kitten, revenue] = response.embeddings
    if (cat === undefined || kitten === undefined || revenue === undefined) {
      throw new Error('missing embeddings')
    }
    expect(cosine(cat, kitten)).toBeGreaterThan(cosine(cat, revenue))
  })
})
