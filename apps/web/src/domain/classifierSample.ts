import { Array, Option, Schema, String, pipe } from 'effect'

import { type Input, type Line, YOU } from './classificationInput'

/**
 * A message typed into the try-it panel, with the earlier messages of its
 * imagined chat, and the `Input` the decision model reads for it: the same
 * shape the worker builds for a real message, so what the panel shows is
 * what the worker would score.
 */

export const Sample = Schema.Struct({
  /** The message to judge. */
  text: Schema.String,
  /** The earlier messages, one per line, as `from: text`; a line without a sender is the contact's. */
  context: Schema.String,
})
export type Sample = typeof Sample.Type

export const empty = (): Sample => ({ text: '', context: '' })

/** The name the sample's contact goes by. */
export const CONTACT = 'Contact'

/** The name of the sample's chat. */
export const CHAT_NAME = 'Sample chat'

export const hasText = (sample: Sample): boolean =>
  !String.isEmpty(sample.text.trim())

const YOU_ALIASES: ReadonlyArray<string> = ['you', 'me', 'yo']

const fromOf = (from: string): string =>
  Array.contains(YOU_ALIASES, from.trim().toLowerCase()) ? YOU : from.trim()

/** A sender is at most this many words: a name, not a sentence that happens to hold a colon. */
const SENDER_WORDS = 3

/** Whether the text before a colon reads as a sender: a short name, not a number (`10:30`), not a URL scheme (`https://`). */
const isSender = (from: string, text: string): boolean => {
  const name = from.trim()

  return (
    !String.isEmpty(name) &&
    !/^\d+$/.test(name) &&
    !name.includes('/') &&
    name.split(/\s+/).length <= SENDER_WORDS &&
    !text.startsWith('//')
  )
}

const parseLine = (line: string): Option.Option<Line> => {
  const trimmed = line.trim()
  if (String.isEmpty(trimmed)) {
    return Option.none()
  }
  const separator = trimmed.indexOf(':')
  if (separator <= 0) {
    return Option.some({ from: CONTACT, text: trimmed })
  }
  const from = trimmed.slice(0, separator)
  const text = trimmed.slice(separator + 1).trim()

  return String.isEmpty(text) || !isSender(from, text)
    ? Option.some({ from: CONTACT, text: trimmed })
    : Option.some({ from: fromOf(from), text })
}

/** The earlier lines of a sample, oldest first; blank lines are skipped and `You:` marks the person's own side. */
export const parseContext = (context: string): ReadonlyArray<Line> =>
  pipe(context.split('\n'), Array.map(parseLine), Array.getSomes)

/** The input the model reads for the sample; `sentAt` is the clock's reading as the worker formats it. */
export const toInput = (sample: Sample, sentAt: string): Input => ({
  chat: { name: CHAT_NAME, kind: 'Person' },
  earlier: parseContext(sample.context),
  message: { from: CONTACT, text: sample.text.trim(), sentAt },
})
