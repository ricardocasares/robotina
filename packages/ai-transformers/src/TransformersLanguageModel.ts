import {
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Schema,
  Stream,
} from 'effect'
import type { Scope } from 'effect'
import { dual } from 'effect/Function'
import {
  Model as AiModel,
  IdGenerator,
  LanguageModel,
  OpenAiStructuredOutput,
  Prompt,
  Tool,
} from 'effect/ai'
import type { AiError, Response } from 'effect/ai'

import * as ChatMessages from './ChatMessages'
import { defaultGenerationOptions } from './Protocol'
import type {
  GenerateEvent,
  GenerateRequest,
  GenerationOptions,
  ModelInfo,
  ResponseFormat,
  TemplateOptions,
  ToolDefinition,
} from './Protocol'
import * as Reasoning from './Reasoning'
import * as ToolCalls from './ToolCalls'
import { TransformersClient } from './TransformersClient'
import type { TransformersClientService } from './TransformersClient'
import { transformersError } from './TransformersError'
import type { TransformersError } from './TransformersError'
import { toSpec } from './internal/modelSpec'
import type { SpecConfig } from './internal/modelSpec'
import * as Parts from './internal/parts'
import * as Residency from './internal/residency'

/**
 * The `effect/ai` `LanguageModel` backed by a Transformers.js text-generation
 * model (`onnx-community/Qwen3-0.6B-ONNX`, `HuggingFaceTB/SmolLM2-360M-Instruct`,
 * …). Build it like the OpenAI provider: `model(...)` for an `AiModel` to
 * `Effect.provide`, `layer(...)` when composing layers, `withConfigOverride`
 * for scoped request tweaks. Everything runs through `TransformersClient`, so
 * the engine may live in the page, a worker or a service worker.
 *
 * Models have no API fields for tools, reasoning or structured output; they
 * write them into the generated text. This module hides that:
 *
 * - Tools are rendered through the chat template when it supports them, and
 *   described in the system prompt when it does not. Calls are recovered from
 *   the output, whatever syntax the model used.
 * - `<think>` blocks and Gemma channels become `reasoning` parts.
 * - `generateObject` constrains decoding with the schema, falling back to a
 *   prompted JSON reply when the engine cannot build a grammar for it.
 *
 * @module
 */

/** Loading and generation options. */
export interface ConfigService extends SpecConfig {
  /** Sampling and length controls; `defaultGenerationOptions` fills the gaps. */
  readonly generation?: Partial<GenerationOptions> | undefined
  /** `enable_thinking` for the chat template; reasoning parts are parsed either way. */
  readonly enableThinking?: boolean | undefined
  /** Any other keyword arguments the chat template reads. */
  readonly templateKwargs?: Readonly<Record<string, Schema.Json>> | undefined
  /** Reasoning delimiters in the output; `Reasoning.defaultDelimiters` when omitted. */
  readonly reasoningDelimiters?: ReadonlyArray<Reasoning.Delimiters> | undefined
  /**
   * Where tool descriptions go. `auto` (the default) uses the chat template
   * when it renders tools and the system prompt when it does not; `native` and
   * `prompt` force one of the two.
   */
  readonly toolCalling?: 'auto' | 'native' | 'prompt' | undefined
  /**
   * `streamText` stops the engine at the delta that completes the first tool
   * call (and emits every call that delta completed), instead of letting the
   * model go on after it. `generateText` always reads the finished reply.
   * Default `false`.
   */
  readonly interruptAfterToolCalls?: boolean | undefined
  /** Grammar-constrain JSON output. Default `true`; prompting alone is used when the schema is unsupported. */
  readonly constrainedOutput?: boolean | undefined
}

/**
 * Scoped configuration overrides for language model requests, merged over the
 * constructor config at request time. Provide it with `withConfigOverride`.
 * `generation` and `templateKwargs` merge key by key, so an override can set
 * `generation: { maxNewTokens: 8 }` without losing the constructor's sampling
 * settings; every other option is replaced.
 */
export class Config extends Context.Service<Config, ConfigService>()(
  '@robotina/ai-transformers/TransformersLanguageModel/Config',
) {}

/** What `make`, `layer` and `load` need to know about the model. */
export interface Options {
  /** Hugging Face repository id, or a path under `TransformersConfig.localModelPath`. */
  readonly model: string
  readonly config?: ConfigService | undefined
}

const MODULE = 'TransformersLanguageModel'

/** The sample rate audio prompts are resampled to when the model does not say. */
const AUDIO_SAMPLE_RATE = 16000

const isJson = Schema.is(Schema.Json)

const toAiError =
  (method: string) =>
  (error: TransformersError): AiError.AiError =>
    error.toAiError(MODULE, method)

const unsupported = (detail: string): TransformersError =>
  transformersError('UnsupportedInput', { detail })

/** `overrides` over `base`; the two nested option records merge key by key. */
const mergeConfig = (
  base: ConfigService | undefined,
  overrides: ConfigService | undefined,
): ConfigService => {
  const generation =
    base?.generation === undefined && overrides?.generation === undefined
      ? undefined
      : { ...base?.generation, ...overrides?.generation }
  const templateKwargs =
    base?.templateKwargs === undefined &&
    overrides?.templateKwargs === undefined
      ? undefined
      : { ...base?.templateKwargs, ...overrides?.templateKwargs }
  return {
    ...base,
    ...overrides,
    ...(generation === undefined ? {} : { generation }),
    ...(templateKwargs === undefined ? {} : { templateKwargs }),
  }
}

const resolveConfig = (
  providerConfig: ConfigService | undefined,
): Effect.Effect<ConfigService> =>
  Effect.contextWith((services: Context.Context<never>) =>
    Effect.succeed(
      mergeConfig(providerConfig, Context.getOrUndefined(services, Config)),
    ),
  )

// ---------------------------------------------------------------------------
// Preparing a request
// ---------------------------------------------------------------------------

/** What every request needs from the provider that was built. */
interface Provider {
  readonly client: TransformersClientService
  readonly model: string
  readonly config: ConfigService | undefined
}

/** A request ready for the engine and how to read what it generates. */
interface Prepared {
  readonly request: GenerateRequest
  readonly mode: Parts.Mode
  readonly delimiters: ReadonlyArray<Reasoning.Delimiters> | undefined
  readonly interruptAfterToolCalls: boolean
}

/** The JSON mode additions: a decoding constraint (unless disabled) and the prompt line. */
interface Structured {
  readonly responseFormat: ResponseFormat | undefined
  readonly instruction: string
}

const allowedTools = (
  tools: ReadonlyArray<Tool.Any>,
  toolChoice: LanguageModel.ToolChoice<string>,
): ReadonlyArray<Tool.Any> =>
  typeof toolChoice === 'object' && 'oneOf' in toolChoice
    ? tools.filter(tool => toolChoice.oneOf.includes(tool.name))
    : tools

/** The tools the model may call; none for `toolChoice: 'none'` or a JSON reply. */
const toolDefinitions = (
  options: LanguageModel.ProviderOptions,
): Effect.Effect<ReadonlyArray<ToolDefinition>, TransformersError> =>
  options.toolChoice === 'none' || options.responseFormat.type === 'json'
    ? Effect.succeed([])
    : ToolCalls.toDefinitions(allowedTools(options.tools, options.toolChoice))

const usesNativeTools = (config: ConfigService, info: ModelInfo): boolean =>
  config.toolCalling === 'native' ||
  ((config.toolCalling ?? 'auto') === 'auto' && info.toolsInChatTemplate)

/**
 * The codec `generateObject` decodes with, and the JSON Schema the grammar is
 * built from, must agree. OpenAI's strict profile serves both: every property
 * is required (optional ones become nullable) and `additionalProperties` is
 * `false`, so the grammar cannot wander off into keys the schema never named.
 */
const codecTransformer = OpenAiStructuredOutput.toCodecOpenAI

const isNonFiniteStrings = (value: unknown): boolean =>
  isRecord(value) &&
  value['type'] === 'string' &&
  Array.isArray(value['enum']) &&
  value['enum'].every(
    item => item === 'Infinity' || item === '-Infinity' || item === 'NaN',
  )

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Effect describes `Schema.Number` as a number or one of the strings
 * `"Infinity"`, `"-Infinity"`, `"NaN"`. A grammar that admits those strings
 * lets a small model write any string, so the branch is dropped from the
 * schema the grammar is built from; the codec still decodes plain numbers.
 */
const tighten = (value: Schema.Json): Schema.Json => {
  if (Array.isArray(value)) return value.map(tighten)
  if (!isRecord(value)) return value
  const anyOf = value['anyOf']
  if (Array.isArray(anyOf) && anyOf.some(isNonFiniteStrings)) {
    const rest = anyOf.filter(branch => !isNonFiniteStrings(branch))
    const [only] = rest
    if (rest.length === 1 && only !== undefined) return tighten(only)
    return { ...value, anyOf: rest.map(tighten) }
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, tighten(entry)]),
  )
}

const jsonSchemaOf = (
  schema: Schema.Top,
): Effect.Effect<Schema.Json, TransformersError> =>
  Effect.try({
    try: () =>
      Tool.getJsonSchemaFromSchema(schema, { transformer: codecTransformer }),
    catch: error =>
      unsupported(
        `The schema cannot be described as JSON Schema: ${error instanceof Error ? error.message : String(error)}`,
      ),
  }).pipe(
    Effect.flatMap(jsonSchema =>
      isJson(jsonSchema)
        ? Effect.succeed(tighten(jsonSchema))
        : Effect.fail(unsupported('The schema is not valid JSON Schema')),
    ),
  )

const jsonInstruction = (objectName: string, schema: Schema.Json): string =>
  `Reply with only a JSON object for "${objectName}" that matches this JSON Schema. Write no other text and no code fences.\n\n${JSON.stringify(schema)}`

/** The JSON mode additions, `undefined` when the reply is plain text. */
const structuredOutput = (
  options: LanguageModel.ProviderOptions,
  config: ConfigService,
): Effect.Effect<Structured | undefined, TransformersError> => {
  const { responseFormat } = options
  if (responseFormat.type !== 'json') return Effect.succeed(undefined)
  return jsonSchemaOf(responseFormat.schema).pipe(
    Effect.map(schema => ({
      responseFormat:
        config.constrainedOutput === false
          ? undefined
          : ({ type: 'json_schema', schema } satisfies ResponseFormat),
      instruction: jsonInstruction(responseFormat.objectName, schema),
    })),
  )
}

const joinSystem = (current: string, addition: string): string =>
  current === '' ? addition : `${current}\n\n${addition}`

/**
 * Adds text to the first system message of a prompt, or puts it in a new one
 * at the front. The other messages are left as they are.
 */
const appendSystemText = (
  prompt: Prompt.Prompt,
  addition: string | undefined,
): Prompt.Prompt => {
  if (addition === undefined) return prompt
  const index = prompt.content.findIndex(message => message.role === 'system')
  if (index === -1) {
    return Prompt.fromMessages([
      Prompt.systemMessage({ content: addition }),
      ...prompt.content,
    ])
  }
  return Prompt.fromMessages(
    prompt.content.map((message, at) =>
      at === index && message.role === 'system'
        ? Prompt.systemMessage({
            content: joinSystem(message.content, addition),
            options: message.options,
          })
        : message,
    ),
  )
}

/** The configured generation options over the defaults, without undefined keys. */
const generationOptions = (
  overrides: Partial<GenerationOptions> = {},
): GenerationOptions => {
  const { temperature, topP, topK, repetitionPenalty } = overrides
  return {
    maxNewTokens:
      overrides.maxNewTokens ?? defaultGenerationOptions.maxNewTokens,
    doSample: overrides.doSample ?? defaultGenerationOptions.doSample,
    stopSequences:
      overrides.stopSequences ?? defaultGenerationOptions.stopSequences,
    ...(temperature === undefined ? {} : { temperature }),
    ...(topP === undefined ? {} : { topP }),
    ...(topK === undefined ? {} : { topK }),
    ...(repetitionPenalty === undefined ? {} : { repetitionPenalty }),
  }
}

const templateOptions = (config: ConfigService): TemplateOptions => ({
  ...(config.enableThinking === undefined
    ? {}
    : { enableThinking: config.enableThinking }),
  ...(config.templateKwargs === undefined
    ? {}
    : { kwargs: config.templateKwargs }),
})

/**
 * Resolves the config, loads the model to learn what it supports, and turns
 * the `effect/ai` request into an engine request: tools through the template
 * or the system prompt, a JSON constraint and instruction for `generateObject`,
 * and the prompt as chat messages.
 */
const prepare = Effect.fnUntraced(function* (
  provider: Provider,
  options: LanguageModel.ProviderOptions,
) {
  const config = yield* resolveConfig(provider.config)
  const spec = toSpec(provider.model, 'text-generation', config)
  const info = yield* provider.client.load(spec).pipe(Effect.scoped)
  const definitions = yield* toolDefinitions(options)
  const nativeTools = usesNativeTools(config, info)
  const structured = yield* structuredOutput(options, config)
  const additions = [
    ToolCalls.instructions({
      tools: definitions,
      toolChoice: options.toolChoice,
      nativeTools,
    }),
    structured?.instruction,
  ].filter(text => text !== undefined)
  const messages = yield* ChatMessages.fromPrompt(
    appendSystemText(
      options.prompt,
      additions.length === 0 ? undefined : additions.join('\n\n'),
    ),
    { modalities: info.modalities, audioSampleRate: AUDIO_SAMPLE_RATE },
  )
  const request: GenerateRequest = {
    model: spec,
    messages,
    ...(nativeTools && definitions.length > 0 ? { tools: definitions } : {}),
    ...(structured?.responseFormat === undefined
      ? {}
      : { responseFormat: structured.responseFormat }),
    options: generationOptions(config.generation),
    template: templateOptions(config),
  }
  const mode: Parts.Mode =
    structured !== undefined
      ? 'Json'
      : definitions.length > 0
        ? 'ToolCalls'
        : 'Text'
  return {
    request,
    mode,
    delimiters: config.reasoningDelimiters,
    interruptAfterToolCalls: config.interruptAfterToolCalls ?? false,
  } satisfies Prepared
})

// ---------------------------------------------------------------------------
// Generating
// ---------------------------------------------------------------------------

type Finished = Extract<GenerateEvent, { readonly _tag: 'Finish' }>

const isFinish = (event: GenerateEvent): event is Finished =>
  event._tag === 'Finish'

const isUnsupportedInput = (error: TransformersError): boolean =>
  error.reason === 'UnsupportedInput'

/**
 * The engine's events for a request. When a schema constraint is set and the
 * engine rejects the request as unsupported (its grammar cannot express the
 * schema), the request runs once more without the constraint; the prompt still
 * carries the schema, so the model is asked for the JSON instead of forced.
 */
const generate = (
  client: TransformersClientService,
  request: GenerateRequest,
): Stream.Stream<GenerateEvent, TransformersError> => {
  if (request.responseFormat === undefined) return client.generate(request)
  const { responseFormat: _, ...unconstrained } = request
  return client
    .generate(request)
    .pipe(
      Stream.catchIf(isUnsupportedInput, () => client.generate(unconstrained)),
    )
}

/** The engine's closing event; an engine that ends without one has failed. */
const lastFinish = (
  events: Stream.Stream<GenerateEvent, TransformersError>,
): Effect.Effect<Finished, TransformersError> =>
  events.pipe(
    Stream.filter(isFinish),
    Stream.runLast,
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(
            transformersError('Generation', {
              detail: 'The engine ended the generation without a finish event',
            }),
          ),
        onSome: Effect.succeed,
      }),
    ),
  )

const responseMetadata = Effect.fnUntraced(function* (model: string) {
  const { generateId } = yield* IdGenerator.IdGenerator
  const id = yield* generateId()
  const now = yield* DateTime.now
  return {
    type: 'response-metadata',
    id,
    modelId: model,
    timestamp: DateTime.formatIso(now),
  } satisfies Response.ResponseMetadataPartEncoded
})

const toolCallPart = (
  call: ToolCalls.ParsedToolCall,
  id: string,
): Response.ToolCallPartEncoded => ({
  type: 'tool-call',
  id,
  name: call.name,
  params: call.arguments,
  providerExecuted: false,
})

/** The parts of a finished response: metadata, reasoning, text, tool calls, finish. */
const responseParts = Effect.fnUntraced(function* (
  model: string,
  prepared: Prepared,
  finished: Finished,
) {
  const { generateId } = yield* IdGenerator.IdGenerator
  const metadata = yield* responseMetadata(model)
  const { reasoning, text, toolCalls } = Parts.interpret(finished.text, {
    mode: prepared.mode,
    delimiters: prepared.delimiters,
  })
  const calls = yield* Effect.forEach(toolCalls, call =>
    generateId().pipe(Effect.map(id => toolCallPart(call, id))),
  )
  const answer: ReadonlyArray<Response.PartEncoded> =
    text === '' ? [] : [{ type: 'text', text }]
  const parts: Array<Response.PartEncoded> = [
    metadata,
    ...reasoning.map((thought): Response.PartEncoded => ({
      type: 'reasoning',
      text: thought,
    })),
    ...answer,
    ...calls,
    {
      type: 'finish',
      reason: Parts.finishReason(finished.reason, calls.length),
      usage: Parts.usage(finished.inputTokens, finished.outputTokens),
    },
  ]
  return parts
})

type Ids = Readonly<Record<string, string>>

/**
 * Swaps the placeholder ids the assembler gives its parts for generated ones.
 * Every part of one text, reasoning or tool-call block shares its id.
 */
const relabel = (generateId: () => Effect.Effect<string>) =>
  Stream.mapAccumEffect(
    (): Ids => ({}),
    Effect.fnUntraced(function* (ids: Ids, part: Response.StreamPartEncoded) {
      if (!('id' in part) || part.id === undefined) {
        return [ids, [part]] as const
      }
      const id = ids[part.id] ?? (yield* generateId())
      return [{ ...ids, [part.id]: id }, [{ ...part, id }]] as const
    }),
  )

/**
 * The parts of a streamed response: metadata first, then whatever the
 * assembler makes of the engine's events, ending with `finish`. The stream is
 * cut at `finish`, which also stops an engine still generating after an
 * interruption for `interruptAfterToolCalls`.
 */
const streamParts = Effect.fnUntraced(function* (
  provider: Provider,
  prepared: Prepared,
) {
  const { generateId } = yield* IdGenerator.IdGenerator
  const metadata = yield* responseMetadata(provider.model)
  return generate(provider.client, prepared.request).pipe(
    Stream.mapAccum(
      () =>
        Parts.initial({
          mode: prepared.mode,
          delimiters: prepared.delimiters,
          interruptAfterToolCalls: prepared.interruptAfterToolCalls,
        }),
      Parts.step,
    ),
    Stream.takeUntil(part => part.type === 'finish'),
    relabel(generateId),
    Stream.prepend<Response.StreamPartEncoded>([metadata]),
  )
})

const generateText = Effect.fnUntraced(
  function* (provider: Provider, options: LanguageModel.ProviderOptions) {
    const prepared = yield* prepare(provider, options)
    const finished = yield* lastFinish(
      generate(provider.client, prepared.request),
    )
    return yield* responseParts(provider.model, prepared, finished)
  },
  Effect.mapError(toAiError('generateText')),
)

const streamText = Effect.fnUntraced(
  function* (provider: Provider, options: LanguageModel.ProviderOptions) {
    const prepared = yield* prepare(provider, options)
    return yield* streamParts(provider, prepared)
  },
  Stream.unwrap,
  Stream.mapError(toAiError('streamText')),
)

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

/**
 * Creates the language model service. The model starts loading at once and
 * stays resident while the scope lives; the first request waits for it.
 *
 * Each request merges the `Config` service in its context over the
 * constructor config, so `withConfigOverride` changes only the calls inside
 * it. The request is then handled in three steps: the model is loaded (an
 * instant lookup when resident) to learn its modalities and chat-template
 * support, the prompt is converted to chat messages with tools and JSON
 * instructions placed where the model will read them, and the engine's text
 * is parsed back into reasoning, text and tool-call parts.
 *
 * Fails with `AiError`: engine failures map through
 * `TransformersError.toAiError`.
 */
export const make = Effect.fnUntraced(function* ({ model, config }: Options) {
  const client = yield* TransformersClient
  yield* Residency.hold(client, toSpec(model, 'text-generation', config ?? {}))
  const provider: Provider = { client, model, config }
  return yield* LanguageModel.make({
    codecTransformer,
    generateText: options => generateText(provider, options),
    streamText: options => streamText(provider, options),
  })
})

/** Provides `LanguageModel.LanguageModel` from a `TransformersClient`. */
export const layer = (
  options: Options,
): Layer.Layer<LanguageModel.LanguageModel, never, TransformersClient> =>
  Layer.effect(LanguageModel.LanguageModel, make(options))

/**
 * An `AiModel` for `Effect.provide`, exposing `ProviderName` (`transformers`)
 * and `ModelName`.
 */
export const model = (
  model: string,
  config?: ConfigService,
): AiModel.Model<
  'transformers',
  LanguageModel.LanguageModel,
  TransformersClient
> => AiModel.make('transformers', model, layer({ model, config }))

/**
 * Loads the model now, for pre-downloading while showing progress. The handle
 * lives in the scope; the returned info says what was loaded.
 */
export const load = ({
  model,
  config,
}: Options): Effect.Effect<
  ModelInfo,
  TransformersError,
  TransformersClient | Scope.Scope
> =>
  Effect.flatMap(TransformersClient, client =>
    client.load(toSpec(model, 'text-generation', config ?? {})),
  )

/**
 * Runs an effect with language model config overrides. Overrides merge over
 * the config already in scope, then over the constructor config (see
 * `Config` for how the nested option records merge).
 */
export const withConfigOverride: {
  (
    overrides: ConfigService,
  ): <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, Exclude<R, Config>>
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
    overrides: ConfigService,
  ): Effect.Effect<A, E, Exclude<R, Config>>
} = dual(2, <A, E, R>(self: Effect.Effect<A, E, R>, overrides: ConfigService) =>
  Effect.flatMap(Effect.serviceOption(Config), current =>
    Effect.provideService(
      self,
      Config,
      mergeConfig(
        current._tag === 'Some' ? current.value : undefined,
        overrides,
      ),
    ),
  ),
)
