import { Array, Option, Order, Schema, pipe } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { MessageKey } from '@robotina/whatsapp'

import { ChatJid } from './chatJid'
import { ChatMessage, DeliveryStatus, isBubble, sameKey } from './chatMessage'
import { dayKey } from './messageTime'

/**
 * The messages of one chat as the thread shows them, oldest first, and
 * where older ones come from: the local store page by page, then the phone
 * once the store runs dry.
 */

export const PAGE_SIZE = 50

export const OlderMessages = defineTaggedUnion({
  Unknown: {},
  Available: {},
  Loading: {},
  StoreDry: {},
  AskingPhone: { before: Schema.Int },
  Exhausted: {},
  Failed: { reason: Schema.String },
})
export type OlderMessages = typeof OlderMessages.Type

export const Thread = Schema.Struct({
  chatJid: ChatJid,
  /** The other addresses the same chat's messages are stored under: the LIDs of a phone-number chat. */
  aliases: Schema.Array(ChatJid),
  messages: Schema.Array(ChatMessage),
  older: OlderMessages,
  /**
   * The phone said it holds nothing older than what it has sent, so once the
   * store runs dry there is nobody left to ask: asked anyway, it stays silent.
   */
  isHistoryComplete: Schema.Boolean,
})
export type Thread = typeof Thread.Type

export const init = (
  chatJid: ChatJid,
  aliases: ReadonlyArray<ChatJid> = [],
  isHistoryComplete = false,
): Thread => ({
  chatJid,
  aliases,
  messages: [],
  older: OlderMessages.Unknown(),
  isHistoryComplete,
})

/** Every address the chat's messages are stored under, the chat's own first. */
export const jidsOf = (thread: Thread): ReadonlyArray<ChatJid> => [
  thread.chatJid,
  ...thread.aliases,
]

/**
 * Whether a page read under `chatJids` was read under the addresses the
 * thread has now: one read before it learned an alias missed the messages
 * stored under it.
 */
export const isReadUnder = (
  thread: Thread,
  chatJids: ReadonlyArray<ChatJid>,
): boolean => {
  const jids = jidsOf(thread)

  return (
    chatJids.length === jids.length &&
    Array.every(jids, jid => Array.contains(chatJids, jid))
  )
}

/** Whether a message stored under `jid` is one of this chat's. */
export const belongs = (thread: Thread, jid: ChatJid): boolean =>
  thread.chatJid === jid || Array.contains(thread.aliases, jid)

export const maybeOldest = (thread: Thread): Option.Option<ChatMessage> =>
  Array.head(thread.messages)

/**
 * The oldest message the phone can count back from: the oldest bubble. The
 * protocol traffic the store keeps and reactions are not messages of the
 * chat on the phone, so a history request naming one goes unanswered.
 */
export const maybeHistoryAnchor = (
  thread: Thread,
): Option.Option<ChatMessage> =>
  Array.findFirst(thread.messages, message => isBubble(message.content))

export const canLoadOlder = (thread: Thread): boolean =>
  OlderMessages.matchOrElse<boolean>(
    thread.older,
    { Unknown: () => true, Available: () => true },
    () => false,
  )

const withOlder = (thread: Thread, older: OlderMessages): Thread =>
  modifyFields(thread, { older: () => older })

/** Marks a page read from the store as in flight; only from `Unknown` or `Available`. */
export const startLoading = (thread: Thread): Thread =>
  canLoadOlder(thread) ? withOlder(thread, OlderMessages.Loading()) : thread

export const askPhone = (thread: Thread, before: number): Thread =>
  withOlder(thread, OlderMessages.AskingPhone({ before }))

export const fail = (thread: Thread, reason: string): Thread =>
  withOlder(thread, OlderMessages.Failed({ reason }))

/** A failed attempt is tried again: a page is in flight once more. Any other state is left alone. */
export const retry = (thread: Thread): Thread =>
  OlderMessages.matchOrElse<Thread>(
    thread.older,
    { Failed: () => withOlder(thread, OlderMessages.Loading()) },
    () => thread,
  )

/** The store has nothing older and the phone has not been asked: the request could not be sent. */
export const dry = (thread: Thread): Thread =>
  withOlder(thread, OlderMessages.StoreDry())

/** Nothing older exists in the store and none can be asked for. */
export const exhaust = (thread: Thread): Thread =>
  withOlder(thread, OlderMessages.Exhausted())

/** The phone sent the last of the chat's messages it holds. */
export const completeHistory = (thread: Thread): Thread =>
  modifyFields(thread, { isHistoryComplete: () => true })

/** The same message: the id and the side that sent it. Within a chat that is what a key is. */
const isSameMessage = (a: ChatMessage, b: ChatMessage): boolean =>
  a.key.id === b.key.id && a.key.fromMe === b.key.fromMe

const hasMessage = (
  messages: ReadonlyArray<ChatMessage>,
  candidate: ChatMessage,
): boolean => Array.some(messages, message => isSameMessage(message, candidate))

const byTimestamp: Order.Order<ChatMessage> = Order.mapInput(
  Order.Number,
  message => message.timestamp,
)

/** What a page that was just read says about the messages before it. */
const olderAfterPage = (
  older: OlderMessages,
  isFullPage: boolean,
  hasNewMessages: boolean,
): OlderMessages => {
  if (isFullPage) {
    return OlderMessages.Available()
  }

  return OlderMessages.matchOrElse<OlderMessages>(
    older,
    {
      AskingPhone: () =>
        hasNewMessages ? OlderMessages.Available() : OlderMessages.Exhausted(),
    },
    () => OlderMessages.StoreDry(),
  )
}

/**
 * A page from the store, newest first, merged in front of the loaded
 * messages without duplicates. A full page leaves more `Available`; a short
 * one while `Loading` means the store is dry; a short one while
 * `AskingPhone` is `Available` when it brought something new and
 * `Exhausted` otherwise.
 */
export const prependPage = (
  thread: Thread,
  page: ReadonlyArray<ChatMessage>,
): Thread => {
  const newMessages = pipe(
    page,
    Array.dedupeWith(isSameMessage),
    Array.filter(message => !hasMessage(thread.messages, message)),
  )

  return modifyFields(thread, {
    messages: messages =>
      pipe(
        Array.reverse(newMessages),
        Array.appendAll(messages),
        Array.sort(byTimestamp),
      ),
    older: older =>
      olderAfterPage(
        older,
        page.length >= PAGE_SIZE,
        Array.isArrayNonEmpty(newMessages),
      ),
  })
}

/** A message with a key the thread already holds replaces that message's content; any other is inserted by its timestamp, after the messages of the same second. */
const insertLive = (
  messages: ReadonlyArray<ChatMessage>,
  incoming: ChatMessage,
): ReadonlyArray<ChatMessage> =>
  hasMessage(messages, incoming)
    ? Array.map(messages, message =>
        isSameMessage(message, incoming)
          ? modifyFields(message, { content: () => incoming.content })
          : message,
      )
    : pipe(messages, Array.append(incoming), Array.sort(byTimestamp))

/** Live messages of this chat (under any of its addresses) appended in timestamp order; other chats' are dropped and a known key updates the message it names. */
export const appendLive = (
  thread: Thread,
  messages: ReadonlyArray<ChatMessage>,
): Thread =>
  modifyFields(thread, {
    messages: loaded =>
      pipe(
        messages,
        Array.filter(message => belongs(thread, message.chatJid)),
        Array.reduce(loaded, insertLive),
      ),
  })

export const applyStatus = (
  thread: Thread,
  key: MessageKey,
  status: DeliveryStatus,
): Thread =>
  modifyFields(thread, {
    messages: Array.map(message =>
      sameKey(message.key, key)
        ? modifyFields(message, { status: () => status })
        : message,
    ),
  })

export const ThreadRow = defineTaggedUnion({
  Beginning: {},
  Day: { id: Schema.String, label: Schema.String },
  Message: { message: ChatMessage },
})
export type ThreadRow = typeof ThreadRow.Type

export const rowKey = (row: ThreadRow): string =>
  ThreadRow.match(row, {
    Beginning: () => 'beginning',
    Day: ({ id }) => id,
    Message: ({ message }) =>
      `${message.key.fromMe ? 'me' : 'them'}-${message.key.id}`,
  })

const dayRow = (
  message: ChatMessage,
  dayLabel: (seconds: number) => string,
): ThreadRow =>
  ThreadRow.Day({
    id: `day-${dayKey(message.timestamp)}`,
    label: dayLabel(message.timestamp),
  })

const isExhausted = (thread: Thread): boolean =>
  OlderMessages.matchOrElse<boolean>(
    thread.older,
    { Exhausted: () => true },
    () => false,
  )

/**
 * The rows of the thread: a `Day` row before the first message of each
 * local day, bubbles only, led by a `Beginning` row once nothing older
 * exists. A thread without bubbles has no rows.
 */
export const rows = (
  thread: Thread,
  dayLabel: (seconds: number) => string,
): ReadonlyArray<ThreadRow> => {
  const bubbles = Array.filter(thread.messages, message =>
    isBubble(message.content),
  )
  const days = Array.map(bubbles, message => dayKey(message.timestamp))
  const messageRows = Array.flatMap(bubbles, (message, index) => {
    const startsDay = index === 0 || days[index - 1] !== days[index]

    return startsDay
      ? [dayRow(message, dayLabel), ThreadRow.Message({ message })]
      : [ThreadRow.Message({ message })]
  })

  return isExhausted(thread) && Array.isArrayNonEmpty(messageRows)
    ? Array.prepend(messageRows, ThreadRow.Beginning())
    : messageRows
}
