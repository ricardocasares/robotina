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
  Order,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from 'effect'
import { SqlClient } from 'effect/sql'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { PgliteClient } from '@effect/sql-pglite'

import { type ChatJid, decode } from '../domain/chatJid'
import { Range, Run, finish, start } from '../domain/classificationRun'
import { Classifier, Kind } from '../domain/classifier'
import { Target, ofAnswer } from '../domain/classifierFilter'
import { Outcome, type TestCase, make } from '../domain/classifierTest'
import { Answer, type Verdict } from '../domain/verdict'
import { FIXTURE_CLASSIFIERS } from './fixture'
import {
  type AnsweredMessage,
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
  version = 1,
): Verdict => ({
  chatJid: job.chatJid,
  messageId: job.messageId,
  timestamp: job.timestamp,
  classifierId,
  version,
  modelId: 'kev',
  answer,
  decidedAt: 1_700_000_000,
})

const classifierOf = (
  id: string,
  version: number,
  question = `¿${id}?`,
): Classifier => ({
  id,
  name: id,
  question,
  kind: Kind.YesNo({ maybeYes: Option.none(), maybeNo: Option.none() }),
  isEnabled: true,
  showsInChat: true,
  hue: 200,
  version,
  updatedAt: 0,
})

const yes = Answer.YesNo({ probability: 0.9 })

const choice = Answer.Choice({
  label: 'ventas',
  probabilities: { soporte: 0.3, ventas: 0.7 },
  confidence: 0.4,
})

const testOf = (id: string, classifierId: string): TestCase =>
  make({
    id,
    classifierId,
    text: `mensaje ${id}`,
    context: '',
    expected: Target.Label({ label: 'ventas' }),
    source: 'Typed',
    createdAt: 100,
  })

const runOf = (id: string, startedAt: number): Run =>
  start({
    id,
    range: Range.Days({ days: 7 }),
    nowSeconds: startedAt,
    total: 3,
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
    it('starts with no classifiers', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          expect(yield* SubscriptionRef.get(store.classifiers)).toEqual([])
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

    it('finds every message a classifier gave an answer, not only the latest of a chat', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const [a, b, c] = [jobOf('a', 100), jobOf('b', 200), jobOf('c', 300)]
          const soporte = Answer.Choice({
            label: 'soporte',
            probabilities: { soporte: 0.8, ventas: 0.2 },
            confidence: 0.6,
          })
          yield* store.settle(a, [
            verdictOf(a, 'area', choice),
            verdictOf(a, 'urgent', yes),
          ])
          yield* store.settle(b, [verdictOf(b, 'area', soporte)])
          yield* store.settle(c, [verdictOf(c, 'area', choice)])

          const found = yield* store.answering(ofAnswer('area', 'ventas'))

          expect(
            Array.sort(
              found,
              Order.mapInput(
                Order.Number,
                (answered: AnsweredMessage) => answered.timestamp,
              ),
            ),
          ).toEqual([
            { chatJid: ANN, messageId: 'them-a', timestamp: 100 },
            { chatJid: ANN, messageId: 'them-c', timestamp: 300 },
          ])
          expect(yield* store.answering(ofAnswer('urgent', 'yes'))).toEqual([
            { chatJid: ANN, messageId: 'them-a', timestamp: 100 },
          ])
          expect(yield* store.answering(ofAnswer('urgent', 'no'))).toEqual([])
          expect(yield* store.answering(ofAnswer('gone', 'ventas'))).toEqual([])
        }),
      ))

    it('goes by the most probable answer, not the one the provider picked', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          yield* store.settle(job, [
            verdictOf(
              job,
              'area',
              Answer.Choice({
                label: 'soporte',
                probabilities: { soporte: 0.3, ventas: 0.7 },
                confidence: 0.4,
              }),
            ),
          ])

          expect(yield* store.answering(ofAnswer('area', 'soporte'))).toEqual(
            [],
          )
          expect(yield* store.answering(ofAnswer('area', 'ventas'))).toEqual([
            { chatJid: ANN, messageId: 'them-a', timestamp: 100 },
          ])
        }),
      ))

    it('finds what a filter asks of how sure the classifier is, with or without an answer', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const sure = jobOf('sure', 100)
          const atTheStop = jobOf('stop', 200)
          const unsure = jobOf('unsure', 300)
          const other = jobOf('other', 400)
          const areaOf = (label: string, probability: number) =>
            Answer.Choice({
              label,
              probabilities: { [label]: probability, otros: 1 - probability },
              confidence: 0,
            })
          yield* store.settle(sure, [
            verdictOf(sure, 'area', areaOf('ventas', 0.9)),
          ])
          yield* store.settle(atTheStop, [
            verdictOf(atTheStop, 'area', areaOf('ventas', 0.7)),
          ])
          yield* store.settle(unsure, [
            verdictOf(unsure, 'area', areaOf('ventas', 0.6)),
          ])
          yield* store.settle(other, [
            verdictOf(other, 'area', areaOf('soporte', 0.8)),
          ])

          const idsAnswering = (
            maybeAnswer: Option.Option<string>,
            minConfidence: number,
          ) =>
            store
              .answering({ classifierId: 'area', maybeAnswer, minConfidence })
              .pipe(
                Effect.map(found =>
                  Array.sort(
                    Array.map(found, ({ messageId }) => messageId),
                    Order.String,
                  ),
                ),
              )

          expect(yield* idsAnswering(Option.some('ventas'), 0.7)).toEqual([
            'them-stop',
            'them-sure',
          ])
          expect(yield* idsAnswering(Option.none(), 0.75)).toEqual([
            'them-other',
            'them-sure',
          ])
          expect(yield* idsAnswering(Option.none(), 0)).toEqual([
            'them-other',
            'them-stop',
            'them-sure',
            'them-unsure',
          ])
          expect(yield* idsAnswering(Option.some('ventas'), 1)).toEqual([])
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

    it('saves a classifier by adding it, then replacing the one with its id, and the classifiers follow', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const seen = yield* SubscriptionRef.changes(store.classifiers).pipe(
            Stream.take(4),
            Stream.runCollect,
            Effect.forkScoped,
          )
          yield* Effect.yieldNow
          const area = classifierOf('area', 1)
          const urgent = classifierOf('urgent', 1)
          const renamed = { ...area, name: 'Área', version: 2 }

          yield* store.saveClassifier(area)
          yield* store.saveClassifier(urgent)
          yield* store.saveClassifier(renamed)

          expect(yield* SubscriptionRef.get(store.classifiers)).toEqual([
            renamed,
            urgent,
          ])
          expect(yield* Fiber.join(seen)).toEqual([
            [],
            [area],
            [area, urgent],
            [renamed, urgent],
          ])
        }),
      ))

    it('deletes a classifier and its verdicts, and the other classifiers keep theirs', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          yield* store.saveClassifiers([
            classifierOf('area', 1),
            classifierOf('urgent', 1),
          ])
          yield* store.settle(job, [
            verdictOf(job, 'area', choice),
            verdictOf(job, 'urgent', yes),
          ])

          yield* store.deleteClassifier('area')

          expect(
            Array.map(
              yield* SubscriptionRef.get(store.classifiers),
              classifier => classifier.id,
            ),
          ).toEqual(['urgent'])
          expect(yield* store.verdictsOf([job.messageId])).toEqual([
            verdictOf(job, 'urgent', yes),
          ])
        }),
      ))

    it('changes nothing when the id to delete is unknown', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          const area = classifierOf('area', 1)
          yield* store.saveClassifier(area)
          yield* store.settle(job, [verdictOf(job, 'area', choice)])

          yield* store.deleteClassifier('ghost')

          expect(yield* SubscriptionRef.get(store.classifiers)).toEqual([area])
          expect(yield* store.verdictsOf([job.messageId])).toEqual([
            verdictOf(job, 'area', choice),
          ])
        }),
      ))

    it('counts the verdicts from before a classifier`s version, per classifier, and omits the ones without any', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const [a, b, c] = [jobOf('a', 100), jobOf('b', 200), jobOf('c', 300)]
          yield* store.saveClassifiers([
            classifierOf('area', 2),
            classifierOf('urgent', 1),
            classifierOf('tone', 3),
          ])
          yield* store.settle(a, [
            verdictOf(a, 'area', choice, 1),
            verdictOf(a, 'urgent', yes, 1),
            verdictOf(a, 'tone', yes, 1),
          ])
          yield* store.settle(b, [
            verdictOf(b, 'area', choice, 2),
            verdictOf(b, 'tone', yes, 2),
            verdictOf(b, 'ghost', yes, 1),
          ])
          yield* store.settle(c, [
            verdictOf(c, 'area', choice, 1),
            verdictOf(c, 'tone', yes, 3),
          ])

          expect(yield* store.staleCounts).toEqual({ area: 2, tone: 2 })
        }),
      ))

    it('has no stale counts while nothing is stale', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          yield* store.saveClassifier(classifierOf('area', 2))
          expect(yield* store.staleCounts).toEqual({})

          yield* store.settle(job, [verdictOf(job, 'area', choice, 2)])

          expect(yield* store.staleCounts).toEqual({})
        }),
      ))

    it('keeps test cases per classifier, replaces one by its id and forgets one', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const a = testOf('a', 'area')
          const b = testOf('b', 'urgent')
          yield* store.saveTests([a, b])
          const judged = {
            ...a,
            maybeOutcome: Option.some(
              Outcome.Passed({ version: 1, answer: choice }),
            ),
          }

          yield* store.saveTests([judged])

          expect(yield* store.testsOf('area')).toEqual([judged])
          expect(yield* store.tests).toEqual(
            expect.arrayContaining([judged, b]),
          )

          yield* store.deleteTest('a')
          yield* store.deleteTest('ghost')

          expect(yield* store.tests).toEqual([b])
        }),
      ))

    it('deletes a classifier`s test cases with it and keeps the runs', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          yield* store.saveClassifiers([
            classifierOf('area', 1),
            classifierOf('urgent', 1),
          ])
          yield* store.saveTests([testOf('a', 'area'), testOf('b', 'urgent')])
          yield* store.saveRun(runOf('r1', 100))

          yield* store.deleteClassifier('area')

          expect(yield* store.tests).toEqual([testOf('b', 'urgent')])
          expect(yield* store.latestRun).toEqual(Option.some(runOf('r1', 100)))
        }),
      ))

    it('keeps the test cases when it clears, and forgets the runs', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          yield* store.saveTests([testOf('a', 'area')])
          yield* store.saveRun(runOf('r1', 100))

          yield* store.clear

          expect(yield* store.tests).toEqual([testOf('a', 'area')])
          expect(yield* store.latestRun).toEqual(Option.none())
        }),
      ))

    it('has no latest run before one was saved', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore

          expect(yield* store.latestRun).toEqual(Option.none())
        }),
      ))

    it('hands back the latest run', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          yield* store.saveRun(runOf('r1', 100))
          yield* store.saveRun(runOf('r2', 300))
          yield* store.saveRun(runOf('r3', 200))
          const finished = finish(runOf('r2', 300), 400)

          yield* store.saveRun(finished)

          expect(yield* store.latestRun).toEqual(Option.some(finished))
        }),
      ))

    it('counts a run`s jobs as they settle or fail for good, and stopping takes the rest off the queue', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const [a, b, c, live] = [
            jobOf('a', 100),
            jobOf('b', 200),
            jobOf('c', 300),
            jobOf('live', 400),
          ]
          yield* store.enqueue([live])
          yield* store.enqueue([a, b, c, live], { runId: 'r1' })
          expect(yield* store.remainingOf('r1')).toBe(3)

          yield* store.settle(a, [verdictOf(a, 'area', choice)])
          yield* Effect.forEach(Array.range(1, MAX_ATTEMPTS), () =>
            store.fail(b, 'down'),
          )
          expect(yield* store.remainingOf('r1')).toBe(1)
          expect(yield* store.pending).toBe(2)

          yield* store.stopRun('r1')

          expect(yield* store.remainingOf('r1')).toBe(0)
          expect(yield* store.dequeue(10)).toEqual([live])
        }),
      ))

    it('counts the answers of a classifier at a version since a time, and names the messages it scored', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const [a, b, c, d] = [
            jobOf('a', 100),
            jobOf('b', 200),
            jobOf('c', 300),
            jobOf('d', 400),
          ]
          const support = Answer.Choice({
            label: 'soporte',
            probabilities: { soporte: 0.8, ventas: 0.2 },
            confidence: 0.6,
          })
          yield* store.settle(a, [verdictOf(a, 'area', choice, 2)])
          yield* store.settle(b, [verdictOf(b, 'area', choice, 2)])
          yield* store.settle(c, [verdictOf(c, 'area', support, 2)])
          yield* store.settle(d, [
            verdictOf(d, 'area', support, 1),
            verdictOf(d, 'urgent', yes, 2),
          ])

          expect(yield* store.labelCounts('area', 2, 200)).toEqual(
            expect.arrayContaining([
              { label: 'soporte', count: 1 },
              { label: 'ventas', count: 1 },
            ]),
          )
          expect(yield* store.labelCounts('area', 2, 200)).toHaveLength(2)
          expect(yield* store.labelCounts('area', 2, 0)).toEqual(
            expect.arrayContaining([
              { label: 'soporte', count: 1 },
              { label: 'ventas', count: 2 },
            ]),
          )
          expect(yield* store.scoredKeys('area', 2, 200)).toEqual(
            expect.arrayContaining([
              `${ANN}/${b.messageId}`,
              `${ANN}/${c.messageId}`,
            ]),
          )
          expect(yield* store.scoredKeys('area', 2, 200)).toHaveLength(2)
        }),
      ))

    it('queues the messages with a stale verdict for a classifier, as they were, and says how many', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const [a, b, c, d] = [
            jobOf('a', 100),
            jobOf('b', 200),
            jobOf('c', 300),
            jobOf('d', 400),
          ]
          yield* store.saveClassifiers([
            classifierOf('area', 2),
            classifierOf('urgent', 2),
          ])
          yield* store.settle(a, [
            verdictOf(a, 'area', choice, 1),
            verdictOf(a, 'urgent', yes, 2),
          ])
          yield* store.settle(b, [verdictOf(b, 'area', choice, 2)])
          yield* store.settle(c, [verdictOf(c, 'area', choice, 1)])
          yield* store.settle(d, [verdictOf(d, 'urgent', yes, 1)])
          expect(yield* store.pending).toBe(0)

          expect(yield* store.requeueStale('area')).toBe(2)

          expect(yield* store.pending).toBe(2)
          expect(yield* store.dequeue(10)).toEqual([a, c])
        }),
      ))

    it('queues nothing for an unknown classifier or one without stale verdicts', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          yield* store.saveClassifier(classifierOf('area', 2))
          yield* store.settle(job, [verdictOf(job, 'area', choice, 2)])

          expect(yield* store.requeueStale('ghost')).toBe(0)
          expect(yield* store.requeueStale('area')).toBe(0)
          expect(yield* store.pending).toBe(0)
        }),
      ))

    it('does not queue a message twice when it is already waiting', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const [a, b] = [jobOf('a', 100), jobOf('b', 200)]
          yield* store.saveClassifier(classifierOf('area', 2))
          yield* store.settle(a, [verdictOf(a, 'area', choice, 1)])
          yield* store.settle(b, [verdictOf(b, 'area', choice, 1)])
          yield* store.enqueue([{ ...a, attempts: 2 }])

          expect(yield* store.requeueStale('area')).toBe(2)
          expect(yield* store.requeueStale('area')).toBe(2)

          expect(yield* store.pending).toBe(2)
          expect(yield* store.dequeue(10)).toEqual([{ ...a, attempts: 2 }, b])
        }),
      ))

    it('clears the queue and the verdicts but keeps the classifiers', () =>
      withStore(
        Effect.gen(function* () {
          const store = yield* ClassificationStore
          const job = jobOf('a', 100)
          yield* store.saveClassifiers(FIXTURE_CLASSIFIERS)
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
    effect: Effect.Effect<
      A,
      E,
      ClassificationStore | Scope.Scope | SqlClient.SqlClient
    >,
  ): Promise<A> =>
    Effect.runPromise(
      Deferred.await(sqlClient).pipe(
        Effect.flatMap(sql =>
          sql`DROP TABLE IF EXISTS app_classifiers`.pipe(
            Effect.andThen(sql`DROP TABLE IF EXISTS app_classification_queue`),
            Effect.andThen(sql`DROP TABLE IF EXISTS app_verdicts`),
            Effect.andThen(sql`DROP TABLE IF EXISTS app_classifier_tests`),
            Effect.andThen(sql`DROP TABLE IF EXISTS app_classification_runs`),
            Effect.andThen(
              Effect.provide(
                effect,
                ClassificationStore.layerSql.pipe(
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

  it('works out the most probable answer of the verdicts stored before it was kept', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ClassificationStore
        const [picked, tied, unprobable, urgent] = [
          jobOf('picked', 100),
          jobOf('tied', 200),
          jobOf('unprobable', 300),
          jobOf('urgent', 400),
        ]
        const choiceOf = (
          label: string,
          probabilities: Readonly<Record<string, number>>,
        ) => Answer.Choice({ label, probabilities, confidence: 0.4 })
        yield* store.settle(picked, [
          verdictOf(
            picked,
            'area',
            choiceOf('soporte', { soporte: 0.3, ventas: 0.7 }),
          ),
        ])
        yield* store.settle(tied, [
          verdictOf(
            tied,
            'area',
            choiceOf('soporte', { ventas: 0.5, soporte: 0.5 }),
          ),
        ])
        yield* store.settle(unprobable, [
          verdictOf(unprobable, 'area', choiceOf('otros', {})),
        ])
        yield* store.settle(urgent, [
          verdictOf(urgent, 'urgent', Answer.YesNo({ probability: 0.2 })),
        ])
        yield* sql`ALTER TABLE app_verdicts DROP COLUMN top_label`

        const rebuilt = Context.get(
          yield* Layer.build(
            Layer.fresh(ClassificationStore.layerSql).pipe(
              Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
            ),
          ),
          ClassificationStore,
        )
        const idsOf = (answered: ReadonlyArray<AnsweredMessage>) =>
          Array.map(answered, ({ messageId }) => messageId)

        expect(
          idsOf(yield* rebuilt.answering(ofAnswer('area', 'ventas'))),
        ).toEqual(['them-picked'])
        expect(
          idsOf(yield* rebuilt.answering(ofAnswer('area', 'soporte'))),
        ).toEqual(['them-tied'])
        expect(
          idsOf(yield* rebuilt.answering(ofAnswer('area', 'otros'))),
        ).toEqual(['them-unprobable'])
        expect(
          idsOf(yield* rebuilt.answering(ofAnswer('urgent', 'no'))),
        ).toEqual(['them-urgent'])
      }),
    ))

  it('keys a verdict stored without a key from its chat and message id, so it can be queued again', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ClassificationStore
        const [a, b] = [jobOf('a', 100), jobOf('b', 200)]
        yield* store.saveClassifier(classifierOf('area', 2))
        yield* store.settle(a, [verdictOf(a, 'area', choice, 1)])
        yield* store.settle(b, [verdictOf(b, 'area', choice, 1)])
        yield* sql`UPDATE app_verdicts SET key = NULL`

        expect(yield* store.requeueStale('area')).toBe(2)

        expect(yield* store.dequeue(10)).toEqual([a, b])
      }),
    ))

  const classifierJson = Schema.fromJsonString(Schema.toCodecJson(Classifier))

  const runJson = Schema.fromJsonString(Schema.toCodecJson(Run))

  /** A classifier row as an earlier version wrote it: without a hue, and with the answer hues it used to keep when `stale` is true. */
  const legacyRow = (classifier: Classifier, stale: boolean) =>
    Effect.map(Schema.encodeEffect(classifierJson)(classifier), data => {
      const { hue: _hue, ...rest } = JSON.parse(data)

      return JSON.stringify(
        stale ? { ...rest, answerHues: { yes: 100, no: 250 } } : rest,
      )
    })

  const insertClassifierRows = (
    sql: SqlClient.SqlClient,
    rows: ReadonlyArray<Readonly<{ id: string; data: string }>>,
  ) =>
    Effect.forEach(
      rows,
      ({ id, data }) =>
        sql`INSERT INTO app_classifiers (id, data) VALUES (${id}, ${data})`,
      { discard: true },
    )

  const loadedClassifiers = (sql: SqlClient.SqlClient) =>
    Effect.gen(function* () {
      const built = yield* Layer.build(
        Layer.fresh(ClassificationStore.layerSql).pipe(
          Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
        ),
      )

      return yield* SubscriptionRef.get(
        Context.get(built, ClassificationStore).classifiers,
      )
    })

  const storedData = (sql: SqlClient.SqlClient) =>
    sql<{ data: string }>`SELECT data FROM app_classifiers ORDER BY id`.pipe(
      Effect.map(rows => Array.map(rows, ({ data }) => JSON.parse(data))),
    )

  const failOnWrite = (sql: SqlClient.SqlClient) =>
    Effect.gen(function* () {
      yield* sql`CREATE OR REPLACE FUNCTION fail_on_write() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'written'; END; $$ LANGUAGE plpgsql`
      yield* sql`CREATE TRIGGER fail_on_write BEFORE INSERT OR UPDATE OR DELETE ON app_classifiers FOR EACH ROW EXECUTE FUNCTION fail_on_write()`
    })

  const isOutsideReds = (hue: number): boolean => hue < 5 || hue > 44

  it('gives a row stored without a hue one when it builds, writes it back and keeps it on a rebuild', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const area = classifierOf('area', 1)
        const old = yield* legacyRow(area, false)
        yield* insertClassifierRows(sql, [{ id: area.id, data: old }])
        expect(Object.keys(JSON.parse(old))).not.toContain('hue')

        const loaded = yield* loadedClassifiers(sql)
        const hue = loaded[0]?.hue ?? -1

        expect(loaded).toEqual([{ ...area, hue }])
        expect(Number.isInteger(hue)).toBe(true)
        expect(isOutsideReds(hue)).toBe(true)
        expect(yield* storedData(sql)).toEqual([{ ...JSON.parse(old), hue }])

        expect(yield* loadedClassifiers(sql)).toEqual([{ ...area, hue }])
        expect(yield* loadedClassifiers(sql)).toEqual([{ ...area, hue }])
        expect(yield* storedData(sql)).toEqual([{ ...JSON.parse(old), hue }])
      }),
    ))

  it('gives rows stored without a hue different ones, outside the reds', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const legacy = Array.map(['a', 'b', 'c', 'd', 'e'], id =>
          classifierOf(id, 1),
        )
        const rows = yield* Effect.forEach(legacy, classifier =>
          Effect.map(legacyRow(classifier, false), data => ({
            id: classifier.id,
            data,
          })),
        )
        yield* insertClassifierRows(sql, rows)

        const hues = Array.map(yield* loadedClassifiers(sql), ({ hue }) => hue)

        expect(hues).toHaveLength(5)
        expect(Array.dedupe(hues)).toHaveLength(5)
        expect(Array.every(hues, isOutsideReds)).toBe(true)
        expect(Array.map(yield* storedData(sql), ({ hue }) => hue)).toEqual(
          Array.map(
            Array.sort(
              yield* loadedClassifiers(sql),
              Order.mapInput(Order.String, ({ id }: Classifier) => id),
            ),
            ({ hue }) => hue,
          ),
        )
      }),
    ))

  it('gives the rows without a hue the same ones whatever order the database returns them in', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* Effect.forEach(
          Array.map(['c', 'a', 'b'], id => classifierOf(id, 1)),
          classifier =>
            Effect.map(legacyRow(classifier, false), data => ({
              id: classifier.id,
              data,
            })),
        )
        yield* insertClassifierRows(sql, rows)

        const hueById = (classifiers: ReadonlyArray<Classifier>) =>
          Array.map(
            Array.sort(
              classifiers,
              Order.mapInput(Order.String, ({ id }: Classifier) => id),
            ),
            ({ id, hue }) => [id, hue],
          )

        const first = hueById(yield* loadedClassifiers(sql))
        yield* sql`DELETE FROM app_classifiers`
        yield* insertClassifierRows(sql, Array.reverse(rows))

        expect(hueById(yield* loadedClassifiers(sql))).toEqual(first)
      }),
    ))

  it('does not write a row that has a hue', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const area = { ...classifierOf('area', 1), hue: 123 }
        const data = yield* Schema.encodeEffect(classifierJson)(area)
        yield* insertClassifierRows(sql, [{ id: area.id, data }])
        yield* failOnWrite(sql)

        expect(yield* loadedClassifiers(sql)).toEqual([area])
        expect(yield* storedData(sql)).toEqual([JSON.parse(data)])
      }),
    ))

  it('keeps the hue of the rows that have one and gives the others one away from it', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const kept = { ...classifierOf('a', 1), hue: 100 }
        const keptData = yield* Schema.encodeEffect(classifierJson)(kept)
        const oldData = yield* legacyRow(classifierOf('b', 1), false)
        yield* insertClassifierRows(sql, [
          { id: 'a', data: keptData },
          { id: 'b', data: oldData },
        ])

        const [first, second] = yield* loadedClassifiers(sql)
        const [a, b] = first?.id === 'a' ? [first, second] : [second, first]

        expect(a?.hue).toBe(100)
        expect(Math.abs((b?.hue ?? 0) - 100)).toBeGreaterThanOrEqual(100)
      }),
    ))

  it('ignores the answer hues an earlier version stored beside the classifier, and drops them when it saves', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const area = classifierOf('area', 1)
        const data = JSON.stringify({
          ...JSON.parse(yield* Schema.encodeEffect(classifierJson)(area)),
          answerHues: { yes: 100, no: 250 },
        })
        yield* insertClassifierRows(sql, [{ id: area.id, data }])
        yield* failOnWrite(sql)

        const loaded = yield* loadedClassifiers(sql)

        expect(loaded).toEqual([area])
        expect(Object.keys(loaded[0] ?? {})).not.toContain('answerHues')
        expect(yield* storedData(sql)).toEqual([JSON.parse(data)])

        yield* sql`DROP TRIGGER fail_on_write ON app_classifiers`
        const store = yield* ClassificationStore
        yield* store.saveClassifier(area)

        const [saved] = yield* storedData(sql)

        expect(saved).toBeDefined()
        expect(saved.hue).toBe(area.hue)
        expect(Object.keys(saved)).not.toContain('answerHues')
        expect(yield* loadedClassifiers(sql)).toEqual([area])
      }),
    ))

  it('gives a row with stale answer hues and no hue a hue and drops the answer hues', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const area = classifierOf('area', 1)
        yield* insertClassifierRows(sql, [
          { id: area.id, data: yield* legacyRow(area, true) },
        ])

        const [loaded] = yield* loadedClassifiers(sql)
        const [saved] = yield* storedData(sql)

        expect(loaded?.hue).toBeDefined()
        expect(saved.hue).toBe(loaded?.hue)
        expect(Object.keys(loaded ?? {})).not.toContain('answerHues')
        expect(Object.keys(saved)).not.toContain('answerHues')
      }),
    ))

  it('reads a run stored with the classifier it once belonged to', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const run = runOf('old', 100)
        const data = JSON.stringify({
          ...JSON.parse(yield* Schema.encodeEffect(runJson)(run)),
          classifierId: 'area',
        })
        yield* sql`INSERT INTO app_classification_runs (id, classifier_id, data) VALUES (${run.id}, ${'area'}, ${data})`
        const store = yield* ClassificationStore

        expect(yield* store.latestRun).toEqual(Option.some(run))
      }),
    ))

  it('writes a run without a classifier and deleting a classifier leaves it', () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* ClassificationStore
        yield* store.saveClassifier(classifierOf('area', 1))
        yield* store.saveRun(runOf('r1', 100))

        yield* store.deleteClassifier('area')

        const rows = yield* sql<{
          id: string
        }>`SELECT id FROM app_classification_runs`
        expect(rows).toEqual([{ id: 'r1' }])
      }),
    ))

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
