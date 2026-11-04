import { Effect, Layer, Option, Record } from 'effect'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, it } from 'vitest'

import { MessageStore, Proto } from '@robotina/whatsapp'
import type { StoredMessage } from '@robotina/whatsapp'

import { ClassificationStore, jobOfMessage } from '../classification/store'
import { type Chat, Mute } from '../domain/chat'
import { type ChatJid, decode, kindOf } from '../domain/chatJid'
import { type ChatMessage, fromStored, idOf } from '../domain/chatMessage'
import { ofAnswer } from '../domain/classifierFilter'
import * as Directory from '../domain/directory'
import type { Criteria } from '../domain/messageSearch'
import { Answer, type Verdict } from '../domain/verdict'
import { search } from './messageSearch'

const jidOf = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const ANA = jidOf('5491100000001@s.whatsapp.net')
const BEN = jidOf('5491100000002@s.whatsapp.net')
const ARCHIVED = jidOf('5491100000003@s.whatsapp.net')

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

const directory = modifyFields(Directory.empty(), {
  chats: () =>
    Record.fromEntries([
      [ANA, chatOf(ANA, { maybeName: Option.some('Ana') })],
      [BEN, chatOf(BEN, { maybeName: Option.some('Ben') })],
      [ARCHIVED, chatOf(ARCHIVED, { isArchived: true })],
    ]),
})

const stored = (
  chatJid: ChatJid,
  id: string,
  timestamp: number,
  text: string,
): StoredMessage => ({
  key: { remoteJid: chatJid, fromMe: false, id },
  timestamp,
  status: 2,
  message: Proto.Message.encode({ conversation: text }),
})

const STORE: ReadonlyArray<StoredMessage> = [
  stored(ANA, 'a-old', 100, 'la factura vieja'),
  stored(ANA, 'a-mid', 200, 'hola'),
  stored(ANA, 'a-new', 300, 'gracias'),
  stored(BEN, 'b-old', 150, 'la FACTURA de Ben'),
  stored(BEN, 'b-new', 250, 'nada'),
  stored(ARCHIVED, 'c', 400, 'factura archivada'),
]

const messageOf = (id: string): ChatMessage =>
  Option.getOrThrow(
    fromStored(
      STORE.find(({ key }) => key.id === id) ?? stored(ANA, id, 0, ''),
    ),
  )

const verdictOn = (id: string, label: string): Verdict => {
  const message = messageOf(id)

  return {
    chatJid: message.chatJid,
    messageId: idOf(message.key),
    timestamp: message.timestamp,
    classifierId: 'area',
    version: 1,
    modelId: 'kev',
    answer: Answer.Choice({
      label,
      probabilities: { [label]: 0.9 },
      confidence: 0.9,
    }),
    decidedAt: 500,
  }
}

const criteria = (fields: Partial<Criteria> = {}): Criteria => ({
  needle: '',
  chatFilter: 'All',
  filters: [],
  ...fields,
})

/** The stores holding `STORE`, with `ventas` on `a-old` and `b-new` and `soporte` on `a-new`, the latest of its chat. */
const seeded = Effect.gen(function* () {
  const messages = yield* MessageStore
  const classification = yield* ClassificationStore
  yield* messages.upsert(STORE)
  yield* Effect.forEach(
    [
      ['a-old', 'ventas'],
      ['b-new', 'ventas'],
      ['a-new', 'soporte'],
    ] as const,
    ([id, label]) =>
      classification.settle(jobOfMessage(messageOf(id)), [
        verdictOn(id, label),
      ]),
  )

  return { messages, classification }
})

const run = <A, E>(
  effect: Effect.Effect<A, E, MessageStore | ClassificationStore>,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.merge(MessageStore.layerMemory, ClassificationStore.layerMemory),
      ),
    ),
  )

const searchFor = (fields: Partial<Criteria>, limit = 100) =>
  seeded.pipe(
    Effect.flatMap(({ messages, classification }) =>
      search(messages, classification, directory, criteria(fields), limit),
    ),
  )

const idsOf = (found: {
  readonly hits: ReadonlyArray<{ readonly message: ChatMessage }>
}) => found.hits.map(({ message }) => message.key.id)

describe('search', () => {
  it('finds the words in every message, not only the last of a chat, newest first', async () => {
    const found = await run(searchFor({ needle: 'factura' }))

    expect(idsOf(found)).toEqual(['b-old', 'a-old'])
    expect(found.total).toBe(2)
  })

  it('finds every message a classifier gave the answer, not only the latest of a chat', async () => {
    const found = await run(
      searchFor({ filters: [ofAnswer('area', 'ventas')] }),
    )

    expect(idsOf(found)).toEqual(['b-new', 'a-old'])
    expect(found.hits[1]?.verdicts).toEqual([verdictOn('a-old', 'ventas')])
  })

  it('combines the words with a filter, on the same message', async () => {
    const found = await run(
      searchFor({
        needle: 'factura',
        filters: [ofAnswer('area', 'ventas')],
      }),
    )

    expect(idsOf(found)).toEqual(['a-old'])
  })

  it('reads a query that names the chat as narrowing the answers to it', async () => {
    const found = await run(
      searchFor({
        needle: 'ben',
        filters: [ofAnswer('area', 'ventas')],
      }),
    )

    expect(idsOf(found)).toEqual(['b-new'])
  })

  it('reads only the page it shows, and says how many there are in all', async () => {
    const found = await run(searchFor({ needle: 'a' }, 2))

    expect(found.hits).toHaveLength(2)
    expect(found.total).toBe(5)
  })

  it('reads no verdicts when no filter is on', async () => {
    const found = await run(searchFor({ needle: 'gracias' }))

    expect(idsOf(found)).toEqual(['a-new'])
    expect(found.hits[0]?.verdicts).toEqual([])
  })

  it('follows the chips', async () => {
    expect(
      idsOf(
        await run(searchFor({ needle: 'factura', chatFilter: 'Archived' })),
      ),
    ).toEqual(['c'])
  })

  it('finds nothing in an empty store', async () => {
    const found = await run(
      Effect.gen(function* () {
        const messages = yield* MessageStore
        const classification = yield* ClassificationStore

        return yield* search(
          messages,
          classification,
          directory,
          criteria({ needle: 'factura' }),
          100,
        )
      }),
    )

    expect(found).toEqual({ hits: [], total: 0 })
  })
})
