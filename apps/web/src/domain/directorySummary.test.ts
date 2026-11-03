import { Array, Option, Record } from 'effect'
import { describe, expect, test } from 'vitest'

import { type Chat, Mute } from './chat'
import { type ChatJid, decode } from './chatJid'
import type { Contact } from './contact'
import { type Directory, empty } from './directory'
import { fromDirectory } from './directorySummary'

const NOW = 1_700_000_000

const jid = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const ALICE = '5491112345678@s.whatsapp.net'
const BOB = '5491187654321@s.whatsapp.net'
const CAROL = '5491100000003@s.whatsapp.net'
const ALICE_LID = '98765432109876@lid'
const BOB_LID = '11122233344455@lid'
const GROUP = '120363025246125486@g.us'
const OTHER_GROUP = '120363025246125487@g.us'
const BROADCAST = '1700000000@broadcast'
const CHANNEL = '120363012345678901@newsletter'
const BOT = '13135550002@bot'

const chat = (user: string, overrides: Partial<Chat> = {}): Chat => ({
  jid: jid(user),
  kind: 'Person',
  maybeName: Option.none(),
  unreadCount: 0,
  isArchived: false,
  maybePinnedAt: Option.none(),
  mute: Mute.NotMuted(),
  isReadOnly: false,
  maybeLastMessage: Option.none(),
  lastActivityAt: 0,
  isHistoryComplete: false,
  ...overrides,
})

const contact = (user: string, overrides: Partial<Contact> = {}): Contact => ({
  jid: jid(user),
  maybeLid: Option.none(),
  maybePhoneNumber: Option.none(),
  maybeSavedName: Option.none(),
  maybePushName: Option.none(),
  maybeVerifiedName: Option.none(),
  ...overrides,
})

const directoryWith = (fields: Partial<Directory>): Directory => ({
  ...empty(),
  ...fields,
})

const chatsOf = (...chats: ReadonlyArray<Chat>): Directory['chats'] =>
  Record.fromEntries(Array.map(chats, found => [found.jid, found]))

const contactsOf = (
  ...contacts: ReadonlyArray<Contact>
): Directory['contacts'] =>
  Record.fromEntries(Array.map(contacts, found => [found.jid, found]))

const NOTHING = {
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

describe('fromDirectory', () => {
  test('counts nothing in an empty directory', () => {
    expect(fromDirectory(empty(), NOW)).toStrictEqual(NOTHING)
  })

  test('counts the chats by kind, bots among the people', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE),
        chat(BOB),
        chat(BOT, { kind: 'Bot' }),
        chat(GROUP, { kind: 'Group' }),
        chat(OTHER_GROUP, { kind: 'Group' }),
        chat(BROADCAST, { kind: 'Broadcast' }),
        chat(CHANNEL, { kind: 'Newsletter' }),
      ),
    })

    expect(fromDirectory(directory, NOW)).toStrictEqual({
      ...NOTHING,
      chats: 7,
      people: 3,
      groups: 2,
      broadcasts: 1,
      channels: 1,
    })
  })

  test('counts archived chats in every other count too', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, { isArchived: true, unreadCount: 4 }),
        chat(BOB),
        chat(GROUP, { kind: 'Group', isArchived: true }),
      ),
    })

    expect(fromDirectory(directory, NOW)).toStrictEqual({
      ...NOTHING,
      chats: 3,
      people: 2,
      groups: 1,
      archived: 2,
      unreadChats: 1,
      unreadMessages: 4,
    })
  })

  test('counts the pinned chats', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, { maybePinnedAt: Option.some(NOW - 100) }),
        chat(BOB, { maybePinnedAt: Option.some(NOW - 50) }),
        chat(CAROL),
      ),
    })

    expect(fromDirectory(directory, NOW).pinned).toBe(2)
  })

  test('counts the chats muted at the given time', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, { mute: Mute.Muted({ maybeUntil: Option.none() }) }),
        chat(BOB, {
          mute: Mute.Muted({ maybeUntil: Option.some(NOW + 3600) }),
        }),
        chat(CAROL),
      ),
    })

    expect(fromDirectory(directory, NOW).muted).toBe(2)
  })

  test('leaves out a mute that has expired by the given time', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, { mute: Mute.Muted({ maybeUntil: Option.some(NOW - 1) }) }),
        chat(BOB, { mute: Mute.Muted({ maybeUntil: Option.some(NOW) }) }),
        chat(CAROL, { mute: Mute.Muted({ maybeUntil: Option.some(NOW + 1) }) }),
      ),
    })

    expect(fromDirectory(directory, NOW).muted).toBe(1)
    expect(fromDirectory(directory, NOW - 10).muted).toBe(3)
    expect(fromDirectory(directory, NOW + 10).muted).toBe(0)
  })

  test('counts unread chats and unread messages, archived and muted included', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, { unreadCount: 2 }),
        chat(BOB, { unreadCount: 3, isArchived: true }),
        chat(CAROL, {
          unreadCount: 7,
          mute: Mute.Muted({ maybeUntil: Option.none() }),
        }),
        chat(GROUP, { kind: 'Group', unreadCount: 0 }),
      ),
    })

    const summary = fromDirectory(directory, NOW)

    expect(summary.unreadChats).toBe(3)
    expect(summary.unreadMessages).toBe(12)
  })

  test('counts the chats whose history the phone said is complete', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, { isHistoryComplete: true }),
        chat(BOB),
        chat(GROUP, { kind: 'Group', isHistoryComplete: true }),
      ),
    })

    expect(fromDirectory(directory, NOW).completeHistories).toBe(2)
  })

  test('counts the contacts and those with a saved name', () => {
    const directory = directoryWith({
      contacts: contactsOf(
        contact(ALICE, { maybeSavedName: Option.some('Alice') }),
        contact(BOB, { maybePushName: Option.some('bob') }),
        contact(CAROL, { maybeVerifiedName: Option.some('Carol Shop') }),
        contact(ALICE_LID, { maybeSavedName: Option.some('Alice (LID)') }),
      ),
    })

    expect(fromDirectory(directory, NOW)).toStrictEqual({
      ...NOTHING,
      contacts: 4,
      savedContacts: 2,
    })
  })

  test('counts the LID mappings', () => {
    const directory = directoryWith({
      lidToPn: { [ALICE_LID]: jid(ALICE), [BOB_LID]: jid(BOB) },
    })

    expect(fromDirectory(directory, NOW)).toStrictEqual({
      ...NOTHING,
      lidMappings: 2,
    })
  })

  test('counts everything at once', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, {
          unreadCount: 2,
          maybePinnedAt: Option.some(NOW - 5),
          isHistoryComplete: true,
        }),
        chat(BOB, {
          isArchived: true,
          unreadCount: 1,
          mute: Mute.Muted({ maybeUntil: Option.some(NOW + 60) }),
        }),
        chat(GROUP, {
          kind: 'Group',
          mute: Mute.Muted({ maybeUntil: Option.some(NOW - 60) }),
        }),
        chat(CHANNEL, { kind: 'Newsletter', isHistoryComplete: true }),
      ),
      contacts: contactsOf(
        contact(ALICE, { maybeSavedName: Option.some('Alice') }),
        contact(BOB),
      ),
      lidToPn: { [ALICE_LID]: jid(ALICE) },
    })

    expect(fromDirectory(directory, NOW)).toStrictEqual({
      chats: 4,
      people: 2,
      groups: 1,
      broadcasts: 0,
      channels: 1,
      archived: 1,
      pinned: 1,
      muted: 1,
      unreadChats: 2,
      unreadMessages: 3,
      contacts: 2,
      savedContacts: 1,
      lidMappings: 1,
      completeHistories: 2,
    })
  })
})
