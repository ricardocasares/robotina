import { Effect, Exit, Fiber, Layer, Schedule, Scope, Stream } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'

import { defaultGenerationOptions } from '../../../src/Protocol'
import type { GenerateRequest, ModelSpec } from '../../../src/Protocol'
import { TransformersClient } from '../../../src/TransformersClient'
import * as TransformersConfig from '../../../src/TransformersConfig'
import type { TransformersError } from '../../../src/TransformersError'
import {
  cachedFixture,
  cachedModelIds,
  failModelId,
  fileProgress,
  fixedInfo,
  slowModelId,
  statsModelId,
  uncachedModelId,
  wordDeltas,
} from './fakeClient'

/**
 * The assertions every transport must satisfy, run against the fake client in
 * `fakeClient.ts` that a worker serves. `worker.test.ts` and
 * `serviceWorker.test.ts` call `transportSuite` with their transport layer.
 */

export const spec: ModelSpec = {
  modelId: 'fake/model',
  task: 'text-generation',
}

/** The configuration the page sets; the fake echoes it as `info.version`. */
export const cacheKey = 'test-cache'

export const generateRequest = (
  prompt: string,
  modelId: string = spec.modelId,
): GenerateRequest => ({
  model: { modelId, task: 'text-generation' },
  messages: [
    { role: 'system', content: 'Answer briefly.' },
    { role: 'user', content: prompt },
  ],
  options: defaultGenerationOptions,
  template: {},
})

export interface Stats {
  readonly handles: number
  readonly interrupted: number
  readonly extra: number
  readonly logged: number
  readonly removals: number
}

/** Reads the worker's counters through the `__stats__` hack of the fake. */
export const stats = Effect.gen(function* () {
  const client = yield* TransformersClient
  const { ids } = yield* client.tokenize({
    model: { modelId: statsModelId, task: 'text-generation' },
    input: { _tag: 'Text', text: '' },
  })
  return {
    handles: ids[0] ?? -1,
    interrupted: ids[1] ?? -1,
    extra: ids[2] ?? -1,
    logged: ids[3] ?? -1,
    removals: ids[4] ?? -1,
  } satisfies Stats
})

/** Polls the worker's counters until `predicate` holds; the last reading is the failure. */
export const awaitStats = (predicate: (stats: Stats) => boolean) =>
  stats.pipe(
    Effect.flatMap(reading =>
      predicate(reading) ? Effect.succeed(reading) : Effect.fail(reading),
    ),
    Effect.retry({ schedule: Schedule.spaced('50 millis'), times: 80 }),
  )

/** Runs a program on a fresh build of `transport`, configured with `cacheKey`. */
export const runOn =
  (transport: Layer.Layer<TransformersClient, TransformersError>) =>
  <A, E>(
    program: Effect.Effect<A, E, TransformersClient | Scope.Scope>,
  ): Promise<A> =>
    program.pipe(
      Effect.scoped,
      Effect.provide(
        transport.pipe(Layer.provide(TransformersConfig.layer({ cacheKey }))),
      ),
      Effect.runPromise,
    )

/** Fails the test when the page logged an error or had an unhandled rejection. */
const watchForErrors = (): void => {
  let logged: MockInstance<typeof console.error>
  const rejections: Array<unknown> = []
  const onRejection = (event: PromiseRejectionEvent): void => {
    rejections.push(event.reason)
  }
  beforeEach(() => {
    rejections.length = 0
    logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    window.addEventListener('unhandledrejection', onRejection)
  })
  afterEach(() => {
    window.removeEventListener('unhandledrejection', onRejection)
    const calls = logged.mock.calls
    logged.mockRestore()
    expect(calls).toEqual([])
    expect(rejections).toEqual([])
  })
}

const prompt = 'one two three four'

const longPrompt = Array.from({ length: 30 }, (_, index) => `w${index}`).join(
  ' ',
)

/** Registers the tests shared by every transport. */
export const transportSuite = (
  name: string,
  transport: Layer.Layer<TransformersClient, TransformersError>,
): void => {
  const run = runOn(transport)

  describe(`${name} transport`, { timeout: 15_000 }, () => {
    watchForErrors()

    it('ships the configuration as the initial message', async () => {
      const info = await run(TransformersClient.use(client => client.info))
      expect(info.version).toBe(cacheKey)
    })

    it('forwards progress while a load runs and returns the model info', async () => {
      const result = await run(
        Effect.gen(function* () {
          const client = yield* TransformersClient
          // A round trip makes sure the worker is serving before the load.
          yield* client.info
          const progress = yield* client.progress
          const events = yield* progress.pipe(
            Stream.take(3),
            Stream.runCollect,
            Effect.forkScoped,
          )
          const info = yield* client.load(spec)
          return { info, events: yield* Fiber.join(events) }
        }),
      )
      expect(result.info).toEqual(fixedInfo(spec))
      expect(result.events).toEqual([
        ...fileProgress(spec.modelId),
        { _tag: 'ModelReady', modelId: spec.modelId, info: fixedInfo(spec) },
      ])
    })

    it('holds the model handle open exactly as long as the load scope', async () => {
      const result = await run(
        Effect.gen(function* () {
          const client = yield* TransformersClient
          const before = yield* stats
          const loadScope = yield* Scope.make()
          yield* client.load(spec).pipe(Scope.provide(loadScope))
          const whileOpen = yield* stats
          yield* Scope.close(loadScope, Exit.void)
          const afterClose = yield* awaitStats(
            reading => reading.handles === before.handles,
          )
          return { before, whileOpen, afterClose }
        }),
      )
      expect(result.whileOpen.handles).toBe(result.before.handles + 1)
      expect(result.afterClose.handles).toBe(result.before.handles)
    })

    it('releases the handle of a load that is interrupted before the model is ready', async () => {
      const result = await run(
        Effect.gen(function* () {
          const client = yield* TransformersClient
          const before = yield* stats
          const loading = yield* client
            .load({ ...spec, modelId: slowModelId })
            .pipe(Effect.forkChild)
          const whileLoading = yield* awaitStats(
            reading => reading.handles === before.handles + 1,
          )
          yield* Fiber.interrupt(loading)
          const afterInterrupt = yield* awaitStats(
            reading => reading.handles === before.handles,
          )
          return { before, whileLoading, afterInterrupt }
        }),
      )
      expect(result.whileLoading.handles).toBe(result.before.handles + 1)
      expect(result.afterInterrupt.handles).toBe(result.before.handles)
    })

    it('streams generate events and the joined text', async () => {
      const events = await run(
        TransformersClient.use(client =>
          Stream.runCollect(client.generate(generateRequest(prompt))),
        ),
      )
      const deltas = wordDeltas(prompt)
      expect(events.map(event => event._tag)).toEqual([
        'Start',
        ...deltas.map(() => 'TextDelta'),
        'Finish',
      ])
      expect(events[0]).toEqual({ _tag: 'Start', inputTokens: 2 })
      expect(events.at(-1)).toEqual({
        _tag: 'Finish',
        reason: 'stop',
        inputTokens: 2,
        outputTokens: deltas.length,
        text: 'one two three four',
      })
    })

    it('stops the model when the consumer stops reading', async () => {
      const result = await run(
        Effect.gen(function* () {
          const client = yield* TransformersClient
          const before = yield* stats
          const seen = yield* client
            .generate(generateRequest(longPrompt))
            .pipe(Stream.take(2), Stream.runCollect)
          const after = yield* awaitStats(
            reading => reading.interrupted === before.interrupted + 1,
          )
          return { seen, before, after }
        }),
      )
      expect(result.seen.map(event => event._tag)).toEqual([
        'Start',
        'TextDelta',
      ])
      expect(result.after.interrupted).toBe(result.before.interrupted + 1)
    })

    it('keeps engine failures typed instead of calling them transport errors', async () => {
      const error = await run(
        TransformersClient.use(client =>
          client
            .generate(generateRequest(prompt, failModelId))
            .pipe(Stream.runCollect, Effect.flip),
        ),
      )
      expect(error._tag).toBe('TransformersError')
      expect(error.reason).toBe('Generation')
      expect(error.modelId).toBe(failModelId)
    })

    it('passes embed, tokenize and decide through', async () => {
      const result = await run(
        Effect.gen(function* () {
          const client = yield* TransformersClient
          const embedded = yield* client.embed({
            model: { modelId: spec.modelId, task: 'feature-extraction' },
            inputs: ['a', 'b'],
            pooling: 'mean',
            normalize: true,
          })
          const tokens = yield* client.tokenize({
            model: spec,
            input: { _tag: 'Text', text: 'hello' },
          })
          const decided = yield* client.decide({
            model: { modelId: spec.modelId, task: 'decision' },
            state: 'state',
            questions: [
              { instructions: 'Which?', options: ['a', 'b', 'c', 'd'] },
              { instructions: 'True?', options: ['no', 'yes'] },
            ],
            options: { truncation: 'error' },
          })
          return { embedded, tokens, decided }
        }),
      )
      expect(result.embedded).toEqual({
        embeddings: [
          [0.25, 0.5, 0.75],
          [0.25, 0.5, 0.75],
        ],
        inputTokens: 2,
      })
      expect(result.tokens).toEqual({ ids: [1, 2, 3] })
      expect(result.decided).toEqual({
        probabilities: [
          [0.25, 0.25, 0.25, 0.25],
          [0.5, 0.5],
        ],
        inputTokens: 5,
        stateTokens: 5,
        stateTruncated: false,
      })
    })

    it('passes the cache operations through, unknown sizes included', async () => {
      const result = await run(
        Effect.gen(function* () {
          const client = yield* TransformersClient
          const before = yield* stats
          const cached = yield* client.isCached(spec)
          const uncached = yield* client.isCached({
            ...spec,
            modelId: uncachedModelId,
          })
          const all = yield* client.cachedFiles()
          const one = yield* client.cachedFiles('fake/other')
          yield* client.removeCached(spec.modelId)
          yield* client.removeCached()
          const failed = yield* client
            .removeCached(failModelId)
            .pipe(Effect.flip)
          const after = yield* stats
          return { before, cached, uncached, all, one, failed, after }
        }),
      )
      expect(result.cached).toBe(true)
      expect(result.uncached).toBe(false)
      expect(result.all).toEqual(cachedModelIds.flatMap(cachedFixture))
      expect(result.one).toEqual(cachedFixture('fake/other'))
      expect(result.one.map(file => file.size)).toEqual([512, undefined])
      expect(result.failed.reason).toBe('Cache')
      expect(result.failed.modelId).toBe(failModelId)
      expect(result.after.removals).toBe(result.before.removals + 2)
    })
  })
}
