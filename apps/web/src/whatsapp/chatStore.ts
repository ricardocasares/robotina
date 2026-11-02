import {
  Array,
  Context,
  Effect,
  Equal,
  Layer,
  Option,
  Record,
  Schema,
  Semaphore,
  SubscriptionRef,
} from 'effect'
import { SqlClient } from 'effect/sql'

import { Me } from '@robotina/whatsapp'

import { Chat } from '../domain/chat'
import { ChatJid } from '../domain/chatJid'
import { Contact } from '../domain/contact'
import { Directory, empty } from '../domain/directory'

/**
 * The `Directory` the browser keeps: every chat and contact, held in memory
 * for the UI and persisted row by row so a reload starts where the last
 * visit ended. `update` applies one change at a time, writes what the change
 * touched and publishes the new snapshot on `directory.changes`.
 */

export class ChatStoreError extends Schema.TaggedError<ChatStoreError>()(
  'ChatStoreError',
  {
    reason: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

export interface ChatStoreService {
  /** The current snapshot; `.changes` emits it and every later one. */
  readonly directory: SubscriptionRef.SubscriptionRef<Directory>
  /** Applies `change` to the snapshot, persists the rows it touched and publishes the result. One at a time. */
  update(
    change: (directory: Directory) => Directory,
  ): Effect.Effect<Directory, ChatStoreError>
  /** Forgets every chat and contact, in memory and on disk. */
  readonly clear: Effect.Effect<void, ChatStoreError>
}

const failed = (reason: string) => (cause: unknown) =>
  new ChatStoreError({ reason, cause })

// ---------------------------------------------------------------------------
// Codecs: a record is one row of JSON text

/**
 * `Option` fields are not JSON on their own (the plain codec would write the
 * instance's `toJSON`), so the JSON codec of each Schema goes between the
 * record and the text.
 */
const chatCodec = Schema.fromJsonString(Schema.toCodecJson(Chat))
const contactCodec = Schema.fromJsonString(Schema.toCodecJson(Contact))
const meCodec = Schema.fromJsonString(Schema.toCodecJson(Me))

/** Rows of `SELECT jid, data ...`; drivers return untyped rows, so validate them. */
const JsonRows = Schema.Array(
  Schema.Struct({ jid: Schema.String, data: Schema.String }),
)

const MeRows = Schema.Array(Schema.Struct({ data: Schema.String }))

const LidMappingRows = Schema.Array(
  Schema.Struct({ lid: Schema.String, pn: ChatJid }),
)

// ---------------------------------------------------------------------------
// The difference between two snapshots

/**
 * What one `update` changed in a record keyed by JID. The reducers build
 * records with `Record.set`, so an entry whose value is the same object in
 * both snapshots was untouched.
 */
interface Difference<A> {
  readonly upserts: ReadonlyArray<readonly [string, A]>
  readonly deletes: ReadonlyArray<string>
}

const differenceOf = <A>(
  current: Readonly<Record<string, A>>,
  next: Readonly<Record<string, A>>,
): Difference<A> => ({
  upserts: Array.filter(
    Record.toEntries(next),
    ([key, value]) =>
      !Option.exists(Record.get(current, key), existing => existing === value),
  ),
  deletes: Array.filter(Record.keys(current), key => !Record.has(next, key)),
})

const hasChanges = <A>({ upserts, deletes }: Difference<A>): boolean =>
  Array.isReadonlyArrayNonEmpty(upserts) ||
  Array.isReadonlyArrayNonEmpty(deletes)

/** A row ready to write: the key and the JSON text of the value. */
interface JsonRow {
  readonly key: string
  readonly data: string
}

/** The rows of one table an `update` writes and removes. */
interface RowChanges {
  readonly upserts: ReadonlyArray<JsonRow>
  readonly deletes: ReadonlyArray<string>
}

/** One snapshot-to-snapshot change, encoded and ready for the database. */
interface Writes {
  readonly chats: RowChanges
  readonly contacts: RowChanges
  readonly lidMappings: Difference<ChatJid>
  /** `Some` when `maybeMe` changed: the text to write, or `None` to delete the row. */
  readonly maybeMe: Option.Option<Option.Option<string>>
}

const encodeRows = <A>(
  codec: Schema.Codec<A, string>,
  reason: string,
  upserts: ReadonlyArray<readonly [string, A]>,
): Effect.Effect<ReadonlyArray<JsonRow>, ChatStoreError> =>
  Effect.forEach(upserts, ([key, value]) =>
    Schema.encodeEffect(codec)(value).pipe(
      Effect.map((data): JsonRow => ({ key, data })),
    ),
  ).pipe(Effect.mapError(failed(reason)))

const encodeMe = (
  maybeMe: Option.Option<Me>,
): Effect.Effect<Option.Option<string>, ChatStoreError> =>
  Option.match(maybeMe, {
    onNone: () => Effect.succeed(Option.none<string>()),
    onSome: me =>
      Schema.encodeEffect(meCodec)(me).pipe(
        Effect.map(Option.some),
        Effect.mapError(failed('encode me')),
      ),
  })

/** `None` when `next` differs from `current` in nothing that is persisted. */
const writesOf = (
  current: Directory,
  next: Directory,
): Effect.Effect<Option.Option<Writes>, ChatStoreError> =>
  Effect.gen(function* () {
    const chats = differenceOf(current.chats, next.chats)
    const contacts = differenceOf(current.contacts, next.contacts)
    const lidMappings = differenceOf(current.lidToPn, next.lidToPn)
    const isMeChanged = !Equal.equals(current.maybeMe, next.maybeMe)

    if (
      !hasChanges(chats) &&
      !hasChanges(contacts) &&
      !hasChanges(lidMappings) &&
      !isMeChanged
    ) {
      return Option.none<Writes>()
    }

    return Option.some<Writes>({
      chats: {
        upserts: yield* encodeRows(chatCodec, 'encode chats', chats.upserts),
        deletes: chats.deletes,
      },
      contacts: {
        upserts: yield* encodeRows(
          contactCodec,
          'encode contacts',
          contacts.upserts,
        ),
        deletes: contacts.deletes,
      },
      lidMappings,
      maybeMe: isMeChanged
        ? Option.some(yield* encodeMe(next.maybeMe))
        : Option.none(),
    })
  })

// ---------------------------------------------------------------------------
// Backends: what the memory and SQL layers do differently

interface Backend {
  /** Writes what `next` changed since `current`; fails without having written anything. */
  readonly persist: (
    current: Directory,
    next: Directory,
  ) => Effect.Effect<void, ChatStoreError>
  /** Forgets every row. */
  readonly clear: Effect.Effect<void, ChatStoreError>
}

const memoryBackend: Backend = {
  persist: () => Effect.void,
  clear: Effect.void,
}

/**
 * Bound parameters allowed per statement. SQLite builds before 3.32 cap a
 * statement at 999, so batches are sized to stay below that everywhere.
 */
const PARAMETER_BUDGET = 900

/** Splits `items` so a statement binding `paramsPerItem` each stays in budget; every batch is non-empty. */
const batches = <A>(
  items: ReadonlyArray<A>,
  paramsPerItem: number,
): ReadonlyArray<Array.NonEmptyReadonlyArray<A>> =>
  Array.chunksOf(
    items,
    Math.max(1, Math.floor(PARAMETER_BUDGET / paramsPerItem)),
  )

const ME_ID = 'me'

type JsonTable = 'app_chats' | 'app_contacts'

const makeSqlBackend: Effect.Effect<
  Backend & { readonly load: Effect.Effect<Directory, ChatStoreError> },
  ChatStoreError,
  SqlClient.SqlClient
> = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`CREATE TABLE IF NOT EXISTS app_chats (jid TEXT PRIMARY KEY, data TEXT)`.pipe(
    Effect.andThen(
      sql`CREATE TABLE IF NOT EXISTS app_contacts (jid TEXT PRIMARY KEY, data TEXT)`,
    ),
    Effect.andThen(
      sql`CREATE TABLE IF NOT EXISTS app_lid_mappings (lid TEXT PRIMARY KEY, pn TEXT)`,
    ),
    Effect.andThen(
      sql`CREATE TABLE IF NOT EXISTS app_me (id TEXT PRIMARY KEY, data TEXT)`,
    ),
    Effect.mapError(failed('create tables')),
  )

  // Loading

  const loadJsonRecord = <A>(
    table: JsonTable,
    codec: Schema.Codec<A, string>,
    label: string,
  ): Effect.Effect<Record<string, A>, ChatStoreError> =>
    sql`SELECT jid, data FROM ${sql(table)}`.pipe(
      Effect.mapError(failed(`load ${label}`)),
      Effect.flatMap(rows =>
        Schema.decodeUnknownEffect(JsonRows)(rows).pipe(
          Effect.flatMap(decoded =>
            Effect.forEach(decoded, ({ jid, data }) =>
              Schema.decodeEffect(codec)(data).pipe(
                Effect.map((value): readonly [string, A] => [jid, value]),
              ),
            ),
          ),
          Effect.map(Record.fromEntries),
          Effect.mapError(failed(`decode ${label}`)),
        ),
      ),
    )

  const loadLidMappings: Effect.Effect<
    Record<string, ChatJid>,
    ChatStoreError
  > = sql`SELECT lid, pn FROM app_lid_mappings`.pipe(
    Effect.mapError(failed('load lid mappings')),
    Effect.flatMap(rows =>
      Schema.decodeUnknownEffect(LidMappingRows)(rows).pipe(
        Effect.map(decoded =>
          Record.fromEntries(Array.map(decoded, ({ lid, pn }) => [lid, pn])),
        ),
        Effect.mapError(failed('decode lid mappings')),
      ),
    ),
  )

  const loadMe: Effect.Effect<
    Option.Option<Me>,
    ChatStoreError
  > = sql`SELECT data FROM app_me WHERE id = ${ME_ID}`.pipe(
    Effect.mapError(failed('load me')),
    Effect.flatMap(rows =>
      Schema.decodeUnknownEffect(MeRows)(rows).pipe(
        Effect.flatMap(decoded =>
          Option.match(Array.head(decoded), {
            onNone: () => Effect.succeedNone,
            onSome: ({ data }) =>
              Effect.map(Schema.decodeEffect(meCodec)(data), Option.some),
          }),
        ),
        Effect.mapError(failed('decode me')),
      ),
    ),
  )

  const load: Effect.Effect<Directory, ChatStoreError> = Effect.all({
    chats: loadJsonRecord('app_chats', chatCodec, 'chats'),
    contacts: loadJsonRecord('app_contacts', contactCodec, 'contacts'),
    lidToPn: loadLidMappings,
    maybeMe: loadMe,
  })

  // Writing

  const upsertJsonRows = (table: JsonTable, rows: ReadonlyArray<JsonRow>) =>
    Effect.forEach(
      batches(rows, 2),
      batch =>
        sql`INSERT INTO ${sql(table)} ${sql.insert(
          Array.map(batch, ({ key, data }) => ({ jid: key, data })),
        )} ON CONFLICT (jid) DO UPDATE SET data = EXCLUDED.data`,
      { discard: true },
    )

  const deleteKeys = (
    table: JsonTable | 'app_lid_mappings',
    column: 'jid' | 'lid',
    keys: ReadonlyArray<string>,
  ) =>
    Effect.forEach(
      batches(keys, 1),
      batch =>
        sql`DELETE FROM ${sql(table)} WHERE ${sql(column)} IN ${sql.in(batch)}`,
      { discard: true },
    )

  const upsertLidMappings = (
    upserts: ReadonlyArray<readonly [string, ChatJid]>,
  ) =>
    Effect.forEach(
      batches(upserts, 2),
      batch =>
        sql`INSERT INTO app_lid_mappings ${sql.insert(
          Array.map(batch, ([lid, pn]) => ({ lid, pn })),
        )} ON CONFLICT (lid) DO UPDATE SET pn = EXCLUDED.pn`,
      { discard: true },
    )

  const writeMe = (maybeData: Option.Option<string>) =>
    Option.match(maybeData, {
      onNone: () => sql`DELETE FROM app_me WHERE id = ${ME_ID}`,
      onSome: data =>
        sql`INSERT INTO app_me (id, data) VALUES (${ME_ID}, ${data}) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
    })

  const write = (writes: Writes) =>
    sql
      .withTransaction(
        Effect.all(
          [
            upsertJsonRows('app_chats', writes.chats.upserts),
            deleteKeys('app_chats', 'jid', writes.chats.deletes),
            upsertJsonRows('app_contacts', writes.contacts.upserts),
            deleteKeys('app_contacts', 'jid', writes.contacts.deletes),
            upsertLidMappings(writes.lidMappings.upserts),
            deleteKeys('app_lid_mappings', 'lid', writes.lidMappings.deletes),
            Option.match(writes.maybeMe, {
              onNone: () => Effect.void,
              onSome: writeMe,
            }),
          ],
          { discard: true },
        ),
      )
      .pipe(Effect.mapError(failed('save directory')))

  const persist = (current: Directory, next: Directory) =>
    writesOf(current, next).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.void,
          onSome: write,
        }),
      ),
    )

  const clear = sql
    .withTransaction(
      Effect.all(
        [
          sql`DELETE FROM app_chats`,
          sql`DELETE FROM app_contacts`,
          sql`DELETE FROM app_lid_mappings`,
          sql`DELETE FROM app_me`,
        ],
        { discard: true },
      ),
    )
    .pipe(Effect.mapError(failed('clear directory')))

  return { load, persist, clear }
})

// ---------------------------------------------------------------------------
// The store

const makeStore = Effect.fnUntraced(function* (
  initial: Directory,
  backend: Backend,
) {
  const directory = yield* SubscriptionRef.make(initial)
  // One change at a time: each reads the snapshot the previous one published.
  const semaphore = yield* Semaphore.make(1)

  const apply = Effect.fn('ChatStore.update')(function* (
    change: (directory: Directory) => Directory,
  ) {
    const current = yield* SubscriptionRef.get(directory)
    const next = yield* Effect.try({
      try: () => change(current),
      catch: failed('apply change'),
    })
    yield* backend.persist(current, next)
    yield* SubscriptionRef.set(directory, next)

    return next
  })

  const clear = Effect.fn('ChatStore.clear')(function* () {
    yield* backend.clear
    yield* SubscriptionRef.set(directory, empty())
  })

  return {
    directory,
    update: change => semaphore.withPermits(1)(apply(change)),
    clear: semaphore.withPermits(1)(clear()),
  } satisfies ChatStoreService
})

const makeMemory: Effect.Effect<ChatStoreService> = makeStore(
  empty(),
  memoryBackend,
)

const makeSql: Effect.Effect<
  ChatStoreService,
  ChatStoreError,
  SqlClient.SqlClient
> = Effect.gen(function* () {
  const { load, persist, clear } = yield* makeSqlBackend
  const initial = yield* load

  return yield* makeStore(initial, { persist, clear })
})

export class ChatStore extends Context.Service<ChatStore, ChatStoreService>()(
  '@robotina/web/ChatStore',
) {
  static readonly layerMemory: Layer.Layer<ChatStore> = Layer.effect(
    ChatStore,
    makeMemory,
  )

  /**
   * Over an `effect/sql` client: creates the tables when missing and loads
   * the directory while building, so the first snapshot is what the last
   * visit left.
   */
  static readonly layerSql: Layer.Layer<
    ChatStore,
    ChatStoreError,
    SqlClient.SqlClient
  > = Layer.effect(ChatStore, makeSql)
}
