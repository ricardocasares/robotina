import { Array, Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { decode } from './chatJid'
import type { ChatJid } from './chatJid'
import { type ChatMessage, MessageContent } from './chatMessage'
import { dayKey } from './messageTime'
import * as Thread from './thread'
import { OlderMessages, PAGE_SIZE, ThreadRow } from './thread'

const CHAT = Option.getOrThrow(decode('5491112345678@s.whatsapp.net'))
const OTHER_CHAT = Option.getOrThrow(decode('5491198765432@s.whatsapp.net'))

const BASE_SECONDS = Date.UTC(2024, 0, 15, 12, 7, 0) / 1000

const SECONDS_PER_DAY = 86_400

const text = (value: string): MessageContent =>
  MessageContent.Text({ text: value })

const messageIn = (
  chatJid: ChatJid,
  id: string,
  offsetSeconds: number,
  overrides: Partial<ChatMessage> = {},
): ChatMessage => ({
  key: { remoteJid: chatJid, fromMe: false, id },
  chatJid,
  timestamp: BASE_SECONDS + offsetSeconds,
  isFromMe: false,
  maybeSender: Option.some(chatJid),
  maybePushName: Option.none(),
  status: 'Delivered',
  content: text(id),
  ...overrides,
})

const message = (
  id: string,
  offsetSeconds: number,
  overrides: Partial<ChatMessage> = {},
): ChatMessage => messageIn(CHAT, id, offsetSeconds, overrides)

const mine = (id: string, offsetSeconds: number): ChatMessage =>
  message(id, offsetSeconds, {
    key: { remoteJid: CHAT, fromMe: true, id },
    isFromMe: true,
    maybeSender: Option.none(),
    status: 'Sent',
  })

const withMessages = (
  messages: ReadonlyArray<ChatMessage>,
  older: OlderMessages = OlderMessages.Unknown(),
): Thread.Thread => ({
  chatJid: CHAT,
  aliases: [],
  messages,
  older,
  isHistoryComplete: false,
})

const ids = (thread: Thread.Thread): ReadonlyArray<string> =>
  Array.map(thread.messages, ({ key }) => key.id)

const fullPage = (idPrefix: string, newestOffsetSeconds: number) =>
  Array.makeBy(PAGE_SIZE, index =>
    message(`${idPrefix}${index}`, newestOffsetSeconds - index),
  )

describe('init', () => {
  test('starts with no messages and nothing known about older ones', () => {
    expect(Thread.init(CHAT)).toEqual({
      chatJid: CHAT,
      aliases: [],
      messages: [],
      older: OlderMessages.Unknown(),
      isHistoryComplete: false,
    })
  })
})

describe('maybeOldest', () => {
  test('is none for an empty thread and the first message otherwise', () => {
    expect(Thread.maybeOldest(Thread.init(CHAT))).toEqual(Option.none())
    expect(
      Option.map(
        Thread.maybeOldest(withMessages([message('a', 0), message('b', 10)])),
        ({ key }) => key.id,
      ),
    ).toEqual(Option.some('a'))
  })
})

describe('maybeHistoryAnchor', () => {
  const protocol = (id: string, offsetSeconds: number): ChatMessage =>
    message(id, offsetSeconds, {
      content: MessageContent.Unsupported({ kind: 'protocolMessage' }),
    })

  const reaction = message('r', 5, {
    content: MessageContent.Reaction({
      emoji: '👍',
      targetKey: message('b', 10).key,
    }),
  })

  test('is the oldest bubble, passing over protocol traffic and reactions', () => {
    expect(
      Option.map(
        Thread.maybeHistoryAnchor(
          withMessages([protocol('p', 0), reaction, message('b', 10)]),
        ),
        ({ key }) => key.id,
      ),
    ).toEqual(Option.some('b'))
  })

  test('is none when no message is a bubble', () => {
    expect(
      Thread.maybeHistoryAnchor(
        withMessages([protocol('p', 0), protocol('q', 10)]),
      ),
    ).toEqual(Option.none())
  })
})

describe('canLoadOlder', () => {
  test.each([
    ['Unknown', OlderMessages.Unknown(), true],
    ['Available', OlderMessages.Available(), true],
    ['Loading', OlderMessages.Loading(), false],
    ['StoreDry', OlderMessages.StoreDry(), false],
    ['AskingPhone', OlderMessages.AskingPhone({ before: 5 }), false],
    ['Exhausted', OlderMessages.Exhausted(), false],
    ['Failed', OlderMessages.Failed({ reason: 'Nope' }), false],
  ])('%s: %s', (_, older, expected) => {
    expect(Thread.canLoadOlder(withMessages([], older))).toBe(expected)
  })
})

describe('the older-messages transitions', () => {
  test('startLoading moves Unknown and Available to Loading', () => {
    expect(Thread.startLoading(withMessages([])).older).toEqual(
      OlderMessages.Loading(),
    )
    expect(
      Thread.startLoading(withMessages([], OlderMessages.Available())).older,
    ).toEqual(OlderMessages.Loading())
  })

  test('startLoading leaves every other state alone', () => {
    const states = [
      OlderMessages.Loading(),
      OlderMessages.StoreDry(),
      OlderMessages.AskingPhone({ before: 7 }),
      OlderMessages.Exhausted(),
      OlderMessages.Failed({ reason: 'Nope' }),
    ]

    Array.forEach(states, older => {
      expect(Thread.startLoading(withMessages([], older)).older).toEqual(older)
    })
  })

  test('askPhone, fail and exhaust set their state and keep the messages', () => {
    const thread = withMessages([message('a', 0)], OlderMessages.StoreDry())

    expect(Thread.askPhone(thread, 42)).toEqual({
      ...thread,
      older: OlderMessages.AskingPhone({ before: 42 }),
    })
    expect(Thread.fail(thread, 'Not connected')).toEqual({
      ...thread,
      older: OlderMessages.Failed({ reason: 'Not connected' }),
    })
    expect(Thread.exhaust(thread)).toEqual({
      ...thread,
      older: OlderMessages.Exhausted(),
    })
  })

  test('completeHistory remembers the phone sent its last and leaves the rest', () => {
    const thread = withMessages([message('a', 0)], OlderMessages.Available())

    expect(Thread.completeHistory(thread)).toEqual({
      ...thread,
      isHistoryComplete: true,
    })
  })
})

describe('prependPage', () => {
  test('puts a page that the store listed newest first in front, oldest first', () => {
    const thread = withMessages(
      [message('d', 30), message('e', 40)],
      OlderMessages.Loading(),
    )
    const page = [message('c', 20), message('b', 10), message('a', 0)]

    expect(ids(Thread.prependPage(thread, page))).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ])
  })

  test('drops a message the thread already holds', () => {
    const thread = withMessages(
      [message('b', 10), message('c', 20)],
      OlderMessages.Loading(),
    )
    const page = [message('b', 10), message('a', 0)]

    expect(ids(Thread.prependPage(thread, page))).toEqual(['a', 'b', 'c'])
  })

  test('drops a message that the page lists twice', () => {
    const thread = withMessages([message('c', 20)], OlderMessages.Loading())
    const page = [message('b', 10), message('b', 10), message('a', 0)]

    expect(ids(Thread.prependPage(thread, page))).toEqual(['a', 'b', 'c'])
  })

  test('keeps two messages that share an id but not the side that sent them', () => {
    const thread = withMessages([message('x', 20)], OlderMessages.Loading())
    const page = [mine('x', 10)]

    expect(
      Array.map(
        Thread.prependPage(thread, page).messages,
        ({ isFromMe }) => isFromMe,
      ),
    ).toEqual([true, false])
  })

  test('keeps timestamp order when a page overlaps the loaded range', () => {
    const thread = withMessages(
      [message('c', 20), message('e', 40)],
      OlderMessages.Loading(),
    )
    const page = [message('d', 30), message('b', 10)]

    expect(ids(Thread.prependPage(thread, page))).toEqual(['b', 'c', 'd', 'e'])
  })

  test('puts a page message of the same second as the oldest loaded one before it', () => {
    const thread = withMessages([message('m', 20)], OlderMessages.Loading())
    const page = [message('l', 20), message('k', 10)]

    expect(ids(Thread.prependPage(thread, page))).toEqual(['k', 'l', 'm'])
  })

  test('leaves the thread as it was for a page it already holds', () => {
    const thread = withMessages(
      [message('a', 0), message('b', 10)],
      OlderMessages.Loading(),
    )

    expect(
      Thread.prependPage(thread, [message('b', 10), message('a', 0)]).messages,
    ).toEqual(thread.messages)
  })

  describe('older after the page', () => {
    test('a full page leaves more available, whatever state it arrived in', () => {
      const states = [
        OlderMessages.Unknown(),
        OlderMessages.Available(),
        OlderMessages.Loading(),
        OlderMessages.AskingPhone({ before: 0 }),
      ]

      Array.forEach(states, older => {
        const thread = withMessages([message('anchor', 0)], older)

        expect(Thread.prependPage(thread, fullPage('p', -1)).older).toEqual(
          OlderMessages.Available(),
        )
      })
    })

    test('a full page of messages the thread holds still counts as full', () => {
      const page = fullPage('p', 0)
      const thread = withMessages(
        Array.reverse(page),
        OlderMessages.AskingPhone({ before: 0 }),
      )

      expect(Thread.prependPage(thread, page).older).toEqual(
        OlderMessages.Available(),
      )
    })

    test('a short page while loading means the store is dry', () => {
      const thread = withMessages([message('b', 10)], OlderMessages.Loading())

      expect(Thread.prependPage(thread, [message('a', 0)]).older).toEqual(
        OlderMessages.StoreDry(),
      )
    })

    test('an empty page while loading means the store is dry too', () => {
      const thread = withMessages([message('b', 10)], OlderMessages.Loading())

      expect(Thread.prependPage(thread, []).older).toEqual(
        OlderMessages.StoreDry(),
      )
    })

    test('a short page from any other state is read with the loading rule', () => {
      const states = [
        OlderMessages.Unknown(),
        OlderMessages.Available(),
        OlderMessages.StoreDry(),
        OlderMessages.Exhausted(),
        OlderMessages.Failed({ reason: 'Nope' }),
      ]

      Array.forEach(states, older => {
        const thread = withMessages([message('b', 10)], older)

        expect(Thread.prependPage(thread, [message('a', 0)]).older).toEqual(
          OlderMessages.StoreDry(),
        )
      })
    })

    test('a short page after the phone answered is available when it brought a new message', () => {
      const thread = withMessages(
        [message('b', 10)],
        OlderMessages.AskingPhone({ before: BASE_SECONDS + 10 }),
      )

      const next = Thread.prependPage(thread, [
        message('a', 0),
        message('b', 10),
      ])

      expect(next.older).toEqual(OlderMessages.Available())
      expect(ids(next)).toEqual(['a', 'b'])
    })

    test('a short page after the phone answered is exhausted when nothing in it is new', () => {
      const thread = withMessages(
        [message('b', 10)],
        OlderMessages.AskingPhone({ before: BASE_SECONDS + 10 }),
      )

      expect(Thread.prependPage(thread, [message('b', 10)]).older).toEqual(
        OlderMessages.Exhausted(),
      )
      expect(Thread.prependPage(thread, []).older).toEqual(
        OlderMessages.Exhausted(),
      )
    })
  })
})

describe('appendLive', () => {
  test('appends a newer message after the loaded ones', () => {
    const thread = withMessages([message('a', 0), message('b', 10)])

    expect(ids(Thread.appendLive(thread, [message('c', 20)]))).toEqual([
      'a',
      'b',
      'c',
    ])
  })

  test('keeps only the messages of this chat', () => {
    const thread = withMessages([message('a', 0)])
    const elsewhere = messageIn(OTHER_CHAT, 'z', 30)

    expect(
      ids(Thread.appendLive(thread, [message('b', 10), elsewhere])),
    ).toEqual(['a', 'b'])
  })

  test('drops a message the thread already holds', () => {
    const thread = withMessages([message('a', 0), message('b', 10)])

    expect(ids(Thread.appendLive(thread, [message('b', 10)]))).toEqual([
      'a',
      'b',
    ])
  })

  test('drops a message that arrives twice in one batch', () => {
    const thread = withMessages([message('a', 0)])

    expect(
      ids(Thread.appendLive(thread, [message('b', 10), message('b', 10)])),
    ).toEqual(['a', 'b'])
  })

  test('inserts a message that is older than the newest by its timestamp', () => {
    const thread = withMessages([message('a', 0), message('c', 20)])

    expect(ids(Thread.appendLive(thread, [message('b', 10)]))).toEqual([
      'a',
      'b',
      'c',
    ])
  })

  test('sorts a batch that arrives out of order', () => {
    const thread = withMessages([message('a', 0)])

    expect(
      ids(
        Thread.appendLive(thread, [
          message('d', 30),
          message('b', 10),
          message('c', 20),
        ]),
      ),
    ).toEqual(['a', 'b', 'c', 'd'])
  })

  test('puts a message of the same second after the ones already there', () => {
    const thread = withMessages([message('z', 10)])

    expect(ids(Thread.appendLive(thread, [message('a', 10)]))).toEqual([
      'z',
      'a',
    ])
  })

  test('a deleted message replaces the content of the message it names', () => {
    const thread = withMessages([message('a', 0), message('b', 10)])
    const revoked = message('b', 99, { content: MessageContent.Deleted() })

    const next = Thread.appendLive(thread, [revoked])

    expect(ids(next)).toEqual(['a', 'b'])
    expect(next.messages[1]).toEqual(
      message('b', 10, { content: MessageContent.Deleted() }),
    )
  })

  test('an edited message replaces the text and keeps its place and status', () => {
    const thread = withMessages([
      message('a', 0),
      message('b', 10, { status: 'Read' }),
      message('c', 20),
    ])
    const edited = message('b', 10, { content: text('b, corrected') })

    const next = Thread.appendLive(thread, [edited])

    expect(ids(next)).toEqual(['a', 'b', 'c'])
    expect(next.messages[1]).toEqual(
      message('b', 10, { status: 'Read', content: text('b, corrected') }),
    )
  })

  test('a message of mine and one of theirs with the same id are two messages', () => {
    const thread = withMessages([message('x', 0)])

    expect(Thread.appendLive(thread, [mine('x', 10)]).messages).toHaveLength(2)
  })

  test('leaves where older messages come from alone', () => {
    const thread = withMessages([], OlderMessages.Exhausted())

    expect(Thread.appendLive(thread, [message('a', 0)]).older).toEqual(
      OlderMessages.Exhausted(),
    )
  })
})

describe('applyStatus', () => {
  test('sets the status of the message with that key and no other', () => {
    const thread = withMessages([mine('a', 0), mine('b', 10)])

    const next = Thread.applyStatus(
      thread,
      { remoteJid: CHAT, fromMe: true, id: 'b' },
      'Read',
    )

    expect(Array.map(next.messages, ({ status }) => status)).toEqual([
      'Sent',
      'Read',
    ])
  })

  test('tells a message of mine from one of theirs with the same id', () => {
    const thread = withMessages([message('x', 0), mine('x', 10)])

    const next = Thread.applyStatus(
      thread,
      { remoteJid: CHAT, fromMe: true, id: 'x' },
      'Delivered',
    )

    expect(Array.map(next.messages, ({ status }) => status)).toEqual([
      'Delivered',
      'Delivered',
    ])
    expect(next.messages[0]).toEqual(thread.messages[0])
  })

  test('ignores a key the thread does not hold', () => {
    const thread = withMessages([mine('a', 0)])

    expect(
      Thread.applyStatus(
        thread,
        { remoteJid: CHAT, fromMe: true, id: 'missing' },
        'Read',
      ),
    ).toEqual(thread)
  })
})

describe('rows', () => {
  const dayLabel = (seconds: number): string => `day of ${seconds}`

  test('is empty for a thread without messages', () => {
    expect(Thread.rows(Thread.init(CHAT), dayLabel)).toEqual([])
  })

  test('puts one Day row before the messages of a day', () => {
    const thread = withMessages([
      message('a', 0),
      message('b', 60),
      message('c', 120),
    ])

    const rows = Thread.rows(thread, dayLabel)

    expect(Array.map(rows, ({ _tag }) => _tag)).toEqual([
      'Day',
      'Message',
      'Message',
      'Message',
    ])
    expect(rows[0]).toEqual(
      ThreadRow.Day({
        id: `day-${dayKey(BASE_SECONDS)}`,
        label: dayLabel(BASE_SECONDS),
      }),
    )
  })

  test('puts a Day row before the first message of each later day, labelled by that message', () => {
    const thread = withMessages([
      message('a', 0),
      message('b', 60),
      message('c', 2 * SECONDS_PER_DAY),
      message('d', 2 * SECONDS_PER_DAY + 60),
      message('e', 4 * SECONDS_PER_DAY),
    ])

    const rows = Thread.rows(thread, dayLabel)

    expect(Array.map(rows, ({ _tag }) => _tag)).toEqual([
      'Day',
      'Message',
      'Message',
      'Day',
      'Message',
      'Message',
      'Day',
      'Message',
    ])
    expect(rows[3]).toEqual(
      ThreadRow.Day({
        id: `day-${dayKey(BASE_SECONDS + 2 * SECONDS_PER_DAY)}`,
        label: dayLabel(BASE_SECONDS + 2 * SECONDS_PER_DAY),
      }),
    )
  })

  test('numbers every row with a distinct key', () => {
    const thread = withMessages([
      message('a', 0),
      mine('a', 30),
      message('b', 2 * SECONDS_PER_DAY),
    ])

    const keys = Array.map(Thread.rows(thread, dayLabel), Thread.rowKey)

    expect(keys).toEqual([
      `day-${dayKey(BASE_SECONDS)}`,
      'them-a',
      'me-a',
      `day-${dayKey(BASE_SECONDS + 2 * SECONDS_PER_DAY)}`,
      'them-b',
    ])
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('skips what is not a bubble, and the day that holds nothing else', () => {
    const reaction = message('r', 2 * SECONDS_PER_DAY, {
      content: MessageContent.Reaction({
        emoji: '👍',
        targetKey: { remoteJid: CHAT, fromMe: false, id: 'a' },
      }),
    })
    const thread = withMessages([
      message('a', 0),
      message('q', 60, {
        content: MessageContent.Reaction({
          emoji: '❤️',
          targetKey: { remoteJid: CHAT, fromMe: false, id: 'a' },
        }),
      }),
      reaction,
    ])

    const rows = Thread.rows(thread, dayLabel)

    expect(Array.map(rows, ({ _tag }) => _tag)).toEqual(['Day', 'Message'])
  })

  test('leads with a Beginning row once nothing older exists', () => {
    const thread = withMessages(
      [message('a', 0), message('b', 60)],
      OlderMessages.Exhausted(),
    )

    const keys = Array.map(Thread.rows(thread, dayLabel), Thread.rowKey)

    expect(keys).toEqual([
      'beginning',
      `day-${dayKey(BASE_SECONDS)}`,
      'them-a',
      'them-b',
    ])
  })

  test('has no Beginning row while older messages may exist, or without bubbles', () => {
    const available = withMessages([message('a', 0)], OlderMessages.Available())
    const reactionOnly = withMessages(
      [
        message('r', 0, {
          content: MessageContent.Reaction({
            emoji: '👍',
            targetKey: { remoteJid: CHAT, fromMe: false, id: 'a' },
          }),
        }),
      ],
      OlderMessages.Exhausted(),
    )

    expect(
      Array.map(Thread.rows(available, dayLabel), ({ _tag }) => _tag),
    ).toEqual(['Day', 'Message'])
    expect(Thread.rows(reactionOnly, dayLabel)).toEqual([])
  })

  test('keeps deleted, system and unsupported messages as rows', () => {
    const thread = withMessages([
      message('a', 0, { content: MessageContent.Deleted() }),
      message('b', 10, {
        content: MessageContent.System({ stubType: 1, parameters: [] }),
      }),
      message('c', 20, {
        content: MessageContent.Unsupported({ kind: 'poll' }),
      }),
    ])

    expect(
      Array.map(Thread.rows(thread, dayLabel), ({ _tag }) => _tag),
    ).toEqual(['Day', 'Message', 'Message', 'Message'])
  })
})

describe('aliases', () => {
  const LID = Option.getOrThrow(decode('98765432109876@lid'))

  test('a thread answers to its own address and its aliases', () => {
    const thread = Thread.init(CHAT, [LID])

    expect(Thread.jidsOf(thread)).toEqual([CHAT, LID])
    expect(Thread.belongs(thread, CHAT)).toBe(true)
    expect(Thread.belongs(thread, LID)).toBe(true)
    expect(Thread.belongs(thread, OTHER_CHAT)).toBe(false)
    expect(Thread.init(CHAT).aliases).toEqual([])
  })

  test('a page counts as read under the thread when it was read under exactly its addresses', () => {
    const thread = Thread.init(CHAT, [LID])

    expect(Thread.isReadUnder(thread, [CHAT, LID])).toBe(true)
    expect(Thread.isReadUnder(thread, [LID, CHAT])).toBe(true)
    expect(Thread.isReadUnder(thread, [CHAT])).toBe(false)
    expect(Thread.isReadUnder(thread, [CHAT, LID, OTHER_CHAT])).toBe(false)
    expect(Thread.isReadUnder(Thread.init(CHAT), [CHAT])).toBe(true)
  })

  test('a live message under an alias is appended', () => {
    const thread = { ...withMessages([message('a', 0)]), aliases: [LID] }
    const underAlias = { ...messageIn(OTHER_CHAT, 'b', 10), chatJid: LID }

    expect(ids(Thread.appendLive(thread, [underAlias]))).toEqual(['a', 'b'])
  })
})
