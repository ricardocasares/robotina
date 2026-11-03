import { Array, Option, Schema, pipe } from 'effect'
import { modifyFields } from 'foldkit/struct'

import { ChatKind, kindOf } from './chatJid'
import { type ChatMessage, MessageContent } from './chatMessage'
import { clock, dayKey } from './messageTime'

/**
 * The state a decision model reads for one message: the chat, the bubbles
 * before it and the message itself, as a JSON value the provider renders
 * in the `key: value` lines kev was trained on. Questions name `message`,
 * so the context cannot be mistaken for the thing being judged.
 */

export const Line = Schema.Struct({ from: Schema.String, text: Schema.String })
export type Line = typeof Line.Type

export const Input = Schema.Struct({
  chat: Schema.Struct({ name: Schema.String, kind: ChatKind }),
  /** Oldest first. */
  earlier: Schema.Array(Line),
  message: Schema.Struct({
    from: Schema.String,
    text: Schema.String,
    sentAt: Schema.String,
  }),
})
export type Input = typeof Input.Type

/** The person's own side, as the model sees it. */
export const YOU = 'You'

/** The text the model can read: a text message, a photo's or video's caption, a document's file name. */
export const textOf = (content: MessageContent): Option.Option<string> =>
  MessageContent.matchOrElse<Option.Option<string>>(
    content,
    {
      Text: ({ text }) => Option.some(text),
      Image: ({ maybeCaption }) => maybeCaption,
      Video: ({ maybeCaption }) => maybeCaption,
      Document: ({ maybeFileName }) => maybeFileName,
    },
    () => Option.none(),
  ).pipe(
    Option.map(text => text.trim()),
    Option.filter(text => text.length > 0),
  )

const CLASSIFIED_KINDS: ReadonlyArray<ChatKind> = ['Person', 'Group']

/** An incoming message with readable text in a person or group chat. */
export const isEligible = (message: ChatMessage): boolean =>
  !message.isFromMe &&
  Array.contains(CLASSIFIED_KINDS, kindOf(message.chatJid)) &&
  Option.isSome(textOf(message.content))

const sentAtOf = (seconds: number): string =>
  `${dayKey(seconds)} ${clock(seconds)}`

const lineOf = (
  message: ChatMessage,
  senderName: (message: ChatMessage) => string,
): Option.Option<Line> =>
  Option.map(textOf(message.content), text => ({
    from: message.isFromMe ? YOU : senderName(message),
    text,
  }))

/**
 * The input for `message`: `earlier` holds every bubble with text among the
 * messages given (oldest first, the message itself left out).
 */
export const build = (
  chat: { readonly name: string; readonly kind: ChatKind },
  earlier: ReadonlyArray<ChatMessage>,
  message: ChatMessage,
  senderName: (message: ChatMessage) => string,
): Option.Option<Input> =>
  Option.map(textOf(message.content), text => ({
    chat,
    earlier: pipe(
      earlier,
      Array.filter(candidate => candidate.key.id !== message.key.id),
      Array.map(candidate => lineOf(candidate, senderName)),
      Array.getSomes,
    ),
    message: {
      from: message.isFromMe ? YOU : senderName(message),
      text,
      sentAt: sentAtOf(message.timestamp),
    },
  }))

const sizeOf = (input: Input, measure: (text: string) => number): number =>
  measure(input.chat.name) +
  measure(input.message.from) +
  measure(input.message.text) +
  Array.reduce(
    input.earlier,
    0,
    (total, line) => total + measure(line.from) + measure(line.text),
  )

/** Drops the oldest `earlier` lines until the input fits `budget` as `measure` counts it; the message itself is never cut. */
export const trim = (
  input: Input,
  measure: (text: string) => number,
  budget: number,
): Input =>
  sizeOf(input, measure) <= budget || Array.isReadonlyArrayEmpty(input.earlier)
    ? input
    : trim(
        modifyFields(input, { earlier: earlier => Array.drop(earlier, 1) }),
        measure,
        budget,
      )
