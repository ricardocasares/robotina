import {
  Array as Arr,
  Context,
  Effect,
  HashMap,
  Layer,
  Option,
  Ref,
  Schema,
  Semaphore,
} from 'effect'
import { SqlClient } from 'effect/sql'

import { AuthCreds } from './AuthCreds'
import { Bytes, KeyPair } from './Types'
import { DataRows, IdDataRows, batches } from './internal/sqlStore'

/** A persistence failure; `reason` names the operation, `cause` the origin. */
export class AuthStoreError extends Schema.TaggedError<AuthStoreError>()(
  'AuthStoreError',
  {
    reason: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

/**
 * What a device remembers about an app-state collection (`AppState.ts`): its
 * version, the LT-hash of its live records and, per live index MAC (base64),
 * the value MAC that hash includes. Stored under `app-state-sync-version`
 * by collection name.
 */
export const LtHashState = Schema.Struct({
  version: Schema.Int,
  hash: Bytes,
  indexValueMap: Schema.Record(Schema.String, Bytes),
})
export type LtHashState = typeof LtHashState.Type

/** The schema of the values stored under each kind of Signal key material. */
export const KeyKind = {
  'pre-key': KeyPair,
  session: Bytes,
  'sender-key': Bytes,
  'sender-key-memory': Schema.Record(Schema.String, Schema.Boolean),
  /** An app-state key's 32 bytes, by its id in base64. */
  'app-state-sync-key': Bytes,
  'app-state-sync-version': LtHashState,
  'lid-mapping': Schema.String,
  'device-list': Schema.Array(Schema.String),
  'identity-key': Bytes,
  tctoken: Schema.Struct({
    token: Bytes,
    timestamp: Schema.optionalKey(Schema.String),
  }),
}
export type KeyKind = keyof typeof KeyKind

/** The value type stored under a kind of key. */
export type KeyValue<K extends KeyKind> = (typeof KeyKind)[K]['Type']

/** A batch of writes for `setKeys`: a `null` value deletes the entry. */
export type KeyData = Partial<{
  [K in KeyKind]: Record<string, KeyValue<K> | null>
}>

// ---------------------------------------------------------------------------
// Codecs

const isKeyKind = (name: string): name is KeyKind =>
  Object.hasOwn(KeyKind, name)

const keyKinds: ReadonlyArray<KeyKind> = Object.keys(KeyKind).filter(isKeyKind)

/** Every kind round-trips through JSON text, which is what backends store. */
type KeyCodecs = {
  readonly [K in KeyKind]: Schema.Codec<KeyValue<K>, string>
}

const keyCodecs: KeyCodecs = {
  'pre-key': Schema.fromJsonString(KeyKind['pre-key']),
  session: Schema.fromJsonString(KeyKind.session),
  'sender-key': Schema.fromJsonString(KeyKind['sender-key']),
  'sender-key-memory': Schema.fromJsonString(KeyKind['sender-key-memory']),
  'app-state-sync-key': Schema.fromJsonString(KeyKind['app-state-sync-key']),
  'app-state-sync-version': Schema.fromJsonString(
    KeyKind['app-state-sync-version'],
  ),
  'lid-mapping': Schema.fromJsonString(KeyKind['lid-mapping']),
  'device-list': Schema.fromJsonString(KeyKind['device-list']),
  'identity-key': Schema.fromJsonString(KeyKind['identity-key']),
  tctoken: Schema.fromJsonString(KeyKind.tctoken),
}

const credsCodec = Schema.fromJsonString(AuthCreds)

const failed = (reason: string) => (cause: unknown) =>
  new AuthStoreError({ reason, cause })

// ---------------------------------------------------------------------------
// Backends: dumb storage of JSON text, shared by the memory and SQL layers

interface KeyRow {
  readonly id: string
  readonly data: string
}

interface KeyWrite {
  readonly kind: KeyKind
  readonly id: string
  /** `null` deletes the entry. */
  readonly data: string | null
}

interface Backend {
  readonly loadCreds: Effect.Effect<Option.Option<string>, AuthStoreError>
  readonly storeCreds: (data: string) => Effect.Effect<void, AuthStoreError>
  readonly loadKeys: (
    kind: KeyKind,
    ids: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<KeyRow>, AuthStoreError>
  /** Applies all writes atomically. */
  readonly storeKeys: (
    writes: ReadonlyArray<KeyWrite>,
  ) => Effect.Effect<void, AuthStoreError>
  readonly clear: Effect.Effect<void, AuthStoreError>
}

const memoryKey = (kind: KeyKind, id: string) => `${kind}:${id}`

const makeMemoryBackend = Effect.gen(function* () {
  const creds = yield* Ref.make(Option.none<string>())
  const keys = yield* Ref.make(HashMap.empty<string, string>())

  return {
    loadCreds: Ref.get(creds),
    storeCreds: data => Ref.set(creds, Option.some(data)),
    loadKeys: (kind, ids) =>
      Ref.get(keys).pipe(
        Effect.map(entries =>
          Arr.flatMap(ids, id =>
            Option.toArray(
              Option.map(HashMap.get(entries, memoryKey(kind, id)), data => ({
                id,
                data,
              })),
            ),
          ),
        ),
      ),
    storeKeys: writes =>
      Ref.update(keys, entries =>
        Arr.reduce(writes, entries, (acc, write) =>
          write.data === null
            ? HashMap.remove(acc, memoryKey(write.kind, write.id))
            : HashMap.set(acc, memoryKey(write.kind, write.id), write.data),
        ),
      ),
    clear: Effect.all(
      [
        Ref.set(creds, Option.none()),
        Ref.set(keys, HashMap.empty<string, string>()),
      ],
      { discard: true },
    ),
  } satisfies Backend
})

const CREDS_ID = 'creds'

const makeSqlBackend = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`CREATE TABLE IF NOT EXISTS wa_creds (id TEXT PRIMARY KEY, data TEXT)`.pipe(
    Effect.andThen(
      sql`CREATE TABLE IF NOT EXISTS wa_keys (kind TEXT, id TEXT, data TEXT, PRIMARY KEY (kind, id))`,
    ),
    Effect.mapError(failed('create tables')),
  )

  const loadCreds = sql`SELECT data FROM wa_creds WHERE id = ${CREDS_ID}`.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(DataRows)),
    Effect.map(rows => Option.map(Arr.head(rows), row => row.data)),
    Effect.mapError(failed('load creds')),
  )

  const storeCreds = (data: string) =>
    sql`INSERT INTO wa_creds (id, data) VALUES (${CREDS_ID}, ${data}) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`.pipe(
      Effect.asVoid,
      Effect.mapError(failed('save creds')),
    )

  const selectKeys = (kind: KeyKind, ids: ReadonlyArray<string>) =>
    sql`SELECT id, data FROM wa_keys WHERE kind = ${kind} AND id IN ${sql.in(ids)}`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(IdDataRows)),
    )

  const loadKeys = (kind: KeyKind, ids: ReadonlyArray<string>) =>
    Effect.forEach(batches(ids, 1), chunk => selectKeys(kind, chunk)).pipe(
      Effect.map(Arr.flatten),
      Effect.mapError(failed('get keys')),
    )

  const upsertKeys = (
    rows: Arr.NonEmptyReadonlyArray<{
      kind: KeyKind
      id: string
      data: string
    }>,
  ) =>
    sql`INSERT INTO wa_keys ${sql.insert(rows)} ON CONFLICT (kind, id) DO UPDATE SET data = EXCLUDED.data`

  const deleteKeys = (kind: string, ids: ReadonlyArray<string>) =>
    sql`DELETE FROM wa_keys WHERE kind = ${kind} AND id IN ${sql.in(ids)}`

  const storeKeys = (writes: ReadonlyArray<KeyWrite>) => {
    const puts = Arr.flatMap(writes, ({ kind, id, data }) =>
      data === null ? [] : [{ kind, id, data }],
    )
    const deletes = Arr.groupBy(
      writes.filter(write => write.data === null),
      write => write.kind,
    )
    const putAll = Effect.forEach(batches(puts, 3), rows => upsertKeys(rows), {
      discard: true,
    })
    const deleteAll = Effect.forEach(
      Object.entries(deletes),
      ([kind, entries]) =>
        Effect.forEach(
          batches(entries, 1),
          chunk =>
            deleteKeys(
              kind,
              chunk.map(entry => entry.id),
            ),
          { discard: true },
        ),
      { discard: true },
    )
    return sql
      .withTransaction(Effect.andThen(putAll, deleteAll))
      .pipe(Effect.mapError(failed('set keys')))
  }

  const clear = sql
    .withTransaction(
      Effect.all([sql`DELETE FROM wa_creds`, sql`DELETE FROM wa_keys`], {
        discard: true,
      }),
    )
    .pipe(Effect.mapError(failed('clear')))

  return {
    loadCreds,
    storeCreds,
    loadKeys,
    storeKeys,
    clear,
  } satisfies Backend
})

// ---------------------------------------------------------------------------
// Transactions

/** A per-key lock plus the number of transactions currently using it. */
interface Gate {
  readonly semaphore: Semaphore.Semaphore
  readonly users: number
}

/** The locks the current fiber (and the fibers it forked) already holds. */
const HeldLocks = Context.Reference<ReadonlySet<Semaphore.Semaphore>>(
  '@robotina/whatsapp/AuthStore/HeldLocks',
  { defaultValue: () => new Set() },
)

const makeTransaction = Effect.gen(function* () {
  const gates = yield* Ref.make(HashMap.empty<string, Gate>())

  /** Registers a user of the key's lock, creating the lock on first use. */
  const lease = (key: string) =>
    Ref.modify(gates, map => {
      const gate = Option.getOrElse(HashMap.get(map, key), () => ({
        semaphore: Semaphore.makeUnsafe(1),
        users: 0,
      }))
      return [
        gate.semaphore,
        HashMap.set(map, key, { ...gate, users: gate.users + 1 }),
      ] as const
    })

  /** Drops the registration, forgetting the lock once nobody uses it. */
  const release = (key: string) =>
    Ref.update(gates, map =>
      Option.match(HashMap.get(map, key), {
        onNone: () => map,
        onSome: gate =>
          gate.users <= 1
            ? HashMap.remove(map, key)
            : HashMap.set(map, key, { ...gate, users: gate.users - 1 }),
      }),
    )

  return Effect.fn('AuthStore.transaction')(function* <A, E, R>(
    key: string,
    body: Effect.Effect<A, E, R>,
  ): Effect.fn.Return<A, E, R> {
    const held = yield* HeldLocks
    return yield* Effect.acquireUseRelease(
      lease(key),
      semaphore =>
        held.has(semaphore)
          ? body
          : semaphore.withPermit(
              Effect.provideService(
                body,
                HeldLocks,
                new Set(held).add(semaphore),
              ),
            ),
      () => release(key),
    )
  })
})

// ---------------------------------------------------------------------------
// The store

const makeAuthStore = Effect.fnUntraced(function* (backend: Backend) {
  const transaction = yield* makeTransaction

  const creds = backend.loadCreds.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(Option.none<AuthCreds>()),
        onSome: json =>
          Schema.decodeEffect(credsCodec)(json).pipe(
            Effect.map(Option.some),
            Effect.mapError(failed('decode creds')),
          ),
      }),
    ),
  )

  const saveCreds = Effect.fn('AuthStore.saveCreds')(function* (
    value: AuthCreds,
  ) {
    const json = yield* Schema.encodeEffect(credsCodec)(value).pipe(
      Effect.mapError(failed('encode creds')),
    )
    yield* backend.storeCreds(json)
  })

  const getKeys = Effect.fn('AuthStore.getKeys')(function* <K extends KeyKind>(
    kind: K,
    ids: ReadonlyArray<string>,
  ): Effect.fn.Return<Record<string, KeyValue<K>>, AuthStoreError> {
    if (ids.length === 0) return {}
    const decode = Schema.decodeEffect(keyCodecs[kind])
    const rows = yield* backend.loadKeys(kind, ids)
    const entries = yield* Effect.forEach(rows, row =>
      decode(row.data).pipe(
        Effect.map(value => [row.id, value] as const),
        Effect.mapError(failed(`decode ${kind} key`)),
      ),
    )
    // fromEntries defines own properties, so an id like `__proto__` is safe
    return Object.fromEntries(entries)
  })

  const encodeWrite = <K extends KeyKind>(
    kind: K,
    id: string,
    value: KeyValue<K> | null,
  ): Effect.Effect<KeyWrite, AuthStoreError> =>
    value === null
      ? Effect.succeed({ kind, id, data: null })
      : Schema.encodeEffect(keyCodecs[kind])(value).pipe(
          Effect.map(data => ({ kind, id, data })),
          Effect.mapError(failed(`encode ${kind} key`)),
        )

  const encodeWrites = <K extends KeyKind>(
    kind: K,
    values: Record<string, KeyValue<K> | null>,
  ): Effect.Effect<ReadonlyArray<KeyWrite>, AuthStoreError> =>
    Effect.forEach(Object.entries(values), ([id, value]) =>
      encodeWrite(kind, id, value),
    )

  const setKeys = Effect.fn('AuthStore.setKeys')(function* (data: KeyData) {
    const groups = yield* Effect.forEach(keyKinds, kind => {
      const values = data[kind]
      return values === undefined
        ? Effect.succeed<ReadonlyArray<KeyWrite>>([])
        : encodeWrites(kind, values)
    })
    const writes = Arr.flatten(groups)
    if (writes.length > 0) yield* backend.storeKeys(writes)
  })

  return AuthStore.of({
    creds,
    saveCreds,
    getKeys,
    setKeys,
    clear: backend.clear,
    transaction,
  })
})

// ---------------------------------------------------------------------------
// The service

export class AuthStore extends Context.Service<
  AuthStore,
  {
    /** The stored credentials, `Option.none` before the first `saveCreds`. */
    readonly creds: Effect.Effect<Option.Option<AuthCreds>, AuthStoreError>
    saveCreds(creds: AuthCreds): Effect.Effect<void, AuthStoreError>
    /** Reads the requested ids; ids without an entry are absent from the result. */
    getKeys<K extends KeyKind>(
      kind: K,
      ids: ReadonlyArray<string>,
    ): Effect.Effect<Record<string, KeyValue<K>>, AuthStoreError>
    /** Writes (or, for `null`, deletes) all entries atomically. */
    setKeys(data: KeyData): Effect.Effect<void, AuthStoreError>
    /** Removes the credentials and every key. */
    readonly clear: Effect.Effect<void, AuthStoreError>
    /**
     * Runs `body` while holding the lock for `key`, so concurrent bodies with
     * the same key run one after another while different keys run in
     * parallel. A nested `transaction` for a key the current fiber already
     * holds (also from fibers it forks) runs inline instead of deadlocking.
     */
    transaction<A, E, R>(
      key: string,
      body: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | AuthStoreError, R>
  }
>()('@robotina/whatsapp/AuthStore') {
  /** Keeps everything in memory; nothing survives the layer's scope. */
  static readonly layerMemory: Layer.Layer<AuthStore> = Layer.effect(
    AuthStore,
    Effect.flatMap(makeMemoryBackend, makeAuthStore),
  )

  /**
   * Persists to the `wa_creds` and `wa_keys` tables of any `SqlClient`,
   * creating them when missing. Building the layer repeatedly is harmless.
   */
  static readonly layerSql: Layer.Layer<
    AuthStore,
    AuthStoreError,
    SqlClient.SqlClient
  > = Layer.effect(AuthStore, Effect.flatMap(makeSqlBackend, makeAuthStore))
}
