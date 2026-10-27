import { Context, DateTime, Effect, Layer, Ref, Schema, Stream } from 'effect'
import {
  Model as AiModel,
  IdGenerator,
  LanguageModel,
  Prompt,
  Tool,
  Toolkit,
} from 'effect/ai'

import { assert, describe, it } from '@effect/vitest'

import type { FinishReason, GenerateRequest, ModelInfo } from './Protocol'
import { TransformersClient } from './TransformersClient'
import type { TransformersClientService } from './TransformersClient'
import { transformersError } from './TransformersError'
import * as TransformersLanguageModel from './TransformersLanguageModel'
import * as FakeClient from './testing/FakeClient'

const MODEL = 'onnx-community/Qwen3-0.6B-ONNX'

// ---------------------------------------------------------------------------
// Fixtures: what real models write
// ---------------------------------------------------------------------------

const QWEN_CALL =
  '<tool_call>\n{"name": "weather", "arguments": {"city": "Paris"}}\n</tool_call>'

const QWEN_THINKING = '<think>\nThe user greets me.\n</think>\n\nHello!'

const GEMMA =
  '<|channel>thought\nTwo plus two is four.<channel|>The answer is 4.'

const JSON_FENCE = '```json\n{"city": "Paris", "celsius": 21}\n```'

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const Weather = Tool.make('weather', {
  description: 'Get the current weather of a city',
  parameters: Schema.Struct({ city: Schema.String }),
  success: Schema.Struct({ celsius: Schema.Number }),
})

const Time = Tool.make('time', {
  description: 'Get the current time of a timezone',
  parameters: Schema.Struct({ timezone: Schema.String }),
  success: Schema.String,
})

const Tools = Toolkit.make(Weather, Time)

const ToolsLive = Tools.toLayer(
  Effect.succeed(
    Tools.of({
      weather: ({ city }) =>
        Effect.succeed({ celsius: city === 'Paris' ? 21 : 3 }),
      time: ({ timezone }) => Effect.succeed(`noon in ${timezone}`),
    }),
  ),
)

class Place extends Schema.Class<Place>('test/Place')({
  city: Schema.String,
  celsius: Schema.Number,
}) {}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

class Fake extends Context.Service<Fake, FakeClient.FakeClient>()(
  'test/Fake',
) {}

/** A model whose template renders tools, and one whose template does not. */
const nativeInfo = (spec: { modelId: string }): ModelInfo => ({
  ...FakeClient.defaultInfo({ modelId: spec.modelId, task: 'text-generation' }),
  toolsInChatTemplate: true,
})
const promptedInfo = (spec: { modelId: string }): ModelInfo => ({
  ...nativeInfo(spec),
  toolsInChatTemplate: false,
})

/** One character per delta: the worst case for the parsers' held-back text. */
const characters = (text: string): ReadonlyArray<string> => Array.from(text)

/** Replies to every request with `deltas`. */
const replying = (
  deltas: ReadonlyArray<string>,
  info?: FakeClient.Script['info'],
): FakeClient.Script => ({ generate: () => deltas, ...(info && { info }) })

/** The same engine, but every generation ends for `reason` (the fake always says `stop`). */
const finishingWith =
  (reason: FinishReason) =>
  (client: TransformersClientService): TransformersClientService => ({
    ...client,
    generate: request =>
      client
        .generate(request)
        .pipe(
          Stream.map(event =>
            event._tag === 'Finish' ? { ...event, reason } : event,
          ),
        ),
  })

/** The same engine, counting the events it hands to the provider. */
const counting =
  (delivered: Ref.Ref<number>) =>
  (client: TransformersClientService): TransformersClientService => ({
    ...client,
    generate: request =>
      client
        .generate(request)
        .pipe(Stream.tap(() => Ref.update(delivered, count => count + 1))),
  })

/**
 * Runs the effect against a fresh fake client, also exposed as `Fake`.
 * `engine` can wrap the client the provider sees; `Fake` still records
 * through the original.
 */
const withFake =
  (
    script: FakeClient.Script,
    engine: (
      client: TransformersClientService,
    ) => TransformersClientService = client => client,
  ) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.flatMap(FakeClient.make(script), fake =>
      self.pipe(
        Effect.provideService(TransformersClient, engine(fake.client)),
        Effect.provideService(Fake, fake),
      ),
    )

/**
 * Provides the language model over a fake engine that answers with `script`,
 * with the tools' handlers available.
 */
const using =
  (
    script: FakeClient.Script,
    config?: TransformersLanguageModel.ConfigService,
    engine?: (client: TransformersClientService) => TransformersClientService,
  ) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Effect.provide(
        Layer.merge(
          TransformersLanguageModel.layer({ model: MODEL, config }),
          ToolsLive,
        ),
      ),
      withFake(script, engine),
      Effect.scoped,
    )

/** Every generate request the engine received, in order. */
const generateRequests = Effect.gen(function* () {
  const fake = yield* Fake
  const recorded = yield* Ref.get(fake.requests)
  return recorded.flatMap(request =>
    request._tag === 'Generate' ? [request.request] : [],
  )
})

const lastRequest = Effect.gen(function* () {
  const requests = yield* generateRequests
  const last = requests.at(-1)
  if (last === undefined) return assert.fail('the engine saw no request')
  return last
})

const systemTexts = (request: GenerateRequest): ReadonlyArray<string> =>
  request.messages.flatMap(message =>
    message.role === 'system' && typeof message.content === 'string'
      ? [message.content]
      : [],
  )

// ---------------------------------------------------------------------------
// generateText
// ---------------------------------------------------------------------------

describe('TransformersLanguageModel: generateText', () => {
  it.effect('answers with text, usage and a stop finish', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({
        prompt: 'Say hello.',
      })
      assert.strictEqual(response.text, 'Hello there')
      assert.strictEqual(response.finishReason, 'stop')
      assert.deepStrictEqual(
        response.content.map(part => part.type),
        ['response-metadata', 'text', 'finish'],
      )
      assert.strictEqual(response.usage.inputTokens.total, 1)
      assert.strictEqual(response.usage.outputTokens.total, 2)
    }).pipe(using(replying(['Hello', ' there']))),
  )

  it.effect('reports the model and a timestamp in the metadata', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({ prompt: 'Hi' })
      const metadata = response.content.find(
        part => part.type === 'response-metadata',
      )
      assert.strictEqual(metadata?.modelId, MODEL)
      assert.isString(metadata?.id)
      assert.isTrue(DateTime.isDateTime(metadata?.timestamp))
    }).pipe(using(replying(['Hi']))),
  )

  it.effect('takes ids from the IdGenerator the layer was built with', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({
        prompt: 'Weather?',
        toolkit: yield* Tools,
      })
      assert.match(response.toolCalls[0]?.id ?? '', /^call-[abc]{6}$/)
      const metadata = response.content.find(
        part => part.type === 'response-metadata',
      )
      assert.match(metadata?.id ?? '', /^call-[abc]{6}$/)
    }).pipe(
      Effect.provide(
        Layer.merge(
          TransformersLanguageModel.layer({ model: MODEL }).pipe(
            Layer.provide(
              IdGenerator.layer({
                alphabet: 'abc',
                prefix: 'call',
                separator: '-',
                size: 6,
              }),
            ),
          ),
          ToolsLive,
        ),
      ),
      withFake(replying([QWEN_CALL])),
      Effect.scoped,
    ),
  )

  it.effect('sends the prompt as chat messages with default options', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({
        prompt: Prompt.make([
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'Hi' },
        ]),
      })
      const request = yield* lastRequest
      assert.deepStrictEqual(request, {
        model: { modelId: MODEL, task: 'text-generation' },
        messages: [
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'Hi' },
        ],
        options: { maxNewTokens: 1024, doSample: false, stopSequences: [] },
        template: {},
      })
    }).pipe(using(replying(['Hi']))),
  )

  it.effect('passes the loading options and generation config', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({ prompt: 'Hi' })
      const request = yield* lastRequest
      assert.deepStrictEqual(request.model, {
        modelId: MODEL,
        task: 'text-generation',
        dtype: 'q4f16',
        device: 'webgpu',
      })
      assert.deepStrictEqual(request.options, {
        maxNewTokens: 64,
        doSample: true,
        temperature: 0.7,
        stopSequences: ['END'],
      })
      assert.deepStrictEqual(request.template, {
        enableThinking: false,
        kwargs: { persona: 'pirate' },
      })
    }).pipe(
      using(replying(['Hi']), {
        dtype: 'q4f16',
        device: 'webgpu',
        generation: {
          maxNewTokens: 64,
          doSample: true,
          temperature: 0.7,
          stopSequences: ['END'],
        },
        enableThinking: false,
        templateKwargs: { persona: 'pirate' },
      }),
    ),
  )

  it.effect('drops a whitespace-only answer', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({ prompt: 'Hi' })
      assert.deepStrictEqual(
        response.content.map(part => part.type),
        ['response-metadata', 'finish'],
      )
    }).pipe(using(replying(['\n  ']))),
  )
})

describe('TransformersLanguageModel: reasoning', () => {
  it.effect('emits reasoning before the answer', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({ prompt: 'Hi' })
      assert.deepStrictEqual(
        response.content.map(part => part.type),
        ['response-metadata', 'reasoning', 'text', 'finish'],
      )
      assert.strictEqual(response.reasoningText?.trim(), 'The user greets me.')
      assert.strictEqual(response.text, 'Hello!')
    }).pipe(using(replying(characters(QWEN_THINKING)))),
  )

  it.effect('strips the thought label of Gemma channels', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({ prompt: 'Hi' })
      assert.strictEqual(response.reasoningText, 'Two plus two is four.')
      assert.strictEqual(response.text, 'The answer is 4.')
    }).pipe(using(replying([GEMMA]))),
  )

  it.effect('reads custom reasoning delimiters', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({ prompt: 'Hi' })
      assert.strictEqual(response.reasoningText, 'plan')
      assert.strictEqual(response.text, 'Answer')
    }).pipe(
      using(replying(['[[plan]]Answer']), {
        reasoningDelimiters: [{ open: '[[', close: ']]' }],
      }),
    ),
  )
})

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

describe('TransformersLanguageModel: native tool calls', () => {
  it.effect('parses the call, resolves it and finishes with tool-calls', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({
        prompt: 'Weather in Paris?',
        toolkit: yield* Tools,
      })
      assert.strictEqual(response.finishReason, 'tool-calls')
      assert.strictEqual(response.toolCalls.length, 1)
      assert.strictEqual(response.toolCalls[0]?.name, 'weather')
      assert.deepStrictEqual(response.toolCalls[0]?.params, { city: 'Paris' })
      assert.strictEqual(response.toolResults.length, 1)
      assert.deepStrictEqual(response.toolResults[0]?.result, { celsius: 21 })
      assert.deepStrictEqual(
        response.content.map(part => part.type),
        ['response-metadata', 'tool-call', 'finish', 'tool-result'],
      )
    }).pipe(using(replying(characters(QWEN_CALL)))),
  )

  it.effect('keeps the text around the call, minus the call', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({
        prompt: 'Weather in Paris?',
        toolkit: yield* Tools,
      })
      assert.strictEqual(response.text, 'Let me check.')
      assert.strictEqual(response.toolCalls.length, 1)
    }).pipe(using(replying([`Let me check.\n\n${QWEN_CALL}`]))),
  )

  it.effect('hands the tools to the template, not to the system prompt', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({
        prompt: 'Weather in Paris?',
        toolkit: yield* Tools,
      })
      const request = yield* lastRequest
      assert.deepStrictEqual(
        request.tools?.map(tool => tool.name),
        ['weather', 'time'],
      )
      assert.strictEqual(
        request.tools?.[0]?.description,
        'Get the current weather of a city',
      )
      assert.deepStrictEqual(systemTexts(request), [])
    }).pipe(using(replying(['It is sunny.']))),
  )

  it.effect('parses several calls, each with its own id', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({
        prompt: 'Weather and time?',
        toolkit: yield* Tools,
      })
      assert.deepStrictEqual(
        response.toolCalls.map(call => call.name),
        ['weather', 'time'],
      )
      const [first, second] = response.toolCalls
      assert.notStrictEqual(first?.id, second?.id)
      assert.strictEqual(response.toolResults.length, 2)
    }).pipe(
      using(
        replying([
          `${QWEN_CALL}\n<tool_call>{"name": "time", "arguments": {"timezone": "UTC"}}</tool_call>`,
        ]),
      ),
    ),
  )

  it.effect('feeds the call and its result back on the next turn', () =>
    Effect.gen(function* () {
      const toolkit = yield* Tools
      const first = yield* LanguageModel.generateText({
        prompt: 'Weather in Paris?',
        toolkit,
      })
      yield* LanguageModel.generateText({
        prompt: Prompt.concat(
          Prompt.make('Weather in Paris?'),
          Prompt.fromResponseParts(first.content),
        ),
        toolkit,
      })
      const { messages } = yield* lastRequest
      assert.deepStrictEqual(
        messages.map(message => message.role),
        ['user', 'assistant', 'tool'],
      )
      const [, assistant, tool] = messages
      const call = assistant?.toolCalls?.[0]
      assert.strictEqual(call?.name, 'weather')
      assert.deepStrictEqual(call?.arguments, { city: 'Paris' })
      assert.strictEqual(call?.id, first.toolCalls[0]?.id)
      assert.strictEqual(tool?.toolCallId, call?.id)
      assert.strictEqual(tool?.name, 'weather')
      assert.strictEqual(tool?.content, '{"celsius":21}')
    }).pipe(using(replying([QWEN_CALL]))),
  )
})

describe('TransformersLanguageModel: finish reasons', () => {
  const finishReasonFor = (reason: FinishReason) =>
    LanguageModel.generateText({ prompt: 'Hi' }).pipe(
      Effect.map(response => response.finishReason),
      using(replying(['Hello']), undefined, finishingWith(reason)),
    )

  it.effect('maps the engine length to length', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* finishReasonFor('length'), 'length')
    }),
  )

  it.effect('maps a stop sequence to stop', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* finishReasonFor('stop-sequence'), 'stop')
    }),
  )

  it.effect('a parsed call wins over length, and its tool still runs', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({
        prompt: 'Weather?',
        toolkit: yield* Tools,
      })
      assert.strictEqual(response.finishReason, 'tool-calls')
      assert.strictEqual(response.toolResults.length, 1)
    }).pipe(using(replying([QWEN_CALL]), undefined, finishingWith('length'))),
  )

  it.effect('streams the length reason', () =>
    Effect.gen(function* () {
      const parts = yield* streamed('Hi')
      const finish = parts.at(-1)
      assert.strictEqual(
        finish?.type === 'finish' ? finish.reason : '',
        'length',
      )
    }).pipe(using(replying(['Hello']), undefined, finishingWith('length'))),
  )
})

describe('TransformersLanguageModel: prompted tool calls', () => {
  it.effect('describes the tools in a new system message', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({
        prompt: 'Weather in Paris?',
        toolkit: yield* Tools,
      })
      const request = yield* lastRequest
      assert.isUndefined(request.tools)
      const [system] = systemTexts(request)
      assert.include(system, '<tool_call>')
      assert.include(system, '"name":"weather"')
      assert.include(system, 'Get the current weather of a city')
      assert.strictEqual(request.messages[0]?.role, 'system')
      assert.strictEqual(request.messages[1]?.role, 'user')
      assert.strictEqual(response.toolCalls[0]?.name, 'weather')
    }).pipe(using(replying([QWEN_CALL], promptedInfo))),
  )

  it.effect('appends to the first system message of the prompt', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({
        prompt: Prompt.make([
          { role: 'system', content: 'You are terse.' },
          { role: 'user', content: 'Weather in Paris?' },
        ]),
        toolkit: yield* Tools,
      })
      const request = yield* lastRequest
      const texts = systemTexts(request)
      assert.strictEqual(texts.length, 1)
      assert.isTrue(texts[0]?.startsWith('You are terse.\n\n'))
      assert.include(texts[0], '<tools>')
      assert.deepStrictEqual(
        request.messages.map(message => message.role),
        ['system', 'user'],
      )
    }).pipe(using(replying(['ok'], promptedInfo))),
  )

  it.effect('leaves later system messages alone', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({
        prompt: Prompt.make([
          { role: 'system', content: 'First.' },
          { role: 'user', content: 'Hi' },
          { role: 'system', content: 'Second.' },
        ]),
        toolkit: yield* Tools,
      })
      const texts = systemTexts(yield* lastRequest)
      assert.strictEqual(texts.length, 2)
      assert.include(texts[0], '<tools>')
      assert.strictEqual(texts[1], 'Second.')
    }).pipe(using(replying(['ok'], promptedInfo))),
  )

  it.effect('toolCalling native forces the template', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({
        prompt: 'Weather?',
        toolkit: yield* Tools,
      })
      const request = yield* lastRequest
      assert.strictEqual(request.tools?.length, 2)
      assert.deepStrictEqual(systemTexts(request), [])
    }).pipe(using(replying(['ok'], promptedInfo), { toolCalling: 'native' })),
  )

  it.effect('toolCalling prompt forces the system prompt', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({
        prompt: 'Weather?',
        toolkit: yield* Tools,
      })
      const request = yield* lastRequest
      assert.isUndefined(request.tools)
      assert.include(systemTexts(request)[0], '<tools>')
    }).pipe(using(replying(['ok']), { toolCalling: 'prompt' })),
  )
})

describe('TransformersLanguageModel: tool choice', () => {
  it.effect('toolChoice none sends no tools and parses no calls', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({
        prompt: 'Weather?',
        toolkit: yield* Tools,
        toolChoice: 'none',
      })
      const request = yield* lastRequest
      assert.isUndefined(request.tools)
      assert.deepStrictEqual(systemTexts(request), [])
      assert.strictEqual(response.toolCalls.length, 0)
      assert.include(response.text, '<tool_call>')
    }).pipe(using(replying([QWEN_CALL], promptedInfo))),
  )

  it.effect('oneOf offers only the named tools', () =>
    Effect.gen(function* () {
      const toolkit = yield* Tools
      const toolChoice: LanguageModel.ToolChoice<'weather' | 'time'> = {
        oneOf: ['time'],
      }
      yield* LanguageModel.generateText({
        prompt: 'Weather?',
        toolkit,
        toolChoice,
      })
      const request = yield* lastRequest
      assert.deepStrictEqual(
        request.tools?.map(tool => tool.name),
        ['time'],
      )
      assert.include(
        systemTexts(request)[0],
        'Only these tools may be called: "time"',
      )
    }).pipe(using(replying(['ok']))),
  )

  it.effect('required adds the instruction even with native tools', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({
        prompt: 'Weather?',
        toolkit: yield* Tools,
        toolChoice: 'required',
      })
      const request = yield* lastRequest
      assert.strictEqual(request.tools?.length, 2)
      assert.include(systemTexts(request)[0], 'You must call at least one')
    }).pipe(using(replying([QWEN_CALL]))),
  )

  it.effect('a named tool is the instruction', () =>
    Effect.gen(function* () {
      const toolkit = yield* Tools
      const toolChoice: LanguageModel.ToolChoice<'weather' | 'time'> = {
        tool: 'weather',
      }
      yield* LanguageModel.generateText({
        prompt: 'Weather?',
        toolkit,
        toolChoice,
      })
      assert.include(
        systemTexts(yield* lastRequest)[0],
        'You must call the "weather" tool',
      )
    }).pipe(using(replying([QWEN_CALL]))),
  )

  it.effect('sends no tools without a toolkit', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateText({ prompt: 'Hi' })
      assert.isUndefined((yield* lastRequest).tools)
      assert.strictEqual(response.toolCalls.length, 0)
      assert.include(response.text, '<tool_call>')
    }).pipe(using(replying([QWEN_CALL]))),
  )
})

// ---------------------------------------------------------------------------
// generateObject
// ---------------------------------------------------------------------------

describe('TransformersLanguageModel: generateObject', () => {
  it.effect('decodes a fenced reply and constrains decoding', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateObject({
        prompt: 'Weather in Paris?',
        schema: Place,
        objectName: 'place',
      })
      assert.deepStrictEqual(
        response.value,
        new Place({ city: 'Paris', celsius: 21 }),
      )
      const request = yield* lastRequest
      assert.strictEqual(request.responseFormat?.type, 'json_schema')
      assert.isUndefined(request.tools)
    }).pipe(using(replying([JSON_FENCE]))),
  )

  it.effect('sends the schema as JSON Schema and in the prompt', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateObject({
        prompt: 'Weather in Paris?',
        schema: Schema.Struct({ city: Schema.String, celsius: Schema.Number }),
        objectName: 'forecast',
      })
      const request = yield* lastRequest
      const format = request.responseFormat
      assert.strictEqual(format?.type, 'json_schema')
      const schema = format?.type === 'json_schema' ? format.schema : undefined
      assert.deepStrictEqual(
        Object.keys((schema as { properties: object }).properties),
        ['city', 'celsius'],
      )
      const [system] = systemTexts(request)
      assert.include(system, '"forecast"')
      assert.include(system, '"celsius"')
      assert.strictEqual(request.messages.at(-1)?.role, 'user')
    }).pipe(using(replying([JSON_FENCE]))),
  )

  it.effect('cuts the object out of surrounding prose', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateObject({
        prompt: 'Weather?',
        schema: Place,
      })
      assert.strictEqual(response.value.city, 'Paris')
    }).pipe(
      using(
        replying([
          'Sure, here you go: {"city": "Paris", "celsius": 21}. Enjoy!',
        ]),
      ),
    ),
  )

  it.effect('does not mistake a call-shaped object for a tool call', () =>
    Effect.gen(function* () {
      const Named = Schema.Struct({
        name: Schema.String,
        arguments: Schema.Struct({ city: Schema.String }),
      })
      const response = yield* LanguageModel.generateObject({
        prompt: 'Make it.',
        schema: Named,
      })
      assert.deepStrictEqual(response.value, {
        name: 'weather',
        arguments: { city: 'Paris' },
      })
      assert.strictEqual(response.toolCalls.length, 0)
    }).pipe(
      using(
        replying(
          ['{"name": "weather", "arguments": {"city": "Paris"}}'],
          promptedInfo,
        ),
      ),
    ),
  )

  it.effect('reads the object after the model has reasoned', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateObject({
        prompt: 'Weather?',
        schema: Place,
      })
      assert.strictEqual(response.value.celsius, 21)
    }).pipe(using(replying([`<think>Paris is warm.</think>${JSON_FENCE}`]))),
  )

  it.effect(
    'retries once without the constraint when the engine rejects it',
    () =>
      Effect.gen(function* () {
        const response = yield* LanguageModel.generateObject({
          prompt: 'Weather in Paris?',
          schema: Place,
        })
        assert.strictEqual(response.value.city, 'Paris')
        const requests = yield* generateRequests
        assert.strictEqual(requests.length, 2)
        assert.strictEqual(requests[0]?.responseFormat?.type, 'json_schema')
        assert.isUndefined(requests[1]?.responseFormat)
        assert.deepStrictEqual(requests[1]?.messages, requests[0]?.messages)
        assert.include(
          systemTexts(requests[1] as GenerateRequest)[0],
          'JSON Schema',
        )
      }).pipe(
        using({
          generate: request =>
            request.responseFormat === undefined
              ? [JSON_FENCE]
              : transformersError('UnsupportedInput', {
                  detail:
                    'The schema uses a feature the grammar cannot express',
                }),
        }),
      ),
  )

  it.effect('does not retry other failures', () =>
    Effect.gen(function* () {
      const error = yield* LanguageModel.generateObject({
        prompt: 'Weather?',
        schema: Place,
      }).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'AiError')
      assert.strictEqual((yield* generateRequests).length, 1)
    }).pipe(
      using({
        generate: () => transformersError('Generation', { detail: 'boom' }),
      }),
    ),
  )

  it.effect('constrainedOutput false sends the prompt only', () =>
    Effect.gen(function* () {
      const response = yield* LanguageModel.generateObject({
        prompt: 'Weather?',
        schema: Place,
      })
      assert.strictEqual(response.value.city, 'Paris')
      const request = yield* lastRequest
      assert.isUndefined(request.responseFormat)
      assert.include(systemTexts(request)[0], 'JSON Schema')
    }).pipe(using(replying([JSON_FENCE]), { constrainedOutput: false })),
  )

  it.effect(
    'fails with a structured output error on a reply with no JSON',
    () =>
      Effect.gen(function* () {
        const error = yield* LanguageModel.generateObject({
          prompt: 'Weather?',
          schema: Place,
        }).pipe(Effect.flip)
        assert.strictEqual(error._tag, 'AiError')
        assert.strictEqual(error.reason._tag, 'StructuredOutputError')
      }).pipe(using(replying(["I'm sorry, I can't do that."]))),
  )
})

// ---------------------------------------------------------------------------
// streamText
// ---------------------------------------------------------------------------

const streamed = (prompt: string) =>
  LanguageModel.streamText({ prompt }).pipe(Stream.runCollect)

const streamedWithTools = (prompt: string) =>
  Effect.gen(function* () {
    const toolkit = yield* Tools
    return yield* LanguageModel.streamText({ prompt, toolkit }).pipe(
      Stream.runCollect,
    )
  })

describe('TransformersLanguageModel: streamText', () => {
  it.effect('streams text as start, deltas and end', () =>
    Effect.gen(function* () {
      const parts = yield* streamed('Say hello.')
      assert.deepStrictEqual(
        parts.map(part => part.type),
        [
          'response-metadata',
          'text-start',
          'text-delta',
          'text-delta',
          'text-end',
          'finish',
        ],
      )
      const text = parts.flatMap(part =>
        part.type === 'text-delta' ? [part.delta] : [],
      )
      assert.deepStrictEqual(text, ['Hello', ' there'])
      const finish = parts.at(-1)
      assert.strictEqual(finish?.type === 'finish' ? finish.reason : '', 'stop')
    }).pipe(using(replying(['Hello', ' there']))),
  )

  it.effect(
    'orders reasoning, text and a tool call from 1-character deltas',
    () =>
      Effect.gen(function* () {
        const parts = yield* streamedWithTools('Weather in Paris?')
        const types = parts.map(part => part.type)
        // Deltas arrive as the model produced them, not merged.
        assert.isAbove(
          types.filter(type => type === 'reasoning-delta').length,
          1,
        )
        assert.isAbove(types.filter(type => type === 'text-delta').length, 1)
        const collapsed = types.filter(
          (type, index) => type !== types[index - 1] || !type.endsWith('delta'),
        )
        assert.deepStrictEqual(collapsed, [
          'response-metadata',
          'reasoning-start',
          'reasoning-delta',
          'reasoning-end',
          'text-start',
          'text-delta',
          'text-end',
          'tool-params-start',
          'tool-params-delta',
          'tool-params-end',
          'tool-call',
          'tool-result',
          'finish',
        ])
      }).pipe(
        using(
          replying(
            characters(
              '<think>Need the weather.</think>Checking now.\n\n' + QWEN_CALL,
            ),
          ),
        ),
      ),
  )

  it.effect('every part of a block shares one generated id', () =>
    Effect.gen(function* () {
      const parts = yield* streamedWithTools('Weather in Paris?')
      const ids = (type: string) => [
        ...new Set(
          parts.flatMap(part =>
            part.type.startsWith(type) && 'id' in part ? [part.id] : [],
          ),
        ),
      ]
      assert.strictEqual(ids('reasoning').length, 1)
      assert.strictEqual(ids('text').length, 1)
      const [reasoningId] = ids('reasoning')
      const [textId] = ids('text')
      assert.notStrictEqual(reasoningId, textId)
      const call = parts.find(part => part.type === 'tool-call')
      const paramsStart = parts.find(part => part.type === 'tool-params-start')
      assert.strictEqual(call?.id, paramsStart?.id)
      assert.notStrictEqual(call?.id, textId)
      assert.isFalse([reasoningId, textId, call?.id].includes('0'))
    }).pipe(
      using(
        replying(
          characters('<think>Need it.</think>Checking.\n\n' + QWEN_CALL),
        ),
      ),
    ),
  )

  it.effect('streams the call arguments and resolves the tool', () =>
    Effect.gen(function* () {
      const parts = yield* streamedWithTools('Weather in Paris?')
      const delta = parts.find(part => part.type === 'tool-params-delta')
      assert.strictEqual(
        delta?.type === 'tool-params-delta' ? delta.delta : '',
        '{"city":"Paris"}',
      )
      const call = parts.find(part => part.type === 'tool-call')
      assert.deepStrictEqual(
        call?.type === 'tool-call' ? call.params : undefined,
        { city: 'Paris' },
      )
      const result = parts.find(part => part.type === 'tool-result')
      assert.deepStrictEqual(
        result?.type === 'tool-result' ? result.result : undefined,
        { celsius: 21 },
      )
      const finish = parts.find(part => part.type === 'finish')
      assert.strictEqual(
        finish?.type === 'finish' ? finish.reason : '',
        'tool-calls',
      )
    }).pipe(using(replying(characters(QWEN_CALL)))),
  )

  it.effect('strips the Gemma label while streaming', () =>
    Effect.gen(function* () {
      const parts = yield* streamed('Hi')
      const reasoning = parts.flatMap(part =>
        part.type === 'reasoning-delta' ? [part.delta] : [],
      )
      assert.strictEqual(reasoning.join(''), 'Two plus two is four.')
    }).pipe(using(replying(characters(GEMMA)))),
  )

  it.effect(
    'streams the same reasoning and text that generateText returns',
    () =>
      Effect.gen(function* () {
        for (const reply of [QWEN_THINKING, GEMMA, 'Plain answer.']) {
          const batch = yield* LanguageModel.generateText({
            prompt: 'Hi',
          }).pipe(using(replying([reply])))
          const parts = yield* streamed('Hi').pipe(
            using(replying(characters(reply))),
          )
          const joined = (type: 'reasoning-delta' | 'text-delta') =>
            parts
              .flatMap(part => (part.type === type ? [part.delta] : []))
              .join('')
          assert.strictEqual(joined('text-delta'), batch.text)
          assert.strictEqual(
            joined('reasoning-delta') || undefined,
            batch.reasoningText,
          )
        }
      }),
  )

  it.effect('stops the engine after the first call when asked to', () =>
    Effect.gen(function* () {
      const parts = yield* streamedWithTools('Weather in Paris?')
      const text = parts.flatMap(part =>
        part.type === 'text-delta' ? [part.delta] : [],
      )
      assert.deepStrictEqual(text, [])
      assert.deepStrictEqual(
        parts.filter(part => part.type === 'tool-call').length,
        1,
      )
      const finish = parts.at(-1)
      assert.strictEqual(
        finish?.type === 'finish' ? finish.reason : '',
        'tool-calls',
      )
    }).pipe(
      using(replying(characters(`${QWEN_CALL}\nAnd then some more text.`)), {
        interruptAfterToolCalls: true,
      }),
    ),
  )

  it.effect('does not consume the engine stream past the interruption', () =>
    Effect.gen(function* () {
      const delivered = yield* Ref.make(0)
      const reply = characters(`${QWEN_CALL}\nAnd then some more text.`)
      const parts = yield* streamedWithTools('Weather?').pipe(
        using(
          replying(reply),
          { interruptAfterToolCalls: true },
          counting(delivered),
        ),
      )
      assert.strictEqual(parts.at(-1)?.type, 'finish')
      // The characters of the call were pulled; the rest of the reply never was.
      assert.isBelow(yield* Ref.get(delivered), reply.length)
    }),
  )

  it.effect('maps engine failures to AiError', () =>
    Effect.gen(function* () {
      const error = yield* streamed('Hi').pipe(Effect.flip)
      assert.strictEqual(error._tag, 'AiError')
      assert.strictEqual(error.module, 'TransformersLanguageModel')
      assert.strictEqual(error.method, 'streamText')
    }).pipe(
      using({
        generate: () => transformersError('Generation', { detail: 'boom' }),
      }),
    ),
  )
})

// ---------------------------------------------------------------------------
// Configuration, residency, errors
// ---------------------------------------------------------------------------

describe('TransformersLanguageModel: configuration', () => {
  it.effect('applies scoped config overrides to the request', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({ prompt: 'Hi' }).pipe(
        TransformersLanguageModel.withConfigOverride({
          generation: { maxNewTokens: 5 },
          enableThinking: true,
        }),
      )
      const request = yield* lastRequest
      assert.strictEqual(request.options.maxNewTokens, 5)
      assert.strictEqual(request.template.enableThinking, true)
    }).pipe(using(replying(['Hi']))),
  )

  it.effect('overrides win over the constructor config and do not leak', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({ prompt: 'Hi' }).pipe(
        TransformersLanguageModel.withConfigOverride({
          generation: { maxNewTokens: 5 },
        }),
      )
      yield* LanguageModel.generateText({ prompt: 'Hi' })
      const [overridden, plain] = yield* generateRequests
      assert.strictEqual(overridden?.options.maxNewTokens, 5)
      assert.strictEqual(plain?.options.maxNewTokens, 99)
      assert.strictEqual(overridden?.template.enableThinking, false)
    }).pipe(
      using(replying(['Hi']), {
        generation: { maxNewTokens: 99 },
        enableThinking: false,
      }),
    ),
  )

  it.effect('merges generation settings and template kwargs key by key', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({ prompt: 'Hi' }).pipe(
        TransformersLanguageModel.withConfigOverride({
          generation: { maxNewTokens: 5 },
          templateKwargs: { persona: 'pirate' },
        }),
      )
      const request = yield* lastRequest
      assert.deepStrictEqual(request.options, {
        maxNewTokens: 5,
        doSample: true,
        temperature: 0.5,
        stopSequences: [],
      })
      assert.deepStrictEqual(request.template.kwargs, {
        persona: 'pirate',
        language: 'en',
      })
    }).pipe(
      using(replying(['Hi']), {
        generation: { maxNewTokens: 99, doSample: true, temperature: 0.5 },
        templateKwargs: { persona: 'pilot', language: 'en' },
      }),
    ),
  )

  it.effect('nested overrides merge', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({ prompt: 'Hi' }).pipe(
        TransformersLanguageModel.withConfigOverride({ enableThinking: true }),
        TransformersLanguageModel.withConfigOverride({
          generation: { maxNewTokens: 7 },
        }),
      )
      const request = yield* lastRequest
      assert.strictEqual(request.options.maxNewTokens, 7)
      assert.strictEqual(request.template.enableThinking, true)
    }).pipe(using(replying(['Hi']))),
  )

  it.effect('an override can change which model variant is loaded', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({ prompt: 'Hi' }).pipe(
        TransformersLanguageModel.withConfigOverride({ dtype: 'q8' }),
      )
      const request = yield* lastRequest
      assert.strictEqual(request.model.dtype, 'q8')
    }).pipe(using(replying(['Hi']))),
  )

  it.effect('model exposes provider and model names', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* AiModel.ProviderName, 'transformers')
      assert.strictEqual(yield* AiModel.ModelName, MODEL)
      const response = yield* LanguageModel.generateText({ prompt: 'Hi' })
      assert.strictEqual(response.text, 'Hi')
    }).pipe(
      Effect.provide(TransformersLanguageModel.model(MODEL)),
      withFake(replying(['Hi'])),
      Effect.scoped,
    ),
  )
})

describe('TransformersLanguageModel: residency and errors', () => {
  it.effect('keeps the model resident while the layer lives', () =>
    Effect.gen(function* () {
      const fake = yield* Fake
      const handles = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(TransformersLanguageModel.layer({ model: MODEL }))
          yield* Effect.yieldNow
          yield* Effect.yieldNow
          return yield* Ref.get(fake.openHandles)
        }),
      )
      assert.strictEqual(handles, 1)
      yield* Effect.yieldNow
      assert.strictEqual(yield* Ref.get(fake.openHandles), 0)
      const loads = yield* Ref.get(fake.loads)
      assert.strictEqual(loads[0]?.modelId, MODEL)
      assert.strictEqual(loads[0]?.task, 'text-generation')
    }).pipe(withFake(replying([])), Effect.scoped),
  )

  it.effect('a request does not leave its own load handle open', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({ prompt: 'Hi' })
      yield* Effect.yieldNow
      const fake = yield* Fake
      // Only the layer's residency handle remains.
      assert.strictEqual(yield* Ref.get(fake.openHandles), 1)
    }).pipe(using(replying(['Hi']))),
  )

  it.effect('load pre-loads a model and keeps it for the scope', () =>
    Effect.gen(function* () {
      const info = yield* TransformersLanguageModel.load({
        model: MODEL,
        config: { dtype: 'q4' },
      })
      assert.strictEqual(info.modelId, MODEL)
      assert.strictEqual(info.task, 'text-generation')
      const fake = yield* Fake
      assert.strictEqual(yield* Ref.get(fake.openHandles), 1)
      const loads = yield* Ref.get(fake.loads)
      assert.strictEqual(loads[0]?.dtype, 'q4')
    }).pipe(withFake(replying([])), Effect.scoped),
  )

  it.effect('maps engine failures to AiError', () =>
    Effect.gen(function* () {
      const error = yield* LanguageModel.generateText({ prompt: 'Hi' }).pipe(
        Effect.flip,
      )
      assert.strictEqual(error._tag, 'AiError')
      assert.strictEqual(error.module, 'TransformersLanguageModel')
      assert.strictEqual(error.method, 'generateText')
      assert.strictEqual(error.reason._tag, 'InternalProviderError')
    }).pipe(
      using({
        generate: () => transformersError('Generation', { detail: 'boom' }),
      }),
    ),
  )

  it.effect('rejects media the model cannot take as an invalid request', () =>
    Effect.gen(function* () {
      const error = yield* LanguageModel.generateText({
        prompt: Prompt.make([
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
      }).pipe(Effect.flip)
      assert.strictEqual(error.reason._tag, 'InvalidRequestError')
      assert.strictEqual((yield* generateRequests).length, 0)
    }).pipe(using(replying(['never']))),
  )

  it.effect('passes images to a model that takes them', () =>
    Effect.gen(function* () {
      yield* LanguageModel.generateText({
        prompt: Prompt.make([
          {
            role: 'user',
            content: [
              { type: 'text', text: 'What is this?' },
              {
                type: 'file',
                mediaType: 'image/png',
                data: new Uint8Array([1, 2, 3]),
              },
            ],
          },
        ]),
      })
      const message = (yield* lastRequest).messages[0]
      assert.deepStrictEqual(
        typeof message?.content === 'string'
          ? []
          : message?.content.map(part => part.type),
        ['text', 'image'],
      )
    }).pipe(
      using(
        replying(['A cat.'], spec => ({
          ...nativeInfo(spec),
          modalities: { image: true, audio: false },
        })),
      ),
    ),
  )

  it.effect('fails with an AiError when a tool is provider-defined', () =>
    Effect.gen(function* () {
      const Search = Tool.providerDefined({
        id: 'test.search',
        customName: 'search',
        providerName: 'search',
        args: Schema.Struct({}),
        parameters: Schema.Struct({ q: Schema.String }),
        success: Schema.String,
      })
      const error = yield* LanguageModel.generateText({
        prompt: 'Search',
        toolkit: Toolkit.make(Search({})),
      }).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'AiError')
    }).pipe(using(replying(['never']))),
  )
})
