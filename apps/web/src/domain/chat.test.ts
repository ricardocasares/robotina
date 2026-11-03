import { Array, Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { AppState, Proto } from '@robotina/whatsapp'
import type { HistorySync, MessageKey } from '@robotina/whatsapp'

import {
  type Chat,
  Mute,
  applyAction,
  applyMessage,
  applyStatus,
  byRecency,
  fresh,
  fromFirstMessage,
  fromHistory,
  isMuted,
  isPinned,
  markRead,
} from './chat'
import { type ChatJid, decode } from './chatJid'
import { type ChatMessage, MessageContent } from './chatMessage'

const jid = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const PERSON = '5491112345678@s.whatsapp.net'
const GROUP = '120363025246125486@g.us'

const messageKey = (
  id: string,
  fromMe = false,
  remoteJid: string = PERSON,
): MessageKey => ({ remoteJid, fromMe, id })

const message = (
  id: string,
  timestamp: number,
  overrides: Partial<ChatMessage> = {},
): ChatMessage => ({
  key: messageKey(id),
  chatJid: jid(PERSON),
  timestamp,
  isFromMe: false,
  maybeSender: Option.some(jid(PERSON)),
  maybePushName: Option.none(),
  status: 'Delivered',
  content: MessageContent.Text({ text: `message ${id}` }),
  ...overrides,
})

const chat = (overrides: Partial<Chat> = {}): Chat => ({
  jid: jid(PERSON),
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

const withPreview = (id: string, timestamp: number, overrides = {}): Chat =>
  chat({
    lastActivityAt: timestamp,
    maybeLastMessage: Option.some({
      key: messageKey(id),
      timestamp,
      isFromMe: false,
      maybeSender: Option.some(jid(PERSON)),
      status: 'Delivered',
      content: MessageContent.Text({ text: `message ${id}` }),
    }),
    ...overrides,
  })

const previewIdOf = (subject: Chat): Option.Option<string> =>
  Option.map(subject.maybeLastMessage, preview => preview.key.id)

const reaction = (id: string, timestamp: number): ChatMessage =>
  message(id, timestamp, {
    content: MessageContent.Reaction({
      emoji: '👍',
      targetKey: messageKey('target'),
    }),
  })

const deleted = (id: string, timestamp: number): ChatMessage =>
  message(id, timestamp, { content: MessageContent.Deleted() })

const chatOf = (result: Option.Option<Chat>): Chat => Option.getOrThrow(result)

describe('Mute', () => {
  const NOW = 1_700_000_000

  test('NotMuted is never muted', () => {
    expect(isMuted(Mute.NotMuted(), NOW)).toBe(false)
  })

  test('Muted without an end is muted forever', () => {
    expect(isMuted(Mute.Muted({ maybeUntil: Option.none() }), NOW)).toBe(true)
  })

  test('Muted until a future time is muted, and not once that time passed', () => {
    const mute = Mute.Muted({ maybeUntil: Option.some(NOW + 60) })

    expect(isMuted(mute, NOW)).toBe(true)
    expect(isMuted(mute, NOW + 60)).toBe(false)
    expect(isMuted(mute, NOW + 61)).toBe(false)
  })
})

describe('isPinned and markRead', () => {
  test('a chat is pinned when it has a pin time', () => {
    expect(isPinned(chat())).toBe(false)
    expect(isPinned(chat({ maybePinnedAt: Option.some(10) }))).toBe(true)
  })

  test('markRead zeroes the unread count and keeps the rest', () => {
    const unread = chat({ unreadCount: 4, isArchived: true })

    expect(markRead(unread)).toStrictEqual({ ...unread, unreadCount: 0 })
  })
})

describe('fromHistory', () => {
  const historyChat = (
    fields: Partial<HistorySync.HistoryChat> & { readonly id: string },
  ): HistorySync.HistoryChat => fields

  test('is none when the id is not a ChatJid', () => {
    expect(fromHistory(historyChat({ id: 'nobody' }))).toStrictEqual(
      Option.none(),
    )
  })

  test('is none for the status broadcast', () => {
    expect(fromHistory(historyChat({ id: 'status@broadcast' }))).toStrictEqual(
      Option.none(),
    )
  })

  test('a chat with nothing but its id is a quiet inbox chat', () => {
    expect(fromHistory(historyChat({ id: PERSON }))).toStrictEqual(
      Option.some(chat()),
    )
  })

  test('is complete when the phone holds nothing older of it', () => {
    const completeness = (endOfHistoryTransferType?: number) =>
      Option.map(
        fromHistory(
          historyChat({
            id: PERSON,
            ...(endOfHistoryTransferType === undefined
              ? {}
              : { endOfHistoryTransferType }),
          }),
        ),
        found => found.isHistoryComplete,
      )
    const { EndOfHistoryTransferType } = Proto

    expect(
      completeness(
        EndOfHistoryTransferType.COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY,
      ),
    ).toStrictEqual(Option.some(true))
    expect(
      completeness(
        EndOfHistoryTransferType.COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY,
      ),
    ).toStrictEqual(Option.some(false))
    expect(
      completeness(
        EndOfHistoryTransferType.COMPLETE_ON_DEMAND_SYNC_BUT_MORE_MSG_REMAIN_ON_PRIMARY,
      ),
    ).toStrictEqual(Option.some(false))
    expect(completeness()).toStrictEqual(Option.some(false))
  })

  test('takes the kind from the server of the JID', () => {
    const kindOf = (id: string) =>
      Option.map(fromHistory(historyChat({ id })), found => found.kind)

    expect(kindOf(PERSON)).toStrictEqual(Option.some('Person'))
    expect(kindOf(GROUP)).toStrictEqual(Option.some('Group'))
    expect(kindOf('123456@newsletter')).toStrictEqual(Option.some('Newsletter'))
    expect(kindOf('123456@broadcast')).toStrictEqual(Option.some('Broadcast'))
    expect(kindOf('123456@bot')).toStrictEqual(Option.some('Bot'))
  })

  test('the name is the display name, else the name, else the username', () => {
    const nameOf = (fields: Partial<HistorySync.HistoryChat>) =>
      Option.flatMap(
        fromHistory(historyChat({ id: GROUP, ...fields })),
        found => found.maybeName,
      )

    expect(
      nameOf({ displayName: 'Display', name: 'Name', username: 'user' }),
    ).toStrictEqual(Option.some('Display'))
    expect(nameOf({ name: 'Name', username: 'user' })).toStrictEqual(
      Option.some('Name'),
    )
    expect(nameOf({ username: 'user' })).toStrictEqual(Option.some('user'))
    expect(nameOf({})).toStrictEqual(Option.none())
  })

  test('an empty name does not hide the next one', () => {
    expect(
      Option.flatMap(
        fromHistory(historyChat({ id: GROUP, displayName: '', name: 'Name' })),
        found => found.maybeName,
      ),
    ).toStrictEqual(Option.some('Name'))
  })

  test('copies the unread count and never lets it go negative', () => {
    const unreadOf = (unreadCount: number | undefined) =>
      Option.map(
        fromHistory(
          historyChat({
            id: PERSON,
            ...(unreadCount === undefined ? {} : { unreadCount }),
          }),
        ),
        found => found.unreadCount,
      )

    expect(unreadOf(7)).toStrictEqual(Option.some(7))
    expect(unreadOf(undefined)).toStrictEqual(Option.some(0))
    expect(unreadOf(-1)).toStrictEqual(Option.some(0))
  })

  test('a chat marked as unread shows at least one unread message', () => {
    const unreadOf = (fields: Partial<HistorySync.HistoryChat>) =>
      Option.map(
        fromHistory(historyChat({ id: PERSON, ...fields })),
        found => found.unreadCount,
      )

    expect(unreadOf({ markedAsUnread: true })).toStrictEqual(Option.some(1))
    expect(unreadOf({ markedAsUnread: true, unreadCount: 4 })).toStrictEqual(
      Option.some(4),
    )
    expect(unreadOf({ markedAsUnread: false })).toStrictEqual(Option.some(0))
  })

  test('archived and read-only default to false', () => {
    expect(
      fromHistory(historyChat({ id: PERSON, archived: true, readOnly: true })),
    ).toStrictEqual(Option.some(chat({ isArchived: true, isReadOnly: true })))
    expect(
      fromHistory(
        historyChat({ id: PERSON, archived: false, readOnly: false }),
      ),
    ).toStrictEqual(Option.some(chat()))
  })

  test('pinned is the pin time when present and positive', () => {
    const pinnedAtOf = (pinned: number | undefined) =>
      Option.flatMap(
        fromHistory(
          historyChat({
            id: PERSON,
            ...(pinned === undefined ? {} : { pinned }),
          }),
        ),
        found => found.maybePinnedAt,
      )

    expect(pinnedAtOf(1_700_000_123)).toStrictEqual(Option.some(1_700_000_123))
    expect(pinnedAtOf(0)).toStrictEqual(Option.none())
    expect(pinnedAtOf(undefined)).toStrictEqual(Option.none())
  })

  test('the mute end time maps to NotMuted, Muted forever and Muted until', () => {
    const muteOf = (muteEndTime: number | undefined) =>
      Option.map(
        fromHistory(
          historyChat({
            id: PERSON,
            ...(muteEndTime === undefined ? {} : { muteEndTime }),
          }),
        ),
        found => found.mute,
      )

    expect(muteOf(undefined)).toStrictEqual(Option.some(Mute.NotMuted()))
    expect(muteOf(0)).toStrictEqual(Option.some(Mute.NotMuted()))
    expect(muteOf(-1)).toStrictEqual(
      Option.some(Mute.Muted({ maybeUntil: Option.none() })),
    )
    expect(muteOf(1_700_000_500)).toStrictEqual(
      Option.some(Mute.Muted({ maybeUntil: Option.some(1_700_000_500) })),
    )
  })

  test('the last activity is the conversation timestamp, else the last message timestamp, else 0', () => {
    const activityOf = (fields: Partial<HistorySync.HistoryChat>) =>
      Option.map(
        fromHistory(historyChat({ id: PERSON, ...fields })),
        found => found.lastActivityAt,
      )

    expect(
      activityOf({ conversationTimestamp: 200, lastMessageTimestamp: 100 }),
    ).toStrictEqual(Option.some(200))
    expect(activityOf({ lastMessageTimestamp: 100 })).toStrictEqual(
      Option.some(100),
    )
    expect(activityOf({})).toStrictEqual(Option.some(0))
  })

  test('has no preview, since messages come through applyMessage', () => {
    expect(
      Option.map(
        fromHistory(historyChat({ id: PERSON, lastMessageTimestamp: 100 })),
        found => found.maybeLastMessage,
      ),
    ).toStrictEqual(Option.some(Option.none()))
  })
})

describe('fresh', () => {
  test('a chat first seen through a message previews that message', () => {
    const first = message('A', 100, { isFromMe: true, status: 'Sent' })

    expect(fresh(jid(PERSON), first)).toStrictEqual(
      chat({
        lastActivityAt: 100,
        maybeLastMessage: Option.some({
          key: first.key,
          timestamp: 100,
          isFromMe: true,
          maybeSender: first.maybeSender,
          status: 'Sent',
          content: first.content,
        }),
      }),
    )
  })

  test('takes the kind from the JID, not always Person', () => {
    expect(fresh(jid(GROUP), message('A', 100)).kind).toBe('Group')
    expect(fresh(jid('123456@newsletter'), message('A', 100)).kind).toBe(
      'Newsletter',
    )
  })

  test('starts with no unread messages', () => {
    expect(fresh(jid(PERSON), message('A', 100)).unreadCount).toBe(0)
  })

  test('a reaction gives the chat its time but no preview', () => {
    expect(fresh(jid(PERSON), reaction('R', 100))).toStrictEqual(
      chat({ lastActivityAt: 100 }),
    )
  })
})

describe('fromFirstMessage', () => {
  test('counts the first message as unread when asked', () => {
    expect(
      fromFirstMessage(jid(PERSON), message('A', 100), true).unreadCount,
    ).toBe(1)
    expect(
      fromFirstMessage(jid(PERSON), message('A', 100), false).unreadCount,
    ).toBe(0)
  })

  test('does not count a reaction as unread', () => {
    expect(
      fromFirstMessage(jid(PERSON), reaction('R', 100), true).unreadCount,
    ).toBe(0)
  })
})

describe('applyMessage', () => {
  test('a newer message replaces the preview and bumps the activity', () => {
    const incoming = message('B', 200, {
      isFromMe: true,
      maybeSender: Option.none(),
      status: 'Sent',
    })
    const result = applyMessage(withPreview('A', 100), incoming, false)

    expect(result.maybeLastMessage).toStrictEqual(
      Option.some({
        key: incoming.key,
        timestamp: 200,
        isFromMe: true,
        maybeSender: Option.none(),
        status: 'Sent',
        content: incoming.content,
      }),
    )
    expect(result.lastActivityAt).toBe(200)
  })

  test('the preview keeps no thumbnail, since the list never shows one', () => {
    const incoming = message('B', 200, {
      content: MessageContent.Image({
        maybeCaption: Option.none(),
        maybeSize: Option.none(),
        maybeThumbnail: Option.some('data:image/jpeg;base64,/9j/4A=='),
      }),
    })

    expect(
      Option.map(
        applyMessage(withPreview('A', 100), incoming, false).maybeLastMessage,
        preview => preview.content,
      ),
    ).toStrictEqual(
      Option.some(
        MessageContent.Image({
          maybeCaption: Option.none(),
          maybeSize: Option.none(),
          maybeThumbnail: Option.none(),
        }),
      ),
    )
  })

  test('an older message changes nothing, not even the unread count', () => {
    const current = withPreview('B', 200, { unreadCount: 2 })

    expect(applyMessage(current, message('A', 100), true)).toBe(current)
  })

  test('a duplicate of the preview changes nothing', () => {
    const current = withPreview('A', 100, { unreadCount: 1 })

    expect(applyMessage(current, message('A', 100), true)).toBe(current)
  })

  test('a different message from the same second is newer', () => {
    const result = applyMessage(
      withPreview('A', 100, { unreadCount: 1 }),
      message('B', 100),
      true,
    )

    expect(previewIdOf(result)).toStrictEqual(Option.some('B'))
    expect(result.unreadCount).toBe(2)
  })

  test('counts a newer message as unread only when asked', () => {
    const current = withPreview('A', 100, { unreadCount: 2 })

    expect(applyMessage(current, message('B', 200), true).unreadCount).toBe(3)
    expect(applyMessage(current, message('B', 200), false).unreadCount).toBe(2)
  })

  test('a message with no preview to compare with becomes the preview', () => {
    const result = applyMessage(chat(), message('A', 100), true)

    expect(previewIdOf(result)).toStrictEqual(Option.some('A'))
    expect(result.lastActivityAt).toBe(100)
    expect(result.unreadCount).toBe(1)
  })

  test('the activity never goes back: it is the later of the two', () => {
    const result = applyMessage(
      chat({ lastActivityAt: 500 }),
      message('A', 100),
      false,
    )

    expect(previewIdOf(result)).toStrictEqual(Option.some('A'))
    expect(result.lastActivityAt).toBe(500)
  })

  test('a reaction never becomes the preview and never counts as unread', () => {
    const current = withPreview('A', 100, { unreadCount: 1 })

    expect(applyMessage(current, reaction('R', 200), true)).toBe(current)
  })

  test('a reaction does not move the activity or create a preview either', () => {
    const current = chat({ lastActivityAt: 50 })

    expect(applyMessage(current, reaction('R', 200), true)).toBe(current)
  })

  test('a revocation of the preview replaces it without counting again', () => {
    const current = withPreview('A', 100, { unreadCount: 1 })
    const result = applyMessage(current, deleted('A', 100), true)

    expect(result.maybeLastMessage).toStrictEqual(
      Option.some({
        key: messageKey('A'),
        timestamp: 100,
        isFromMe: false,
        maybeSender: Option.some(jid(PERSON)),
        status: 'Delivered',
        content: MessageContent.Deleted(),
      }),
    )
    expect(result.unreadCount).toBe(1)
  })

  test('a newer deleted message replaces the preview', () => {
    const result = applyMessage(withPreview('A', 100), deleted('B', 200), true)

    expect(previewIdOf(result)).toStrictEqual(Option.some('B'))
    expect(result.unreadCount).toBe(1)
  })

  test('an older deleted message of another key changes nothing', () => {
    const current = withPreview('B', 200)

    expect(applyMessage(current, deleted('A', 100), true)).toBe(current)
  })

  test('keeps every other field of the chat', () => {
    const current = withPreview('A', 100, {
      isArchived: true,
      maybePinnedAt: Option.some(7),
      mute: Mute.Muted({ maybeUntil: Option.none() }),
    })
    const result = applyMessage(current, message('B', 200), false)

    expect(result).toStrictEqual({
      ...current,
      maybeLastMessage: result.maybeLastMessage,
      lastActivityAt: 200,
    })
  })
})

describe('applyStatus', () => {
  test('sets the status of the preview when the key matches', () => {
    const result = applyStatus(withPreview('A', 100), messageKey('A'), 'Read')

    expect(
      Option.map(result.maybeLastMessage, preview => preview.status),
    ).toStrictEqual(Option.some('Read'))
  })

  test('changes nothing when the key is another message', () => {
    const current = withPreview('A', 100)

    expect(applyStatus(current, messageKey('B'), 'Read')).toBe(current)
  })

  test('changes nothing when the key names the same id from the other side', () => {
    const current = withPreview('A', 100)

    expect(applyStatus(current, messageKey('A', true), 'Read')).toBe(current)
  })

  test('changes nothing when the chat has no preview', () => {
    const current = chat()

    expect(applyStatus(current, messageKey('A'), 'Read')).toBe(current)
  })

  test('changes nothing when the status is the same', () => {
    const current = withPreview('A', 100)

    expect(applyStatus(current, messageKey('A'), 'Delivered')).toBe(current)
  })
})

describe('applyAction', () => {
  test('Archive sets and clears the archived flag', () => {
    expect(
      chatOf(
        applyAction(
          chat(),
          AppState.Action.Archive({ jid: PERSON, archived: true }),
        ),
      ).isArchived,
    ).toBe(true)
    expect(
      chatOf(
        applyAction(
          chat({ isArchived: true }),
          AppState.Action.Archive({ jid: PERSON, archived: false }),
        ),
      ).isArchived,
    ).toBe(false)
  })

  test('Pin uses the last activity as the pin time', () => {
    expect(
      chatOf(
        applyAction(
          chat({ lastActivityAt: 123 }),
          AppState.Action.Pin({ jid: PERSON, pinned: true }),
        ),
      ).maybePinnedAt,
    ).toStrictEqual(Option.some(123))
  })

  test('Pin keeps the time of a chat that is already pinned', () => {
    expect(
      chatOf(
        applyAction(
          chat({ lastActivityAt: 123, maybePinnedAt: Option.some(50) }),
          AppState.Action.Pin({ jid: PERSON, pinned: true }),
        ),
      ).maybePinnedAt,
    ).toStrictEqual(Option.some(50))
  })

  test('Unpin clears the pin time', () => {
    expect(
      chatOf(
        applyAction(
          chat({ maybePinnedAt: Option.some(50) }),
          AppState.Action.Pin({ jid: PERSON, pinned: false }),
        ),
      ).maybePinnedAt,
    ).toStrictEqual(Option.none())
  })

  test('Mute converts the end from milliseconds to seconds', () => {
    expect(
      chatOf(
        applyAction(
          chat(),
          AppState.Action.Mute({
            jid: PERSON,
            muted: true,
            until: Option.some(1_700_000_500_999),
          }),
        ),
      ).mute,
    ).toStrictEqual(Mute.Muted({ maybeUntil: Option.some(1_700_000_500) }))
  })

  test('Mute without an end is muted forever', () => {
    expect(
      chatOf(
        applyAction(
          chat(),
          AppState.Action.Mute({
            jid: PERSON,
            muted: true,
            until: Option.none(),
          }),
        ),
      ).mute,
    ).toStrictEqual(Mute.Muted({ maybeUntil: Option.none() }))
  })

  test('Mute with a negative end (forever on the wire) is muted forever', () => {
    expect(
      chatOf(
        applyAction(
          chat(),
          AppState.Action.Mute({
            jid: PERSON,
            muted: true,
            until: Option.some(-1000),
          }),
        ),
      ).mute,
    ).toStrictEqual(Mute.Muted({ maybeUntil: Option.none() }))
  })

  test('Unmute is NotMuted whatever the end says', () => {
    expect(
      chatOf(
        applyAction(
          chat({ mute: Mute.Muted({ maybeUntil: Option.none() }) }),
          AppState.Action.Mute({
            jid: PERSON,
            muted: false,
            until: Option.some(1_700_000_500_000),
          }),
        ),
      ).mute,
    ).toStrictEqual(Mute.NotMuted())
  })

  test('MarkRead read zeroes the unread count', () => {
    expect(
      chatOf(
        applyAction(
          chat({ unreadCount: 6 }),
          AppState.Action.MarkRead({ jid: PERSON, read: true }),
        ),
      ).unreadCount,
    ).toBe(0)
  })

  test('MarkRead unread shows one unread message at least', () => {
    const markUnread = (unreadCount: number) =>
      chatOf(
        applyAction(
          chat({ unreadCount }),
          AppState.Action.MarkRead({ jid: PERSON, read: false }),
        ),
      ).unreadCount

    expect(markUnread(0)).toBe(1)
    expect(markUnread(5)).toBe(5)
  })

  test('ClearChat drops the preview and keeps the rest', () => {
    const current = withPreview('A', 100, { unreadCount: 2 })

    expect(
      chatOf(applyAction(current, AppState.Action.ClearChat({ jid: PERSON }))),
    ).toStrictEqual({ ...current, maybeLastMessage: Option.none() })
  })

  test('DeleteChat removes the chat', () => {
    expect(
      applyAction(chat(), AppState.Action.DeleteChat({ jid: PERSON })),
    ).toStrictEqual(Option.none())
  })

  test('actions about other things leave the chat as it is', () => {
    const current = withPreview('A', 100, { unreadCount: 2 })
    const unrelated: ReadonlyArray<AppState.Action> = [
      AppState.Action.Star({ key: messageKey('A'), starred: true }),
      AppState.Action.DeleteMessage({ key: messageKey('A') }),
      AppState.Action.Lock({ jid: PERSON, locked: true }),
      AppState.Action.Contact({
        jid: PERSON,
        name: 'Alice',
        firstName: undefined,
        username: undefined,
        lid: undefined,
        pn: undefined,
      }),
      AppState.Action.PushName({ name: 'Me' }),
      AppState.Action.LidMapping({ lid: '123@lid', pn: PERSON }),
      AppState.Action.Setting({ setting: 'locale', value: 'en' }),
      AppState.Action.Label({
        id: '1',
        name: 'Work',
        color: 1,
        deleted: false,
      }),
      AppState.Action.LabelAssociation({
        labelId: '1',
        jid: PERSON,
        messageId: undefined,
        labeled: true,
      }),
      AppState.Action.Unknown(),
    ]

    unrelated.forEach(action => {
      expect(applyAction(current, action)).toStrictEqual(Option.some(current))
    })
  })
})

describe('byRecency', () => {
  const at = (user: string, lastActivityAt: number, overrides = {}): Chat =>
    chat({
      jid: jid(`${user}@s.whatsapp.net`),
      lastActivityAt,
      ...overrides,
    })

  const order = (chats: ReadonlyArray<Chat>): Array<string> =>
    Array.map(Array.sort(chats, byRecency), found => found.jid)

  test('sorts by the last activity, newest first', () => {
    expect(
      order([at('11111', 10), at('22222', 30), at('33333', 20)]),
    ).toStrictEqual([
      '22222@s.whatsapp.net',
      '33333@s.whatsapp.net',
      '11111@s.whatsapp.net',
    ])
  })

  test('breaks a tie by JID', () => {
    expect(order([at('22222', 10), at('11111', 10)])).toStrictEqual([
      '11111@s.whatsapp.net',
      '22222@s.whatsapp.net',
    ])
  })

  test('pinned chats come first, the newest pin on top', () => {
    expect(
      order([
        at('11111', 500),
        at('22222', 10, { maybePinnedAt: Option.some(100) }),
        at('33333', 20, { maybePinnedAt: Option.some(200) }),
        at('44444', 400),
      ]),
    ).toStrictEqual([
      '33333@s.whatsapp.net',
      '22222@s.whatsapp.net',
      '11111@s.whatsapp.net',
      '44444@s.whatsapp.net',
    ])
  })

  test('a chat pinned with the time 0 still comes before the unpinned ones', () => {
    expect(
      order([
        at('11111', 500),
        at('22222', 10, { maybePinnedAt: Option.some(0) }),
      ]),
    ).toStrictEqual(['22222@s.whatsapp.net', '11111@s.whatsapp.net'])
  })

  test('pinning moves a chat to the top and unpinning puts it back', () => {
    const quiet = at('11111', 10)
    const busy = at('22222', 500)
    const pinned = chatOf(
      applyAction(quiet, AppState.Action.Pin({ jid: quiet.jid, pinned: true })),
    )
    const unpinned = chatOf(
      applyAction(
        pinned,
        AppState.Action.Pin({ jid: pinned.jid, pinned: false }),
      ),
    )

    expect(order([pinned, busy])).toStrictEqual([
      '11111@s.whatsapp.net',
      '22222@s.whatsapp.net',
    ])
    expect(order([unpinned, busy])).toStrictEqual([
      '22222@s.whatsapp.net',
      '11111@s.whatsapp.net',
    ])
  })

  test('a new message moves a chat up the list', () => {
    const older = at('11111', 10)
    const newer = at('22222', 20)
    const bumped = applyMessage(
      older,
      message('A', 30, { chatJid: older.jid }),
      true,
    )

    expect(order([older, newer])).toStrictEqual([
      '22222@s.whatsapp.net',
      '11111@s.whatsapp.net',
    ])
    expect(order([bumped, newer])).toStrictEqual([
      '11111@s.whatsapp.net',
      '22222@s.whatsapp.net',
    ])
  })
})
