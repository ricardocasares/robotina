import { Effect, Layer } from 'effect'
import { Tokenizer } from 'effect/ai'
import type { AiError } from 'effect/ai'

import * as ChatMessages from './ChatMessages'
import type { ChatMessage, TokenizeInput } from './Protocol'
import { TransformersClient } from './TransformersClient'
import type { TransformersError } from './TransformersError'
import { toSpec } from './internal/modelSpec'
import type { SpecConfig } from './internal/modelSpec'

/**
 * The `effect/ai` `Tokenizer` backed by a Transformers.js tokenizer. It counts
 * and truncates prompts with the same tokenizer (and chat template) the model
 * generates with, so `Tokenizer.truncate` fits a prompt to the real context
 * window. Everything runs through `TransformersClient`, so the engine may live
 * in the page, a worker or a service worker.
 *
 * @module
 */

/** What `make` and `layer` need to know about the model. */
export interface Options {
  /** Hugging Face repository id, or a path under `TransformersConfig.localModelPath`. */
  readonly model: string
  readonly config?: SpecConfig | undefined
}

const MODULE = 'TransformersTokenizer'

/** Prompts are tokenised as text: media has no tokens to count here. */
const textOnly = {
  modalities: { image: false, audio: false },
  audioSampleRate: 16000,
} as const

const toAiError = (error: TransformersError): AiError.AiError =>
  error.toAiError(MODULE, 'tokenize')

const messageText = (message: ChatMessage): string =>
  typeof message.content === 'string'
    ? message.content
    : message.content
        .flatMap(part => (part.type === 'text' ? [part.text] : []))
        .join('\n')

/**
 * Chat-template models are fed the conversation, so the count includes the
 * template's own tokens; models without a template get the messages' text.
 */
const tokenizeInput = (
  messages: ReadonlyArray<ChatMessage>,
  chatTemplate: boolean,
): TokenizeInput =>
  chatTemplate
    ? { _tag: 'Messages', messages }
    : { _tag: 'Text', text: messages.map(messageText).join('\n') }

/**
 * Creates the tokenizer service. `tokenize` loads the model on first use (an
 * instant lookup once resident) to learn whether it has a chat template, then
 * converts the prompt with `ChatMessages.fromPrompt` and has the engine
 * tokenize it: the rendered conversation for a chat-template model, the
 * messages' text joined with newlines otherwise. Media in the prompt fails with
 * an `InvalidRequestError`.
 */
export const make = Effect.fnUntraced(function* ({ model, config }: Options) {
  const client = yield* TransformersClient
  const spec = toSpec(model, 'text-generation', config ?? {})
  return Tokenizer.make({
    tokenize: Effect.fnUntraced(function* (prompt) {
      const info = yield* client.load(spec).pipe(Effect.scoped)
      const messages = yield* ChatMessages.fromPrompt(prompt, textOnly)
      const { ids } = yield* client.tokenize({
        model: spec,
        input: tokenizeInput(messages, info.chatTemplate),
      })
      return [...ids]
    }, Effect.mapError(toAiError)),
  })
})

/** Provides `Tokenizer.Tokenizer` from a `TransformersClient`. */
export const layer = (
  options: Options,
): Layer.Layer<Tokenizer.Tokenizer, never, TransformersClient> =>
  Layer.effect(Tokenizer.Tokenizer, make(options))
