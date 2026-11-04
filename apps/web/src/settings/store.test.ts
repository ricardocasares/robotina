import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Scope,
  Stream,
  SubscriptionRef,
} from 'effect'
import { SqlClient } from 'effect/sql'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { PgliteClient } from '@effect/sql-pglite'

import {
  DEFAULTS,
  maybeGeneratorModelId,
  withBusinessDescription,
  withDecisionModel,
  withGeneratorModel,
} from '../domain/appSettings'
import { SettingsStore } from './store'

const changed = withBusinessDescription(
  withDecisionModel(DEFAULTS, 'onnx-community/kev-4b-ONNX'),
  'a dental clinic',
)

const withGenerator = withGeneratorModel(
  changed,
  Option.some('onnx-community/gemma-4-E2B-it-ONNX'),
)

// ---------------------------------------------------------------------------
// The behaviour both layers share

const behaviour = (
  describeLayer: string,
  withStore: <A, E>(
    effect: Effect.Effect<A, E, SettingsStore | Scope.Scope>,
  ) => Promise<A>,
) =>
  describe(describeLayer, () => {
    it('starts with the defaults', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* SettingsStore
          expect(yield* SubscriptionRef.get(store.settings)).toEqual(DEFAULTS)
        }),
      ))

    it('holds what was saved', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* SettingsStore
          yield* store.save(changed)
          expect(yield* SubscriptionRef.get(store.settings)).toEqual(changed)
        }),
      ))

    it('holds a language model choice that was saved', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* SettingsStore
          yield* store.save(withGenerator)

          const settings = yield* SubscriptionRef.get(store.settings)
          expect(maybeGeneratorModelId(settings)).toEqual(
            Option.some('onnx-community/gemma-4-E2B-it-ONNX'),
          )
        }),
      ))

    it('publishes every save on settings.changes', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* SettingsStore
          const seen = yield* SubscriptionRef.changes(store.settings).pipe(
            Stream.take(2),
            Stream.runCollect,
            Effect.forkScoped,
          )
          yield* Effect.yieldNow

          yield* store.save(changed)

          expect(yield* Fiber.join(seen)).toEqual([DEFAULTS, changed])
        }),
      ))
  })

behaviour('the memory layer', effect =>
  Effect.runPromise(
    Effect.provide(effect, SettingsStore.layerMemory).pipe(Effect.scoped),
  ),
)

describe('the SQL layer', () => {
  const scope = Scope.makeUnsafe()
  const sqlClient = Deferred.makeUnsafe<SqlClient.SqlClient>()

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

  /** Each test starts from an empty table. */
  const withStore = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      SettingsStore | Scope.Scope | SqlClient.SqlClient
    >,
  ): Promise<A> =>
    Effect.runPromise(
      Deferred.await(sqlClient).pipe(
        Effect.flatMap(sql =>
          sql`DROP TABLE IF EXISTS app_settings`.pipe(
            Effect.andThen(
              Effect.provide(
                effect,
                SettingsStore.layerSql.pipe(
                  Layer.provideMerge(Layer.succeed(SqlClient.SqlClient, sql)),
                ),
              ),
            ),
          ),
        ),
        Effect.scoped,
      ),
    )

  behaviour('shares the behaviour', withStore)

  it('reads back what an earlier store saved', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* SettingsStore
        yield* store.save(changed)

        const again = yield* Layer.build(
          Layer.fresh(SettingsStore.layerSql).pipe(
            Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
          ),
        )

        expect(
          yield* SubscriptionRef.get(
            Context.get(again, SettingsStore).settings,
          ),
        ).toEqual(changed)
      }),
    ))

  it('reads back a language model choice a store saved', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* SettingsStore
        yield* store.save(withGenerator)

        const again = yield* Layer.build(
          Layer.fresh(SettingsStore.layerSql).pipe(
            Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
          ),
        )

        expect(
          yield* SubscriptionRef.get(
            Context.get(again, SettingsStore).settings,
          ),
        ).toEqual(withGenerator)
      }),
    ))

  it('reads a row saved before the language model choice with its other settings intact', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, data TEXT)`
        yield* sql`INSERT INTO app_settings (key, data) VALUES ('app', '{"classification":{"modelId":"onnx-community/kev-4b-ONNX"},"business":{"description":"a dental clinic"}}')`

        const built = yield* Layer.build(
          Layer.fresh(SettingsStore.layerSql).pipe(
            Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
          ),
        )

        expect(
          yield* SubscriptionRef.get(
            Context.get(built, SettingsStore).settings,
          ),
        ).toEqual(changed)
      }),
    ))

  it('reads a row that no longer decodes as the defaults', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, data TEXT)`
        yield* sql`INSERT INTO app_settings (key, data) VALUES ('app', '{"old": true}')`

        const built = yield* Layer.build(
          Layer.fresh(SettingsStore.layerSql).pipe(
            Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
          ),
        )

        expect(
          yield* SubscriptionRef.get(
            Context.get(built, SettingsStore).settings,
          ),
        ).toEqual(DEFAULTS)
      }),
    ))
})
