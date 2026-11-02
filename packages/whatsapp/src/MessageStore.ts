import {
  Array as Arr,
  Context,
  Effect,
  HashMap,
  Layer,
  Option,
  Order,
  Ref,
  Schema,
  Semaphore,
} from 'effect'
import { SqlClient } from 'effect/sql'

import { MessageKey } from './AuthCreds'
import { Bytes } from './Types'
import { DataRows, batches } from './internal/sqlStore'

export { MessageKey } from './AuthCreds'

/** A persistence failure; `reason` names the operation, `cause` the origin. */
export class MessageStoreError extends Schema.TaggedError<MessageStoreError>()(
  'MessageStoreError',
  {
    reason: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

/** A decrypted message as kept for the consumer and for retry handling. */
export const StoredMessage = Schema.Struct({
  key: MessageKey,
  /** Seconds since the epoch. */
  timestamp: Schema.Int,
  /** A `WebMessageInfo.Status` value. */
  status: Schema.Int,
  pushName: Schema.optionalKey(Schema.String),
  /** The encoded protobuf `Message`. */
  message: Schema.optionalKey(Bytes),
  stubType: Schema.optionalKey(Schema.Int),
  stubParameters: Schema.optionalKey(Schema.Array(Schema.String)),
})
export type StoredMessage = typeof StoredMessage.Type

const storedMessageCodec = Schema.fromJsonString(StoredMessage)

const failed = (reason: string) => (cause: unknown) =>
  new MessageStoreError({ reason, cause })

// ---------------------------------------------------------------------------
// Backends: dumb storage of JSON text, shared by the memory and SQL layers

/** Identifies a message; `participant` is `''` when the key has none. */
interface Address {
  readonly chatJid: string
  readonly id: string
  readonly fromMe: boolean
  readonly participant: string
}

interface Row extends Address {
  readonly timestamp: number
  readonly data: string
}

interface ListQuery {
  readonly chatJid: string
  /** Rows strictly older than this timestamp only. */
  readonly before: number | undefined
  /** At most this many rows; `undefined` for all. */
  readonly limit: number | undefined
}

interface Backend {
  /** Inserts or replaces by address; addresses within a call are distinct. */
  readonly upsert: (
    rows: ReadonlyArray<Row>,
  ) => Effect.Effect<void, MessageStoreError>
  readonly get: (
    address: Address,
  ) => Effect.Effect<Option.Option<string>, MessageStoreError>
  /** The matching rows' data, newest first. */
  readonly list: (
    query: ListQuery,
  ) => Effect.Effect<ReadonlyArray<string>, MessageStoreError>
  readonly remove: (
    addresses: ReadonlyArray<Address>,
  ) => Effect.Effect<void, MessageStoreError>
}

const addressKey = (address: Address) =>
  JSON.stringify([
    address.chatJid,
    address.id,
    address.fromMe,
    address.participant,
  ])

/** Newest first; ties fall back to the id so pages are deterministic. */
const newestFirst: Order.Order<Row> = Order.combine(
  Order.flip(Order.mapInput(Order.Number, (row: Row) => row.timestamp)),
  Order.flip(Order.mapInput(Order.String, (row: Row) => row.id)),
)

const makeMemoryBackend = Effect.gen(function* () {
  const rows = yield* Ref.make(HashMap.empty<string, Row>())

  return {
    upsert: batch =>
      Ref.update(rows, current =>
        Arr.reduce(batch, current, (acc, row) =>
          HashMap.set(acc, addressKey(row), row),
        ),
      ),
    get: address =>
      Ref.get(rows).pipe(
        Effect.map(current =>
          Option.map(
            HashMap.get(current, addressKey(address)),
            row => row.data,
          ),
        ),
      ),
    list: ({ chatJid, before, limit }) =>
      Ref.get(rows).pipe(
        Effect.map(current => {
          const matching = Arr.filter(
            HashMap.toValues(current),
            row =>
              row.chatJid === chatJid &&
              (before === undefined || row.timestamp < before),
          )
          const sorted = Arr.sort(matching, newestFirst)
          return (limit === undefined ? sorted : Arr.take(sorted, limit)).map(
            row => row.data,
          )
        }),
      ),
    remove: addresses =>
      Ref.update(rows, current =>
        HashMap.removeMany(current, addresses.map(addressKey)),
      ),
  } satisfies Backend
})

const makeSqlBackend = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`CREATE TABLE IF NOT EXISTS wa_messages (chat_jid TEXT, id TEXT, from_me INTEGER, participant TEXT, timestamp BIGINT, data TEXT, PRIMARY KEY (chat_jid, id, from_me, participant))`.pipe(
    Effect.andThen(
      sql`CREATE INDEX IF NOT EXISTS wa_messages_by_chat ON wa_messages (chat_jid, timestamp)`,
    ),
    Effect.mapError(failed('create tables')),
  )

  const sqlAddress = (address: Address) =>
    sql.and([
      sql`chat_jid = ${address.chatJid}`,
      sql`id = ${address.id}`,
      sql`from_me = ${address.fromMe ? 1 : 0}`,
      sql`participant = ${address.participant}`,
    ])

  const upsertBatch = (batch: Arr.NonEmptyReadonlyArray<Row>) =>
    sql`INSERT INTO wa_messages ${sql.insert(
      Arr.map(batch, row => ({
        chat_jid: row.chatJid,
        id: row.id,
        from_me: row.fromMe ? 1 : 0,
        participant: row.participant,
        timestamp: row.timestamp,
        data: row.data,
      })),
    )} ON CONFLICT (chat_jid, id, from_me, participant) DO UPDATE SET timestamp = EXCLUDED.timestamp, data = EXCLUDED.data`

  const upsert = (rows: ReadonlyArray<Row>) =>
    sql
      .withTransaction(
        Effect.forEach(batches(rows, 6), upsertBatch, { discard: true }),
      )
      .pipe(Effect.mapError(failed('upsert messages')))

  const get = (address: Address) =>
    sql`SELECT data FROM wa_messages WHERE ${sqlAddress(address)}`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(DataRows)),
      Effect.map(found => Option.map(Arr.head(found), row => row.data)),
      Effect.mapError(failed('get message')),
    )

  const list = ({ chatJid, before, limit }: ListQuery) => {
    const where = sql.and(
      before === undefined
        ? [sql`chat_jid = ${chatJid}`]
        : [sql`chat_jid = ${chatJid}`, sql`timestamp < ${before}`],
    )
    const page = limit === undefined ? sql.literal('') : sql`LIMIT ${limit}`
    return sql`SELECT data FROM wa_messages WHERE ${where} ORDER BY timestamp DESC, id DESC ${page}`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(DataRows)),
      Effect.map(found => found.map(row => row.data)),
      Effect.mapError(failed('list messages')),
    )
  }

  const remove = (addresses: ReadonlyArray<Address>) =>
    sql
      .withTransaction(
        Effect.forEach(
          addresses,
          address => sql`DELETE FROM wa_messages WHERE ${sqlAddress(address)}`,
          { discard: true },
        ),
      )
      .pipe(Effect.mapError(failed('delete messages')))

  return { upsert, get, list, remove } satisfies Backend
})

// ---------------------------------------------------------------------------
// The store

const addressOf = (key: MessageKey): Address => ({
  chatJid: key.remoteJid,
  id: key.id,
  fromMe: key.fromMe,
  participant: key.participant ?? '',
})

/** `undefined` for unbounded; anything below one row means none. */
const rowLimit = (limit: number | undefined) => {
  if (limit === undefined || limit === Infinity) return undefined
  return Number.isNaN(limit) ? 0 : Math.max(0, Math.floor(limit))
}

const makeMessageStore = Effect.fnUntraced(function* (backend: Backend) {
  // Read-modify-write (`updateStatus`) must not interleave with other writes.
  const writes = yield* Semaphore.make(1)

  const toRow = (message: StoredMessage) =>
    Schema.encodeEffect(storedMessageCodec)(message).pipe(
      Effect.map((data): Row => ({
        ...addressOf(message.key),
        timestamp: message.timestamp,
        data,
      })),
      Effect.mapError(failed('encode message')),
    )

  const decode = (json: string) =>
    Schema.decodeEffect(storedMessageCodec)(json).pipe(
      Effect.mapError(failed('decode message')),
    )

  const upsert = Effect.fn('MessageStore.upsert')(function* (
    messages: ReadonlyArray<StoredMessage>,
  ) {
    const rows = yield* Effect.forEach(messages, toRow)
    // the last occurrence of a key wins, as with sequential upserts
    const distinct = HashMap.toValues(
      HashMap.fromIterable(rows.map(row => [addressKey(row), row] as const)),
    )
    if (distinct.length === 0) return
    yield* writes.withPermit(backend.upsert(distinct))
  })

  const get = Effect.fn('MessageStore.get')(function* (key: MessageKey) {
    const json = yield* backend.get(addressOf(key))
    return yield* Option.match(json, {
      onNone: () => Effect.succeed(Option.none<StoredMessage>()),
      onSome: data => Effect.map(decode(data), Option.some),
    })
  })

  const list = Effect.fn('MessageStore.list')(function* (
    chatJid: string,
    options?: { readonly limit?: number; readonly before?: number },
  ) {
    const limit = rowLimit(options?.limit)
    if (limit === 0) return []
    const found = yield* backend.list({
      chatJid,
      before: options?.before,
      limit,
    })
    return yield* Effect.forEach(found, decode)
  })

  const updateStatus = Effect.fn('MessageStore.updateStatus')(function* (
    key: MessageKey,
    status: number,
  ) {
    yield* writes.withPermit(
      Effect.gen(function* () {
        const json = yield* backend.get(addressOf(key))
        if (Option.isNone(json)) return
        const message = yield* decode(json.value)
        const row = yield* toRow({ ...message, status })
        yield* backend.upsert([row])
      }),
    )
  })

  const remove = Effect.fn('MessageStore.delete')(function* (
    keys: ReadonlyArray<MessageKey>,
  ) {
    if (keys.length === 0) return
    yield* writes.withPermit(backend.remove(keys.map(addressOf)))
  })

  return MessageStore.of({
    upsert,
    get,
    list,
    updateStatus,
    delete: remove,
  })
})

// ---------------------------------------------------------------------------
// The service

export class MessageStore extends Context.Service<
  MessageStore,
  {
    /** Inserts messages, replacing any stored under the same key. */
    upsert(
      messages: ReadonlyArray<StoredMessage>,
    ): Effect.Effect<void, MessageStoreError>
    get(
      key: MessageKey,
    ): Effect.Effect<Option.Option<StoredMessage>, MessageStoreError>
    /**
     * A chat's messages, newest first (ties ordered by descending id).
     * `before` is an exclusive upper bound on the timestamp, so the next page
     * of a listing starts at the last timestamp seen; `limit` caps the count.
     */
    list(
      chatJid: string,
      options?: { readonly limit?: number; readonly before?: number },
    ): Effect.Effect<ReadonlyArray<StoredMessage>, MessageStoreError>
    /** Sets the status of a stored message; unknown keys are ignored. */
    updateStatus(
      key: MessageKey,
      status: number,
    ): Effect.Effect<void, MessageStoreError>
    delete(
      keys: ReadonlyArray<MessageKey>,
    ): Effect.Effect<void, MessageStoreError>
  }
>()('@robotina/whatsapp/MessageStore') {
  /** Keeps everything in memory; nothing survives the layer's scope. */
  static readonly layerMemory: Layer.Layer<MessageStore> = Layer.effect(
    MessageStore,
    Effect.flatMap(makeMemoryBackend, makeMessageStore),
  )

  /**
   * Persists to the `wa_messages` table of any `SqlClient`, creating it when
   * missing. Building the layer repeatedly is harmless.
   */
  static readonly layerSql: Layer.Layer<
    MessageStore,
    MessageStoreError,
    SqlClient.SqlClient
  > = Layer.effect(
    MessageStore,
    Effect.flatMap(makeSqlBackend, makeMessageStore),
  )
}
