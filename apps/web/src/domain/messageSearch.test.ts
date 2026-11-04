import { Option, Record } from 'effect'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { type Chat, Mute } from './chat'
import { type ChatJid, decode, kindOf } from './chatJid'
import { type ChatMessage, MessageContent, idOf, keyOfId } from './chatMessage'
import { ofAnswer } from './classifierFilter'
import * as Directory from './directory'
import {
  type Candidate,
  type Criteria,
  candidateOf,
  criteriaOf,
  hitsOf,
  keyOf,
  select,
  snippetOf,
} from './messageSearch'
import { Answer, type Verdict } from './verdict'

const jidOf = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const ANA = jidOf('5491100000001@s.whatsapp.net')
const BEN = jidOf('5491100000002@s.whatsapp.net')
const CARLA_PHONE = jidOf('5491100000003@s.whatsapp.net')
const CARLA_LID = jidOf('987654321@lid')
const TEAM = jidOf('120363000000000001@g.us')
const STRANGER = jidOf('5491100000099@s.whatsapp.net')

const chatOf = (jid: ChatJid, fields: Partial<Chat> = {}): Chat => ({
  jid,
  kind: kindOf(jid),
  maybeName: Option.none(),
  unreadCount: 0,
  isArchived: false,
  maybePinnedAt: Option.none(),
  mute: Mute.NotMuted(),
  isReadOnly: false,
  maybeLastMessage: Option.none(),
  lastActivityAt: 0,
  isHistoryComplete: false,
  ...fields,
})

const directory: Directory.Directory = modifyFields(Directory.empty(), {
  chats: () =>
    Record.fromEntries([
      [ANA, chatOf(ANA, { maybeName: Option.some('Ana Souza') })],
      [BEN, chatOf(BEN, { unreadCount: 2 })],
      [CARLA_PHONE, chatOf(CARLA_PHONE, { maybeName: Option.some('Carla') })],
      [TEAM, chatOf(TEAM, { maybeName: Option.some('Equipo') })],
      [
        jidOf('120363000000000002@g.us'),
        chatOf(jidOf('120363000000000002@g.us'), { isArchived: true }),
      ],
    ]),
  lidToPn: () => ({ [CARLA_LID]: CARLA_PHONE }),
})

const candidate = (
  chatJid: ChatJid,
  id: string,
  timestamp: number,
): Candidate => ({ chatJid, messageId: `them-${id}`, timestamp })

const criteria = (fields: Partial<Criteria> = {}): Criteria => ({
  needle: '',
  chatFilter: 'All',
  filters: [],
  ...fields,
})

const idsOf = (candidates: ReadonlyArray<Candidate>) =>
  candidates.map(({ messageId }) => messageId)

const AREA = ofAnswer('area', 'ventas')

describe('criteriaOf', () => {
  test('is none for no query and no filter: the plain list of chats', () => {
    expect(criteriaOf('', 'Unread', [])).toEqual(Option.none())
    expect(criteriaOf('   ', 'All', [])).toEqual(Option.none())
  })

  test('holds the query as a needle', () => {
    expect(criteriaOf(' FACTURA ', 'Unread', [])).toEqual(
      Option.some({ needle: 'factura', chatFilter: 'Unread', filters: [] }),
    )
  })

  test('takes a filter on its own', () => {
    expect(criteriaOf('', 'All', [AREA])).toEqual(
      Option.some({ needle: '', chatFilter: 'All', filters: [AREA] }),
    )
  })
})

describe('select', () => {
  test('keeps every message holding the words, newest first', () => {
    expect(
      idsOf(
        select(
          directory,
          criteria({ needle: 'factura' }),
          [
            candidate(ANA, 'old', 100),
            candidate(BEN, 'new', 300),
            candidate(ANA, 'mid', 200),
          ],
          [],
        ),
      ),
    ).toEqual(['them-new', 'them-mid', 'them-old'])
  })

  test('orders by the id within one second, so a page does not move', () => {
    expect(
      idsOf(
        select(
          directory,
          criteria({ needle: 'factura' }),
          [candidate(ANA, 'a', 100), candidate(ANA, 'b', 100)],
          [],
        ),
      ),
    ).toEqual(['them-b', 'them-a'])
  })

  test('keeps the messages that got the answer of a filter, any number per chat', () => {
    expect(
      idsOf(
        select(
          directory,
          criteria({ filters: [AREA] }),
          [],
          [
            [
              candidate(ANA, 'a', 100),
              candidate(ANA, 'b', 200),
              candidate(BEN, 'c', 150),
            ],
          ],
        ),
      ),
    ).toEqual(['them-b', 'them-c', 'them-a'])
  })

  test('requires every filter of the same message, not of the same chat', () => {
    expect(
      idsOf(
        select(
          directory,
          criteria({ filters: [AREA, AREA] }),
          [],
          [
            [candidate(ANA, 'a', 100), candidate(ANA, 'b', 200)],
            [candidate(ANA, 'b', 200), candidate(ANA, 'c', 300)],
          ],
        ),
      ),
    ).toEqual(['them-b'])
  })

  test('tells apart two chats that use the same message id', () => {
    expect(
      select(
        directory,
        criteria({ filters: [AREA, AREA] }),
        [],
        [[candidate(ANA, 'same', 100)], [candidate(BEN, 'same', 100)]],
      ),
    ).toEqual([])
  })

  test('with words and a filter, wants the message to hold the words', () => {
    expect(
      idsOf(
        select(
          directory,
          criteria({ needle: 'factura', filters: [AREA] }),
          [candidate(BEN, 'both', 100), candidate(BEN, 'only-words', 200)],
          [[candidate(BEN, 'both', 100), candidate(BEN, 'only-answer', 300)]],
        ),
      ),
    ).toEqual(['them-both'])
  })

  test('with words and a filter, takes words that name the chat instead', () => {
    expect(
      idsOf(
        select(
          directory,
          criteria({ needle: 'ana', filters: [AREA] }),
          [],
          [[candidate(ANA, 'of-ana', 100), candidate(BEN, 'of-ben', 200)]],
        ),
      ),
    ).toEqual(['them-of-ana'])
  })

  test('drops the messages of the chats the chips leave out', () => {
    const found = [
      candidate(ANA, 'read', 100),
      candidate(BEN, 'unread', 200),
      candidate(TEAM, 'group', 300),
      candidate(jidOf('120363000000000002@g.us'), 'archived', 400),
    ]

    expect(
      idsOf(select(directory, criteria({ needle: 'x' }), found, [])),
    ).toEqual(['them-group', 'them-unread', 'them-read'])
    expect(
      idsOf(
        select(
          directory,
          criteria({ needle: 'x', chatFilter: 'Unread' }),
          found,
          [],
        ),
      ),
    ).toEqual(['them-unread'])
    expect(
      idsOf(
        select(
          directory,
          criteria({ needle: 'x', chatFilter: 'Groups' }),
          found,
          [],
        ),
      ),
    ).toEqual(['them-group'])
    expect(
      idsOf(
        select(
          directory,
          criteria({ needle: 'x', chatFilter: 'Archived' }),
          found,
          [],
        ),
      ),
    ).toEqual(['them-archived'])
  })

  test('finds a message stored under the LID of a chat', () => {
    expect(
      idsOf(
        select(
          directory,
          criteria({ needle: 'x' }),
          [candidate(CARLA_LID, 'lid', 100)],
          [],
        ),
      ),
    ).toEqual(['them-lid'])
  })

  test('drops a message of a chat the directory does not hold', () => {
    expect(
      select(
        directory,
        criteria({ needle: 'x' }),
        [candidate(STRANGER, 'lost', 100)],
        [],
      ),
    ).toEqual([])
  })
})

describe('keyOf and candidateOf', () => {
  test('a candidate is read under the key its id came from', () => {
    const key = { remoteJid: ANA, fromMe: true, id: 'ABC' }
    const found = candidateOf(ANA, key, 100)

    expect(found).toEqual({ chatJid: ANA, messageId: 'me-ABC', timestamp: 100 })
    expect(keyOf(found)).toEqual(key)
    expect(keyOf(candidate(ANA, 'ABC', 100))).toEqual({
      remoteJid: ANA,
      fromMe: false,
      id: 'ABC',
    })
  })

  test('keeps an id that holds a dash', () => {
    expect(keyOfId(ANA, 'them-AB-me-CD').id).toBe('AB-me-CD')
    expect(idOf(keyOfId(ANA, 'them-AB-me-CD'))).toBe('them-AB-me-CD')
  })
})

describe('hitsOf', () => {
  const messageOf = (
    chatJid: ChatJid,
    id: string,
    content: MessageContent = MessageContent.Text({ text: id }),
  ): ChatMessage => ({
    key: { remoteJid: chatJid, fromMe: false, id },
    chatJid,
    timestamp: 100,
    isFromMe: false,
    maybeSender: Option.some(chatJid),
    maybePushName: Option.none(),
    status: 'Delivered',
    content,
  })

  const verdictOn = (chatJid: ChatJid, id: string): Verdict => ({
    chatJid,
    messageId: `them-${id}`,
    timestamp: 100,
    classifierId: 'urgent',
    version: 1,
    modelId: 'kev',
    answer: Answer.YesNo({ probability: 0.9 }),
    decidedAt: 200,
  })

  test('follows the order of the page, whatever order the store read them in', () => {
    const hits = hitsOf(
      [candidate(ANA, 'first', 200), candidate(BEN, 'second', 100)],
      [messageOf(BEN, 'second'), messageOf(ANA, 'first')],
      [],
    )

    expect(hits.map(({ message }) => message.key.id)).toEqual([
      'first',
      'second',
    ])
  })

  test('gives each message its own verdicts', () => {
    const own = verdictOn(ANA, 'a')
    const hits = hitsOf(
      [candidate(ANA, 'a', 100), candidate(BEN, 'a', 100)],
      [messageOf(ANA, 'a'), messageOf(BEN, 'a')],
      [own],
    )

    expect(hits.map(({ verdicts }) => verdicts)).toEqual([[own], []])
  })

  test('leaves out what is gone and what the thread does not show', () => {
    const hits = hitsOf(
      [
        candidate(ANA, 'gone', 300),
        candidate(ANA, 'reaction', 200),
        candidate(ANA, 'kept', 100),
      ],
      [
        messageOf(
          ANA,
          'reaction',
          MessageContent.Reaction({
            emoji: 'heart',
            targetKey: { remoteJid: ANA, fromMe: false, id: 'x' },
          }),
        ),
        messageOf(ANA, 'kept'),
      ],
      [],
    )

    expect(hits.map(({ message }) => message.key.id)).toEqual(['kept'])
  })

  test('drops a thumbnail: the row has no use for it', () => {
    const [hit] = hitsOf(
      [candidate(ANA, 'photo', 100)],
      [
        messageOf(
          ANA,
          'photo',
          MessageContent.Image({
            maybeCaption: Option.some('factura'),
            maybeSize: Option.none(),
            maybeThumbnail: Option.some('data:image/jpeg;base64,AAAA'),
          }),
        ),
      ],
      [],
    )

    expect(hit?.message.content).toEqual(
      MessageContent.Image({
        maybeCaption: Option.some('factura'),
        maybeSize: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })
})

describe('snippetOf', () => {
  test('keeps a text whose words come early as it is', () => {
    expect(snippetOf('la factura de enero', 'factura')).toBe(
      'la factura de enero',
    )
  })

  test('starts a long text shortly before the words', () => {
    expect(
      snippetOf(
        'Te escribo porque necesito que me mandes de nuevo la factura de enero',
        'factura',
      ),
    ).toBe('…des de nuevo la factura de enero')
  })

  test('finds the words whatever their case', () => {
    expect(
      snippetOf(
        'Te escribo porque necesito que me mandes la FACTURA',
        'factura',
      ),
    ).toBe('…ue me mandes la FACTURA')
  })

  test('keeps the text when the words are not in it or there are none', () => {
    const text = 'Te escribo porque necesito que me mandes la factura'

    expect(snippetOf(text, 'ana')).toBe(text)
    expect(snippetOf(text, '')).toBe(text)
  })
})
