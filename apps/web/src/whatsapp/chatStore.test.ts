import {
  Array,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Order,
  Record,
  Scope,
  Stream,
  SubscriptionRef,
} from 'effect'
import { SqlClient } from 'effect/sql'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { PgliteClient } from '@effect/sql-pglite'

import { Chat, LastMessage, Mute } from '../domain/chat'
import { type ChatJid, decode } from '../domain/chatJid'
import { MessageContent } from '../domain/chatMessage'
import type { Contact } from '../domain/contact'
import { type Directory, empty, withMe } from '../domain/directory'
import * as PhoneNumber from '../domain/phoneNumber'
import { ChatStore, ChatStoreError } from './chatStore'

// ---------------------------------------------------------------------------
// Fixtures

const jidOf = (user: string, server = 's.whatsapp.net'): ChatJid =>
  Option.getOrThrow(decode(`${user}@${server}`))

const ANN = jidOf('5491112345678')
const BOB = jidOf('5491187654321')
const CAT = jidOf('5491100000003')

const chatOf = (jid: ChatJid, patch: Partial<Chat> = {}): Chat => ({
  jid,
  kind: 'Person',
  maybeName: Option.some('Ann "the" Fox'),
  unreadCount: 2,
  isArchived: false,
  maybePinnedAt: Option.some(1_700_000_100),
  mute: Mute.Muted({ maybeUntil: Option.some(1_700_100_000) }),
  isReadOnly: false,
  maybeLastMessage: Option.some<LastMessage>({
    key: { remoteJid: jid, fromMe: false, id: 'M1' },
    timestamp: 1_700_000_050,
    isFromMe: false,
    maybeSender: Option.some(jid),
    status: 'Read',
    content: MessageContent.Text({ text: "it's 'quoted' and \"escaped\"" }),
  }),
  lastActivityAt: 1_700_000_050,
  isHistoryComplete: false,
  ...patch,
})

const contactOf = (jid: ChatJid, lid: ChatJid): Contact => ({
  jid,
  maybeLid: Option.some(lid),
  maybePhoneNumber: PhoneNumber.fromJid(jid),
  maybeSavedName: Option.some('Ann'),
  maybePushName: Option.none(),
  maybeVerifiedName: Option.none(),
})

const LID = jidOf('1234567890123', 'lid')

const withChat =
  (chat: Chat) =>
  (directory: Directory): Directory => ({
    ...directory,
    chats: Record.set(directory.chats, chat.jid, chat),
  })

const withoutChat =
  (jid: ChatJid) =>
  (directory: Directory): Directory => ({
    ...directory,
    chats: Record.remove(directory.chats, jid),
  })

const withContact =
  (contact: Contact) =>
  (directory: Directory): Directory => ({
    ...directory,
    contacts: Record.set(directory.contacts, contact.jid, contact),
  })

const withMapping =
  (lid: ChatJid, pn: ChatJid) =>
  (directory: Directory): Directory => ({
    ...directory,
    lidToPn: Record.set(directory.lidToPn, lid, pn),
  })

const chatKeys = (directory: Directory): ReadonlyArray<string> =>
  Array.sort(Record.keys(directory.chats), Order.String)

// ---------------------------------------------------------------------------
// Runners

/** Runs an effect against a fresh, empty store. */
type Run = <A, E>(effect: Effect.Effect<A, E, ChatStore>) => Promise<A>

/** Like `Run`, for an effect that also reaches the database behind the store. */
type RunSql = <A, E>(
  effect: Effect.Effect<A, E, ChatStore | SqlClient.SqlClient | Scope.Scope>,
) => Promise<A>

const runMemory: Run = effect =>
  Effect.runPromise(Effect.provide(effect, ChatStore.layerMemory))

// One in-memory Postgres serves every SQL test; each test builds its store
// over freshly created tables.
const scope = Scope.makeUnsafe()
const sqlClient = Deferred.makeUnsafe<SqlClient.SqlClient>()

/** Drops the tables, so a test builds its store over an empty database, whatever the one before left in it. */
const dropTables = (client: SqlClient.SqlClient) =>
  Effect.forEach(
    ['app_chats', 'app_contacts', 'app_lid_mappings', 'app_me'],
    table => client`DROP TABLE IF EXISTS ${client(table)}`,
    { discard: true },
  ).pipe(Effect.orDie)

const runSql: RunSql = effect =>
  Effect.runPromise(
    Deferred.await(sqlClient).pipe(
      Effect.flatMap(client =>
        dropTables(client).pipe(
          Effect.andThen(
            effect.pipe(Effect.scoped, Effect.provide(ChatStore.layerSql)),
          ),
          Effect.provideService(SqlClient.SqlClient, client),
        ),
      ),
    ),
  )

// ---------------------------------------------------------------------------
// The suite both layers pass

const behaviours = (run: Run) => {
  it('starts empty and keeps what an update applies', () =>
    run(
      Effect.gen(function* () {
        const store = yield* ChatStore
        expect(yield* SubscriptionRef.get(store.directory)).toEqual(empty())

        const next = yield* store.update(withChat(chatOf(ANN)))

        expect(chatKeys(next)).toEqual([ANN])
        expect(yield* SubscriptionRef.get(store.directory)).toBe(next)
      }),
    ))

  it('publishes the current value first, then every update', () =>
    run(
      Effect.gen(function* () {
        const store = yield* ChatStore
        const ready = yield* Deferred.make<void>()

        const seen = yield* SubscriptionRef.changes(store.directory).pipe(
          Stream.tap(() => Deferred.succeed(ready, undefined)),
          Stream.take(3),
          Stream.runCollect,
          Effect.forkChild,
        )
        yield* Deferred.await(ready)
        yield* store.update(withChat(chatOf(ANN)))
        yield* store.update(withChat(chatOf(BOB)))

        const snapshots = yield* Fiber.join(seen)

        expect(Array.map(snapshots, chatKeys)).toEqual([[], [ANN], [ANN, BOB]])
      }),
    ))

  it('applies two concurrent updates, both of them', () =>
    run(
      Effect.gen(function* () {
        const store = yield* ChatStore

        yield* Effect.all(
          [
            store.update(withChat(chatOf(ANN))),
            store.update(withChat(chatOf(BOB))),
          ],
          { concurrency: 'unbounded', discard: true },
        )

        expect(chatKeys(yield* SubscriptionRef.get(store.directory))).toEqual([
          ANN,
          BOB,
        ])
      }),
    ))

  it('applies many concurrent updates one after the other', () =>
    run(
      Effect.gen(function* () {
        const store = yield* ChatStore
        const jids = Array.makeBy(25, index =>
          jidOf(`54911000000${String(index).padStart(2, '0')}`),
        )

        yield* Effect.forEach(
          jids,
          jid => store.update(withChat(chatOf(jid))),
          { concurrency: 'unbounded', discard: true },
        )

        expect(
          chatKeys(yield* SubscriptionRef.get(store.directory)),
        ).toHaveLength(25)
      }),
    ))

  it('fails an update whose change throws and publishes nothing', () =>
    run(
      Effect.gen(function* () {
        const store = yield* ChatStore
        const before = yield* store.update(withChat(chatOf(ANN)))

        const error = yield* Effect.flip(
          store.update(() => {
            throw new Error('boom')
          }),
        )

        expect(error).toBeInstanceOf(ChatStoreError)
        expect(error.reason).toBe('apply change')
        expect(yield* SubscriptionRef.get(store.directory)).toBe(before)

        // the store still takes updates afterwards
        const after = yield* store.update(withChat(chatOf(BOB)))
        expect(chatKeys(after)).toEqual([ANN, BOB])
      }),
    ))

  it('keeps who we are', () =>
    run(
      Effect.gen(function* () {
        const store = yield* ChatStore
        const me = { id: '5491112345678@s.whatsapp.net', name: 'Ann' }

        const next = yield* store.update(directory =>
          withMe(directory, Option.some(me)),
        )

        expect(next.maybeMe).toEqual(Option.some(me))
      }),
    ))

  it('clear empties the directory and publishes the empty one', () =>
    run(
      Effect.gen(function* () {
        const store = yield* ChatStore
        yield* store.update(withChat(chatOf(ANN)))
        yield* store.update(withContact(contactOf(ANN, LID)))
        yield* store.update(withMapping(LID, ANN))
        yield* store.update(directory =>
          withMe(directory, Option.some({ id: ANN })),
        )

        yield* store.clear

        expect(yield* SubscriptionRef.get(store.directory)).toEqual(empty())
        // the store still works after a clear
        const after = yield* store.update(withChat(chatOf(BOB)))
        expect(chatKeys(after)).toEqual([BOB])
      }),
    ))
}

describe('ChatStore.layerMemory', () => {
  behaviours(runMemory)
})

// ---------------------------------------------------------------------------
// What only the SQL layer does

const Rows = {
  jids: (table: 'app_chats' | 'app_contacts') =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{
        readonly jid: string
      }>`SELECT jid FROM ${sql(table)} ORDER BY jid`
      return Array.map(rows, row => row.jid)
    }),
  dataOf: (table: 'app_chats' | 'app_contacts', jid: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{
        readonly data: string
      }>`SELECT data FROM ${sql(table)} WHERE jid = ${jid}`
      return Array.map(rows, row => row.data)
    }),
}

/** A second store built over the same database: what a reload sees. */
const reload = Layer.build(Layer.fresh(ChatStore.layerSql)).pipe(
  Effect.map(context => Context.get(context, ChatStore)),
)

describe('ChatStore.layerSql (pglite)', () => {
  beforeAll(
    () =>
      Effect.runPromise(
        Layer.buildWithScope(
          PgliteClient.layer({ dataDir: 'memory://' }),
          scope,
        ).pipe(
          Effect.flatMap(context =>
            Deferred.succeed(
              sqlClient,
              Context.get(context, SqlClient.SqlClient),
            ),
          ),
        ),
      ),
    60_000,
  )

  afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)), 60_000)

  behaviours(runSql)

  it('reloads what the first store wrote', () =>
    runSql(
      Effect.gen(function* () {
        const store = yield* ChatStore
        yield* store.update(withChat(chatOf(ANN)))
        yield* store.update(
          withChat(
            chatOf(BOB, {
              kind: 'Group',
              maybeName: Option.none(),
              maybePinnedAt: Option.none(),
              mute: Mute.NotMuted(),
              maybeLastMessage: Option.none(),
            }),
          ),
        )
        yield* store.update(withContact(contactOf(ANN, LID)))
        yield* store.update(withMapping(LID, ANN))
        const written = yield* store.update(directory =>
          withMe(directory, Option.some({ id: ANN, lid: LID, name: 'Ann' })),
        )

        const again = yield* reload
        const reloaded = yield* SubscriptionRef.get(again.directory)

        expect(reloaded).toEqual(written)
        expect(reloaded.chats[ANN]).toEqual(chatOf(ANN))
        expect(reloaded.maybeMe).toEqual(
          Option.some({ id: ANN, lid: LID, name: 'Ann' }),
        )
      }),
    ))

  it('reads a chat stored before it knew whether its history is complete as not complete', () =>
    runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ChatStore
        yield* store.update(withChat(chatOf(ANN, { isHistoryComplete: true })))
        const complete = yield* SubscriptionRef.get((yield* reload).directory)
        expect(complete.chats[ANN]?.isHistoryComplete).toBe(true)

        // The row as it was written before the field existed.
        const [annData = ''] = yield* Rows.dataOf('app_chats', ANN)
        const { isHistoryComplete: _flag, ...older } = JSON.parse(annData)
        yield* sql`UPDATE app_chats SET data = ${JSON.stringify(older)} WHERE jid = ${ANN}`

        const reloaded = yield* SubscriptionRef.get((yield* reload).directory)
        expect(reloaded.chats[ANN]).toEqual(chatOf(ANN))
      }),
    ))

  it('writes only the rows an update changed', () =>
    runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ChatStore
        yield* store.update(withChat(chatOf(ANN)))
        yield* store.update(withChat(chatOf(BOB)))
        // a marker no write of ours would produce
        yield* sql`UPDATE app_chats SET data = 'untouched' WHERE jid = ${BOB}`

        yield* store.update(withChat(chatOf(ANN, { unreadCount: 9 })))

        expect(yield* Rows.dataOf('app_chats', BOB)).toEqual(['untouched'])
        const [annData] = yield* Rows.dataOf('app_chats', ANN)
        expect(annData).toContain('"unreadCount":9')
      }),
    ))

  it('writes nothing for an update that changed nothing', () =>
    runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ChatStore
        yield* store.update(withChat(chatOf(ANN)))
        yield* sql`UPDATE app_chats SET data = 'untouched' WHERE jid = ${ANN}`

        yield* store.update(directory => directory)

        expect(yield* Rows.dataOf('app_chats', ANN)).toEqual(['untouched'])
      }),
    ))

  it('deletes the row of a removed chat', () =>
    runSql(
      Effect.gen(function* () {
        const store = yield* ChatStore
        yield* store.update(withChat(chatOf(ANN)))
        yield* store.update(withChat(chatOf(BOB)))
        yield* store.update(withChat(chatOf(CAT)))

        yield* store.update(withoutChat(ANN))

        expect(yield* Rows.jids('app_chats')).toEqual([CAT, BOB])
        const again = yield* reload
        expect(chatKeys(yield* SubscriptionRef.get(again.directory))).toEqual([
          CAT,
          BOB,
        ])
      }),
    ))

  it('upserts, replaces and removes contacts and LID mappings', () =>
    runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ChatStore
        yield* store.update(withContact(contactOf(ANN, LID)))
        yield* store.update(withMapping(LID, ANN))
        yield* store.update(withMapping(LID, BOB))

        const rows = yield* sql<{
          readonly lid: string
          readonly pn: string
        }>`SELECT lid, pn FROM app_lid_mappings`
        expect(rows).toEqual([{ lid: LID, pn: BOB }])
        expect(yield* Rows.jids('app_contacts')).toEqual([ANN])

        yield* store.update(directory => ({
          ...directory,
          contacts: {},
          lidToPn: {},
        }))

        expect(yield* Rows.jids('app_contacts')).toEqual([])
        expect(yield* sql`SELECT lid FROM app_lid_mappings`).toHaveLength(0)
      }),
    ))

  it('round-trips who we are, and forgets it', () =>
    runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ChatStore
        const me = { id: ANN, name: 'Ann' }

        yield* store.update(directory => withMe(directory, Option.some(me)))
        const first = yield* reload
        expect((yield* SubscriptionRef.get(first.directory)).maybeMe).toEqual(
          Option.some(me),
        )

        yield* store.update(directory =>
          withMe(directory, Option.some({ id: ANN })),
        )
        const second = yield* reload
        expect((yield* SubscriptionRef.get(second.directory)).maybeMe).toEqual(
          Option.some({ id: ANN }),
        )
        expect(yield* sql`SELECT id FROM app_me`).toHaveLength(1)

        yield* store.update(directory => withMe(directory, Option.none()))
        expect(yield* sql`SELECT id FROM app_me`).toHaveLength(0)
        const third = yield* reload
        expect((yield* SubscriptionRef.get(third.directory)).maybeMe).toEqual(
          Option.none(),
        )
      }),
    ))

  it('empties every table on clear', () =>
    runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ChatStore
        yield* store.update(withChat(chatOf(ANN)))
        yield* store.update(withContact(contactOf(ANN, LID)))
        yield* store.update(withMapping(LID, ANN))
        yield* store.update(directory =>
          withMe(directory, Option.some({ id: ANN })),
        )

        yield* store.clear

        expect(yield* sql`SELECT jid FROM app_chats`).toHaveLength(0)
        expect(yield* sql`SELECT jid FROM app_contacts`).toHaveLength(0)
        expect(yield* sql`SELECT lid FROM app_lid_mappings`).toHaveLength(0)
        expect(yield* sql`SELECT id FROM app_me`).toHaveLength(0)
        const again = yield* reload
        expect(yield* SubscriptionRef.get(again.directory)).toEqual(empty())
      }),
    ))

  it('publishes nothing when the write fails', () =>
    runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ChatStore
        const before = yield* store.update(withChat(chatOf(ANN)))

        yield* sql`DROP TABLE app_chats`
        const error = yield* Effect.flip(
          store.update(withChat(chatOf(BOB))),
        ).pipe(
          Effect.ensuring(
            sql`CREATE TABLE IF NOT EXISTS app_chats (jid TEXT PRIMARY KEY, data TEXT)`.pipe(
              Effect.orDie,
            ),
          ),
        )

        expect(error).toBeInstanceOf(ChatStoreError)
        expect(error.reason).toBe('save directory')
        expect(yield* SubscriptionRef.get(store.directory)).toBe(before)
      }),
    ))

  it('fails to build when a row does not decode', () =>
    runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO app_chats (jid, data) VALUES (${ANN}, 'not json')`

        const error = yield* Effect.flip(reload).pipe(
          Effect.ensuring(sql`DELETE FROM app_chats`.pipe(Effect.orDie)),
        )

        expect(error).toBeInstanceOf(ChatStoreError)
        expect(error.reason).toBe('decode chats')
        expect(error.cause).toBeDefined()
      }),
    ))
})
