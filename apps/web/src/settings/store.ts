import {
  Array,
  Context,
  Effect,
  Layer,
  Option,
  Schema,
  Semaphore,
  SubscriptionRef,
} from 'effect'
import { SqlClient } from 'effect/sql'

import { AppSettings, DEFAULTS } from '../domain/appSettings'

/**
 * The app's own settings in the browser's database: one value, read once
 * while the store builds and replaced whole on every save. The memory
 * layer is for tests. A stored value that no longer decodes (an older
 * shape) reads as the defaults rather than failing the boot, and the next
 * save writes the current shape.
 */

export class SettingsStoreError extends Schema.TaggedError<SettingsStoreError>()(
  'SettingsStoreError',
  {
    reason: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

export interface SettingsStoreService {
  /** The settings as last saved; `.changes` emits them and every later save. */
  readonly settings: SubscriptionRef.SubscriptionRef<AppSettings>
  /** Replaces the settings, in memory and on disk. */
  save(settings: AppSettings): Effect.Effect<void, SettingsStoreError>
}

const failed = (reason: string) => (cause: unknown) =>
  new SettingsStoreError({ reason, cause })

// ---------------------------------------------------------------------------
// Backends

interface Backend {
  readonly load: Effect.Effect<Option.Option<AppSettings>, SettingsStoreError>
  readonly save: (
    settings: AppSettings,
  ) => Effect.Effect<void, SettingsStoreError>
}

const makeMemoryBackend: Effect.Effect<Backend> = Effect.gen(function* () {
  const held = yield* SubscriptionRef.make(Option.none<AppSettings>())

  return {
    load: SubscriptionRef.get(held),
    save: settings => SubscriptionRef.set(held, Option.some(settings)),
  }
})

const KEY = 'app'

const codec = Schema.fromJsonString(Schema.toCodecJson(AppSettings))

const DataRows = Schema.Array(Schema.Struct({ data: Schema.String }))

const makeSqlBackend: Effect.Effect<
  Backend,
  SettingsStoreError,
  SqlClient.SqlClient
> = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, data TEXT)`.pipe(
    Effect.mapError(failed('create table')),
  )

  const load = sql`SELECT data FROM app_settings WHERE key = ${KEY}`.pipe(
    Effect.mapError(failed('load settings')),
    Effect.flatMap(rows =>
      Schema.decodeUnknownEffect(DataRows)(rows).pipe(
        Effect.mapError(failed('decode settings rows')),
      ),
    ),
    Effect.flatMap(rows =>
      Option.match(Array.head(rows), {
        onNone: () => Effect.succeed(Option.none<AppSettings>()),
        onSome: ({ data }) =>
          Schema.decodeEffect(codec)(data).pipe(
            Effect.map(Option.some),
            Effect.catch(() => Effect.succeed(Option.none<AppSettings>())),
          ),
      }),
    ),
  )

  const save = (settings: AppSettings) =>
    Schema.encodeEffect(codec)(settings).pipe(
      Effect.mapError(failed('encode settings')),
      Effect.flatMap(data =>
        sql`INSERT INTO app_settings ${sql.insert([{ key: KEY, data }])} ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data`.pipe(
          Effect.asVoid,
          Effect.mapError(failed('save settings')),
        ),
      ),
    )

  return { load, save }
})

// ---------------------------------------------------------------------------
// The store

const makeStore = Effect.fnUntraced(function* (backend: Backend) {
  const loaded = yield* backend.load
  const settings = yield* SubscriptionRef.make(
    Option.getOrElse(loaded, () => DEFAULTS),
  )
  const semaphore = yield* Semaphore.make(1)

  const save = Effect.fn('SettingsStore.save')(function* (next: AppSettings) {
    yield* backend.save(next)
    yield* SubscriptionRef.set(settings, next)
  })

  return {
    settings,
    save: next => semaphore.withPermits(1)(save(next)),
  } satisfies SettingsStoreService
})

export class SettingsStore extends Context.Service<
  SettingsStore,
  SettingsStoreService
>()('@robotina/web/SettingsStore') {
  /** Keeps the settings in memory; nothing survives the layer's scope. */
  static readonly layerMemory: Layer.Layer<SettingsStore> = Layer.effect(
    SettingsStore,
    Effect.flatMap(makeMemoryBackend, makeStore).pipe(Effect.orDie),
  )

  /** Over an `effect/sql` client: creates the table when missing and reads the settings while building, so the first snapshot is what the last visit saved. */
  static readonly layerSql: Layer.Layer<
    SettingsStore,
    SettingsStoreError,
    SqlClient.SqlClient
  > = Layer.effect(SettingsStore, Effect.flatMap(makeSqlBackend, makeStore))
}
