import {
  Array,
  Context,
  Deferred,
  Duration,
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

import { type ChatJid, decode } from '../domain/chatJid'
import { Answer, type Verdict } from '../domain/verdict'
import { FIXTURE_CLASSIFIERS } from './fixture'
import {
  ClassificationStore,
  type ClassificationStoreService,
  type Job,
  MAX_ATTEMPTS,
} from './store'

// ---------------------------------------------------------------------------
// Fixtures

const ANN: ChatJid = Option.getOrThrow(decode('5491112345678@s.whatsapp.net'))

const jobOf = (id: string, timestamp: number): Job => ({
  chatJid: ANN,
  messageId: `them-${id}`,
  key: { remoteJid: ANN, fromMe: false, id },
  timestamp,
  attempts: 0,
})

const verdictOf = (
  job: Job,
  classifierId: string,
  answer: Answer,
): Verdict => ({
  chatJid: job.chatJid,
  messageId: job.messageId,
  timestamp: job.timestamp,
  classifierId,
  version: 1,
  modelId: 'kev',
  answer,
  decidedAt: 1_700_000_000,
})

const choice = Answer.Choice({
  label: 'soporte',
  probabilities: { soporte: 0.7, ventas: 0.3 },
  confidence: 0.4,
})

// ---------------------------------------------------------------------------
// The behaviour both layers share

const behaviour = (
  describeLayer: string,
  withStore: <A, E>(
    effect: Effect.Effect<A, E, ClassificationStore | Scope.Scope>,
  ) => Promise<A>,
) =>
  describe(describeLayer, () => {
    it('starts with the fixture classifiers', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          expect(yield* SubscriptionRef.get(store.classifiers)).toEqual(
            FIXTURE_CLASSIFIERS,
          )
        }),
      ))

    it('queues jobs oldest first and leaves one already queued as it is', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          yield* store.enqueue([jobOf('b', 200), jobOf('a', 100)])
          yield* store.enqueue([{ ...jobOf('a', 100), attempts: 2 }])

          expect(yield* store.pending).toBe(2)
          expect(yield* store.dequeue(10)).toEqual([
            jobOf('a', 100),
            jobOf('b', 200),
          ])
          expect(yield* store.dequeue(1)).toEqual([jobOf('a', 100)])
        }),
      ))

    it('settles a job: its verdicts are stored, it leaves the queue and the batch is published', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          const verdicts = [
            verdictOf(job, 'area', choice),
            verdictOf(job, 'urgent', Answer.YesNo({ probability: 0.2 })),
          ]
          yield* store.enqueue([job])
          const published = yield* Stream.take(store.verdicts, 1).pipe(
            Stream.runCollect,
            Effect.forkScoped,
          )
          yield* Effect.yieldNow

          yield* store.settle(job, verdicts)

          expect(yield* store.pending).toBe(0)
          expect(yield* store.verdictsOf([job.messageId])).toEqual(verdicts)
          expect(yield* Fiber.join(published)).toEqual([verdicts])
        }),
      ))

    it('writes a later verdict over an earlier one for the same message and classifier', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          yield* store.settle(job, [verdictOf(job, 'area', choice)])
          const later = {
            ...verdictOf(job, 'area', choice),
            version: 2,
            answer: Answer.Choice({
              label: 'ventas',
              probabilities: { soporte: 0.3, ventas: 0.7 },
              confidence: 0.4,
            }),
          }

          yield* store.settle(job, [later])

          expect(yield* store.verdictsOf([job.messageId])).toEqual([later])
        }),
      ))

    it('counts failed attempts and stops handing out a job after the last one', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          yield* store.enqueue([job])

          yield* Effect.forEach(Array.range(1, MAX_ATTEMPTS - 1), () =>
            store.fail(job, 'the model is down'),
          )
          expect(yield* store.dequeue(10)).toEqual([
            { ...job, attempts: MAX_ATTEMPTS - 1 },
          ])

          yield* store.fail(job, 'the model is down')
          expect(yield* store.dequeue(10)).toEqual([])
          expect(yield* store.pending).toBe(0)
        }),
      ))

    it('wakes a worker waiting for work when a job is queued, and after the timeout otherwise', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const waiting = yield* store
            .awaitWork(Duration.seconds(30))
            .pipe(Effect.forkScoped)
          yield* Effect.yieldNow

          yield* store.enqueue([jobOf('a', 100)])

          expect(yield* Fiber.join(waiting)).toBeUndefined()
          expect(yield* store.awaitWork(Duration.millis(10))).toBeUndefined()
        }),
      ))

    it('replaces the classifiers and publishes them', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const next = Array.take(FIXTURE_CLASSIFIERS, 1)

          yield* store.saveClassifiers(next)

          expect(yield* SubscriptionRef.get(store.classifiers)).toEqual(next)
        }),
      ))

    it('clears the queue and the verdicts but keeps the classifiers', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          yield* store.enqueue([job, jobOf('b', 200)])
          yield* store.settle(job, [verdictOf(job, 'area', choice)])

          yield* store.clear

          expect(yield* store.pending).toBe(0)
          expect(yield* store.verdictsOf([job.messageId])).toEqual([])
          expect(yield* SubscriptionRef.get(store.classifiers)).toEqual(
            FIXTURE_CLASSIFIERS,
          )
        }),
      ))
  })

behaviour('the memory layer', effect =>
  Effect.runPromise(
    Effect.provide(effect, ClassificationStore.layerMemory).pipe(Effect.scoped),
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

  /** Each test starts from empty tables, with the classifiers reseeded. */
  const withStore = <A, E>(
    effect: Effect.Effect<A, E, ClassificationStore | Scope.Scope>,
  ): Promise<A> =>
    Effect.runPromise(
      Deferred.await(sqlClient).pipe(
        Effect.flatMap(sql =>
          sql`DROP TABLE IF EXISTS app_classifiers`.pipe(
            Effect.andThen(sql`DROP TABLE IF EXISTS app_classification_queue`),
            Effect.andThen(sql`DROP TABLE IF EXISTS app_verdicts`),
            Effect.andThen(
              Effect.provide(
                effect,
                ClassificationStore.layerSql.pipe(
                  Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
                ),
              ),
            ),
          ),
        ),
        Effect.scoped,
      ),
    )

  behaviour('shares the behaviour', withStore)

  it('keeps what was written across a rebuild of the layer', () =>
    Effect.runPromise(
      Deferred.await(sqlClient).pipe(
        Effect.flatMap(sql => {
          const layer = ClassificationStore.layerSql.pipe(
            Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
          )
          const job = jobOf('a', 100)
          const write = Effect.gen(function* () {
            const store = yield* ClassificationStore
            yield* store.saveClassifiers(Array.take(FIXTURE_CLASSIFIERS, 2))
            yield* store.enqueue([job, jobOf('b', 200)])
            yield* store.settle(job, [verdictOf(job, 'area', choice)])
          })
          const read = Effect.gen(function* () {
            const store: ClassificationStoreService = yield* ClassificationStore
            return {
              classifiers: yield* SubscriptionRef.get(store.classifiers),
              pending: yield* store.pending,
              verdicts: yield* store.verdictsOf([job.messageId]),
            }
          })

          return Effect.provide(write, layer).pipe(
            Effect.scoped,
            Effect.andThen(Effect.provide(read, layer).pipe(Effect.scoped)),
          )
        }),
        Effect.map(result => {
          expect(result.classifiers).toEqual(Array.take(FIXTURE_CLASSIFIERS, 2))
          expect(result.pending).toBe(1)
          expect(result.verdicts).toEqual([verdictOf(job('a'), 'area', choice)])
        }),
      ),
    ))

  const job = (id: string) => jobOf(id, 100)
})
