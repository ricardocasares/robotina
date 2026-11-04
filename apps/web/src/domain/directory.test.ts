import { Array, Option, Record } from 'effect'
import { describe, expect, test } from 'vitest'

import { AppState, Proto } from '@robotina/whatsapp'
import type {
  HistorySync,
  Me,
  MessageKey,
  StoredMessage,
} from '@robotina/whatsapp'

import { type Chat, Mute } from './chat'
import { type ChatJid, decode } from './chatJid'
import { type ChatMessage, MessageContent } from './chatMessage'
import type { Contact } from './contact'
import {
  type Directory,
  aliasesOf,
  applyActions,
  applyHistoryChunk,
  applyMessages,
  applyStatus,
  canonicalJid,
  chatName,
  empty,
  foldDuplicateChats,
  hasChatOf,
  isHistoryComplete,
  markRead,
  maybeChatOf,
  resolveContact,
  senderName,
  sortedChats,
  unreadTotal,
  withMe,
} from './directory'
import { fromInput } from './phoneNumber'

const jid = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const ALICE = '5491112345678@s.whatsapp.net'
const ALICE_LID = '98765432109876@lid'
const BOB = '5491187654321@s.whatsapp.net'
const BOB_LID = '11122233344455@lid'
const GROUP = '120363025246125486@g.us'

const messageKey = (
  id: string,
  remoteJid: string = ALICE,
  fromMe = false,
): MessageKey => ({ remoteJid, fromMe, id })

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

const groupChat = (overrides: Partial<Chat> = {}): Chat =>
  chat(GROUP, { kind: 'Group', ...overrides })

const phoneNumber = (digits: string) => Option.getOrThrow(fromInput(digits))

const contact = (user: string, overrides: Partial<Contact> = {}): Contact => ({
  jid: jid(user),
  maybeLid: Option.none(),
  maybePhoneNumber: Option.none(),
  maybeSavedName: Option.none(),
  maybePushName: Option.none(),
  maybeVerifiedName: Option.none(),
  ...overrides,
})

const aliceContact = (overrides: Partial<Contact> = {}): Contact =>
  contact(ALICE, {
    maybePhoneNumber: Option.some(phoneNumber('5491112345678')),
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

const message = (
  id: string,
  timestamp: number,
  overrides: Partial<ChatMessage> = {},
): ChatMessage => ({
  key: messageKey(id),
  chatJid: jid(ALICE),
  timestamp,
  isFromMe: false,
  maybeSender: Option.some(jid(ALICE)),
  maybePushName: Option.none(),
  status: 'Delivered',
  content: MessageContent.Text({ text: `message ${id}` }),
  ...overrides,
})

const outgoing = (
  id: string,
  timestamp: number,
  overrides: Partial<ChatMessage> = {},
): ChatMessage =>
  message(id, timestamp, {
    key: messageKey(id, ALICE, true),
    isFromMe: true,
    maybeSender: Option.none(),
    status: 'Sent',
    ...overrides,
  })

const reaction = (id: string, timestamp: number): ChatMessage =>
  message(id, timestamp, {
    content: MessageContent.Reaction({
      emoji: '👍',
      targetKey: messageKey('target'),
    }),
  })

const stored = (
  id: string,
  timestamp: number,
  fields: Readonly<{
    remoteJid?: string
    fromMe?: boolean
    participant?: string
    pushName?: string
  }> = {},
): StoredMessage => ({
  key: {
    remoteJid: fields.remoteJid ?? ALICE,
    fromMe: fields.fromMe ?? false,
    id,
    ...(fields.participant === undefined
      ? {}
      : { participant: fields.participant }),
  },
  timestamp,
  status: Proto.WebMessageInfoStatus.READ,
  message: Proto.Message.encode({ conversation: `message ${id}` }),
  ...(fields.pushName === undefined ? {} : { pushName: fields.pushName }),
})

const chunk = (
  fields: Partial<HistorySync.HistoryChunk> = {},
): HistorySync.HistoryChunk => ({
  syncType: 0,
  chats: [],
  contacts: [],
  messages: [],
  statusMessages: [],
  lidMappings: [],
  pastParticipants: [],
  ...fields,
})

const previewIdOf = (found: Chat): Option.Option<string> =>
  Option.map(found.maybeLastMessage, preview => preview.key.id)

const chatAt = (directory: Directory, user: string): Chat =>
  Option.getOrThrow(Record.get(directory.chats, user))

const contactAt = (directory: Directory, user: string): Contact =>
  Option.getOrThrow(Record.get(directory.contacts, user))

describe('empty', () => {
  test('knows nothing', () => {
    expect(empty()).toStrictEqual({
      chats: {},
      contacts: {},
      lidToPn: {},
      maybeMe: Option.none(),
    })
  })
})

describe('applyHistoryChunk: chats', () => {
  test('adds the chats of the chunk by JID', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        chats: [
          { id: ALICE, unreadCount: 3, conversationTimestamp: 100 },
          { id: GROUP, name: 'Family', archived: true },
        ],
      }),
    )

    expect(Object.keys(result.chats).sort()).toStrictEqual(
      [ALICE, GROUP].sort(),
    )
    expect(chatAt(result, ALICE)).toStrictEqual(
      chat(ALICE, { unreadCount: 3, lastActivityAt: 100 }),
    )
    expect(chatAt(result, GROUP)).toStrictEqual(
      groupChat({ maybeName: Option.some('Family'), isArchived: true }),
    )
  })

  test('skips an id that is not a ChatJid and the status broadcast', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({ chats: [{ id: 'nobody' }, { id: 'status@broadcast' }] }),
    )

    expect(result.chats).toStrictEqual({})
  })

  test('the phone wins over the chat the directory had', () => {
    const existing = chat(ALICE, {
      unreadCount: 9,
      isArchived: false,
      maybePinnedAt: Option.some(50),
      mute: Mute.Muted({ maybeUntil: Option.none() }),
      isReadOnly: true,
      maybeName: Option.some('Old name'),
    })
    const result = applyHistoryChunk(
      directoryWith({ chats: chatsOf(existing) }),
      chunk({
        chats: [
          { id: ALICE, unreadCount: 2, archived: true, name: 'New name' },
        ],
      }),
    )

    expect(chatAt(result, ALICE)).toStrictEqual(
      chat(ALICE, {
        unreadCount: 2,
        isArchived: true,
        maybePinnedAt: Option.none(),
        mute: Mute.NotMuted(),
        isReadOnly: false,
        maybeName: Option.some('New name'),
      }),
    )
  })

  test('keeps the name the directory had when the chunk gives none', () => {
    const result = applyHistoryChunk(
      directoryWith({
        chats: chatsOf(groupChat({ maybeName: Option.some('Family') })),
      }),
      chunk({ chats: [{ id: GROUP }] }),
    )

    expect(chatAt(result, GROUP).maybeName).toStrictEqual(Option.some('Family'))
  })

  test('keeps the preview the directory had, since the chunk has none', () => {
    const preview = applyMessages(empty(), [message('A', 100)])
    const result = applyHistoryChunk(
      preview,
      chunk({ chats: [{ id: ALICE, conversationTimestamp: 50 }] }),
    )

    expect(previewIdOf(chatAt(result, ALICE))).toStrictEqual(Option.some('A'))
  })

  test('the last activity is the later of the two', () => {
    const activityAfter = (existing: number, incoming: number) =>
      chatAt(
        applyHistoryChunk(
          directoryWith({
            chats: chatsOf(chat(ALICE, { lastActivityAt: existing })),
          }),
          chunk({ chats: [{ id: ALICE, conversationTimestamp: incoming }] }),
        ),
        ALICE,
      ).lastActivityAt

    expect(activityAfter(100, 200)).toBe(200)
    expect(activityAfter(300, 200)).toBe(300)
  })

  test('chats the chunk does not mention keep their reference', () => {
    const untouched = chat(BOB, { unreadCount: 1 })
    const result = applyHistoryChunk(
      directoryWith({ chats: chatsOf(untouched) }),
      chunk({ chats: [{ id: ALICE }] }),
    )

    expect(chatAt(result, BOB)).toBe(untouched)
  })

  test('a chunk with nothing in it leaves the records as they were', () => {
    const before = directoryWith({
      chats: chatsOf(chat(ALICE)),
      contacts: contactsOf(aliceContact()),
      lidToPn: { [ALICE_LID]: jid(ALICE) },
    })
    const result = applyHistoryChunk(before, chunk())

    expect(result.chats).toBe(before.chats)
    expect(result.contacts).toBe(before.contacts)
    expect(result.lidToPn).toBe(before.lidToPn)
  })

  test('the same chat twice in a chunk is folded in order', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        chats: [
          {
            id: ALICE,
            unreadCount: 1,
            name: 'Alice',
            conversationTimestamp: 300,
          },
          { id: ALICE, unreadCount: 4, conversationTimestamp: 100 },
        ],
      }),
    )

    expect(chatAt(result, ALICE)).toStrictEqual(
      chat(ALICE, {
        unreadCount: 4,
        maybeName: Option.some('Alice'),
        lastActivityAt: 300,
      }),
    )
  })
})

describe("applyHistoryChunk: the end of a chat's history", () => {
  const COMPLETE =
    Proto.EndOfHistoryTransferType
      .COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY
  const MORE_REMAIN =
    Proto.EndOfHistoryTransferType.COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY
  const onDemand = (chats: HistorySync.HistoryChunk['chats']) =>
    chunk({ syncType: Proto.HistorySyncType.ON_DEMAND, chats })

  test('a chat the phone holds nothing older of is complete, any other is not', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        chats: [
          { id: ALICE, endOfHistoryTransferType: COMPLETE },
          { id: BOB, endOfHistoryTransferType: MORE_REMAIN },
          { id: GROUP },
        ],
      }),
    )

    expect(isHistoryComplete(result, jid(ALICE))).toBe(true)
    expect(isHistoryComplete(result, jid(BOB))).toBe(false)
    expect(isHistoryComplete(result, jid(GROUP))).toBe(false)
    expect(isHistoryComplete(result, jid(BOB_LID))).toBe(false)
  })

  test('a later chunk that says more remain does not undo it', () => {
    const result = applyHistoryChunk(
      directoryWith({
        chats: chatsOf(chat(ALICE, { isHistoryComplete: true })),
      }),
      chunk({ chats: [{ id: ALICE, endOfHistoryTransferType: MORE_REMAIN }] }),
    )

    expect(chatAt(result, ALICE).isHistoryComplete).toBe(true)
  })

  test("an on-demand chunk marks the chat it names under its LID, and leaves the chat's settings alone", () => {
    const existing = chat(ALICE, {
      unreadCount: 2,
      isArchived: true,
      maybePinnedAt: Option.some(50),
      mute: Mute.Muted({ maybeUntil: Option.none() }),
      maybeName: Option.some('Alice'),
      lastActivityAt: 100,
    })
    const result = applyHistoryChunk(
      directoryWith({
        chats: chatsOf(existing),
        lidToPn: { [ALICE_LID]: jid(ALICE) },
      }),
      onDemand([{ id: ALICE_LID, endOfHistoryTransferType: COMPLETE }]),
    )

    expect(result.chats).toStrictEqual(
      chatsOf({ ...existing, isHistoryComplete: true }),
    )
  })

  test('an on-demand chunk that says more remain, or names an unknown chat, changes no chat', () => {
    const before = directoryWith({ chats: chatsOf(chat(ALICE)) })

    expect(
      applyHistoryChunk(
        before,
        onDemand([{ id: ALICE, endOfHistoryTransferType: MORE_REMAIN }]),
      ).chats,
    ).toStrictEqual(before.chats)
    expect(
      applyHistoryChunk(
        before,
        onDemand([{ id: BOB, endOfHistoryTransferType: COMPLETE }]),
      ).chats,
    ).toStrictEqual(before.chats)
  })
})

describe('applyHistoryChunk: contacts', () => {
  test('adds the contacts of the chunk by their JID', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({ contacts: [{ id: ALICE, name: 'Ali', notify: 'Alice' }] }),
    )

    expect(contactAt(result, ALICE)).toStrictEqual(
      aliceContact({
        maybeSavedName: Option.some('Ali'),
        maybePushName: Option.some('Alice'),
      }),
    )
  })

  test('skips a contact whose id is not a ChatJid', () => {
    expect(
      applyHistoryChunk(empty(), chunk({ contacts: [{ id: 'nobody' }] }))
        .contacts,
    ).toStrictEqual({})
  })

  test('merges over the contact the directory had: Somes win, Nones keep', () => {
    const result = applyHistoryChunk(
      directoryWith({
        contacts: contactsOf(
          aliceContact({
            maybeSavedName: Option.some('Ali'),
            maybePushName: Option.some('Old push'),
          }),
        ),
      }),
      chunk({ contacts: [{ id: ALICE, notify: 'New push' }] }),
    )

    expect(contactAt(result, ALICE)).toStrictEqual(
      aliceContact({
        maybeSavedName: Option.some('Ali'),
        maybePushName: Option.some('New push'),
      }),
    )
  })

  test('files a LID contact with a known number under the phone-number JID', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({ contacts: [{ id: ALICE_LID, phoneNumber: ALICE, name: 'Ali' }] }),
    )

    expect(Object.keys(result.contacts)).toStrictEqual([ALICE])
    expect(contactAt(result, ALICE).maybeLid).toStrictEqual(
      Option.some(jid(ALICE_LID)),
    )
  })

  test('contacts the chunk does not mention keep their reference', () => {
    const untouched = contact(BOB)
    const result = applyHistoryChunk(
      directoryWith({ contacts: contactsOf(untouched) }),
      chunk({ contacts: [{ id: ALICE, name: 'Ali' }] }),
    )

    expect(contactAt(result, BOB)).toBe(untouched)
  })
})

describe('applyHistoryChunk: LID mappings', () => {
  test('records the mappings of the chunk, keyed by the LID', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({ lidMappings: [{ lid: ALICE_LID, pn: ALICE }] }),
    )

    expect(result.lidToPn).toStrictEqual({ [ALICE_LID]: jid(ALICE) })
  })

  test('decodes full JIDs with a device', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        lidMappings: [
          { lid: '98765432109876:4@lid', pn: '5491112345678:4@s.whatsapp.net' },
        ],
      }),
    )

    expect(result.lidToPn).toStrictEqual({ [ALICE_LID]: jid(ALICE) })
  })

  test('records the lidJid of a phone-number chat', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({ chats: [{ id: ALICE, lidJid: ALICE_LID }] }),
    )

    expect(result.lidToPn).toStrictEqual({ [ALICE_LID]: jid(ALICE) })
  })

  test('records the pnJid of a LID chat', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({ chats: [{ id: BOB_LID, pnJid: BOB }] }),
    )

    expect(result.lidToPn).toStrictEqual({ [BOB_LID]: jid(BOB) })
  })

  test('records the LID of a contact filed under its phone number', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({ contacts: [{ id: ALICE, lid: ALICE_LID }] }),
    )

    expect(result.lidToPn).toStrictEqual({ [ALICE_LID]: jid(ALICE) })
  })

  test('ignores a pair that is not a LID and a phone number', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        lidMappings: [
          { lid: ALICE, pn: BOB },
          { lid: ALICE_LID, pn: BOB_LID },
          { lid: 'nobody', pn: ALICE },
          { lid: ALICE_LID, pn: 'nobody' },
        ],
      }),
    )

    expect(result.lidToPn).toStrictEqual({})
  })

  test('adds to the mappings the directory had and replaces a changed one', () => {
    const result = applyHistoryChunk(
      directoryWith({
        lidToPn: { [ALICE_LID]: jid(BOB), [BOB_LID]: jid(BOB) },
      }),
      chunk({ lidMappings: [{ lid: ALICE_LID, pn: ALICE }] }),
    )

    expect(result.lidToPn).toStrictEqual({
      [ALICE_LID]: jid(ALICE),
      [BOB_LID]: jid(BOB),
    })
  })

  test('a mapping the directory already has leaves the record as it was', () => {
    const before = directoryWith({ lidToPn: { [ALICE_LID]: jid(ALICE) } })
    const result = applyHistoryChunk(
      before,
      chunk({ lidMappings: [{ lid: ALICE_LID, pn: ALICE }] }),
    )

    expect(result.lidToPn).toBe(before.lidToPn)
  })
})

describe('applyHistoryChunk: messages', () => {
  test('previews the newest message of a chat the chunk lists', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        chats: [{ id: ALICE, unreadCount: 2, conversationTimestamp: 300 }],
        messages: [stored('A', 100), stored('C', 300), stored('B', 200)],
      }),
    )

    expect(previewIdOf(chatAt(result, ALICE))).toStrictEqual(Option.some('C'))
  })

  test('does not count them as unread: the phone count stands', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        chats: [{ id: ALICE, unreadCount: 2 }],
        messages: [stored('A', 100), stored('B', 200)],
      }),
    )

    expect(chatAt(result, ALICE).unreadCount).toBe(2)
  })

  test('creates a fresh chat for a JID the directory lacks', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        messages: [stored('A', 100, { remoteJid: GROUP, participant: BOB })],
      }),
    )

    expect(chatAt(result, GROUP).kind).toBe('Group')
    expect(chatAt(result, GROUP).lastActivityAt).toBe(100)
    expect(chatAt(result, GROUP).unreadCount).toBe(0)
    expect(previewIdOf(chatAt(result, GROUP))).toStrictEqual(Option.some('A'))
  })

  test('an older page of messages does not replace the preview', () => {
    const newest = applyHistoryChunk(
      empty(),
      chunk({ messages: [stored('NEW', 500)] }),
    )
    const result = applyHistoryChunk(
      newest,
      chunk({ syncType: 6, messages: [stored('OLD', 100)] }),
    )

    expect(previewIdOf(chatAt(result, ALICE))).toStrictEqual(Option.some('NEW'))
    expect(chatAt(result, ALICE).lastActivityAt).toBe(500)
  })

  test('skips a message whose chat is not a ChatJid and the status broadcast', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        messages: [
          stored('A', 100, { remoteJid: 'nobody' }),
          stored('B', 100, {
            remoteJid: 'status@broadcast',
            participant: ALICE,
          }),
        ],
      }),
    )

    expect(result.chats).toStrictEqual({})
  })

  test('the push name of a message becomes its sender push name', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        messages: [
          stored('A', 100, {
            remoteJid: GROUP,
            participant: BOB,
            pushName: 'Bobby',
          }),
        ],
      }),
    )

    expect(contactAt(result, BOB)).toStrictEqual(
      contact(BOB, {
        maybePhoneNumber: Option.some(phoneNumber('5491187654321')),
        maybePushName: Option.some('Bobby'),
      }),
    )
  })

  test('the push name goes on the contact the directory already has', () => {
    const result = applyHistoryChunk(
      directoryWith({
        contacts: contactsOf(
          aliceContact({ maybeSavedName: Option.some('Ali') }),
        ),
      }),
      chunk({ messages: [stored('A', 100, { pushName: 'Alice' })] }),
    )

    expect(contactAt(result, ALICE)).toStrictEqual(
      aliceContact({
        maybeSavedName: Option.some('Ali'),
        maybePushName: Option.some('Alice'),
      }),
    )
  })

  test('the push name of a LID sender goes on the contact its number resolves to', () => {
    const result = applyHistoryChunk(
      directoryWith({
        contacts: contactsOf(aliceContact()),
        lidToPn: { [ALICE_LID]: jid(ALICE) },
      }),
      chunk({
        messages: [
          stored('A', 100, {
            remoteJid: GROUP,
            participant: ALICE_LID,
            pushName: 'Alice',
          }),
        ],
      }),
    )

    expect(contactAt(result, ALICE).maybePushName).toStrictEqual(
      Option.some('Alice'),
    )
    expect(Record.has(result.contacts, ALICE_LID)).toBe(false)
  })

  test('the push name of a LID sender is found through the mappings of the same chunk', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({
        contacts: [{ id: ALICE, name: 'Ali' }],
        lidMappings: [{ lid: ALICE_LID, pn: ALICE }],
        messages: [
          stored('A', 100, {
            remoteJid: GROUP,
            participant: ALICE_LID,
            pushName: 'Alice',
          }),
        ],
      }),
    )

    expect(contactAt(result, ALICE)).toStrictEqual(
      aliceContact({
        maybeSavedName: Option.some('Ali'),
        maybePushName: Option.some('Alice'),
      }),
    )
  })

  test('a message from me carries no push name for anyone', () => {
    const result = applyHistoryChunk(
      empty(),
      chunk({ messages: [stored('A', 100, { fromMe: true, pushName: 'Me' })] }),
    )

    expect(result.contacts).toStrictEqual({})
  })
})

describe('applyMessages', () => {
  test('an incoming message replaces the preview and counts as unread', () => {
    const result = applyMessages(
      directoryWith({
        chats: chatsOf(
          chat(ALICE, {
            unreadCount: 1,
            lastActivityAt: 100,
            maybeLastMessage: chatAt(
              applyMessages(empty(), [message('A', 100)]),
              ALICE,
            ).maybeLastMessage,
          }),
        ),
      }),
      [message('B', 200)],
    )

    expect(previewIdOf(chatAt(result, ALICE))).toStrictEqual(Option.some('B'))
    expect(chatAt(result, ALICE).unreadCount).toBe(2)
    expect(chatAt(result, ALICE).lastActivityAt).toBe(200)
  })

  test('a message from me updates the preview without counting as unread', () => {
    const result = applyMessages(
      directoryWith({ chats: chatsOf(chat(ALICE)) }),
      [outgoing('A', 100)],
    )

    expect(previewIdOf(chatAt(result, ALICE))).toStrictEqual(Option.some('A'))
    expect(chatAt(result, ALICE).unreadCount).toBe(0)
  })

  test('a chat first seen through an incoming message is fresh with one unread', () => {
    const result = applyMessages(empty(), [message('A', 100)])

    expect(chatAt(result, ALICE).kind).toBe('Person')
    expect(chatAt(result, ALICE).unreadCount).toBe(1)
    expect(chatAt(result, ALICE).lastActivityAt).toBe(100)
    expect(previewIdOf(chatAt(result, ALICE))).toStrictEqual(Option.some('A'))
  })

  test('a chat first seen through a message from me has nothing unread', () => {
    const result = applyMessages(empty(), [outgoing('A', 100)])

    expect(chatAt(result, ALICE).unreadCount).toBe(0)
  })

  test('counts every incoming message of a batch', () => {
    const result = applyMessages(empty(), [
      message('A', 100),
      message('B', 200),
      message('C', 300),
    ])

    expect(chatAt(result, ALICE).unreadCount).toBe(3)
    expect(previewIdOf(chatAt(result, ALICE))).toStrictEqual(Option.some('C'))
  })

  test('a batch for several chats updates each of them', () => {
    const result = applyMessages(empty(), [
      message('A', 100),
      message('B', 110, { chatJid: jid(BOB), key: messageKey('B', BOB) }),
      message('C', 120),
    ])

    expect(chatAt(result, ALICE).unreadCount).toBe(2)
    expect(chatAt(result, BOB).unreadCount).toBe(1)
  })

  test('an older message changes nothing', () => {
    const before = applyMessages(empty(), [message('B', 200)])
    const result = applyMessages(before, [message('A', 100)])

    expect(chatAt(result, ALICE)).toBe(chatAt(before, ALICE))
  })

  test('a reaction never becomes a preview or counts as unread', () => {
    const before = applyMessages(empty(), [message('A', 100)])
    const result = applyMessages(before, [reaction('R', 200)])

    expect(chatAt(result, ALICE)).toBe(chatAt(before, ALICE))
  })

  test('a reaction in an unknown chat creates the chat without preview or unread', () => {
    const result = applyMessages(empty(), [reaction('R', 200)])

    expect(chatAt(result, ALICE).maybeLastMessage).toStrictEqual(Option.none())
    expect(chatAt(result, ALICE).unreadCount).toBe(0)
  })

  test('a status post does not create a chat', () => {
    const result = applyMessages(empty(), [
      message('S', 100, { chatJid: jid('status@broadcast') }),
    ])

    expect(result.chats).toStrictEqual({})
  })

  test('chats of other JIDs keep their reference', () => {
    const untouched = chat(BOB, { unreadCount: 4 })
    const result = applyMessages(directoryWith({ chats: chatsOf(untouched) }), [
      message('A', 100),
    ])

    expect(chatAt(result, BOB)).toBe(untouched)
  })

  test('no messages leave the directory as it is', () => {
    const before = directoryWith({ chats: chatsOf(chat(ALICE)) })

    expect(applyMessages(before, [])).toBe(before)
  })

  test('the push name of the sender is recorded', () => {
    const result = applyMessages(empty(), [
      message('A', 100, { maybePushName: Option.some('Alice') }),
    ])

    expect(contactAt(result, ALICE).maybePushName).toStrictEqual(
      Option.some('Alice'),
    )
  })

  test('the latest push name of a sender wins', () => {
    const result = applyMessages(empty(), [
      message('A', 100, { maybePushName: Option.some('Old') }),
      message('B', 200, { maybePushName: Option.some('New') }),
    ])

    expect(contactAt(result, ALICE).maybePushName).toStrictEqual(
      Option.some('New'),
    )
  })

  test('an empty push name is ignored', () => {
    const result = applyMessages(empty(), [
      message('A', 100, { maybePushName: Option.some('') }),
    ])

    expect(result.contacts).toStrictEqual({})
  })

  test('the push name of a LID sender in a group is kept under the LID without a mapping', () => {
    const result = applyMessages(empty(), [
      message('A', 100, {
        chatJid: jid(GROUP),
        key: {
          remoteJid: GROUP,
          fromMe: false,
          id: 'A',
          participant: ALICE_LID,
        },
        maybeSender: Option.some(jid(ALICE_LID)),
        maybePushName: Option.some('Alice'),
      }),
    ])

    expect(contactAt(result, ALICE_LID)).toStrictEqual(
      contact(ALICE_LID, {
        maybeLid: Option.some(jid(ALICE_LID)),
        maybePushName: Option.some('Alice'),
      }),
    )
  })

  test('a push name already known leaves the contact as it was', () => {
    const known = aliceContact({ maybePushName: Option.some('Alice') })
    const result = applyMessages(
      directoryWith({ contacts: contactsOf(known) }),
      [message('A', 100, { maybePushName: Option.some('Alice') })],
    )

    expect(contactAt(result, ALICE)).toBe(known)
  })

  test('ordering the result by recency puts the chat with the new message first', () => {
    const before = applyHistoryChunk(
      empty(),
      chunk({
        chats: [
          { id: ALICE, conversationTimestamp: 100 },
          { id: BOB, conversationTimestamp: 200 },
        ],
      }),
    )
    const result = applyMessages(before, [message('A', 300)])

    expect(Array.map(sortedChats(result), found => found.jid)).toStrictEqual([
      ALICE,
      BOB,
    ])
  })
})

describe('applyStatus', () => {
  const withPreview = applyMessages(empty(), [outgoing('A', 100)])

  test('updates the status of the preview of the chat', () => {
    const result = applyStatus(
      withPreview,
      messageKey('A', ALICE, true),
      'Read',
    )

    expect(
      Option.map(
        chatAt(result, ALICE).maybeLastMessage,
        preview => preview.status,
      ),
    ).toStrictEqual(Option.some('Read'))
  })

  test('leaves the directory as it is when the key is not the preview', () => {
    expect(
      applyStatus(withPreview, messageKey('OTHER', ALICE, true), 'Read'),
    ).toBe(withPreview)
  })

  test('leaves the directory as it is for a chat it lacks', () => {
    expect(applyStatus(withPreview, messageKey('A', BOB, true), 'Read')).toBe(
      withPreview,
    )
  })

  test('leaves the directory as it is for a remote JID that is not a ChatJid', () => {
    expect(
      applyStatus(withPreview, messageKey('A', 'nobody', true), 'Read'),
    ).toBe(withPreview)
  })

  test('keeps the other chats by reference', () => {
    const both = applyMessages(withPreview, [
      message('B', 100, { chatJid: jid(BOB), key: messageKey('B', BOB) }),
    ])
    const result = applyStatus(both, messageKey('A', ALICE, true), 'Read')

    expect(chatAt(result, BOB)).toBe(chatAt(both, BOB))
  })
})

describe('applyActions', () => {
  const populated = directoryWith({
    chats: chatsOf(
      chat(ALICE, { unreadCount: 3, lastActivityAt: 100 }),
      chat(BOB, { lastActivityAt: 50 }),
    ),
  })

  test('Archive archives the chat of the action', () => {
    const result = applyActions(populated, [
      AppState.Action.Archive({ jid: ALICE, archived: true }),
    ])

    expect(chatAt(result, ALICE).isArchived).toBe(true)
    expect(chatAt(result, BOB)).toBe(chatAt(populated, BOB))
  })

  test('Pin pins with the last activity and Unpin clears it', () => {
    const pinned = applyActions(populated, [
      AppState.Action.Pin({ jid: ALICE, pinned: true }),
    ])
    const unpinned = applyActions(pinned, [
      AppState.Action.Pin({ jid: ALICE, pinned: false }),
    ])

    expect(chatAt(pinned, ALICE).maybePinnedAt).toStrictEqual(Option.some(100))
    expect(chatAt(unpinned, ALICE).maybePinnedAt).toStrictEqual(Option.none())
  })

  test('Mute sets the end in seconds', () => {
    const result = applyActions(populated, [
      AppState.Action.Mute({
        jid: BOB,
        muted: true,
        until: Option.some(1_700_000_000_000),
      }),
    ])

    expect(chatAt(result, BOB).mute).toStrictEqual(
      Mute.Muted({ maybeUntil: Option.some(1_700_000_000) }),
    )
  })

  test('MarkRead zeroes the unread count', () => {
    const result = applyActions(populated, [
      AppState.Action.MarkRead({ jid: ALICE, read: true }),
    ])

    expect(chatAt(result, ALICE).unreadCount).toBe(0)
  })

  test('ClearChat drops the preview', () => {
    const result = applyActions(applyMessages(populated, [message('A', 200)]), [
      AppState.Action.ClearChat({ jid: ALICE }),
    ])

    expect(chatAt(result, ALICE).maybeLastMessage).toStrictEqual(Option.none())
  })

  test('DeleteChat removes the chat from the directory', () => {
    const result = applyActions(populated, [
      AppState.Action.DeleteChat({ jid: ALICE }),
    ])

    expect(Record.has(result.chats, ALICE)).toBe(false)
    expect(chatAt(result, BOB)).toBe(chatAt(populated, BOB))
  })

  test('ignores a chat action about a chat the directory lacks', () => {
    expect(
      applyActions(populated, [
        AppState.Action.Archive({ jid: GROUP, archived: true }),
        AppState.Action.DeleteChat({ jid: GROUP }),
      ]),
    ).toStrictEqual(populated)
  })

  test('ignores a chat action whose jid is not a ChatJid', () => {
    expect(
      applyActions(populated, [
        AppState.Action.Archive({ jid: 'nobody', archived: true }),
      ]),
    ).toBe(populated)
  })

  test('applies the actions in order', () => {
    const result = applyActions(populated, [
      AppState.Action.Archive({ jid: ALICE, archived: true }),
      AppState.Action.Archive({ jid: ALICE, archived: false }),
      AppState.Action.MarkRead({ jid: ALICE, read: true }),
      AppState.Action.DeleteChat({ jid: BOB }),
    ])

    expect(chatAt(result, ALICE).isArchived).toBe(false)
    expect(chatAt(result, ALICE).unreadCount).toBe(0)
    expect(Record.has(result.chats, BOB)).toBe(false)
  })

  test('Contact adds a saved contact', () => {
    const result = applyActions(populated, [
      AppState.Action.Contact({
        jid: ALICE,
        name: 'Ali',
        firstName: undefined,
        username: undefined,
        lid: undefined,
        pn: undefined,
      }),
    ])

    expect(contactAt(result, ALICE)).toStrictEqual(
      aliceContact({ maybeSavedName: Option.some('Ali') }),
    )
  })

  test('Contact merges over the contact the directory had', () => {
    const result = applyActions(
      directoryWith({
        contacts: contactsOf(
          aliceContact({ maybePushName: Option.some('Alice') }),
        ),
      }),
      [
        AppState.Action.Contact({
          jid: ALICE,
          name: undefined,
          firstName: 'Ali',
          username: undefined,
          lid: undefined,
          pn: undefined,
        }),
      ],
    )

    expect(contactAt(result, ALICE)).toStrictEqual(
      aliceContact({
        maybePushName: Option.some('Alice'),
        maybeSavedName: Option.some('Ali'),
      }),
    )
  })

  test('Contact with a LID and a number is filed under the number and maps the LID', () => {
    const result = applyActions(empty(), [
      AppState.Action.Contact({
        jid: ALICE_LID,
        name: 'Ali',
        firstName: undefined,
        username: undefined,
        lid: undefined,
        pn: ALICE,
      }),
    ])

    expect(Object.keys(result.contacts)).toStrictEqual([ALICE])
    expect(result.lidToPn).toStrictEqual({ [ALICE_LID]: jid(ALICE) })
  })

  test('Contact with a number and a lid maps the LID', () => {
    const result = applyActions(empty(), [
      AppState.Action.Contact({
        jid: ALICE,
        name: 'Ali',
        firstName: undefined,
        username: undefined,
        lid: ALICE_LID,
        pn: undefined,
      }),
    ])

    expect(result.lidToPn).toStrictEqual({ [ALICE_LID]: jid(ALICE) })
  })

  test('Contact whose jid is not a ChatJid is ignored', () => {
    expect(
      applyActions(populated, [
        AppState.Action.Contact({
          jid: 'nobody',
          name: 'Ali',
          firstName: undefined,
          username: undefined,
          lid: undefined,
          pn: undefined,
        }),
      ]).contacts,
    ).toStrictEqual({})
  })

  test('LidMapping records the pair', () => {
    const result = applyActions(populated, [
      AppState.Action.LidMapping({ lid: ALICE_LID, pn: ALICE }),
    ])

    expect(result.lidToPn).toStrictEqual({ [ALICE_LID]: jid(ALICE) })
  })

  test('LidMapping that is not a LID and a number is ignored', () => {
    expect(
      applyActions(populated, [
        AppState.Action.LidMapping({ lid: ALICE, pn: BOB }),
      ]).lidToPn,
    ).toStrictEqual({})
  })

  test('PushName changes our own name', () => {
    const me: Me = { id: '5491100000000:3@s.whatsapp.net', name: 'Old' }
    const result = applyActions(withMe(populated, Option.some(me)), [
      AppState.Action.PushName({ name: 'New' }),
    ])

    expect(result.maybeMe).toStrictEqual(Option.some({ ...me, name: 'New' }))
  })

  test('PushName without an account does nothing', () => {
    expect(
      applyActions(populated, [AppState.Action.PushName({ name: 'New' })])
        .maybeMe,
    ).toStrictEqual(Option.none())
  })

  test('ignores everything else', () => {
    const result = applyActions(populated, [
      AppState.Action.Star({ key: messageKey('A'), starred: true }),
      AppState.Action.DeleteMessage({ key: messageKey('A') }),
      AppState.Action.Lock({ jid: ALICE, locked: true }),
      AppState.Action.Setting({ setting: 'locale', value: 'en' }),
      AppState.Action.Label({
        id: '1',
        name: 'Work',
        color: 1,
        deleted: false,
      }),
      AppState.Action.LabelAssociation({
        labelId: '1',
        jid: ALICE,
        messageId: undefined,
        labeled: true,
      }),
      AppState.Action.Unknown(),
    ])

    expect(result).toStrictEqual(populated)
  })

  test('no actions leave the directory as it is', () => {
    expect(applyActions(populated, [])).toBe(populated)
  })
})

describe('markRead and withMe', () => {
  test('markRead zeroes the unread count of that chat only', () => {
    const before = directoryWith({
      chats: chatsOf(
        chat(ALICE, { unreadCount: 3 }),
        chat(BOB, { unreadCount: 2 }),
      ),
    })
    const result = markRead(before, jid(ALICE))

    expect(chatAt(result, ALICE).unreadCount).toBe(0)
    expect(chatAt(result, BOB)).toBe(chatAt(before, BOB))
  })

  test('markRead of a chat the directory lacks changes nothing', () => {
    const before = directoryWith({ chats: chatsOf(chat(ALICE)) })

    expect(markRead(before, jid(BOB))).toBe(before)
  })

  test('withMe sets and clears who we are', () => {
    const me: Me = { id: '5491100000000@s.whatsapp.net' }

    expect(withMe(empty(), Option.some(me)).maybeMe).toStrictEqual(
      Option.some(me),
    )
    expect(
      withMe(withMe(empty(), Option.some(me)), Option.none()).maybeMe,
    ).toStrictEqual(Option.none())
  })
})

describe('resolveContact', () => {
  const saved = aliceContact({
    maybeLid: Option.some(jid(ALICE_LID)),
    maybeSavedName: Option.some('Ali'),
  })

  test('finds a contact by its JID', () => {
    expect(
      resolveContact(
        directoryWith({ contacts: contactsOf(saved) }),
        jid(ALICE),
      ),
    ).toStrictEqual(Option.some(saved))
  })

  test('maps a LID to its phone number first', () => {
    expect(
      resolveContact(
        directoryWith({
          contacts: contactsOf(saved),
          lidToPn: { [ALICE_LID]: jid(ALICE) },
        }),
        jid(ALICE_LID),
      ),
    ).toStrictEqual(Option.some(saved))
  })

  test('tries the LID itself when no mapping is known', () => {
    const byLid = contact(ALICE_LID, {
      maybeLid: Option.some(jid(ALICE_LID)),
      maybePushName: Option.some('Alice'),
    })

    expect(
      resolveContact(
        directoryWith({ contacts: contactsOf(byLid) }),
        jid(ALICE_LID),
      ),
    ).toStrictEqual(Option.some(byLid))
  })

  test('tries the LID itself when the mapped number has no contact', () => {
    const byLid = contact(ALICE_LID, { maybePushName: Option.some('Alice') })

    expect(
      resolveContact(
        directoryWith({
          contacts: contactsOf(byLid),
          lidToPn: { [ALICE_LID]: jid(ALICE) },
        }),
        jid(ALICE_LID),
      ),
    ).toStrictEqual(Option.some(byLid))
  })

  test('is none for a JID nobody knows', () => {
    expect(resolveContact(empty(), jid(ALICE))).toStrictEqual(Option.none())
    expect(resolveContact(empty(), jid(ALICE_LID))).toStrictEqual(Option.none())
  })
})

describe('chatName', () => {
  const named = (name: string) => Option.some(name)

  test('a group is named by its subject, else Group', () => {
    expect(chatName(empty(), groupChat({ maybeName: named('Family') }))).toBe(
      'Family',
    )
    expect(chatName(empty(), groupChat())).toBe('Group')
  })

  test('a broadcast list and a channel have their own defaults', () => {
    expect(
      chatName(empty(), chat('120363@broadcast', { kind: 'Broadcast' })),
    ).toBe('Broadcast')
    expect(
      chatName(empty(), chat('120363@newsletter', { kind: 'Newsletter' })),
    ).toBe('Channel')
    expect(
      chatName(
        empty(),
        chat('120363@newsletter', {
          kind: 'Newsletter',
          maybeName: named('News'),
        }),
      ),
    ).toBe('News')
  })

  test('a group does not take the name of a contact', () => {
    expect(
      chatName(
        directoryWith({
          contacts: contactsOf(
            contact(GROUP, { maybeSavedName: Option.some('Contact') }),
          ),
        }),
        groupChat({ maybeName: named('Family') }),
      ),
    ).toBe('Family')
  })

  test('a person is named by the display name of the contact', () => {
    const directory = directoryWith({
      contacts: contactsOf(
        aliceContact({
          maybeSavedName: Option.some('Ali'),
          maybePushName: Option.some('Alice'),
        }),
      ),
    })

    expect(
      chatName(directory, chat(ALICE, { maybeName: named('From chunk') })),
    ).toBe('Ali')
  })

  test('the contact name follows saved, push, verified, number', () => {
    const nameWith = (overrides: Partial<Contact>) =>
      chatName(
        directoryWith({ contacts: contactsOf(aliceContact(overrides)) }),
        chat(ALICE),
      )

    expect(
      nameWith({
        maybeSavedName: Option.some('Saved'),
        maybePushName: Option.some('Push'),
        maybeVerifiedName: Option.some('Verified'),
      }),
    ).toBe('Saved')
    expect(
      nameWith({
        maybePushName: Option.some('Push'),
        maybeVerifiedName: Option.some('Verified'),
      }),
    ).toBe('Push')
    expect(nameWith({ maybeVerifiedName: Option.some('Verified') })).toBe(
      'Verified',
    )
    expect(nameWith({})).toBe('+5491112345678')
  })

  test('a person without a contact is named by what the chunk called the chat', () => {
    expect(
      chatName(empty(), chat(ALICE, { maybeName: named('From chunk') })),
    ).toBe('From chunk')
  })

  test('a person with nothing else is named by the formatted number', () => {
    expect(chatName(empty(), chat(ALICE))).toBe('+5491112345678')
  })

  test('a LID person with nothing else is named by the user part', () => {
    expect(chatName(empty(), chat(ALICE_LID))).toBe('98765432109876')
  })

  test('a LID chat resolves its contact through lidToPn', () => {
    const directory = directoryWith({
      contacts: contactsOf(
        aliceContact({ maybeSavedName: Option.some('Ali') }),
      ),
      lidToPn: { [ALICE_LID]: jid(ALICE) },
    })

    expect(chatName(directory, chat(ALICE_LID))).toBe('Ali')
    expect(chatName(empty(), chat(ALICE_LID))).toBe('98765432109876')
  })

  test('a bot is named like a person', () => {
    expect(
      chatName(
        directoryWith({
          contacts: contactsOf(
            contact('1234567@bot', {
              maybeVerifiedName: Option.some('Assistant'),
            }),
          ),
        }),
        chat('1234567@bot', { kind: 'Bot' }),
      ),
    ).toBe('Assistant')
  })
})

describe('senderName', () => {
  test('is the display name of the resolved contact', () => {
    expect(
      senderName(
        directoryWith({
          contacts: contactsOf(
            aliceContact({ maybeSavedName: Option.some('Ali') }),
          ),
        }),
        jid(ALICE),
        Option.some('Alice'),
      ),
    ).toBe('Ali')
  })

  test('resolves a LID sender through lidToPn', () => {
    expect(
      senderName(
        directoryWith({
          contacts: contactsOf(
            aliceContact({ maybeSavedName: Option.some('Ali') }),
          ),
          lidToPn: { [ALICE_LID]: jid(ALICE) },
        }),
        jid(ALICE_LID),
        Option.none(),
      ),
    ).toBe('Ali')
  })

  test('falls back to the push name of the message', () => {
    expect(senderName(empty(), jid(ALICE), Option.some('Alice'))).toBe('Alice')
  })

  test('falls back to the formatted number', () => {
    expect(senderName(empty(), jid(ALICE), Option.none())).toBe(
      '+5491112345678',
    )
  })

  test('falls back to the user part for a LID without anything else', () => {
    expect(senderName(empty(), jid(ALICE_LID), Option.none())).toBe(
      '98765432109876',
    )
  })
})

describe('sortedChats', () => {
  test('orders the chats by recency: pinned first, then newest activity', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, { lastActivityAt: 100 }),
        chat(BOB, { lastActivityAt: 300 }),
        groupChat({ lastActivityAt: 10, maybePinnedAt: Option.some(5) }),
      ),
    })

    expect(Array.map(sortedChats(directory), found => found.jid)).toStrictEqual(
      [GROUP, BOB, ALICE],
    )
  })

  test('is empty for an empty directory', () => {
    expect(sortedChats(empty())).toStrictEqual([])
  })
})

describe('unreadTotal', () => {
  const NOW = 1_700_000_000

  test('adds up the unread messages of the inbox chats', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, { unreadCount: 2 }),
        chat(BOB, { unreadCount: 3 }),
        groupChat(),
      ),
    })

    expect(unreadTotal(directory, NOW)).toBe(5)
  })

  test('leaves archived and muted chats out', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, { unreadCount: 2 }),
        chat(BOB, { unreadCount: 3, isArchived: true }),
        groupChat({
          unreadCount: 7,
          mute: Mute.Muted({ maybeUntil: Option.none() }),
        }),
      ),
    })

    expect(unreadTotal(directory, NOW)).toBe(2)
  })

  test('counts a chat again once its mute has run out', () => {
    const directory = directoryWith({
      chats: chatsOf(
        chat(ALICE, {
          unreadCount: 4,
          mute: Mute.Muted({ maybeUntil: Option.some(NOW + 60) }),
        }),
      ),
    })

    expect(unreadTotal(directory, NOW)).toBe(0)
    expect(unreadTotal(directory, NOW + 61)).toBe(4)
  })

  test('is zero for an empty directory', () => {
    expect(unreadTotal(empty(), NOW)).toBe(0)
  })
})

describe('one person, one chat', () => {
  const known = directoryWith({ lidToPn: { [ALICE_LID]: jid(ALICE) } })

  const chunkWith = (
    fields: Partial<HistorySync.HistoryChunk>,
  ): HistorySync.HistoryChunk => ({
    syncType: 0,
    chats: [],
    contacts: [],
    messages: [],
    statusMessages: [],
    lidMappings: [],
    pastParticipants: [],
    ...fields,
  })

  test('a LID with a known number is filed under the number; anything else under itself', () => {
    expect(canonicalJid(known, jid(ALICE_LID))).toBe(jid(ALICE))
    expect(canonicalJid(known, jid(BOB_LID))).toBe(jid(BOB_LID))
    expect(canonicalJid(known, jid(ALICE))).toBe(jid(ALICE))
    expect(canonicalJid(empty(), jid(ALICE_LID))).toBe(jid(ALICE_LID))
  })

  test('the LIDs filed under a number are its aliases', () => {
    expect(aliasesOf(known, jid(ALICE))).toEqual([jid(ALICE_LID)])
    expect(aliasesOf(known, jid(BOB))).toEqual([])
  })

  test('finds the chat of a message under its address or the LID filed under it', () => {
    const alice = chat(ALICE)
    const number = directoryWith({
      chats: chatsOf(alice),
      lidToPn: { [ALICE_LID]: jid(ALICE) },
    })

    expect(maybeChatOf(number, jid(ALICE))).toEqual(Option.some(alice))
    expect(maybeChatOf(number, jid(ALICE_LID))).toEqual(Option.some(alice))
    expect(maybeChatOf(number, jid(BOB))).toEqual(Option.none())
  })

  test("a message's chat is the one at its address or the number its LID is filed under", () => {
    const number = directoryWith({
      chats: chatsOf(chat(ALICE)),
      lidToPn: { [ALICE_LID]: jid(ALICE) },
    })
    const lid = directoryWith({
      chats: chatsOf(chat(ALICE_LID)),
      lidToPn: { [ALICE_LID]: jid(ALICE) },
    })

    expect(hasChatOf(number, jid(ALICE))).toBe(true)
    expect(hasChatOf(number, jid(ALICE_LID))).toBe(true)
    expect(hasChatOf(number, jid(BOB))).toBe(false)
    expect(hasChatOf(number, jid(BOB_LID))).toBe(false)
    expect(hasChatOf(lid, jid(ALICE_LID))).toBe(true)
    expect(hasChatOf(lid, jid(ALICE))).toBe(false)
  })

  test('a history chat under a LID whose number the same chunk maps is filed under the number', () => {
    const next = applyHistoryChunk(
      empty(),
      chunkWith({
        chats: [{ id: ALICE_LID, unreadCount: 2, conversationTimestamp: 100 }],
        lidMappings: [{ lid: ALICE_LID, pn: ALICE }],
      }),
    )

    expect(Record.keys(next.chats)).toEqual([ALICE])
    expect(
      Option.map(Record.get(next.chats, ALICE), c => c.unreadCount),
    ).toEqual(Option.some(2))
  })

  test('a live message under a known LID lands in the number chat', () => {
    const next = applyMessages(
      directoryWith({ ...known, chats: chatsOf(chat(ALICE)) }),
      [
        message('x', 50, {
          key: messageKey('x', ALICE_LID),
          chatJid: jid(ALICE_LID),
          maybeSender: Option.some(jid(ALICE_LID)),
        }),
      ],
    )

    expect(Record.keys(next.chats)).toEqual([ALICE])
    expect(Option.getOrThrow(Record.get(next.chats, ALICE))).toMatchObject({
      unreadCount: 1,
      lastActivityAt: 50,
    })
  })

  test('a mapping that arrives later folds the LID chat into the number chat', () => {
    const before = directoryWith({
      chats: chatsOf(
        chat(ALICE, {
          unreadCount: 1,
          lastActivityAt: 10,
          maybeLastMessage: Option.some({
            key: messageKey('old'),
            timestamp: 10,
            isFromMe: false,
            maybeSender: Option.some(jid(ALICE)),
            status: 'Delivered',
            content: MessageContent.Text({ text: 'old' }),
          }),
        }),
        chat(ALICE_LID, {
          unreadCount: 2,
          isArchived: true,
          lastActivityAt: 20,
          maybeLastMessage: Option.some({
            key: messageKey('new', ALICE_LID),
            timestamp: 20,
            isFromMe: false,
            maybeSender: Option.some(jid(ALICE_LID)),
            status: 'Delivered',
            content: MessageContent.Text({ text: 'new' }),
          }),
        }),
      ),
    })

    const next = applyActions(before, [
      AppState.Action.LidMapping({ lid: ALICE_LID, pn: ALICE }),
    ])

    expect(Record.keys(next.chats)).toEqual([ALICE])
    expect(Option.getOrThrow(Record.get(next.chats, ALICE))).toMatchObject({
      jid: jid(ALICE),
      unreadCount: 3,
      isArchived: true,
      lastActivityAt: 20,
    })
    expect(
      Option.map(Record.get(next.chats, ALICE), c =>
        Option.map(c.maybeLastMessage, last => last.key.id),
      ),
    ).toEqual(Option.some(Option.some('new')))
  })

  test('a mapping for a LID chat the number does not have yet moves the chat', () => {
    const next = applyActions(
      directoryWith({ chats: chatsOf(chat(ALICE_LID, { unreadCount: 4 })) }),
      [AppState.Action.LidMapping({ lid: ALICE_LID, pn: ALICE })],
    )

    expect(Record.keys(next.chats)).toEqual([ALICE])
    expect(Option.getOrThrow(Record.get(next.chats, ALICE))).toMatchObject({
      jid: jid(ALICE),
      unreadCount: 4,
    })
  })

  test('duplicates kept before the mappings were known fold on demand', () => {
    const kept = directoryWith({
      ...known,
      chats: chatsOf(
        chat(ALICE, { unreadCount: 1 }),
        chat(ALICE_LID, { unreadCount: 1 }),
      ),
    })

    const next = foldDuplicateChats(kept)

    expect(Record.keys(next.chats)).toEqual([ALICE])
    expect(
      Option.map(Record.get(next.chats, ALICE), c => c.unreadCount),
    ).toEqual(Option.some(2))
    expect(foldDuplicateChats(next)).toBe(next)
  })

  test('folded chats are complete only when both were', () => {
    const foldedCompleteness = (pn: boolean, lid: boolean) =>
      chatAt(
        foldDuplicateChats(
          directoryWith({
            ...known,
            chats: chatsOf(
              chat(ALICE, { isHistoryComplete: pn }),
              chat(ALICE_LID, { isHistoryComplete: lid }),
            ),
          }),
        ),
        ALICE,
      ).isHistoryComplete

    expect(foldedCompleteness(true, true)).toBe(true)
    expect(foldedCompleteness(true, false)).toBe(false)
    expect(foldedCompleteness(false, true)).toBe(false)
  })

  test('marking a chat read through its LID reads the number chat', () => {
    const next = markRead(
      directoryWith({
        ...known,
        chats: chatsOf(chat(ALICE, { unreadCount: 3 })),
      }),
      jid(ALICE_LID),
    )

    expect(
      Option.map(Record.get(next.chats, ALICE), c => c.unreadCount),
    ).toEqual(Option.some(0))
  })
})
