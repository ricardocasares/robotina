import { Array, Match, Option, Record, Schema, pipe } from 'effect'

import { isMuted, isPinned } from './chat'
import type { Chat } from './chat'
import type { ChatKind } from './chatJid'
import type { Directory } from './directory'

/**
 * Counts over a `Directory` for the WhatsApp settings page: how many chats
 * of each kind the browser holds, how many are archived, pinned, muted or
 * unread, and how many contacts and LID mappings the phone has shared.
 * Pure, recomputed from the snapshot on every render.
 */

export const DirectorySummary = Schema.Struct({
  /** Every chat in the directory, archived ones included. */
  chats: Schema.Int,
  /** Chats by `Chat.kind`: `Person` and `Bot` count as people. */
  people: Schema.Int,
  groups: Schema.Int,
  broadcasts: Schema.Int,
  channels: Schema.Int,
  archived: Schema.Int,
  pinned: Schema.Int,
  /** Chats muted at `nowSeconds` (`Chat.isMuted`). */
  muted: Schema.Int,
  /** Chats with an unread count above zero, archived and muted ones included. */
  unreadChats: Schema.Int,
  /** The sum of every chat's unread count (unlike `Directory.unreadTotal`, which leaves archived and muted chats out). */
  unreadMessages: Schema.Int,
  contacts: Schema.Int,
  /** Contacts with a name from the phone's address book. */
  savedContacts: Schema.Int,
  /** Entries in `lidToPn`. */
  lidMappings: Schema.Int,
  /** Chats the phone said it holds nothing older of (`Chat.isHistoryComplete`). */
  completeHistories: Schema.Int,
})
export type DirectorySummary = typeof DirectorySummary.Type

const none: DirectorySummary = {
  chats: 0,
  people: 0,
  groups: 0,
  broadcasts: 0,
  channels: 0,
  archived: 0,
  pinned: 0,
  muted: 0,
  unreadChats: 0,
  unreadMessages: 0,
  contacts: 0,
  savedContacts: 0,
  lidMappings: 0,
  completeHistories: 0,
}

const one = (condition: boolean): number => (condition ? 1 : 0)

const countKind = (
  summary: DirectorySummary,
  kind: ChatKind,
): DirectorySummary =>
  Match.value(kind).pipe(
    Match.withReturnType<DirectorySummary>(),
    Match.whenOr('Person', 'Bot', () => ({
      ...summary,
      people: summary.people + 1,
    })),
    Match.when('Group', () => ({ ...summary, groups: summary.groups + 1 })),
    Match.when('Broadcast', () => ({
      ...summary,
      broadcasts: summary.broadcasts + 1,
    })),
    Match.when('Newsletter', () => ({
      ...summary,
      channels: summary.channels + 1,
    })),
    Match.exhaustive,
  )

const countChat = (
  summary: DirectorySummary,
  chat: Chat,
  nowSeconds: number,
): DirectorySummary => {
  const counted = countKind(summary, chat.kind)

  return {
    ...counted,
    chats: counted.chats + 1,
    archived: counted.archived + one(chat.isArchived),
    pinned: counted.pinned + one(isPinned(chat)),
    muted: counted.muted + one(isMuted(chat.mute, nowSeconds)),
    unreadChats: counted.unreadChats + one(chat.unreadCount > 0),
    unreadMessages: counted.unreadMessages + chat.unreadCount,
    completeHistories: counted.completeHistories + one(chat.isHistoryComplete),
  }
}

/** The counts over `directory`; mutes are judged at `nowSeconds`. */
export const fromDirectory = (
  directory: Directory,
  nowSeconds: number,
): DirectorySummary => {
  const contacts = Record.values(directory.contacts)

  return pipe(
    Record.values(directory.chats),
    Array.reduce(none, (summary, chat) => countChat(summary, chat, nowSeconds)),
    summary => ({
      ...summary,
      contacts: contacts.length,
      savedContacts: Array.filter(contacts, contact =>
        Option.isSome(contact.maybeSavedName),
      ).length,
      lidMappings: Record.size(directory.lidToPn),
    }),
  )
}
