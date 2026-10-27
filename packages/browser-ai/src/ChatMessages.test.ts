import { Effect } from 'effect'
import { Prompt } from 'effect/ai'

import { afterEach, assert, describe, it, vi } from '@effect/vitest'

import * as ChatMessages from './ChatMessages'
import type { ConversionOptions } from './ChatMessages'
import type { AudioPart, ChatMessage, ContentPart } from './Protocol'
import { monoPcm16 } from './fixtures/wav'

const everything: ConversionOptions = {
  modalities: { image: true, audio: true },
  audioSampleRate: 16000,
}
const textOnly: ConversionOptions = {
  modalities: { image: false, audio: false },
  audioSampleRate: 16000,
}

/** PNG signature, enough bytes to tell copies apart. */
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const pngBase64 = 'iVBORw0KGgo='

const convert = (
  prompt: Prompt.RawInput,
  options: ConversionOptions = everything,
) => ChatMessages.fromPrompt(Prompt.make(prompt), options)

/** The parts of a message with structured content; none for a text-only message. */
const parts = (message: ChatMessage | undefined): ReadonlyArray<ContentPart> =>
  message === undefined || typeof message.content === 'string'
    ? []
    : message.content

const fail = (prompt: Prompt.RawInput, options?: ConversionOptions) =>
  convert(prompt, options).pipe(Effect.flip)

describe('ChatMessages.fromPrompt: system and user text', () => {
  it.effect('converts a plain string prompt to one user message', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* convert('Say hello.'), [
        { role: 'user', content: 'Say hello.' },
      ])
    }),
  )

  it.effect('keeps several system messages separate and in order', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        { role: 'system', content: 'You are terse.' },
        { role: 'user', content: [{ type: 'text', text: 'Hi' }] },
        { role: 'system', content: 'Answer in French.' },
      ])
      assert.deepStrictEqual(messages, [
        { role: 'system', content: 'You are terse.' },
        { role: 'user', content: 'Hi' },
        { role: 'system', content: 'Answer in French.' },
      ])
    }),
  )

  it.effect('joins the text parts of a user message with a newline', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'user',
          content: [
            { type: 'text', text: 'First line.' },
            { type: 'text', text: 'Second line.' },
          ],
        },
      ])
      assert.deepStrictEqual(messages, [
        { role: 'user', content: 'First line.\nSecond line.' },
      ])
    }),
  )

  it.effect('converts an empty prompt and an empty user message', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* convert([]), [])
      assert.deepStrictEqual(yield* convert([{ role: 'user', content: [] }]), [
        { role: 'user', content: '' },
      ])
    }),
  )
})

describe('ChatMessages.fromPrompt: images', () => {
  it.effect('keeps text and image parts in order, merging adjacent text', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Look at this' },
            { type: 'text', text: 'carefully.' },
            { type: 'file', mediaType: 'image/png', data: png },
            { type: 'text', text: 'What is it?' },
          ],
        },
      ])
      assert.strictEqual(messages.length, 1)
      assert.strictEqual(messages[0]?.role, 'user')
      assert.deepStrictEqual(parts(messages[0]), [
        { type: 'text', text: 'Look at this\ncarefully.' },
        {
          type: 'image',
          source: { kind: 'bytes', data: png, mediaType: 'image/png' },
        },
        { type: 'text', text: 'What is it?' },
      ])
    }),
  )

  it.effect('copies image bytes instead of sharing the caller buffer', () =>
    Effect.gen(function* () {
      const source = Uint8Array.from(png)
      const messages = yield* convert([
        {
          role: 'user',
          content: [{ type: 'file', mediaType: 'image/png', data: source }],
        },
      ])
      const part = parts(messages[0])[0]
      if (part?.type !== 'image' || part.source.kind !== 'bytes') {
        throw new Error('expected image bytes')
      }
      assert.notStrictEqual(part.source.data, source)
      assert.notStrictEqual(part.source.data.buffer, source.buffer)
      source.fill(0)
      assert.deepStrictEqual(part.source.data, png)
    }),
  )

  it.effect('decodes base64 data, with or without a data URL prefix', () =>
    Effect.gen(function* () {
      for (const data of [pngBase64, `data:image/png;base64,${pngBase64}`]) {
        const messages = yield* convert([
          {
            role: 'user',
            content: [{ type: 'file', mediaType: 'image/png', data }],
          },
        ])
        assert.deepStrictEqual(parts(messages[0])[0], {
          type: 'image',
          source: { kind: 'bytes', data: png, mediaType: 'image/png' },
        })
      }
    }),
  )

  it.effect('passes image URLs through', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'user',
          content: [
            {
              type: 'file',
              mediaType: 'image/jpeg',
              data: new URL('https://example.com/cat.jpg'),
            },
          ],
        },
      ])
      assert.deepStrictEqual(messages[0]?.content, [
        {
          type: 'image',
          source: { kind: 'url', url: 'https://example.com/cat.jpg' },
        },
      ])
    }),
  )

  it.effect(
    'fails with UnsupportedInput naming the media type when the model has no vision',
    () =>
      Effect.gen(function* () {
        const error = yield* fail(
          [
            {
              role: 'user',
              content: [{ type: 'file', mediaType: 'image/png', data: png }],
            },
          ],
          textOnly,
        )
        assert.strictEqual(error.reason, 'UnsupportedInput')
        assert.include(error.message, 'image/png')
      }),
  )

  it.effect('fails with UnsupportedInput for malformed base64', () =>
    Effect.gen(function* () {
      const error = yield* fail([
        {
          role: 'user',
          content: [
            { type: 'file', mediaType: 'image/png', data: 'not base64!' },
          ],
        },
      ])
      assert.strictEqual(error.reason, 'UnsupportedInput')
      assert.include(error.message, 'image/png')
    }),
  )

  it.effect('fails with UnsupportedInput for other media types', () =>
    Effect.gen(function* () {
      for (const mediaType of ['application/pdf', 'video/mp4', 'text/plain']) {
        const error = yield* fail([
          {
            role: 'user',
            content: [{ type: 'file', mediaType, data: png }],
          },
        ])
        assert.strictEqual(error.reason, 'UnsupportedInput')
        assert.include(error.message, mediaType)
      }
    }),
  )
})

describe('ChatMessages.fromPrompt: audio', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const audioMessage = (
    data: Uint8Array | URL | string,
    mediaType = 'audio/wav',
  ) => [
    {
      role: 'user' as const,
      content: [
        { type: 'text' as const, text: 'Transcribe.' },
        { type: 'file' as const, mediaType, data },
      ],
    },
  ]

  const audioPart = (message: ChatMessage | undefined): AudioPart => {
    const part = parts(message)[1]
    if (part?.type !== 'audio') throw new Error('not an audio part')
    return part
  }

  it.effect('decodes WAV bytes and resamples them to the model rate', () =>
    Effect.gen(function* () {
      const messages = yield* convert(audioMessage(monoPcm16))
      const part = audioPart(messages[0])
      assert.strictEqual(part.sampleRate, 16000)
      assert.strictEqual(part.samples.length, 128)
      assert.closeTo(part.samples[4] ?? 0, 0.5, 0.05)
    }),
  )

  it.effect('decodes base64 WAV data', () =>
    Effect.gen(function* () {
      const base64 = btoa(String.fromCharCode(...monoPcm16))
      const messages = yield* convert(audioMessage(base64), {
        ...everything,
        audioSampleRate: 8000,
      })
      const part = audioPart(messages[0])
      assert.strictEqual(part.sampleRate, 8000)
      assert.strictEqual(part.samples.length, 64)
    }),
  )

  it.effect('fetches audio URLs', () =>
    Effect.gen(function* () {
      const calls: Array<string> = []
      vi.stubGlobal('fetch', (input: URL) => {
        calls.push(input.href)
        return Promise.resolve(new Response(monoPcm16))
      })
      const messages = yield* convert(
        audioMessage(new URL('https://example.com/clip.wav')),
      )
      assert.deepStrictEqual(calls, ['https://example.com/clip.wav'])
      assert.strictEqual(audioPart(messages[0]).samples.length, 128)
    }),
  )

  it.effect(
    'fails with Download when the fetch rejects or answers with an error status',
    () =>
      Effect.gen(function* () {
        vi.stubGlobal('fetch', () =>
          Promise.reject(new TypeError('Failed to fetch')),
        )
        const rejected = yield* fail(
          audioMessage(new URL('https://example.com/clip.wav')),
        )
        assert.strictEqual(rejected.reason, 'Download')
        assert.include(rejected.message, 'https://example.com/clip.wav')

        vi.stubGlobal('fetch', () =>
          Promise.resolve(new Response('nope', { status: 404 })),
        )
        const missing = yield* fail(
          audioMessage(new URL('https://example.com/clip.wav')),
        )
        assert.strictEqual(missing.reason, 'Download')
        assert.include(missing.message, '404')
      }),
  )

  it.effect(
    'fails with UnsupportedInput when the model has no audio input',
    () =>
      Effect.gen(function* () {
        const error = yield* fail(audioMessage(monoPcm16), textOnly)
        assert.strictEqual(error.reason, 'UnsupportedInput')
        assert.include(error.message, 'audio/wav')
      }),
  )

  it.effect(
    'fails with UnsupportedInput naming the type for audio it cannot decode here',
    () =>
      Effect.gen(function* () {
        const error = yield* fail(
          audioMessage(new Uint8Array([0xff, 0xfb, 0x90]), 'audio/mpeg'),
        )
        assert.strictEqual(error.reason, 'UnsupportedInput')
        assert.include(error.message, 'audio/mpeg')
      }),
  )
})

describe('ChatMessages.fromPrompt: assistant', () => {
  it.effect('joins text parts and drops reasoning', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'The user wants a greeting.' },
            { type: 'text', text: 'Hello!' },
            { type: 'text', text: 'How can I help?' },
          ],
        },
      ])
      assert.deepStrictEqual(messages, [
        { role: 'assistant', content: 'Hello!\nHow can I help?' },
      ])
    }),
  )

  it.effect('turns tool-call parts into toolCalls with decoded arguments', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Checking.' },
            {
              type: 'tool-call',
              id: 'call_1',
              name: 'get_weather',
              params: { city: 'Paris', days: 2 },
              providerExecuted: false,
            },
            {
              type: 'tool-call',
              id: 'call_2',
              name: 'get_time',
              params: '{"timezone":"UTC"}',
              providerExecuted: false,
            },
            {
              type: 'tool-call',
              id: 'call_3',
              name: 'ping',
              params: 'not json',
              providerExecuted: false,
            },
          ],
        },
      ])
      assert.deepStrictEqual(messages, [
        {
          role: 'assistant',
          content: 'Checking.',
          toolCalls: [
            {
              id: 'call_1',
              name: 'get_weather',
              arguments: { city: 'Paris', days: 2 },
            },
            { id: 'call_2', name: 'get_time', arguments: { timezone: 'UTC' } },
            { id: 'call_3', name: 'ping', arguments: 'not json' },
          ],
        },
      ])
    }),
  )

  it.effect('gives a tool-call-only turn empty content', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-call',
              id: 'call_1',
              name: 'now',
              params: {},
              providerExecuted: false,
            },
          ],
        },
      ])
      assert.deepStrictEqual(messages, [
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'call_1', name: 'now', arguments: {} }],
        },
      ])
    }),
  )

  it.effect('skips provider-executed results and approval requests', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-result',
              id: 'call_1',
              name: 'web_search',
              isFailure: false,
              result: { hits: 3 },
              providerExecuted: true,
            },
            {
              type: 'tool-approval-request',
              approvalId: 'a1',
              toolCallId: 'call_2',
            },
            { type: 'text', text: 'Found three hits.' },
          ],
        },
      ])
      assert.deepStrictEqual(messages, [
        { role: 'assistant', content: 'Found three hits.' },
      ])
    }),
  )

  it.effect('fails with UnsupportedInput for file parts', () =>
    Effect.gen(function* () {
      const error = yield* fail([
        {
          role: 'assistant',
          content: [{ type: 'file', mediaType: 'image/png', data: png }],
        },
      ])
      assert.strictEqual(error.reason, 'UnsupportedInput')
      assert.include(error.message, 'image/png')
    }),
  )

  it.effect(
    'fails with UnsupportedInput for tool-call params that are not JSON',
    () =>
      Effect.gen(function* () {
        const error = yield* fail([
          {
            role: 'assistant',
            content: [
              {
                type: 'tool-call',
                id: 'call_1',
                name: 'weird',
                params: { when: undefined, size: 10n },
                providerExecuted: false,
              },
            ],
          },
        ])
        assert.strictEqual(error.reason, 'UnsupportedInput')
        assert.include(error.message, 'weird')
      }),
  )
})

describe('ChatMessages.fromPrompt: tool', () => {
  const result = (
    id: string,
    name: string,
    value: unknown,
    isFailure = false,
  ) => ({
    type: 'tool-result' as const,
    id,
    name,
    isFailure,
    result: value,
    providerExecuted: false,
  })

  it.effect('makes one tool message per result, stringifying non-strings', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'tool',
          content: [
            result('call_1', 'get_weather', { temp: 21, sky: 'clear' }),
            result('call_2', 'get_time', '12:30'),
            result('call_3', 'count', 7),
            result('call_4', 'noop', undefined),
          ],
        },
      ])
      assert.deepStrictEqual(messages, [
        {
          role: 'tool',
          toolCallId: 'call_1',
          name: 'get_weather',
          content: '{"temp":21,"sky":"clear"}',
        },
        {
          role: 'tool',
          toolCallId: 'call_2',
          name: 'get_time',
          content: '12:30',
        },
        { role: 'tool', toolCallId: 'call_3', name: 'count', content: '7' },
        { role: 'tool', toolCallId: 'call_4', name: 'noop', content: 'null' },
      ])
    }),
  )

  it.effect('wraps failed results as an error object', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'tool',
          content: [
            result('call_1', 'get_weather', 'City not found', true),
            result('call_2', 'get_time', { code: 500 }, true),
          ],
        },
      ])
      assert.deepStrictEqual(
        messages.map(message => message.content),
        [
          '{"error":true,"result":"City not found"}',
          '{"error":true,"result":{"code":500}}',
        ],
      )
    }),
  )

  it.effect('skips approval responses', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        {
          role: 'tool',
          content: [
            {
              type: 'tool-approval-response',
              approvalId: 'a1',
              approved: true,
            },
          ],
        },
      ])
      assert.deepStrictEqual(messages, [])
    }),
  )

  it.effect('fails with UnsupportedInput for results that are not JSON', () =>
    Effect.gen(function* () {
      const cyclic: Record<string, unknown> = {}
      cyclic.self = cyclic
      const error = yield* fail([
        { role: 'tool', content: [result('call_1', 'cyclic', cyclic)] },
      ])
      assert.strictEqual(error.reason, 'UnsupportedInput')
      assert.include(error.message, 'cyclic')
    }),
  )
})

describe('ChatMessages.fromPrompt: conversations', () => {
  it.effect('converts a full tool-calling exchange in order', () =>
    Effect.gen(function* () {
      const messages = yield* convert([
        { role: 'system', content: 'Use tools.' },
        {
          role: 'user',
          content: [{ type: 'text', text: 'Weather in Paris?' }],
        },
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-call',
              id: 'c1',
              name: 'get_weather',
              params: { city: 'Paris' },
              providerExecuted: false,
            },
          ],
        },
        {
          role: 'tool',
          content: [
            {
              type: 'tool-result',
              id: 'c1',
              name: 'get_weather',
              isFailure: false,
              result: { temp: 18 },
              providerExecuted: false,
            },
          ],
        },
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'It is 18 degrees.' }],
        },
      ])
      assert.deepStrictEqual(
        messages.map(message => message.role),
        ['system', 'user', 'assistant', 'tool', 'assistant'],
      )
      assert.deepStrictEqual(messages[3], {
        role: 'tool',
        toolCallId: 'c1',
        name: 'get_weather',
        content: '{"temp":18}',
      })
    }),
  )

  it.effect('accepts prompts built from typed messages', () =>
    Effect.gen(function* () {
      const prompt = Prompt.fromMessages([
        Prompt.systemMessage({ content: 'Be brief.' }),
        Prompt.userMessage({ content: [Prompt.textPart({ text: 'Hi' })] }),
      ])
      const messages = yield* ChatMessages.fromPrompt(prompt, textOnly)
      assert.deepStrictEqual(messages, [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Hi' },
      ])
    }),
  )
})
