import { Effect, Result, Schema } from 'effect'
import type { Prompt } from 'effect/ai'
import { Base64 } from 'effect/encoding'

import type {
  AudioPart,
  ChatMessage,
  ContentPart,
  ImagePart,
  ToolCall,
} from './Protocol'
import { transformersError } from './TransformersError'
import type { TransformersError } from './TransformersError'
import * as Audio from './internal/audio'

/**
 * Converts an `effect/ai` `Prompt` into the `ChatMessage` list the engine
 * renders through a model's chat template.
 *
 * The conversion is where media meets the model's capabilities: images pass
 * through as bytes or URLs, audio is decoded to mono samples at the sample rate
 * the model's feature extractor expects, and anything the model cannot take
 * fails with `UnsupportedInput` before any model work starts.
 *
 * @module
 */

/** What the target model accepts and how audio must be prepared. */
export interface ConversionOptions {
  /** From `ModelInfo.modalities`; media for an unsupported modality fails with `UnsupportedInput`. */
  readonly modalities: {
    readonly image: boolean
    readonly audio: boolean
  }
  /** Target sample rate for audio parts (the processor's `sampling_rate`, 16000 when unknown). */
  readonly audioSampleRate: number
}

type Converted = Effect.Effect<ReadonlyArray<ChatMessage>, TransformersError>

/**
 * Converts a prompt into chat messages, one per `system`, `user` and
 * `assistant` message and one per tool result of a `tool` message.
 *
 * - `system`: kept as it is, several system messages stay separate.
 * - `user`: text parts are joined with a newline; image parts become
 *   `ImagePart`s (bytes are copied, URLs pass through) and audio parts
 *   `AudioPart`s (decoded and resampled; audio URLs are fetched). The content
 *   is a plain string when the message is text only.
 * - `assistant`: text is joined, reasoning is dropped (models are not fed
 *   their own thoughts back), tool-call parts become `toolCalls` with decoded
 *   arguments, and provider-executed results and approval requests are
 *   skipped.
 * - `tool`: each tool result becomes a `tool` message whose content is the
 *   result as a string, JSON-encoded unless it already is a string, and
 *   `{"error":true,"result":…}` for a failed one; approval responses are
 *   skipped.
 *
 * Fails with `UnsupportedInput` for media of an unsupported type or modality,
 * undecodable data or tool values that are not JSON, and with `Download` when
 * an audio URL cannot be fetched.
 */
export const fromPrompt = Effect.fn('ChatMessages.fromPrompt')(function* (
  prompt: Prompt.Prompt,
  options: ConversionOptions,
): Effect.fn.Return<ReadonlyArray<ChatMessage>, TransformersError> {
  const converted = yield* Effect.forEach(prompt.content, message =>
    convertMessage(message, options),
  )
  return converted.flat()
})

const convertMessage = (
  message: Prompt.Message,
  options: ConversionOptions,
): Converted => {
  switch (message.role) {
    case 'system':
      return Effect.succeed([{ role: 'system', content: message.content }])
    case 'user':
      return convertUser(message, options)
    case 'assistant':
      return convertAssistant(message)
    case 'tool':
      return convertTool(message)
  }
}

const unsupported = (detail: string): TransformersError =>
  transformersError('UnsupportedInput', { detail })

// ---------------------------------------------------------------------------
// User messages
// ---------------------------------------------------------------------------

const convertUser = (
  message: Prompt.UserMessage,
  options: ConversionOptions,
): Converted =>
  Effect.forEach(message.content, part =>
    part.type === 'text'
      ? Effect.succeed<ContentPart>({ type: 'text', text: part.text })
      : convertFile(part, options),
  ).pipe(Effect.map(parts => [{ role: 'user', content: userContent(parts) }]))

/** A string for text-only messages, otherwise the parts with adjacent text merged. */
const userContent = (
  parts: ReadonlyArray<ContentPart>,
): ChatMessage['content'] => {
  const merged = mergeText(parts)
  const [only] = merged
  if (merged.length === 0) return ''
  return merged.length === 1 && only?.type === 'text' ? only.text : merged
}

const mergeText = (parts: ReadonlyArray<ContentPart>): Array<ContentPart> => {
  const merged: Array<ContentPart> = []
  for (const part of parts) {
    const last = merged.at(-1)
    if (last?.type === 'text' && part.type === 'text') {
      merged[merged.length - 1] = {
        type: 'text',
        text: `${last.text}\n${part.text}`,
      }
    } else {
      merged.push(part)
    }
  }
  return merged
}

const mediaKind = (mediaType: string): 'image' | 'audio' | undefined => {
  const type = mediaType.trim().toLowerCase()
  if (type.startsWith('image/')) return 'image'
  return type.startsWith('audio/') ? 'audio' : undefined
}

const convertFile = (
  part: Prompt.FilePart,
  options: ConversionOptions,
): Effect.Effect<ImagePart | AudioPart, TransformersError> => {
  const kind = mediaKind(part.mediaType)
  if (kind === undefined) {
    return Effect.fail(
      unsupported(
        `Media type "${part.mediaType}" is not supported; only image/* and audio/* can be sent to a model`,
      ),
    )
  }
  if (!options.modalities[kind]) {
    return Effect.fail(
      unsupported(
        `This model does not accept ${kind} input (got "${part.mediaType}")`,
      ),
    )
  }
  return kind === 'image'
    ? convertImage(part)
    : convertAudio(part, options.audioSampleRate)
}

const convertImage = (
  part: Prompt.FilePart,
): Effect.Effect<ImagePart, TransformersError> => {
  const { data, mediaType } = part
  if (data instanceof URL) {
    return Effect.succeed({
      type: 'image',
      source: { kind: 'url', url: data.href },
    })
  }
  return fileBytes(data, mediaType).pipe(
    Effect.map(bytes => ({
      type: 'image',
      source: { kind: 'bytes', data: bytes, mediaType },
    })),
  )
}

const convertAudio = (
  part: Prompt.FilePart,
  sampleRate: number,
): Effect.Effect<AudioPart, TransformersError> => {
  const { data, mediaType } = part
  const bytes =
    data instanceof URL ? download(data) : fileBytes(data, mediaType)
  return bytes.pipe(
    Effect.flatMap(audio => Audio.decode(audio, mediaType, sampleRate)),
    Effect.map(samples => ({ type: 'audio', samples, sampleRate })),
  )
}

/** Bytes of inline file data, always a fresh copy: the request may be transferred to a worker. */
const fileBytes = (
  data: string | Uint8Array,
  mediaType: string,
): Effect.Effect<Uint8Array<ArrayBuffer>, TransformersError> =>
  Effect.fromResult(
    typeof data === 'string'
      ? decodeBase64(data).pipe(Result.map(bytes => Uint8Array.from(bytes)))
      : Result.succeed(Uint8Array.from(data)),
  ).pipe(
    Effect.mapError(message =>
      unsupported(`Invalid ${mediaType} data: ${message}`),
    ),
  )

/** Base64 as `effect/ai` carries it, with or without a `data:…;base64,` prefix. */
const decodeBase64 = (data: string): Result.Result<Uint8Array, string> => {
  const payload = data.startsWith('data:')
    ? data.slice(data.indexOf(',') + 1)
    : data
  return Base64.decode(payload).pipe(Result.mapError(error => error.message))
}

const download = (
  url: URL,
): Effect.Effect<Uint8Array<ArrayBuffer>, TransformersError> =>
  Effect.tryPromise({
    try: signal => fetch(url, { signal }),
    catch: cause => downloadError(url, describe(cause), cause),
  }).pipe(
    Effect.filterOrFail(
      response => response.ok,
      response => downloadError(url, `HTTP ${response.status}`),
    ),
    Effect.flatMap(response =>
      Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: cause => downloadError(url, describe(cause), cause),
      }),
    ),
    Effect.map(buffer => new Uint8Array(buffer)),
  )

const describe = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause)

const downloadError = (
  url: URL,
  reason: string,
  cause?: unknown,
): TransformersError =>
  transformersError('Download', {
    detail: `Could not fetch ${url.href}: ${reason}`,
    cause,
  })

// ---------------------------------------------------------------------------
// Assistant messages
// ---------------------------------------------------------------------------

const convertAssistant = (message: Prompt.AssistantMessage): Converted => {
  const file = message.content.find(part => part.type === 'file')
  if (file !== undefined) {
    return Effect.fail(
      unsupported(
        `Assistant messages cannot carry files (got "${file.mediaType}")`,
      ),
    )
  }
  const text = message.content
    .flatMap(part => (part.type === 'text' ? [part.text] : []))
    .join('\n')
  const calls = message.content.flatMap(part =>
    part.type === 'tool-call' ? [part] : [],
  )
  return Effect.forEach(calls, convertToolCall).pipe(
    Effect.map(toolCalls => [
      toolCalls.length === 0
        ? { role: 'assistant', content: text }
        : { role: 'assistant', content: text, toolCalls },
    ]),
  )
}

const isJson = Schema.is(Schema.Json)

const convertToolCall = (
  part: Prompt.ToolCallPart,
): Effect.Effect<ToolCall, TransformersError> =>
  decodeArguments(part.params).pipe(
    Result.map(args => ({ id: part.id, name: part.name, arguments: args })),
    Result.mapError(message =>
      unsupported(`Arguments of the "${part.name}" tool call ${message}`),
    ),
    Effect.fromResult,
  )

/** Strings are parsed (providers deliver arguments as JSON text), objects kept as they are. */
const decodeArguments = (
  params: unknown,
): Result.Result<Schema.Json, string> => {
  const decoded = typeof params === 'string' ? parseOrKeep(params) : params
  const value = decoded ?? {}
  return isJson(value)
    ? Result.succeed(value)
    : Result.fail('are not JSON-serialisable')
}

const parseOrKeep = (text: string): unknown =>
  Result.try({ try: (): unknown => JSON.parse(text), catch: () => text }).pipe(
    Result.merge,
  )

// ---------------------------------------------------------------------------
// Tool messages
// ---------------------------------------------------------------------------

const convertTool = (message: Prompt.ToolMessage): Converted =>
  Effect.forEach(
    message.content.flatMap(part =>
      part.type === 'tool-result' ? [part] : [],
    ),
    convertToolResult,
  )

const convertToolResult = (
  part: Prompt.ToolResultPart,
): Effect.Effect<ChatMessage, TransformersError> =>
  toolContent(part).pipe(
    Result.map((content): ChatMessage => ({
      role: 'tool',
      toolCallId: part.id,
      name: part.name,
      content,
    })),
    Result.mapError(message =>
      unsupported(`Result of the "${part.name}" tool call ${message}`),
    ),
    Effect.fromResult,
  )

const toolContent = (
  part: Prompt.ToolResultPart,
): Result.Result<string, string> => {
  if (part.isFailure) return stringify({ error: true, result: part.result })
  return typeof part.result === 'string'
    ? Result.succeed(part.result)
    : stringify(part.result)
}

/** `JSON.stringify` that reports unserialisable values instead of throwing; `undefined` becomes `null`. */
const stringify = (value: unknown): Result.Result<string, string> =>
  Result.try({
    try: (): string | undefined => JSON.stringify(value),
    catch: () => 'is not JSON-serialisable',
  }).pipe(Result.map(json => json ?? 'null'))
