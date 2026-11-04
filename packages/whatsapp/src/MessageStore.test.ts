import { Array as Arr, Context, Effect, Layer, Option, Schema } from 'effect'
import { SqlClient } from 'effect/sql'

import { PgliteClient } from '@effect/sql-pglite'
import { assert, describe, it, layer } from '@effect/vitest'
import type { Vitest } from '@effect/vitest'

import { MessageKey as MessageKeyFromCreds } from './AuthCreds'
import { MessageKey, MessageStore, MessageStoreError } from './MessageStore'
import { StoredMessage } from './MessageStore'
import { Message, MessageAssociationType } from './proto/Message'

const bytes = (length: number, seed: number) =>
  Uint8Array.from({ length }, (_, i) => (seed + i) & 0xff)

/** Each test works in its own chat, since all tests share one store. */
const chatOf = (name: string) => `${name}@s.whatsapp.net`

const message = (
  chat: string,
  id: string,
  timestamp: number,
  extra: Partial<StoredMessage> = {},
): StoredMessage => ({
  key: { remoteJid: chat, fromMe: false, id },
  timestamp,
  status: 2,
  ...extra,
})

const idsOf = (messages: ReadonlyArray<StoredMessage>) =>
  messages.map(found => found.key.id)

const behaviours = (it: Vitest.MethodsNonLive<MessageStore>) => {
  it.effect('finds nothing for an unknown key', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const found = yield* store.get(message(chatOf('unknown'), 'A', 1).key)
      assert.isTrue(Option.isNone(found))
    }),
  )

  it.effect('round-trips a message with every field', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const full: StoredMessage = {
        key: {
          remoteJid: 'group@g.us',
          fromMe: true,
          id: 'FULL1',
          participant: '15551234567@s.whatsapp.net',
        },
        timestamp: 1_700_000_000,
        status: 4,
        pushName: 'Ann "the" Fox',
        message: bytes(200, 3),
        stubType: 27,
        stubParameters: ['a', 'b', "c'd"],
      }
      yield* store.upsert([full])
      const found = yield* store.get(full.key)
      assert.deepStrictEqual(Option.getOrUndefined(found), full)
      assert.instanceOf(Option.getOrUndefined(found)?.message, Uint8Array)
    }),
  )

  it.effect('round-trips a message with only the required fields', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const plain = message(chatOf('plain'), 'P1', 10)
      yield* store.upsert([plain])
      const found = Option.getOrUndefined(yield* store.get(plain.key))
      assert.deepStrictEqual(found, plain)
      assert.notProperty(found ?? {}, 'participant')
      assert.notProperty(found ?? {}, 'pushName')
    }),
  )

  it.effect('treats participant and fromMe as part of the key', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('keys')
      const base = { remoteJid: chat, id: 'SAME' }
      const variants: ReadonlyArray<StoredMessage> = [
        { key: { ...base, fromMe: false }, timestamp: 1, status: 1 },
        { key: { ...base, fromMe: true }, timestamp: 2, status: 2 },
        {
          key: { ...base, fromMe: false, participant: 'a@lid' },
          timestamp: 3,
          status: 3,
        },
        {
          key: { ...base, fromMe: false, participant: 'b@lid' },
          timestamp: 4,
          status: 4,
        },
      ]
      yield* store.upsert(variants)
      for (const variant of variants) {
        const found = yield* store.get(variant.key)
        assert.deepStrictEqual(Option.getOrUndefined(found), variant)
      }
      assert.strictEqual((yield* store.list(chat)).length, 4)
    }),
  )

  it.effect('replaces a message that is upserted again', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('replace')
      yield* store.upsert([
        message(chat, 'R1', 5, { pushName: 'Before', message: bytes(4, 1) }),
      ])
      const after = message(chat, 'R1', 9, { status: 5 })
      yield* store.upsert([after])
      const found = yield* store.get(after.key)
      assert.deepStrictEqual(Option.getOrUndefined(found), after)
      const listed = yield* store.list(chat)
      assert.deepStrictEqual(listed, [after])
    }),
  )

  it.effect('keeps the last of several upserts of a key in one batch', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('dupes')
      yield* store.upsert([
        message(chat, 'D1', 1, { status: 1 }),
        message(chat, 'D2', 2),
        message(chat, 'D1', 3, { status: 3 }),
      ])
      const listed = yield* store.list(chat)
      assert.deepStrictEqual(idsOf(listed), ['D1', 'D2'])
      assert.strictEqual(listed[0]?.status, 3)
      assert.strictEqual(listed[0]?.timestamp, 3)
    }),
  )

  it.effect('accepts an empty batch', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      yield* store.upsert([])
      yield* store.delete([])
      assert.deepStrictEqual(yield* store.list(chatOf('empty')), [])
    }),
  )

  it.effect('stores large batches', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('bulk')
      const batch = Array.from({ length: 1_000 }, (_, i) =>
        message(chat, `B${i}`, 1_000 + i),
      )
      yield* store.upsert(batch)
      const all = yield* store.list(chat)
      assert.strictEqual(all.length, 1_000)
      assert.strictEqual(all[0]?.key.id, 'B999')
      assert.strictEqual(all[999]?.key.id, 'B0')

      yield* store.delete(batch.filter((_, i) => i % 2 === 0).map(m => m.key))
      assert.strictEqual((yield* store.list(chat)).length, 500)
    }),
  )

  it.effect('lists newest first', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('order')
      yield* store.upsert([
        message(chat, 'M2', 200),
        message(chat, 'M3', 300),
        message(chat, 'M1', 100),
      ])
      assert.deepStrictEqual(idsOf(yield* store.list(chat)), ['M3', 'M2', 'M1'])
    }),
  )

  it.effect('orders messages sharing a timestamp by descending id', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('ties')
      yield* store.upsert([
        message(chat, 'T-b', 50),
        message(chat, 'T-c', 50),
        message(chat, 'T-a', 50),
        message(chat, 'T-z', 40),
      ])
      assert.deepStrictEqual(idsOf(yield* store.list(chat)), [
        'T-c',
        'T-b',
        'T-a',
        'T-z',
      ])
    }),
  )

  it.effect('limits the number of messages listed', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('limit')
      yield* store.upsert(
        [1, 2, 3, 4, 5].map(n => message(chat, `L${n}`, n * 10)),
      )
      const ids = (limit: number) =>
        store.list(chat, { limit }).pipe(Effect.map(idsOf))
      assert.deepStrictEqual(yield* ids(2), ['L5', 'L4'])
      assert.deepStrictEqual(yield* ids(5), ['L5', 'L4', 'L3', 'L2', 'L1'])
      assert.deepStrictEqual(yield* ids(50), ['L5', 'L4', 'L3', 'L2', 'L1'])
      assert.deepStrictEqual(yield* ids(0), [])
      assert.deepStrictEqual(yield* ids(-3), [])
      assert.deepStrictEqual(yield* ids(Number.NaN), [])
      assert.deepStrictEqual(yield* ids(2.9), ['L5', 'L4'])
      assert.deepStrictEqual(yield* ids(Number.POSITIVE_INFINITY), [
        'L5',
        'L4',
        'L3',
        'L2',
        'L1',
      ])
    }),
  )

  it.effect('lists only messages strictly older than `before`', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('before')
      yield* store.upsert(
        [1, 2, 3, 4, 5].map(n => message(chat, `V${n}`, n * 10)),
      )
      const ids = (options: { limit?: number; before?: number }) =>
        store.list(chat, options).pipe(Effect.map(idsOf))
      assert.deepStrictEqual(yield* ids({ before: 30 }), ['V2', 'V1'])
      assert.deepStrictEqual(yield* ids({ before: 31 }), ['V3', 'V2', 'V1'])
      assert.deepStrictEqual(yield* ids({ before: 10 }), [])
      assert.deepStrictEqual(
        yield* ids({ before: 1_000 }).pipe(Effect.map(l => l.length)),
        5,
      )
      assert.deepStrictEqual(yield* ids({ before: 50, limit: 2 }), ['V4', 'V3'])
    }),
  )

  it.effect('pages through a chat with the last timestamp as cursor', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('paging')
      yield* store.upsert(
        Array.from({ length: 7 }, (_, i) => message(chat, `G${i}`, i + 1)),
      )
      const pages: Array<ReadonlyArray<string>> = []
      let before: number | undefined
      for (;;) {
        const page: ReadonlyArray<StoredMessage> = yield* store.list(
          chat,
          before === undefined ? { limit: 3 } : { limit: 3, before },
        )
        const last = page[page.length - 1]
        if (last === undefined) break
        pages.push(idsOf(page))
        before = last.timestamp
      }
      assert.deepStrictEqual(pages, [
        ['G6', 'G5', 'G4'],
        ['G3', 'G2', 'G1'],
        ['G0'],
      ])
    }),
  )

  it.effect('lists chats separately', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const one = chatOf('chat-one')
      const two = chatOf('chat-two')
      yield* store.upsert([
        message(one, 'X1', 1),
        message(two, 'X1', 2),
        message(two, 'X2', 3),
      ])
      assert.deepStrictEqual(idsOf(yield* store.list(one)), ['X1'])
      assert.deepStrictEqual(idsOf(yield* store.list(two)), ['X2', 'X1'])
      assert.deepStrictEqual(yield* store.list(chatOf('chat-none')), [])
    }),
  )

  it.effect('updates only the status of a message', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('status')
      const original = message(chat, 'S1', 20, {
        pushName: 'Keep',
        message: bytes(8, 2),
        stubParameters: ['x'],
      })
      const other = message(chat, 'S2', 10, { status: 1 })
      yield* store.upsert([original, other])

      yield* store.updateStatus(original.key, 4)

      assert.deepStrictEqual(
        Option.getOrUndefined(yield* store.get(original.key)),
        { ...original, status: 4 },
      )
      assert.deepStrictEqual(
        Option.getOrUndefined(yield* store.get(other.key)),
        other,
      )
      assert.deepStrictEqual(idsOf(yield* store.list(chat)), ['S1', 'S2'])
    }),
  )

  it.effect('updates the status of the message with the exact key', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('status-keys')
      const mine: StoredMessage = {
        key: { remoteJid: chat, fromMe: true, id: 'K', participant: 'p@lid' },
        timestamp: 1,
        status: 1,
      }
      const theirs: StoredMessage = {
        ...mine,
        key: { ...mine.key, fromMe: false },
      }
      yield* store.upsert([mine, theirs])
      yield* store.updateStatus(mine.key, 5)
      assert.strictEqual(
        Option.getOrUndefined(yield* store.get(mine.key))?.status,
        5,
      )
      assert.strictEqual(
        Option.getOrUndefined(yield* store.get(theirs.key))?.status,
        1,
      )
    }),
  )

  it.effect('ignores a status update for an unknown message', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('status-missing')
      yield* store.updateStatus(message(chat, 'NOPE', 1).key, 3)
      assert.isTrue(
        Option.isNone(yield* store.get(message(chat, 'NOPE', 1).key)),
      )
      assert.deepStrictEqual(yield* store.list(chat), [])
    }),
  )

  it.effect('keeps the message intact under concurrent status updates', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('status-race')
      const original = message(chat, 'RACE', 5, {
        pushName: 'Intact',
        message: bytes(16, 1),
      })
      yield* store.upsert([original])
      yield* Effect.forEach(
        [1, 2, 3, 4, 5, 6, 7, 8],
        status => store.updateStatus(original.key, status),
        { concurrency: 'unbounded', discard: true },
      )
      const found = Option.getOrUndefined(yield* store.get(original.key))
      assert.deepStrictEqual(
        { ...found, status: 0 },
        { ...original, status: 0 },
      )
      assert.isAtLeast(found?.status ?? 0, 1)
      assert.isAtMost(found?.status ?? 99, 8)
    }),
  )

  it.effect('deletes only the given messages', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('delete')
      const messages = ['E1', 'E2', 'E3', 'E4'].map((id, i) =>
        message(chat, id, i + 1),
      )
      yield* store.upsert(messages)
      yield* store.delete([
        messages[1]!.key,
        messages[2]!.key,
        message(chat, 'NEVER-STORED', 1).key,
      ])
      assert.deepStrictEqual(idsOf(yield* store.list(chat)), ['E4', 'E1'])
      assert.isTrue(Option.isNone(yield* store.get(messages[1]!.key)))
      assert.isTrue(Option.isSome(yield* store.get(messages[0]!.key)))
    }),
  )

  it.effect(
    'deletes by the exact key, participant and direction included',
    () =>
      Effect.gen(function* () {
        const store = yield* MessageStore
        const chat = chatOf('delete-keys')
        const plain = message(chat, 'Q', 1)
        const fromMe: StoredMessage = {
          ...plain,
          key: { ...plain.key, fromMe: true },
        }
        const withParticipant: StoredMessage = {
          ...plain,
          key: { ...plain.key, participant: 'p@lid' },
        }
        yield* store.upsert([plain, fromMe, withParticipant])
        yield* store.delete([fromMe.key])
        assert.isTrue(Option.isSome(yield* store.get(plain.key)))
        assert.isTrue(Option.isNone(yield* store.get(fromMe.key)))
        assert.isTrue(Option.isSome(yield* store.get(withParticipant.key)))
      }),
  )

  it.effect('rejects an invalid message and stores none of the batch', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('invalid')
      const error = yield* Effect.flip(
        store.upsert([message(chat, 'GOOD', 1), message(chat, 'BAD', 1.5)]),
      )
      assert.instanceOf(error, MessageStoreError)
      assert.strictEqual(error.reason, 'encode message')
      assert.deepStrictEqual(yield* store.list(chat), [])
    }),
  )

  it.effect('rejects an invalid status update', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const stored = message(chatOf('invalid-status'), 'S', 1)
      yield* store.upsert([stored])
      const error = yield* Effect.flip(store.updateStatus(stored.key, 1.5))
      assert.instanceOf(error, MessageStoreError)
      assert.strictEqual(
        Option.getOrUndefined(yield* store.get(stored.key))?.status,
        2,
      )
    }),
  )
}

const withWords = (
  chat: string,
  id: string,
  timestamp: number,
  content: Parameters<typeof Message.encode>[0],
  extra: Partial<StoredMessage> = {},
): StoredMessage =>
  message(chat, id, timestamp, { message: Message.encode(content), ...extra })

const foundIds = (
  matches: ReadonlyArray<{ readonly key: { readonly id: string } }>,
) => matches.map(match => match.key.id)

const searchBehaviours = (it: Vitest.MethodsNonLive<MessageStore>) => {
  it.effect('finds every message holding the words, newest first', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('every')
      yield* store.upsert([
        withWords(chat, 'S1', 10, { conversation: 'la factura de enero' }),
        withWords(chat, 'S2', 30, { conversation: 'otra factura' }),
        withWords(chat, 'S3', 20, { conversation: 'nada que ver' }),
      ])
      yield* store.upsert([
        withWords(chatOf('other'), 'S4', 40, { conversation: 'factura ajena' }),
      ])

      const found = yield* store.search('factura')

      assert.deepStrictEqual(foundIds(found), ['S4', 'S2', 'S1'])
      assert.deepStrictEqual(found[2], {
        key: { remoteJid: chat, fromMe: false, id: 'S1' },
        timestamp: 10,
      })
    }),
  )

  it.effect('ignores case, in the message and in what is asked', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      yield* store.upsert([
        withWords(chatOf('case'), 'C1', 1, { conversation: 'ÁREA de VENTAS' }),
      ])

      assert.deepStrictEqual(foundIds(yield* store.search('área de v')), ['C1'])
      assert.deepStrictEqual(foundIds(yield* store.search('  ÁREA  ')), ['C1'])
    }),
  )

  it.effect(
    'finds the words of captions, file names and wrapped messages',
    () =>
      Effect.gen(function* () {
        const store = yield* MessageStore
        const chat = chatOf('kinds')
        yield* store.upsert([
          withWords(chat, 'K1', 1, {
            extendedTextMessage: { text: 'kinds-extended' },
          }),
          withWords(chat, 'K2', 2, {
            imageMessage: { caption: 'kinds-photo' },
          }),
          withWords(chat, 'K3', 3, {
            videoMessage: { caption: 'kinds-video' },
          }),
          withWords(chat, 'K4', 4, {
            documentMessage: {
              fileName: 'kinds-file.pdf',
              caption: 'kinds-doc',
            },
          }),
          withWords(chat, 'K5', 5, {
            ephemeralMessage: { message: { conversation: 'kinds-wrapped' } },
          }),
        ])

        assert.deepStrictEqual(foundIds(yield* store.search('kinds-')), [
          'K5',
          'K4',
          'K3',
          'K2',
          'K1',
        ])
        assert.deepStrictEqual(foundIds(yield* store.search('kinds-file')), [
          'K4',
        ])
        assert.deepStrictEqual(foundIds(yield* store.search('kinds-doc')), [
          'K4',
        ])
      }),
  )

  it.effect('treats the characters LIKE knows as themselves', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('like')
      yield* store.upsert([
        withWords(chat, 'L1', 1, { conversation: 'like 100% sure' }),
        withWords(chat, 'L2', 2, { conversation: 'like 100 sure' }),
        withWords(chat, 'L3', 3, { conversation: 'like snake_case' }),
        withWords(chat, 'L4', 4, { conversation: 'like snakeXcase' }),
        withWords(chat, 'L5', 5, { conversation: 'like wow! ok' }),
      ])

      assert.deepStrictEqual(foundIds(yield* store.search('100%')), ['L1'])
      assert.deepStrictEqual(foundIds(yield* store.search('snake_case')), [
        'L3',
      ])
      assert.deepStrictEqual(foundIds(yield* store.search('wow!')), ['L5'])
    }),
  )

  it.effect('finds nothing for a blank search', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      yield* store.upsert([
        withWords(chatOf('blank'), 'B1', 1, { conversation: 'something' }),
      ])

      assert.deepStrictEqual(yield* store.search(''), [])
      assert.deepStrictEqual(yield* store.search('   '), [])
    }),
  )

  it.effect('leaves out what holds no words of its own', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('wordless')
      yield* store.upsert([
        message(chat, 'W1', 1, { pushName: 'wordless-name' }),
        message(chat, 'W2', 2, { message: bytes(8, 200) }),
        withWords(chat, 'W3', 3, {
          imageMessage: { caption: 'wordless-copy' },
          messageContextInfo: {
            messageAssociation: {
              associationType: MessageAssociationType.HD_IMAGE_DUAL_UPLOAD,
            },
          },
        }),
      ])

      assert.deepStrictEqual(yield* store.search('wordless'), [])
    }),
  )

  it.effect('follows a message replaced or deleted', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('follows')
      const stored = withWords(chat, 'F1', 1, {
        conversation: 'follows-before',
      })
      yield* store.upsert([stored])
      yield* store.upsert([
        withWords(chat, 'F1', 1, { conversation: 'follows-after' }),
      ])

      assert.deepStrictEqual(yield* store.search('follows-before'), [])
      assert.deepStrictEqual(foundIds(yield* store.search('follows-after')), [
        'F1',
      ])

      yield* store.updateStatus(stored.key, 4)
      assert.deepStrictEqual(foundIds(yield* store.search('follows-after')), [
        'F1',
      ])

      yield* store.delete([stored.key])
      assert.deepStrictEqual(yield* store.search('follows-after'), [])
    }),
  )

  it.effect('names a group message with its participant', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const key = {
        remoteJid: 'names@g.us',
        fromMe: false,
        id: 'N1',
        participant: '15551234567@s.whatsapp.net',
      }
      yield* store.upsert([
        withWords(
          'names@g.us',
          'N1',
          1,
          { conversation: 'names-group' },
          { key },
        ),
      ])

      const [found] = yield* store.search('names-group')

      assert.deepStrictEqual(found?.key, key)
    }),
  )

  it.effect('reads the messages of many keys at once', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('many')
      const stored = Array.from({ length: 450 }, (_, index) =>
        message(chat, `M${index}`, index),
      )
      yield* store.upsert(stored)

      const found = yield* store.getMany([
        ...stored.map(({ key }) => key),
        message(chat, 'unknown', 1).key,
      ])

      assert.strictEqual(found.length, 450)
      assert.deepStrictEqual(
        found.find(({ key }) => key.id === 'M7'),
        stored[7],
      )
      assert.deepStrictEqual(yield* store.getMany([]), [])
    }),
  )

  it.effect('finds a message under a key without its participant', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const stored = message('getmany@g.us', 'G1', 1, {
        key: {
          remoteJid: 'getmany@g.us',
          fromMe: false,
          id: 'G1',
          participant: '15551234567@s.whatsapp.net',
        },
      })
      yield* store.upsert([stored])

      assert.deepStrictEqual(
        yield* store.getMany([
          { remoteJid: 'getmany@g.us', fromMe: false, id: 'G1' },
        ]),
        [stored],
      )
      assert.deepStrictEqual(
        yield* store.getMany([
          { remoteJid: 'getmany@g.us', fromMe: true, id: 'G1' },
        ]),
        [],
      )
    }),
  )

  it.effect('has nothing to backfill for what it wrote itself', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      yield* store.upsert([
        withWords(chatOf('nothing'), 'NB1', 1, {
          conversation: 'nothing-to-backfill',
        }),
      ])

      yield* store.backfillText

      assert.deepStrictEqual(
        foundIds(yield* store.search('nothing-to-backfill')),
        ['NB1'],
      )
    }),
  )
}

const encodedRow = (stored: StoredMessage) =>
  Schema.encodeEffect(Schema.fromJsonString(StoredMessage))(stored).pipe(
    Effect.map(data => ({
      chat_jid: stored.key.remoteJid,
      id: stored.key.id,
      from_me: stored.key.fromMe ? 1 : 0,
      participant: stored.key.participant ?? '',
      timestamp: stored.timestamp,
      data,
    })),
  )

/** A store as it was before `search`: the same table without the text column. */
const legacyTable = (rows: ReadonlyArray<StoredMessage>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE wa_messages (chat_jid TEXT, id TEXT, from_me INTEGER, participant TEXT, timestamp BIGINT, data TEXT, PRIMARY KEY (chat_jid, id, from_me, participant))`
    const encoded = yield* Effect.forEach(rows, encodedRow)
    yield* Effect.forEach(
      Arr.chunksOf(encoded, 100),
      batch => sql`INSERT INTO wa_messages ${sql.insert(batch)}`,
      { discard: true },
    )
  })

const storeOverLegacyTable = Effect.gen(function* () {
  const context = yield* Layer.build(Layer.fresh(MessageStore.layerSql))

  return Context.get(context, MessageStore)
})

describe('MessageStore.backfillText', () => {
  const legacy = (it: Vitest.MethodsNonLive<SqlClient.SqlClient>) => {
    it.effect(
      'gives the messages of an older table their words, keeping the rest',
      () =>
        Effect.gen(function* () {
          const chat = chatOf('legacy')
          const old = Array.from({ length: 1300 }, (_, index) =>
            withWords(
              chat,
              `O${index}`,
              index,
              { conversation: `legacy message ${index}` },
              { pushName: 'Kept' },
            ),
          )
          const undecodable = message(chat, 'BAD', 5000, {
            message: bytes(8, 200),
          })
          yield* legacyTable([...old, undecodable])

          const store = yield* storeOverLegacyTable

          assert.deepStrictEqual(
            yield* store.search('legacy'),
            [],
            'nothing is found before the backfill',
          )

          yield* store.backfillText

          const found = yield* store.search('legacy')

          assert.strictEqual(found.length, 1300)
          assert.deepStrictEqual(found[0]?.key.id, 'O1299')
          assert.deepStrictEqual(foundIds(yield* store.search('message 129')), [
            'O1299',
            'O1298',
            'O1297',
            'O1296',
            'O1295',
            'O1294',
            'O1293',
            'O1292',
            'O1291',
            'O1290',
            'O129',
          ])
          assert.deepStrictEqual(
            Option.getOrUndefined(yield* store.get(old[3]!.key)),
            old[3],
            'the row is otherwise untouched',
          )
          assert.isTrue(
            Option.isSome(yield* store.get(undecodable.key)),
            'a row that does not decode stays',
          )

          const sql = yield* SqlClient.SqlClient
          const left = yield* sql<{
            readonly count: number
          }>`SELECT CAST(COUNT(*) AS INTEGER) AS count FROM wa_messages WHERE search_text IS NULL`
          assert.strictEqual(left[0]?.count, 0)
        }),
      60_000,
    )

    it.effect('builds again over a table that has the column', () =>
      Effect.gen(function* () {
        const store = yield* storeOverLegacyTable
        yield* store.backfillText

        assert.isTrue((yield* store.search('legacy')).length > 0)
      }),
    )
  }

  layer(PgliteClient.layer({ dataDir: 'memory://' }), {
    timeout: '60 seconds',
  })('over pglite', legacy)
})

const memoryBehaviours = (it: Vitest.MethodsNonLive<MessageStore>) => {
  it.effect('shares nothing between two builds of the layer', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const stored = message(chatOf('isolated'), 'I1', 1)
      yield* store.upsert([stored])

      const context = yield* Layer.build(Layer.fresh(MessageStore.layerMemory))
      const other = Context.get(context, MessageStore)
      assert.isTrue(Option.isNone(yield* other.get(stored.key)))
    }),
  )
}

const sqlBehaviours = (
  it: Vitest.MethodsNonLive<MessageStore | SqlClient.SqlClient>,
) => {
  it.effect('can be built again over the same database', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const stored = message(chatOf('rebuilt'), 'RB1', 7, { pushName: 'Kept' })
      yield* store.upsert([stored])

      // `fresh` bypasses memoisation, so this really runs the DDL again
      const context = yield* Layer.build(Layer.fresh(MessageStore.layerSql))
      const again = Context.get(context, MessageStore)

      assert.deepStrictEqual(
        Option.getOrUndefined(yield* again.get(stored.key)),
        stored,
      )
      const added = message(chatOf('rebuilt'), 'RB2', 8)
      yield* again.upsert([added])
      assert.isTrue(Option.isSome(yield* store.get(added.key)))
    }),
  )

  it.effect(
    'stores the key in columns, with 0/1 and an empty participant',
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* MessageStore
        const chat = chatOf('columns')
        yield* store.upsert([
          message(chat, 'C1', 11),
          {
            key: {
              remoteJid: chat,
              fromMe: true,
              id: 'C2',
              participant: 'p@lid',
            },
            timestamp: 12,
            status: 1,
          },
        ])
        const rows =
          yield* sql`SELECT id, from_me, participant, timestamp FROM wa_messages WHERE chat_jid = ${chat} ORDER BY id`
        assert.deepStrictEqual(
          rows.map(row => [
            row.id,
            Number(row.from_me),
            row.participant,
            Number(row.timestamp),
          ]),
          [
            ['C1', 0, '', 11],
            ['C2', 1, 'p@lid', 12],
          ],
        )
      }),
  )

  it.effect('fails with MessageStoreError on rows it cannot decode', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const store = yield* MessageStore
      const chat = chatOf('corrupt')
      yield* sql`INSERT INTO wa_messages (chat_jid, id, from_me, participant, timestamp, data) VALUES (${chat}, 'BAD', 0, '', 1, 'not json')`

      const getError = yield* Effect.flip(
        store.get({ remoteJid: chat, fromMe: false, id: 'BAD' }),
      )
      assert.instanceOf(getError, MessageStoreError)
      assert.strictEqual(getError.reason, 'decode message')

      const listError = yield* Effect.flip(store.list(chat))
      assert.instanceOf(listError, MessageStoreError)
      assert.strictEqual(listError.reason, 'decode message')
    }),
  )

  it.effect('fails with MessageStoreError when the database does', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const store = yield* MessageStore
      yield* sql`ALTER TABLE wa_messages RENAME TO wa_messages_gone`
      const error = yield* Effect.flip(store.list(chatOf('gone'))).pipe(
        Effect.ensuring(
          Effect.orDie(sql`ALTER TABLE wa_messages_gone RENAME TO wa_messages`),
        ),
      )
      assert.instanceOf(error, MessageStoreError)
      assert.strictEqual(error.reason, 'list messages')
      assert.isDefined(error.cause)
    }),
  )
}

/** A store with nothing in it, for tests that look at the store as a whole. */
const emptied = Effect.gen(function* () {
  const store = yield* MessageStore
  yield* store.clear
  return store
})

// The summary covers the whole store, so these run over a store of their own
// (see the blocks at the end of the file), the empty one first.
const summaryBehaviours = (it: Vitest.MethodsNonLive<MessageStore>) => {
  it.effect('summarises an empty store without timestamps', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const summary = yield* store.summary
      assert.deepStrictEqual(summary, { messages: 0, chats: 0 })
      assert.notProperty(summary, 'oldest')
      assert.notProperty(summary, 'newest')
    }),
  )

  it.effect('counts the messages and the chats they belong to', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      const [one, two, three] = ['sum-one', 'sum-two', 'sum-three'].map(chatOf)
      yield* store.upsert([
        message(one!, 'A', 1),
        message(one!, 'B', 2),
        message(two!, 'A', 3),
        message(three!, 'A', 4),
        message(three!, 'B', 5),
        message(three!, 'C', 6),
      ])
      const summary = yield* store.summary
      assert.strictEqual(summary.messages, 6)
      assert.strictEqual(summary.chats, 3)
    }),
  )

  it.effect(
    'counts messages that differ only in direction or participant',
    () =>
      Effect.gen(function* () {
        const store = yield* emptied
        const chat = chatOf('sum-keys')
        const plain = message(chat, 'SAME', 1)
        yield* store.upsert([
          plain,
          { ...plain, key: { ...plain.key, fromMe: true } },
          { ...plain, key: { ...plain.key, participant: 'p@lid' } },
        ])
        assert.deepStrictEqual(yield* store.summary, {
          messages: 3,
          chats: 1,
          oldest: 1,
          newest: 1,
        })
      }),
  )

  it.effect('reports the oldest and newest timestamps across chats', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      yield* store.upsert([
        message(chatOf('sum-a'), 'A', 500),
        message(chatOf('sum-b'), 'A', 100),
        message(chatOf('sum-a'), 'B', 900),
        message(chatOf('sum-b'), 'B', 300),
      ])
      assert.deepStrictEqual(yield* store.summary, {
        messages: 4,
        chats: 2,
        oldest: 100,
        newest: 900,
      })
    }),
  )

  it.effect('reports one message as both the oldest and the newest', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      yield* store.upsert([message(chatOf('sum-single'), 'ONLY', 42)])
      assert.deepStrictEqual(yield* store.summary, {
        messages: 1,
        chats: 1,
        oldest: 42,
        newest: 42,
      })
    }),
  )

  it.effect('counts a message that is upserted again once', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      const chat = chatOf('sum-replace')
      yield* store.upsert([message(chat, 'R', 10), message(chat, 'S', 20)])
      yield* store.upsert([message(chat, 'R', 30, { status: 5 })])
      assert.deepStrictEqual(yield* store.summary, {
        messages: 2,
        chats: 1,
        oldest: 20,
        newest: 30,
      })
    }),
  )

  it.effect('follows deletes in the counts and the timestamps', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      const first = message(chatOf('sum-first'), 'F1', 10)
      const firstLater = message(chatOf('sum-first'), 'F2', 20)
      const second = message(chatOf('sum-second'), 'S1', 30)
      yield* store.upsert([first, firstLater, second])
      assert.deepStrictEqual(yield* store.summary, {
        messages: 3,
        chats: 2,
        oldest: 10,
        newest: 30,
      })

      yield* store.delete([first.key])
      assert.deepStrictEqual(yield* store.summary, {
        messages: 2,
        chats: 2,
        oldest: 20,
        newest: 30,
      })

      // the chat's last message goes: the chat no longer counts
      yield* store.delete([second.key])
      assert.deepStrictEqual(yield* store.summary, {
        messages: 1,
        chats: 1,
        oldest: 20,
        newest: 20,
      })

      yield* store.delete([firstLater.key])
      assert.deepStrictEqual(yield* store.summary, { messages: 0, chats: 0 })
    }),
  )

  it.effect('returns timestamps past 2038 as numbers', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      const chat = chatOf('sum-future')
      // 2^31 does not fit a 32-bit integer; 4_102_444_800 is the year 2100
      yield* store.upsert([
        message(chat, 'F1', 2_147_483_648),
        message(chat, 'F2', 4_102_444_800),
      ])
      const summary = yield* store.summary
      assert.strictEqual(summary.oldest, 2_147_483_648)
      assert.strictEqual(summary.newest, 4_102_444_800)
      assert.typeOf(summary.messages, 'number')
      assert.typeOf(summary.chats, 'number')
    }),
  )
}

const sortedIdsOf = (messages: ReadonlyArray<StoredMessage>) =>
  idsOf(messages).sort()

// These read across chats, so they run over a store of their own too.
const incomingBehaviours = (it: Vitest.MethodsNonLive<MessageStore>) => {
  it.effect('reads the incoming messages of every chat from a time on', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      yield* store.upsert([
        message(chatOf('since-a'), 'OLD', 99),
        message(chatOf('since-a'), 'EDGE', 100),
        message(chatOf('since-a'), 'NEW', 150),
        message(chatOf('since-b'), 'OTHER', 200),
      ])

      assert.deepStrictEqual(sortedIdsOf(yield* store.incomingSince(100)), [
        'EDGE',
        'NEW',
        'OTHER',
      ])
      assert.deepStrictEqual(sortedIdsOf(yield* store.incomingSince(0)), [
        'EDGE',
        'NEW',
        'OLD',
        'OTHER',
      ])
      assert.deepStrictEqual(yield* store.incomingSince(201), [])
    }),
  )

  it.effect('leaves out what I sent', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      const chat = chatOf('since-mine')
      const theirs = message(chat, 'SAME', 10)
      yield* store.upsert([
        theirs,
        { ...theirs, key: { ...theirs.key, fromMe: true } },
        message(chat, 'THEIRS', 20),
        {
          ...message(chat, 'MINE', 30),
          key: { remoteJid: chat, fromMe: true, id: 'MINE' },
        },
      ])

      assert.deepStrictEqual(sortedIdsOf(yield* store.incomingSince(0)), [
        'SAME',
        'THEIRS',
      ])
    }),
  )

  it.effect('returns the messages whole, whatever their address', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      const full: StoredMessage = {
        key: {
          remoteJid: 'group@g.us',
          fromMe: false,
          id: 'WHOLE',
          participant: 'p@lid',
        },
        timestamp: 2_147_483_648,
        status: 3,
        pushName: 'Ann',
        message: bytes(32, 7),
      }
      yield* store.upsert([full])

      assert.deepStrictEqual(yield* store.incomingSince(2_147_483_648), [full])
    }),
  )

  it.effect('follows deletes and replacements', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      const chat = chatOf('since-changes')
      const moved = message(chat, 'MOVED', 10)
      const gone = message(chat, 'GONE', 20)
      yield* store.upsert([moved, gone])
      yield* store.upsert([{ ...moved, timestamp: 30 }])
      yield* store.delete([gone.key])

      assert.deepStrictEqual(idsOf(yield* store.incomingSince(25)), ['MOVED'])
      assert.deepStrictEqual(idsOf(yield* store.incomingSince(0)), ['MOVED'])
    }),
  )
}

const clearBehaviours = (it: Vitest.MethodsNonLive<MessageStore>) => {
  it.effect('forgets every message of every chat', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      const [one, two] = ['clear-one', 'clear-two'].map(chatOf)
      const stored = [
        message(one!, 'A', 1),
        message(one!, 'B', 2),
        message(two!, 'A', 3),
        {
          ...message(two!, 'A', 4),
          key: { remoteJid: two!, fromMe: true, id: 'A', participant: 'p@lid' },
        },
      ]
      yield* store.upsert(stored)
      assert.strictEqual((yield* store.summary).messages, 4)

      yield* store.clear

      assert.deepStrictEqual(yield* store.summary, { messages: 0, chats: 0 })
      assert.deepStrictEqual(yield* store.list(one!), [])
      assert.deepStrictEqual(yield* store.list(two!), [])
      for (const found of stored) {
        assert.isTrue(Option.isNone(yield* store.get(found.key)))
      }
    }),
  )

  it.effect('forgets a large store', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      const chat = chatOf('clear-bulk')
      yield* store.upsert(
        Array.from({ length: 1_200 }, (_, i) => message(chat, `B${i}`, i + 1)),
      )
      assert.strictEqual((yield* store.summary).messages, 1_200)
      yield* store.clear
      assert.deepStrictEqual(yield* store.list(chat), [])
      assert.strictEqual((yield* store.summary).messages, 0)
    }),
  )

  it.effect('clears a store that is already empty', () =>
    Effect.gen(function* () {
      const store = yield* emptied
      yield* store.clear
      assert.deepStrictEqual(yield* store.summary, { messages: 0, chats: 0 })
    }),
  )

  it.effect('keeps working after a clear', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('clear-after')
      yield* store.upsert([message(chat, 'OLD', 1), message(chat, 'OLDER', 2)])
      yield* store.clear

      const fresh = message(chat, 'NEW', 9, { pushName: 'Again' })
      const other = message(chat, 'NEXT', 10)
      yield* store.upsert([fresh, other])
      assert.deepStrictEqual(
        Option.getOrUndefined(yield* store.get(fresh.key)),
        fresh,
      )
      assert.deepStrictEqual(idsOf(yield* store.list(chat)), ['NEXT', 'NEW'])
      assert.isTrue(
        Option.isNone(yield* store.get(message(chat, 'OLD', 1).key)),
      )

      yield* store.updateStatus(fresh.key, 4)
      assert.strictEqual(
        Option.getOrUndefined(yield* store.get(fresh.key))?.status,
        4,
      )

      yield* store.delete([other.key])
      assert.deepStrictEqual(yield* store.summary, {
        messages: 1,
        chats: 1,
        oldest: 9,
        newest: 9,
      })
    }),
  )

  it.effect('waits for a write that is under way', () =>
    Effect.gen(function* () {
      const store = yield* MessageStore
      const chat = chatOf('clear-race')
      yield* store.upsert([message(chat, 'RACE', 1)])
      // the status updates and the clear all take the write permit, so the
      // clear never lands between an update's read and its write
      yield* Effect.all(
        [
          ...[1, 2, 3, 4].map(status =>
            store.updateStatus(message(chat, 'RACE', 1).key, status),
          ),
          store.clear,
        ],
        { concurrency: 'unbounded', discard: true },
      )
      assert.deepStrictEqual(yield* store.summary, { messages: 0, chats: 0 })
      assert.isTrue(
        Option.isNone(yield* store.get(message(chat, 'RACE', 1).key)),
      )
    }),
  )
}

const sqlSummaryBehaviours = (
  it: Vitest.MethodsNonLive<MessageStore | SqlClient.SqlClient>,
) => {
  it.effect('fails with MessageStoreError when the database does', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const store = yield* MessageStore
      yield* sql`ALTER TABLE wa_messages RENAME TO wa_messages_gone`
      const failures = yield* Effect.all(
        [
          Effect.flip(store.summary),
          Effect.flip(store.clear),
          Effect.flip(store.incomingSince(0)),
        ],
        { concurrency: 1 },
      ).pipe(
        Effect.ensuring(
          Effect.orDie(sql`ALTER TABLE wa_messages_gone RENAME TO wa_messages`),
        ),
      )
      for (const error of failures) {
        assert.instanceOf(error, MessageStoreError)
        assert.isDefined(error.cause)
      }
      assert.deepStrictEqual(
        failures.map(error => error.reason),
        ['summarise messages', 'clear messages', 'list incoming messages'],
      )
    }),
  )
}

describe('MessageStore', () => {
  it('re-exports the MessageKey of AuthCreds', () => {
    assert.strictEqual(MessageKey, MessageKeyFromCreds)
  })
})

// Search looks at the whole store, so it gets a store of its own.
const ownStoreOptions = { timeout: '60 seconds' } as const

// One in-memory Postgres serves every block in this file.
const memoMap = Layer.makeMemoMapUnsafe()
const pglite = PgliteClient.layer({ dataDir: 'memory://' })
const options = { memoMap, timeout: '60 seconds' } as const

layer(MessageStore.layerMemory, options)('MessageStore.layerMemory', it => {
  behaviours(it)
  memoryBehaviours(it)
})

layer(MessageStore.layerSql.pipe(Layer.provideMerge(pglite)), options)(
  'MessageStore.layerSql (pglite)',
  it => {
    behaviours(it)
    sqlBehaviours(it)
  },
)

layer(MessageStore.layerMemory, ownStoreOptions)(
  'MessageStore.layerMemory (search)',
  searchBehaviours,
)

layer(
  MessageStore.layerSql.pipe(
    Layer.provideMerge(PgliteClient.layer({ dataDir: 'memory://' })),
  ),
  ownStoreOptions,
)('MessageStore.layerSql (pglite, search)', searchBehaviours)

// The summary and clear tests look at the whole store, so each block gets a
// store of its own (no shared memo map, and its own in-memory Postgres).
const ownStore = { timeout: '60 seconds' } as const

layer(MessageStore.layerMemory, ownStore)(
  'MessageStore.layerMemory (summary and clear)',
  it => {
    summaryBehaviours(it)
    clearBehaviours(it)
    incomingBehaviours(it)
  },
)

layer(
  MessageStore.layerSql.pipe(
    Layer.provideMerge(PgliteClient.layer({ dataDir: 'memory://' })),
  ),
  ownStore,
)('MessageStore.layerSql (pglite, summary and clear)', it => {
  summaryBehaviours(it)
  clearBehaviours(it)
  incomingBehaviours(it)
  sqlSummaryBehaviours(it)
})
