import { Array, Match, Option, Record, Schema, String, pipe } from 'effect'

import { Me, MessageKey, Proto } from '@robotina/whatsapp'
import type { AppState, HistorySync } from '@robotina/whatsapp'

import { Chat, type LastMessage, byRecency } from './chat'
import * as ChatModule from './chat'
import {
  ChatJid,
  decode,
  isLid,
  isPhoneNumber,
  isStatusBroadcast,
  userOf,
} from './chatJid'
import { ChatMessage, DeliveryStatus, fromStored } from './chatMessage'
import { Contact, displayName } from './contact'
import * as ContactModule from './contact'
import * as PhoneNumber from './phoneNumber'

/**
 * Every chat and contact the browser knows, the LID to phone-number
 * mappings that tie them together, and who we are. The projector folds the
 * client's events into it, the `ChatStore` keeps it, and the chat page
 * renders the latest snapshot.
 */

export const Directory = Schema.Struct({
  chats: Schema.Record(Schema.String, Chat),
  contacts: Schema.Record(Schema.String, Contact),
  lidToPn: Schema.Record(Schema.String, ChatJid),
  maybeMe: Schema.Option(Me),
})
export type Directory = typeof Directory.Type

export const empty = (): Directory => ({
  chats: {},
  contacts: {},
  lidToPn: {},
  maybeMe: Option.none(),
})

export const withMe = (
  directory: Directory,
  maybeMe: Option.Option<Me>,
): Directory => ({ ...directory, maybeMe })

export const markRead = (directory: Directory, jid: ChatJid): Directory => {
  const canonical = canonicalJid(directory, jid)

  return Option.match(Record.get(directory.chats, canonical), {
    onNone: () => directory,
    onSome: chat => ({
      ...directory,
      chats: Record.set(directory.chats, canonical, ChatModule.markRead(chat)),
    }),
  })
}

/**
 * The contact behind a JID: a LID is first mapped to its phone number, and
 * tried as it is when no mapping is known.
 */
export const resolveContact = (
  directory: Directory,
  jid: ChatJid,
): Option.Option<Contact> =>
  pipe(
    isLid(jid) ? Record.get(directory.lidToPn, jid) : Option.none(),
    Option.flatMap(pnJid => Record.get(directory.contacts, pnJid)),
    Option.orElse(() => Record.get(directory.contacts, jid)),
  )

/**
 * The address a chat is filed under: a LID whose phone number is known is
 * the phone-number chat, so one person is one chat however the phone
 * addressed them.
 */
export const canonicalJid = (directory: Directory, jid: ChatJid): ChatJid =>
  isLid(jid)
    ? Option.getOrElse(Record.get(directory.lidToPn, jid), () => jid)
    : jid

/** The chat of a message stored under `jid`: the one at that address, or the phone-number chat its LID is filed under. */
export const maybeChatOf = (
  directory: Directory,
  jid: ChatJid,
): Option.Option<Chat> =>
  pipe(
    Record.get(directory.chats, jid),
    Option.orElse(() =>
      Record.get(directory.chats, canonicalJid(directory, jid)),
    ),
  )

/** Whether the directory holds the chat of a message stored under `jid`. */
export const hasChatOf = (directory: Directory, jid: ChatJid): boolean =>
  Option.isSome(maybeChatOf(directory, jid))

/** The LIDs filed under a phone-number chat: the other addresses its messages are stored under. */
export const aliasesOf = (
  directory: Directory,
  jid: ChatJid,
): ReadonlyArray<ChatJid> =>
  pipe(
    Record.toEntries(directory.lidToPn),
    Array.filter(([, pn]) => pn === jid),
    Array.map(([lid]) => decode(lid)),
    Array.getSomes,
  )

/** Whether the phone said it holds nothing older of the chat filed under `jid`. */
export const isHistoryComplete = (
  directory: Directory,
  jid: ChatJid,
): boolean =>
  Option.exists(
    Record.get(directory.chats, jid),
    chat => chat.isHistoryComplete,
  )

const fallbackName = (jid: ChatJid): string =>
  Option.match(PhoneNumber.fromJid(jid), {
    onNone: () => userOf(jid),
    onSome: PhoneNumber.format,
  })

const personName = (directory: Directory, chat: Chat): string =>
  Option.getOrElse(
    pipe(
      resolveContact(directory, chat.jid),
      Option.map(displayName),
      Option.orElse(() => chat.maybeName),
    ),
    () => fallbackName(chat.jid),
  )

/** The name the list and the thread header show for a chat. */
export const chatName = (directory: Directory, chat: Chat): string =>
  Match.value(chat.kind).pipe(
    Match.withReturnType<string>(),
    Match.when('Group', () => Option.getOrElse(chat.maybeName, () => 'Group')),
    Match.when('Broadcast', () =>
      Option.getOrElse(chat.maybeName, () => 'Broadcast'),
    ),
    Match.when('Newsletter', () =>
      Option.getOrElse(chat.maybeName, () => 'Channel'),
    ),
    Match.when('Person', () => personName(directory, chat)),
    Match.when('Bot', () => personName(directory, chat)),
    Match.exhaustive,
  )

/** The name above a message in a group: the resolved contact, else the message's own push name, else the number. */
export const senderName = (
  directory: Directory,
  jid: ChatJid,
  maybePushName: Option.Option<string>,
): string =>
  Option.getOrElse(
    pipe(
      resolveContact(directory, jid),
      Option.map(displayName),
      Option.orElse(() => maybePushName),
    ),
    () => fallbackName(jid),
  )

export const sortedChats = (directory: Directory): ReadonlyArray<Chat> =>
  Array.sort(Record.values(directory.chats), byRecency)

/**
 * The unread messages a person would be told about: those of the inbox
 * chats that are not muted, the way the phone's own badge counts them. An
 * archived or muted chat keeps its count, but it does not add to this one.
 */
export const unreadTotal = (directory: Directory, nowSeconds: number): number =>
  pipe(
    Record.values(directory.chats),
    Array.filter(
      chat => !chat.isArchived && !ChatModule.isMuted(chat.mute, nowSeconds),
    ),
    Array.reduce(0, (total, chat) => total + chat.unreadCount),
  )

const keepSome = <A, B>(
  items: ReadonlyArray<A>,
  f: (item: A) => Option.Option<B>,
): Array<B> => Array.flatMap(items, item => Option.toArray(f(item)))

type LidPair = readonly [lid: ChatJid, pn: ChatJid]

type Identified = { readonly jid: ChatJid }

/** The records overlaid with the updates; entries without an update keep their reference. */
const overlay = <A>(
  records: Record.ReadonlyRecord<string, A>,
  updates: Record.ReadonlyRecord<string, A>,
): Record.ReadonlyRecord<string, A> =>
  Record.union(records, updates, (_existing, updated) => updated)

/**
 * The incoming values folded into the records by JID with `merge`, in order;
 * a JID the records lack starts from its first incoming value.
 */
const mergeAll = <A extends Identified>(
  records: Record.ReadonlyRecord<string, A>,
  incoming: ReadonlyArray<A>,
  merge: (existing: A, incoming: A) => A,
): Record.ReadonlyRecord<string, A> => {
  const merged = Record.map(
    Array.groupBy(incoming, value => value.jid),
    (group, jid) =>
      Option.match(Record.get(records, jid), {
        onNone: () =>
          Array.reduce(
            Array.tailNonEmpty(group),
            Array.headNonEmpty(group),
            merge,
          ),
        onSome: existing => Array.reduce(group, existing, merge),
      }),
  )

  return Record.isEmptyRecord(merged) ? records : overlay(records, merged)
}

const lidPairOf = (lid: ChatJid, pn: ChatJid): Option.Option<LidPair> =>
  isLid(lid) && isPhoneNumber(pn) ? Option.some([lid, pn]) : Option.none()

const decodeOptional = (raw: string | undefined): Option.Option<ChatJid> =>
  pipe(Option.fromNullishOr(raw), Option.flatMap(decode))

const lidPairFromStrings = (
  rawLid: string | undefined,
  rawPn: string | undefined,
): Option.Option<LidPair> =>
  pipe(
    Option.all({ lid: decodeOptional(rawLid), pn: decodeOptional(rawPn) }),
    Option.flatMap(({ lid, pn }) => lidPairOf(lid, pn)),
  )

const lidPairOfContact = (contact: Contact): Option.Option<LidPair> =>
  Option.flatMap(contact.maybeLid, lid => lidPairOf(lid, contact.jid))

const lidPairsOfChat = (
  chat: HistorySync.HistoryChat,
): ReadonlyArray<LidPair> =>
  Array.getSomes([
    lidPairFromStrings(chat.lidJid, chat.id),
    lidPairFromStrings(chat.id, chat.pnJid),
  ])

const newerOf = (a: Chat, b: Chat): Chat =>
  b.lastActivityAt > a.lastActivityAt ? b : a

const newerPreview = (
  a: Option.Option<LastMessage>,
  b: Option.Option<LastMessage>,
): Option.Option<LastMessage> =>
  Option.match(Option.all([a, b]), {
    onNone: () => Option.orElse(a, () => b),
    onSome: ([first, second]) =>
      Option.some(second.timestamp > first.timestamp ? second : first),
  })

/**
 * One person's two chats as one: filed under the phone-number chat, the
 * settings of whichever was active last, the unread counts added, the newer
 * preview kept. The history counts as complete only when both were: a chat
 * wrongly complete could never show its older messages again.
 */
const foldChats = (primary: Chat, duplicate: Chat): Chat => {
  const active = newerOf(primary, duplicate)

  return {
    jid: primary.jid,
    kind: primary.kind,
    maybeName: Option.orElse(primary.maybeName, () => duplicate.maybeName),
    unreadCount: primary.unreadCount + duplicate.unreadCount,
    isArchived: active.isArchived,
    maybePinnedAt: Option.match(
      Option.all([primary.maybePinnedAt, duplicate.maybePinnedAt]),
      {
        onNone: () =>
          Option.orElse(primary.maybePinnedAt, () => duplicate.maybePinnedAt),
        onSome: ([first, second]) => Option.some(Math.max(first, second)),
      },
    ),
    mute: active.mute,
    isReadOnly: active.isReadOnly,
    maybeLastMessage: newerPreview(
      primary.maybeLastMessage,
      duplicate.maybeLastMessage,
    ),
    lastActivityAt: Math.max(primary.lastActivityAt, duplicate.lastActivityAt),
    isHistoryComplete: primary.isHistoryComplete && duplicate.isHistoryComplete,
  }
}

/** The chat filed under a LID moved under the phone number it maps to, folded into the chat already there. */
const foldLidChat = (
  chats: Record.ReadonlyRecord<string, Chat>,
  [lid, pn]: LidPair,
): Record.ReadonlyRecord<string, Chat> =>
  Option.match(Record.get(chats, lid), {
    onNone: () => chats,
    onSome: lidChat => {
      const folded = Option.match(Record.get(chats, pn), {
        onNone: () => ({ ...lidChat, jid: pn }),
        onSome: pnChat => foldChats(pnChat, lidChat),
      })

      return Record.set(Record.remove(chats, lid), pn, folded)
    },
  })

const withLidPairs = (
  directory: Directory,
  pairs: ReadonlyArray<LidPair>,
): Directory => {
  const unknown = Array.filter(
    pairs,
    ([lid, pn]) => !Option.contains(Record.get(directory.lidToPn, lid), pn),
  )

  return Array.match(unknown, {
    onEmpty: () => directory,
    onNonEmpty: newPairs => ({
      ...directory,
      lidToPn: overlay(directory.lidToPn, Record.fromEntries(newPairs)),
      chats: Array.reduce(newPairs, directory.chats, foldLidChat),
    }),
  })
}

/** Every chat filed under a LID whose phone number is known, folded into the phone-number chat; for a directory kept before the mappings were. */
export const foldDuplicateChats = (directory: Directory): Directory => {
  const pairs = pipe(
    Record.keys(directory.chats),
    Array.map(decode),
    Array.getSomes,
    Array.filter(isLid),
    Array.map(lid =>
      Option.map(Record.get(directory.lidToPn, lid), (pn): LidPair => [
        lid,
        pn,
      ]),
    ),
    Array.getSomes,
  )

  return Array.match(pairs, {
    onEmpty: () => directory,
    onNonEmpty: known => ({
      ...directory,
      chats: Array.reduce(known, directory.chats, foldLidChat),
    }),
  })
}

const mergeHistoryChat = (existing: Chat, incoming: Chat): Chat => ({
  ...incoming,
  maybeName: Option.orElse(incoming.maybeName, () => existing.maybeName),
  maybeLastMessage: Option.orElse(
    incoming.maybeLastMessage,
    () => existing.maybeLastMessage,
  ),
  lastActivityAt: Math.max(existing.lastActivityAt, incoming.lastActivityAt),
  isHistoryComplete: existing.isHistoryComplete || incoming.isHistoryComplete,
})

/** A chat the phone filed under a LID whose phone number is known is filed under the phone number. */
const underCanonicalJid = (directory: Directory, chat: Chat): Chat => {
  const canonical = canonicalJid(directory, chat.jid)

  return canonical === chat.jid ? chat : { ...chat, jid: canonical }
}

const withHistoryChats = (
  directory: Directory,
  chats: ReadonlyArray<Chat>,
): Directory => ({
  ...directory,
  chats: mergeAll(
    directory.chats,
    Array.map(chats, chat => underCanonicalJid(directory, chat)),
    mergeHistoryChat,
  ),
})

const withContacts = (
  directory: Directory,
  contacts: ReadonlyArray<Contact>,
): Directory =>
  withLidPairs(
    {
      ...directory,
      contacts: mergeAll(directory.contacts, contacts, ContactModule.merge),
    },
    keepSome(contacts, lidPairOfContact),
  )

const chatMessageGroups = (
  directory: Directory,
  messages: ReadonlyArray<ChatMessage>,
) =>
  Array.groupBy(
    Array.filter(messages, message => !isStatusBroadcast(message.chatJid)),
    message => canonicalJid(directory, message.chatJid),
  )

const applyMessagesToChat = (
  directory: Directory,
  maybeChat: Option.Option<Chat>,
  group: Array.NonEmptyReadonlyArray<ChatMessage>,
  countsAsUnread: (message: ChatMessage) => boolean,
): Chat => {
  const first = Array.headNonEmpty(group)
  const start = Option.match(maybeChat, {
    onNone: () =>
      ChatModule.fromFirstMessage(
        canonicalJid(directory, first.chatJid),
        first,
        countsAsUnread(first),
      ),
    onSome: chat => ChatModule.applyMessage(chat, first, countsAsUnread(first)),
  })

  return Array.reduce(Array.tailNonEmpty(group), start, (chat, message) =>
    ChatModule.applyMessage(chat, message, countsAsUnread(message)),
  )
}

const withMessageChats = (
  directory: Directory,
  messages: ReadonlyArray<ChatMessage>,
  countsAsUnread: (message: ChatMessage) => boolean,
): Directory => {
  const updated = Record.map(
    chatMessageGroups(directory, messages),
    (group, jid) =>
      applyMessagesToChat(
        directory,
        Record.get(directory.chats, jid),
        group,
        countsAsUnread,
      ),
  )

  return Record.isEmptyRecord(updated)
    ? directory
    : { ...directory, chats: overlay(directory.chats, updated) }
}

const senderPushName = (
  message: ChatMessage,
): Option.Option<readonly [sender: ChatJid, pushName: string]> =>
  Option.all([
    message.maybeSender,
    Option.filter(message.maybePushName, String.isNonEmpty),
  ])

const contactWithPushName = (
  directory: Directory,
  sender: ChatJid,
  pushName: string,
): Contact =>
  ContactModule.withPushName(
    Option.getOrElse(resolveContact(directory, sender), () =>
      ContactModule.fromJid(sender),
    ),
    pushName,
  )

const withPushNames = (
  directory: Directory,
  messages: ReadonlyArray<ChatMessage>,
): Directory => {
  const updated = Record.fromEntries(
    keepSome(messages, message =>
      Option.map(senderPushName(message), ([sender, pushName]) => {
        const contact = contactWithPushName(directory, sender, pushName)

        return [contact.jid, contact]
      }),
    ),
  )

  return Record.isEmptyRecord(updated)
    ? directory
    : { ...directory, contacts: overlay(directory.contacts, updated) }
}

const withMessages = (
  directory: Directory,
  messages: ReadonlyArray<ChatMessage>,
  countsAsUnread: (message: ChatMessage) => boolean,
): Directory =>
  withPushNames(withMessageChats(directory, messages, countsAsUnread), messages)

const isOnDemand = (chunk: HistorySync.HistoryChunk): boolean =>
  chunk.syncType === Proto.HistorySyncType.ON_DEMAND

/** The known chats the phone says it holds nothing older of, marked so. */
const withCompleteHistories = (
  directory: Directory,
  chats: ReadonlyArray<HistorySync.HistoryChat>,
): Directory =>
  Array.reduce(
    Array.filter(chats, ChatModule.isCompleteOnPhone),
    directory,
    (current, chat) =>
      updateChat(current, chat.id, known =>
        Option.some(ChatModule.completeHistory(known)),
      ),
  )

/**
 * One history chunk: its chats merged over the existing ones (the phone's
 * counts and flags win), its contacts merged, its LID mappings recorded, and
 * its messages applied as previews without counting as unread, since the
 * phone's `unreadCount` is authoritative.
 *
 * An on-demand chunk answers a thread's request for older messages. Its
 * chats say no more than whether the phone holds anything older, so that is
 * all they change: taken whole, their missing fields would reset the
 * chat's pin, archive and mute.
 */
export const applyHistoryChunk = (
  directory: Directory,
  chunk: HistorySync.HistoryChunk,
): Directory =>
  pipe(
    directory,
    current =>
      isOnDemand(chunk)
        ? current
        : withHistoryChats(
            current,
            keepSome(chunk.chats, ChatModule.fromHistory),
          ),
    current =>
      withContacts(
        current,
        keepSome(chunk.contacts, ContactModule.fromHistory),
      ),
    current =>
      withLidPairs(current, [
        ...Array.getSomes(
          Array.map(chunk.lidMappings, ({ lid, pn }) =>
            lidPairFromStrings(lid, pn),
          ),
        ),
        ...Array.flatMap(chunk.chats, lidPairsOfChat),
      ]),
    current =>
      withMessages(current, keepSome(chunk.messages, fromStored), () => false),
    current =>
      isOnDemand(chunk) ? withCompleteHistories(current, chunk.chats) : current,
  )

/** Live messages: previews, unread counts for incoming ones, push names, and a `fresh` chat for a JID not seen before. */
export const applyMessages = (
  directory: Directory,
  messages: ReadonlyArray<ChatMessage>,
): Directory => withMessages(directory, messages, message => !message.isFromMe)

/** The chat behind a raw JID, changed by `update`; `None` from it removes the chat, a chat the directory lacks is ignored. */
const updateChat = (
  directory: Directory,
  rawJid: string,
  update: (chat: Chat) => Option.Option<Chat>,
): Directory =>
  pipe(
    decode(rawJid),
    Option.map(jid => canonicalJid(directory, jid)),
    Option.flatMap(jid =>
      Option.map(Record.get(directory.chats, jid), chat => ({ jid, chat })),
    ),
    Option.match({
      onNone: () => directory,
      onSome: ({ jid, chat }) =>
        Option.match(update(chat), {
          onNone: () => ({
            ...directory,
            chats: Record.remove(directory.chats, jid),
          }),
          onSome: updated =>
            updated === chat
              ? directory
              : {
                  ...directory,
                  chats: Record.set(directory.chats, jid, updated),
                },
        }),
    }),
  )

export const applyStatus = (
  directory: Directory,
  key: MessageKey,
  status: DeliveryStatus,
): Directory =>
  updateChat(directory, key.remoteJid, chat =>
    Option.some(ChatModule.applyStatus(chat, key, status)),
  )

const withSavedContact = (
  directory: Directory,
  action: Extract<AppState.Action, { readonly _tag: 'Contact' }>,
): Directory =>
  Option.match(ContactModule.fromAction(action), {
    onNone: () => directory,
    onSome: contact => withContacts(directory, [contact]),
  })

const withMyPushName = (directory: Directory, name: string): Directory => ({
  ...directory,
  maybeMe: Option.map(directory.maybeMe, me => ({ ...me, name })),
})

const applyAction = (
  directory: Directory,
  action: AppState.Action,
): Directory =>
  Match.value(action).pipe(
    Match.withReturnType<Directory>(),
    Match.tag(
      'Archive',
      'Pin',
      'Mute',
      'MarkRead',
      'ClearChat',
      'DeleteChat',
      chatAction =>
        updateChat(directory, chatAction.jid, chat =>
          ChatModule.applyAction(chat, chatAction),
        ),
    ),
    Match.tag('Contact', contactAction =>
      withSavedContact(directory, contactAction),
    ),
    Match.tag('LidMapping', ({ lid, pn }) =>
      withLidPairs(directory, Option.toArray(lidPairFromStrings(lid, pn))),
    ),
    Match.tag('PushName', ({ name }) => withMyPushName(directory, name)),
    Match.orElse(() => directory),
  )

/** App-state actions: chat changes through `Chat.applyAction`, saved contacts, LID mappings and our own push name. */
export const applyActions = (
  directory: Directory,
  actions: ReadonlyArray<AppState.Action>,
): Directory => Array.reduce(actions, directory, applyAction)
