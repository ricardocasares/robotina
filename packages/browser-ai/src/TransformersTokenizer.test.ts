import { Context, Effect, Ref } from 'effect'
import { Prompt, Tokenizer } from 'effect/ai'

import { assert, describe, it } from '@effect/vitest'

import type { ModelInfo, TokenizeRequest } from './Protocol'
import { TransformersClient } from './TransformersClient'
import { transformersError } from './TransformersError'
import * as TransformersTokenizer from './TransformersTokenizer'
import * as FakeClient from './testing/FakeClient'

const MODEL = 'onnx-community/Qwen3-0.6B-ONNX'

/** One token per character of the text the engine was asked to tokenize. */
const tokenCount = (request: TokenizeRequest): number =>
  request.input._tag === 'Text'
    ? request.input.text.length
    : request.input.messages.reduce(
        (total, message) =>
          total +
          (typeof message.content === 'string' ? message.content.length : 0),
        0,
      )

const script = (info?: Partial<ModelInfo>): FakeClient.Script => ({
  generate: () => [],
  tokenize: request =>
    request.model.modelId === 'broken'
      ? transformersError('Generation', { detail: 'boom' })
      : { ids: Array.from({ length: tokenCount(request) }, (_, i) => i) },
  info: spec => ({ ...FakeClient.defaultInfo(spec), ...info }),
})

class Fake extends Context.Service<Fake, FakeClient.FakeClient>()(
  'test/Fake',
) {}

/** Runs the effect against a fresh fake client, also exposed as `Fake`. */
const withFake =
  (fakeScript: FakeClient.Script) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.flatMap(FakeClient.make(fakeScript), fake =>
      self.pipe(
        Effect.provideService(TransformersClient, fake.client),
        Effect.provideService(Fake, fake),
      ),
    )

/** The tokenize requests the engine received. */
const tokenizeRequests = Effect.gen(function* () {
  const fake = yield* Fake
  const recorded = yield* Ref.get(fake.requests)
  return recorded.flatMap(request =>
    request._tag === 'Tokenize' ? [request.request] : [],
  )
})

const using =
  (
    fakeScript: FakeClient.Script,
    options: Partial<TransformersTokenizer.Options> = {},
  ) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Effect.provide(TransformersTokenizer.layer({ model: MODEL, ...options })),
      withFake(fakeScript),
      Effect.scoped,
    )

describe('TransformersTokenizer', () => {
  it.effect('tokenizes the conversation for a chat-template model', () =>
    Effect.gen(function* () {
      const tokenizer = yield* Tokenizer.Tokenizer
      const ids = yield* tokenizer.tokenize(
        Prompt.make([
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'Hello' },
        ]),
      )
      assert.deepStrictEqual(
        ids,
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
      )
      const [request] = yield* tokenizeRequests
      assert.deepStrictEqual(request?.input, {
        _tag: 'Messages',
        messages: [
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'Hello' },
        ],
      })
      assert.deepStrictEqual(request?.model, {
        modelId: MODEL,
        task: 'text-generation',
      })
    }).pipe(using(script({ chatTemplate: true }))),
  )

  it.effect('tokenizes the joined text for a model without a template', () =>
    Effect.gen(function* () {
      const tokenizer = yield* Tokenizer.Tokenizer
      const ids = yield* tokenizer.tokenize(
        Prompt.make([
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'Hello' },
        ]),
      )
      assert.strictEqual(ids.length, 'Be brief.\nHello'.length)
      const [request] = yield* tokenizeRequests
      assert.deepStrictEqual(request?.input, {
        _tag: 'Text',
        text: 'Be brief.\nHello',
      })
    }).pipe(using(script({ chatTemplate: false }))),
  )

  it.effect('tokenizes a plain string prompt', () =>
    Effect.gen(function* () {
      const tokenizer = yield* Tokenizer.Tokenizer
      const ids = yield* tokenizer.tokenize('Hello')
      assert.strictEqual(ids.length, 5)
      const [request] = yield* tokenizeRequests
      assert.deepStrictEqual(request?.input, {
        _tag: 'Text',
        text: 'Hello',
      })
    }).pipe(using(script({ chatTemplate: false }))),
  )

  it.effect('returns a plain array the caller owns', () =>
    Effect.gen(function* () {
      const tokenizer = yield* Tokenizer.Tokenizer
      const ids = yield* tokenizer.tokenize('Hi')
      assert.isTrue(Array.isArray(ids))
      ids.push(99)
      assert.deepStrictEqual(yield* tokenizer.tokenize('Hi'), [0, 1])
    }).pipe(using(script())),
  )

  it.effect('joins the text parts of a message', () =>
    Effect.gen(function* () {
      const tokenizer = yield* Tokenizer.Tokenizer
      yield* tokenizer.tokenize(
        Prompt.make([
          {
            role: 'user',
            content: [
              { type: 'text', text: 'One' },
              { type: 'text', text: 'Two' },
            ],
          },
          { role: 'assistant', content: 'Three' },
        ]),
      )
      const [request] = yield* tokenizeRequests
      assert.deepStrictEqual(request?.input, {
        _tag: 'Text',
        text: 'One\nTwo\nThree',
      })
    }).pipe(using(script({ chatTemplate: false }))),
  )

  it.effect('passes the loading options to the engine', () =>
    Effect.gen(function* () {
      const tokenizer = yield* Tokenizer.Tokenizer
      yield* tokenizer.tokenize('Hi')
      const [request] = yield* tokenizeRequests
      assert.deepStrictEqual(request?.model, {
        modelId: MODEL,
        task: 'text-generation',
        dtype: 'q4f16',
        revision: 'v2',
      })
    }).pipe(using(script(), { config: { dtype: 'q4f16', revision: 'v2' } })),
  )

  it.effect('truncates a prompt to a token budget', () =>
    Effect.gen(function* () {
      const tokenizer = yield* Tokenizer.Tokenizer
      const truncated = yield* tokenizer.truncate(
        Prompt.make([
          { role: 'user', content: 'aaaaaaaaaa' },
          { role: 'assistant', content: 'bbbbb' },
          { role: 'user', content: 'cc' },
        ]),
        8,
      )
      assert.deepStrictEqual(
        truncated.content.map(message => message.role),
        ['assistant', 'user'],
      )
    }).pipe(using(script({ chatTemplate: true }))),
  )

  it.effect(
    'rejects media as an invalid request without calling the engine',
    () =>
      Effect.gen(function* () {
        const tokenizer = yield* Tokenizer.Tokenizer
        const error = yield* tokenizer
          .tokenize(
            Prompt.make([
              {
                role: 'user',
                content: [
                  {
                    type: 'file',
                    mediaType: 'image/png',
                    data: new Uint8Array([1, 2, 3]),
                  },
                ],
              },
            ]),
          )
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, 'AiError')
        assert.strictEqual(error.module, 'TransformersTokenizer')
        assert.strictEqual(error.method, 'tokenize')
        assert.strictEqual(error.reason._tag, 'InvalidRequestError')
        assert.strictEqual((yield* tokenizeRequests).length, 0)
      }).pipe(
        // Even a model that takes images gets no media here: there is nothing to count.
        using(script({ modalities: { image: true, audio: true } })),
      ),
  )

  it.effect('maps engine failures to AiError', () =>
    Effect.gen(function* () {
      const tokenizer = yield* Tokenizer.Tokenizer
      const error = yield* tokenizer.tokenize('Hi').pipe(Effect.flip)
      assert.strictEqual(error._tag, 'AiError')
      assert.strictEqual(error.module, 'TransformersTokenizer')
      assert.strictEqual(error.method, 'tokenize')
      assert.strictEqual(error.reason._tag, 'InternalProviderError')
    }).pipe(using(script(), { model: 'broken' })),
  )

  it.effect('does not keep the model open between calls', () =>
    Effect.gen(function* () {
      const tokenizer = yield* Tokenizer.Tokenizer
      yield* tokenizer.tokenize('Hi')
      const fake = yield* Fake
      assert.strictEqual(yield* Ref.get(fake.openHandles), 0)
    }).pipe(using(script())),
  )
})
