import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { type Chat, Mute } from './chat'
import {
  CHAT_FILTERS,
  type ChatFilter,
  label,
  matches,
  matchesQuery,
} from './chatFilter'
import { decode } from './chatJid'

const PERSON = Option.getOrThrow(decode('5491112345678@s.whatsapp.net'))
const GROUP = Option.getOrThrow(decode('120363025246125486@g.us'))

const personChat = (overrides: Partial<Chat> = {}): Chat => ({
  jid: PERSON,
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
  personChat({ jid: GROUP, kind: 'Group', ...overrides })

const keptBy = (filter: ChatFilter, chats: Array<Chat>): Array<Chat> =>
  chats.filter(chat => matches(filter, chat))

describe('CHAT_FILTERS', () => {
  test('lists the chips in the order the list shows them', () => {
    expect(CHAT_FILTERS).toStrictEqual(['All', 'Unread', 'Groups', 'Archived'])
  })

  test('labels every filter with its name', () => {
    expect(CHAT_FILTERS.map(label)).toStrictEqual([
      'All',
      'Unread',
      'Groups',
      'Archived',
    ])
  })
})

describe('matches', () => {
  test('All keeps the inbox and hides archived chats', () => {
    expect(matches('All', personChat())).toBe(true)
    expect(matches('All', groupChat({ unreadCount: 3 }))).toBe(true)
    expect(matches('All', personChat({ isArchived: true }))).toBe(false)
  })

  test('Unread keeps inbox chats with unread messages', () => {
    expect(matches('Unread', personChat({ unreadCount: 1 }))).toBe(true)
    expect(matches('Unread', groupChat({ unreadCount: 5 }))).toBe(true)
    expect(matches('Unread', personChat())).toBe(false)
  })

  test('Unread hides an archived chat even with unread messages', () => {
    expect(
      matches('Unread', personChat({ unreadCount: 2, isArchived: true })),
    ).toBe(false)
  })

  test('Groups keeps inbox groups only', () => {
    expect(matches('Groups', groupChat())).toBe(true)
    expect(matches('Groups', personChat())).toBe(false)
    expect(matches('Groups', groupChat({ isArchived: true }))).toBe(false)
  })

  test('Archived keeps archived chats of any kind and nothing else', () => {
    expect(matches('Archived', personChat({ isArchived: true }))).toBe(true)
    expect(matches('Archived', groupChat({ isArchived: true }))).toBe(true)
    expect(matches('Archived', personChat())).toBe(false)
  })

  test('every chat is in exactly one of All and Archived', () => {
    const chats = [
      personChat(),
      personChat({ isArchived: true }),
      groupChat({ unreadCount: 1 }),
      groupChat({ isArchived: true, unreadCount: 1 }),
    ]

    chats.forEach(chat => {
      expect(matches('All', chat)).toBe(!matches('Archived', chat))
    })
    expect(keptBy('All', chats)).toHaveLength(2)
    expect(keptBy('Archived', chats)).toHaveLength(2)
  })
})

describe('matchesQuery', () => {
  const none = Option.none<string>()

  test('an empty query matches everything', () => {
    expect(matchesQuery('', 'Alice', none)).toBe(true)
    expect(matchesQuery('', '', none)).toBe(true)
  })

  test('a blank query matches everything', () => {
    expect(matchesQuery('   ', 'Alice', none)).toBe(true)
  })

  test('matches a substring of the name', () => {
    expect(matchesQuery('lic', 'Alice', none)).toBe(true)
    expect(matchesQuery('bob', 'Alice', none)).toBe(false)
  })

  test('ignores case on both sides', () => {
    expect(matchesQuery('ALICE', 'alice smith', none)).toBe(true)
    expect(matchesQuery('alice', 'ALICE SMITH', none)).toBe(true)
  })

  test('trims the query', () => {
    expect(matchesQuery('  alice  ', 'Alice', none)).toBe(true)
    expect(matchesQuery('\talice\n', 'Alice', none)).toBe(true)
  })

  test('keeps spaces inside the query', () => {
    expect(matchesQuery('alice smith', 'Alice Smith', none)).toBe(true)
    expect(matchesQuery('alice smith', 'Alice Jones Smith', none)).toBe(false)
  })

  test('also matches the preview', () => {
    expect(
      matchesQuery('lunch', 'Alice', Option.some('See you at LUNCH')),
    ).toBe(true)
    expect(
      matchesQuery('dinner', 'Alice', Option.some('See you at lunch')),
    ).toBe(false)
  })

  test('matches the name when there is no preview', () => {
    expect(matchesQuery('ali', 'Alice', none)).toBe(true)
    expect(matchesQuery('lunch', 'Alice', none)).toBe(false)
  })
})
