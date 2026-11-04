import { Array, Option, Order, Schema, String, pipe } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import type { MessageKey } from '@robotina/whatsapp'

import type { Chat } from './chat'
import * as ChatFilter from './chatFilter'
import type { ChatJid } from './chatJid'
import {
  ChatMessage,
  idOf,
  isBubble,
  keyOfId,
  withoutThumbnail,
} from './chatMessage'
import { ClassifierFilter } from './classifierFilter'
import * as Directory from './directory'
import { Verdict } from './verdict'

/**
 * What the chat list looks for across every stored message, and what it finds.
 * A message matches when its words hold the query and every classifier filter
 * got the verdict it asks for from that very message, in a chat the chips keep.
 * With a classifier filter on, the query may also name the message's chat, so
 * it narrows the answers to one chat. The matches come newest first.
 */

export const Criteria = Schema.Struct({
  /** `ChatFilter.needleOf` the query; `''` for none. */
  needle: Schema.String,
  chatFilter: ChatFilter.ChatFilter,
  /** The filters that still mean something (`ClassifierFilter.applicableOf`). */
  filters: Schema.Array(ClassifierFilter),
})
export type Criteria = typeof Criteria.Type

/** One message of the results, with its verdicts when a classifier filter is on. */
export const Hit = Schema.Struct({
  /** Without its thumbnail: the row has no use for it. */
  message: ChatMessage,
  verdicts: Schema.Array(Verdict),
})
export type Hit = typeof Hit.Type

/** The hits to show, newest first, and how many messages matched in all. */
export const Found = Schema.Struct({
  hits: Schema.Array(Hit),
  total: Schema.Int,
})
export type Found = typeof Found.Type

export const Results = defineTaggedUnion({
  Searching: {},
  Found: Found.fields,
  Failed: { reason: Schema.String },
})
export type Results = typeof Results.Type

/** How many hits the list adds at a time. */
export const PAGE_SIZE = 100

/** What the chat area asks of the stores: `None` while the list is not searching. */
export const Request = Schema.Struct({
  maybeCriteria: Schema.Option(Criteria),
  limit: Schema.Int,
})
export type Request = typeof Request.Type

/** The criteria of a query and the filters; `None` when both are empty, which is the plain list of chats. */
export const criteriaOf = (
  query: string,
  chatFilter: ChatFilter.ChatFilter,
  filters: ReadonlyArray<ClassifierFilter>,
): Option.Option<Criteria> => {
  const needle = ChatFilter.needleOf(query)

  return String.isEmpty(needle) && Array.isReadonlyArrayEmpty(filters)
    ? Option.none()
    : Option.some({ needle, chatFilter, filters })
}

/** A message a search names, before it is read: the address it is stored under, its `idOf` and its timestamp. */
export type Candidate = Readonly<{
  chatJid: ChatJid
  messageId: string
  timestamp: number
}>

const candidateKey = ({
  chatJid,
  messageId,
}: Pick<Candidate, 'chatJid' | 'messageId'>): string =>
  `${chatJid}/${messageId}`

const newestFirst: Order.Order<Candidate> = Order.combine(
  Order.flip(
    Order.mapInput(Order.Number, (found: Candidate) => found.timestamp),
  ),
  Order.flip(
    Order.mapInput(Order.String, (found: Candidate) => found.messageId),
  ),
)

/** The candidates in every list of answers. */
const inEveryList = (
  answers: Array.NonEmptyReadonlyArray<ReadonlyArray<Candidate>>,
): ReadonlyArray<Candidate> => {
  const others = Array.map(
    Array.tailNonEmpty(answers),
    list => new Set(Array.map(list, candidateKey)),
  )

  return Array.filter(Array.headNonEmpty(answers), candidate =>
    Array.every(others, other => other.has(candidateKey(candidate))),
  )
}

/**
 * The messages that match, newest first, from what the stores found: the ones
 * whose words hold the needle, and one list per classifier filter of the ones
 * that got its answer. A message of a chat the directory does not hold, or
 * one the chips leave out, is dropped.
 */
export const select = (
  directory: Directory.Directory,
  criteria: Criteria,
  wordMatches: ReadonlyArray<Candidate>,
  answers: ReadonlyArray<ReadonlyArray<Candidate>>,
): ReadonlyArray<Candidate> => {
  const words = new Set(Array.map(wordMatches, candidateKey))
  const isKept = (candidate: Candidate, chat: Chat): boolean =>
    ChatFilter.matches(criteria.chatFilter, chat) &&
    (String.isEmpty(criteria.needle) ||
      words.has(candidateKey(candidate)) ||
      ChatFilter.nameHolds(
        criteria.needle,
        Directory.chatName(directory, chat),
      ))

  return pipe(
    Array.isReadonlyArrayNonEmpty(answers) ? inEveryList(answers) : wordMatches,
    Array.filter(candidate =>
      Option.exists(Directory.maybeChatOf(directory, candidate.chatJid), chat =>
        isKept(candidate, chat),
      ),
    ),
    Array.sort(newestFirst),
  )
}

/** The key to read a candidate under. */
export const keyOf = (candidate: Candidate): MessageKey =>
  keyOfId(candidate.chatJid, candidate.messageId)

/** A message the word search found, once its address is known to be a `ChatJid`. */
export const candidateOf = (
  chatJid: ChatJid,
  key: MessageKey,
  timestamp: number,
): Candidate => ({ chatJid, messageId: idOf(key), timestamp })

/** The hits of a page, in its order: a candidate whose message is gone or is not shown as a message is left out. */
export const hitsOf = (
  page: ReadonlyArray<Candidate>,
  messages: ReadonlyArray<ChatMessage>,
  verdicts: ReadonlyArray<Verdict>,
): ReadonlyArray<Hit> => {
  const byKey = new Map(
    Array.map(messages, message => [
      candidateKey({
        chatJid: message.chatJid,
        messageId: idOf(message.key),
      }),
      message,
    ]),
  )

  return pipe(
    page,
    Array.map(candidate =>
      pipe(
        Option.fromNullishOr(byKey.get(candidateKey(candidate))),
        Option.filter(message => isBubble(message.content)),
        Option.map(message => ({
          message: modifyFields(message, { content: withoutThumbnail }),
          verdicts: Array.filter(
            verdicts,
            verdict =>
              verdict.chatJid === candidate.chatJid &&
              verdict.messageId === candidate.messageId,
          ),
        })),
      ),
    ),
    Array.getSomes,
  )
}

/** How many characters a snippet keeps before the words it found. */
const SNIPPET_LEAD = 16

const ELLIPSIS = '…'

/** `text` from shortly before the needle, so a row's one line shows why it matched. */
export const snippetOf = (text: string, needle: string): string => {
  const at = text.toLowerCase().indexOf(needle)

  return String.isEmpty(needle) || at <= SNIPPET_LEAD
    ? text
    : `${ELLIPSIS}${text.slice(at - SNIPPET_LEAD).trimStart()}`
}
