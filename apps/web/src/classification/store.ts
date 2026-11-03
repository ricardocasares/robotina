import {
  Array,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Order,
  PubSub,
  Record,
  Ref,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef,
  pipe,
} from 'effect'
import { SqlClient } from 'effect/sql'
import { modifyFields } from 'foldkit/struct'

import { MessageKey } from '@robotina/whatsapp'

import { ChatJid } from '../domain/chatJid'
import { Classifier } from '../domain/classifier'
import { Verdict, labelOf, strengthOf } from '../domain/verdict'
import { FIXTURE_CLASSIFIERS } from './fixture'

/**
 * What classification keeps in the browser's database: the classifiers,
 * the queue of messages waiting to be scored, and the verdicts. The queue
 * is the worker's whole state, so a tab that closes mid-run loses nothing:
 * the rows are still there when the next boot drains them. A job is
 * idempotent (the same message under the same classifier set yields the
 * same verdicts), so settling twice is harmless.
 */

export class ClassificationStoreError extends Schema.TaggedError<ClassificationStoreError>()(
  'ClassificationStoreError',
  {
    reason: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

/** One message waiting to be scored. */
export const Job = Schema.Struct({
  chatJid: ChatJid,
  /** `ChatMessage.idOf` the key. */
  messageId: Schema.String,
  key: MessageKey,
  /** The message's, seconds. */
  timestamp: Schema.Int,
  attempts: Schema.Int,
})
export type Job = typeof Job.Type

/** A job that failed this many times is left in the queue for the person to see, and never tried again. */
export const MAX_ATTEMPTS = 3

export interface ClassificationStoreService {
  /** The current classifiers; `.changes` emits them and every later set. */
  readonly classifiers: SubscriptionRef.SubscriptionRef<
    ReadonlyArray<Classifier>
  >
  /** Replaces the classifiers, in memory and on disk. */
  saveClassifiers(
    classifiers: ReadonlyArray<Classifier>,
  ): Effect.Effect<void, ClassificationStoreError>
  /** Adds jobs to the queue; a message already queued is left as it is. Wakes a worker waiting in `awaitWork`. */
  enqueue(
    jobs: ReadonlyArray<Job>,
  ): Effect.Effect<void, ClassificationStoreError>
  /** The oldest jobs still worth trying, at most `limit`. */
  dequeue(
    limit: number,
  ): Effect.Effect<ReadonlyArray<Job>, ClassificationStoreError>
  /** Writes the verdicts of a job and takes it off the queue, in one transaction; publishes the verdicts on `verdicts`. */
  settle(
    job: Job,
    verdicts: ReadonlyArray<Verdict>,
  ): Effect.Effect<void, ClassificationStoreError>
  /** Counts one more failed attempt against a job and keeps the reason. */
  fail(job: Job, reason: string): Effect.Effect<void, ClassificationStoreError>
  /** How many jobs are still worth trying. */
  readonly pending: Effect.Effect<number, ClassificationStoreError>
  /** The verdicts stored for the given message ids. */
  verdictsOf(
    messageIds: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<Verdict>, ClassificationStoreError>
  /** Every batch of verdicts settled from now on. */
  readonly verdicts: Stream.Stream<ReadonlyArray<Verdict>>
  /** Returns when a job is enqueued, or when `timeout` passes. */
  awaitWork(timeout: Duration.Duration): Effect.Effect<void>
  /** Forgets every job and verdict; the classifiers stay. */
  readonly clear: Effect.Effect<void, ClassificationStoreError>
}

const failed = (reason: string) => (cause: unknown) =>
  new ClassificationStoreError({ reason, cause })

export const jobKeyOf = (job: Job): string => `${job.chatJid}/${job.messageId}`

const verdictKeyOf = (verdict: Verdict): string =>
  `${verdict.chatJid}/${verdict.messageId}/${verdict.classifierId}`

// ---------------------------------------------------------------------------
// Backends

interface Backend {
  readonly loadClassifiers: Effect.Effect<
    ReadonlyArray<Classifier>,
    ClassificationStoreError
  >
  readonly saveClassifiers: (
    classifiers: ReadonlyArray<Classifier>,
  ) => Effect.Effect<void, ClassificationStoreError>
  readonly enqueue: (
    jobs: ReadonlyArray<Job>,
  ) => Effect.Effect<void, ClassificationStoreError>
  readonly dequeue: (
    limit: number,
  ) => Effect.Effect<ReadonlyArray<Job>, ClassificationStoreError>
  readonly settle: (
    job: Job,
    verdicts: ReadonlyArray<Verdict>,
  ) => Effect.Effect<void, ClassificationStoreError>
  readonly fail: (
    job: Job,
    reason: string,
  ) => Effect.Effect<void, ClassificationStoreError>
  readonly pending: Effect.Effect<number, ClassificationStoreError>
  readonly verdictsOf: (
    messageIds: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<Verdict>, ClassificationStoreError>
  readonly clear: Effect.Effect<void, ClassificationStoreError>
}

/** Oldest first; ties fall back to the id so batches are deterministic. */
const byAge: Order.Order<Job> = Order.combine(
  Order.mapInput(Order.Number, (job: Job) => job.timestamp),
  Order.mapInput(Order.String, (job: Job) => job.messageId),
)

const makeMemoryBackend: Effect.Effect<Backend> = Effect.gen(function* () {
  const classifiers = yield* Ref.make<ReadonlyArray<Classifier>>([])
  const queue = yield* Ref.make<Record<string, Job>>({})
  const verdicts = yield* Ref.make<Record<string, Verdict>>({})

  const isPending = (job: Job): boolean => job.attempts < MAX_ATTEMPTS

  return {
    loadClassifiers: Ref.get(classifiers),
    saveClassifiers: next => Ref.set(classifiers, next),
    enqueue: jobs =>
      Ref.update(queue, current =>
        Array.reduce(jobs, current, (jobs, job) =>
          Record.has(jobs, jobKeyOf(job))
            ? jobs
            : Record.set(jobs, jobKeyOf(job), job),
        ),
      ),
    dequeue: limit =>
      Ref.get(queue).pipe(
        Effect.map(current =>
          pipe(
            Record.values(current),
            Array.filter(isPending),
            Array.sort(byAge),
            Array.take(limit),
          ),
        ),
      ),
    settle: (job, next) =>
      Ref.update(verdicts, current =>
        Array.reduce(next, current, (all, verdict) =>
          Record.set(all, verdictKeyOf(verdict), verdict),
        ),
      ).pipe(
        Effect.andThen(
          Ref.update(queue, current => Record.remove(current, jobKeyOf(job))),
        ),
      ),
    fail: job =>
      Ref.update(queue, current =>
        Option.match(Record.get(current, jobKeyOf(job)), {
          onNone: () => current,
          onSome: queued =>
            Record.set(
              current,
              jobKeyOf(job),
              modifyFields(queued, { attempts: attempts => attempts + 1 }),
            ),
        }),
      ),
    pending: Ref.get(queue).pipe(
      Effect.map(
        current => Array.filter(Record.values(current), isPending).length,
      ),
    ),
    verdictsOf: messageIds =>
      Ref.get(verdicts).pipe(
        Effect.map(current =>
          Array.filter(Record.values(current), verdict =>
            Array.contains(messageIds, verdict.messageId),
          ),
        ),
      ),
    clear: Ref.set(queue, {}).pipe(Effect.andThen(Ref.set(verdicts, {}))),
  }
})

/** SQLite builds before 3.32 cap a statement at 999 bound parameters; batches stay below that everywhere. */
const PARAMETER_BUDGET = 900

const batches = <A>(
  items: ReadonlyArray<A>,
  paramsPerItem: number,
): ReadonlyArray<Array.NonEmptyReadonlyArray<A>> =>
  Array.chunksOf(
    items,
    Math.max(1, Math.floor(PARAMETER_BUDGET / paramsPerItem)),
  )

const classifierCodec = Schema.fromJsonString(Schema.toCodecJson(Classifier))
const verdictCodec = Schema.fromJsonString(Schema.toCodecJson(Verdict))
const keyCodec = Schema.fromJsonString(MessageKey)

const DataRows = Schema.Array(Schema.Struct({ data: Schema.String }))

const QueueRows = Schema.Array(
  Schema.Struct({
    chat_jid: ChatJid,
    message_id: Schema.String,
    key: Schema.String,
    timestamp: Schema.Number,
    attempts: Schema.Number,
  }),
)

const CountRows = Schema.Array(
  Schema.Struct({ count: Schema.Union([Schema.Number, Schema.String]) }),
)

const decodeRows = <A>(
  codec: Schema.Codec<A, string>,
  label: string,
  rows: unknown,
): Effect.Effect<ReadonlyArray<A>, ClassificationStoreError> =>
  Schema.decodeUnknownEffect(DataRows)(rows).pipe(
    Effect.flatMap(decoded =>
      Effect.forEach(decoded, ({ data }) => Schema.decodeEffect(codec)(data)),
    ),
    Effect.mapError(failed(`decode ${label}`)),
  )

const makeSqlBackend: Effect.Effect<
  Backend,
  ClassificationStoreError,
  SqlClient.SqlClient
> = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`CREATE TABLE IF NOT EXISTS app_classifiers (id TEXT PRIMARY KEY, data TEXT)`.pipe(
    Effect.andThen(
      sql`CREATE TABLE IF NOT EXISTS app_classification_queue (chat_jid TEXT, message_id TEXT, key TEXT, timestamp INTEGER, attempts INTEGER, maybe_error TEXT, PRIMARY KEY (chat_jid, message_id))`,
    ),
    Effect.andThen(
      sql`CREATE TABLE IF NOT EXISTS app_verdicts (chat_jid TEXT, message_id TEXT, classifier_id TEXT, version INTEGER, timestamp INTEGER, label TEXT, strength REAL, data TEXT, PRIMARY KEY (chat_jid, message_id, classifier_id))`,
    ),
    Effect.mapError(failed('create tables')),
  )

  const loadClassifiers = sql`SELECT data FROM app_classifiers`.pipe(
    Effect.mapError(failed('load classifiers')),
    Effect.flatMap(rows => decodeRows(classifierCodec, 'classifiers', rows)),
  )

  const encodeClassifier = (classifier: Classifier) =>
    Schema.encodeEffect(classifierCodec)(classifier).pipe(
      Effect.map(data => ({ id: classifier.id, data })),
      Effect.mapError(failed('encode classifier')),
    )

  const saveClassifiers = (classifiers: ReadonlyArray<Classifier>) =>
    Effect.forEach(classifiers, encodeClassifier).pipe(
      Effect.flatMap(rows =>
        sql
          .withTransaction(
            sql`DELETE FROM app_classifiers`.pipe(
              Effect.andThen(
                Effect.forEach(
                  batches(rows, 2),
                  batch =>
                    sql`INSERT INTO app_classifiers ${sql.insert(batch)}`,
                  { discard: true },
                ),
              ),
            ),
          )
          .pipe(Effect.mapError(failed('save classifiers'))),
      ),
    )

  const encodeJob = (job: Job) =>
    Schema.encodeEffect(keyCodec)(job.key).pipe(
      Effect.map(key => ({
        chat_jid: job.chatJid,
        message_id: job.messageId,
        key,
        timestamp: job.timestamp,
        attempts: job.attempts,
        maybe_error: null,
      })),
      Effect.mapError(failed('encode job')),
    )

  const enqueue = (jobs: ReadonlyArray<Job>) =>
    Effect.forEach(jobs, encodeJob).pipe(
      Effect.flatMap(rows =>
        Effect.forEach(
          batches(rows, 6),
          batch =>
            sql`INSERT INTO app_classification_queue ${sql.insert(batch)} ON CONFLICT (chat_jid, message_id) DO NOTHING`,
          { discard: true },
        ).pipe(Effect.mapError(failed('enqueue'))),
      ),
    )

  const toJob = (row: (typeof QueueRows.Type)[number]) =>
    Schema.decodeEffect(keyCodec)(row.key).pipe(
      Effect.map((key): Job => ({
        chatJid: row.chat_jid,
        messageId: row.message_id,
        key,
        timestamp: Math.round(row.timestamp),
        attempts: Math.round(row.attempts),
      })),
    )

  const dequeue = (limit: number) =>
    sql`SELECT chat_jid, message_id, key, timestamp, attempts FROM app_classification_queue WHERE attempts < ${MAX_ATTEMPTS} ORDER BY timestamp ASC, message_id ASC LIMIT ${limit}`.pipe(
      Effect.mapError(failed('dequeue')),
      Effect.flatMap(rows =>
        Schema.decodeUnknownEffect(QueueRows)(rows).pipe(
          Effect.flatMap(decoded => Effect.forEach(decoded, toJob)),
          Effect.mapError(failed('decode queue')),
        ),
      ),
    )

  const encodeVerdict = (verdict: Verdict) =>
    Schema.encodeEffect(verdictCodec)(verdict).pipe(
      Effect.map(data => ({
        chat_jid: verdict.chatJid,
        message_id: verdict.messageId,
        classifier_id: verdict.classifierId,
        version: verdict.version,
        timestamp: verdict.timestamp,
        label: labelOf(verdict.answer),
        strength: strengthOf(verdict.answer),
        data,
      })),
      Effect.mapError(failed('encode verdict')),
    )

  const settle = (job: Job, verdicts: ReadonlyArray<Verdict>) =>
    Effect.forEach(verdicts, encodeVerdict).pipe(
      Effect.flatMap(rows =>
        sql
          .withTransaction(
            Effect.forEach(
              batches(rows, 8),
              batch =>
                sql`INSERT INTO app_verdicts ${sql.insert(batch)} ON CONFLICT (chat_jid, message_id, classifier_id) DO UPDATE SET version = EXCLUDED.version, timestamp = EXCLUDED.timestamp, label = EXCLUDED.label, strength = EXCLUDED.strength, data = EXCLUDED.data`,
              { discard: true },
            ).pipe(
              Effect.andThen(
                sql`DELETE FROM app_classification_queue WHERE chat_jid = ${job.chatJid} AND message_id = ${job.messageId}`,
              ),
            ),
          )
          .pipe(Effect.mapError(failed('settle'))),
      ),
    )

  const fail = (job: Job, reason: string) =>
    sql`UPDATE app_classification_queue SET attempts = attempts + 1, maybe_error = ${reason} WHERE chat_jid = ${job.chatJid} AND message_id = ${job.messageId}`.pipe(
      Effect.asVoid,
      Effect.mapError(failed('fail job')),
    )

  const pending =
    sql`SELECT COUNT(*) AS count FROM app_classification_queue WHERE attempts < ${MAX_ATTEMPTS}`.pipe(
      Effect.mapError(failed('count pending')),
      Effect.flatMap(rows =>
        Schema.decodeUnknownEffect(CountRows)(rows).pipe(
          Effect.map(decoded =>
            Option.match(Array.head(decoded), {
              onNone: () => 0,
              onSome: ({ count }) => Number(count),
            }),
          ),
          Effect.mapError(failed('decode count')),
        ),
      ),
    )

  const verdictsOf = (messageIds: ReadonlyArray<string>) =>
    Effect.forEach(batches(messageIds, 1), batch =>
      sql`SELECT data FROM app_verdicts WHERE message_id IN ${sql.in(batch)}`.pipe(
        Effect.mapError(failed('load verdicts')),
        Effect.flatMap(rows => decodeRows(verdictCodec, 'verdicts', rows)),
      ),
    ).pipe(Effect.map(Array.flatten))

  const clear = sql
    .withTransaction(
      sql`DELETE FROM app_classification_queue`.pipe(
        Effect.andThen(sql`DELETE FROM app_verdicts`),
      ),
    )
    .pipe(Effect.asVoid, Effect.mapError(failed('clear')))

  return {
    loadClassifiers,
    saveClassifiers,
    enqueue,
    dequeue,
    settle,
    fail,
    pending,
    verdictsOf,
    clear,
  }
})

// ---------------------------------------------------------------------------
// The store

const makeStore = Effect.fnUntraced(function* (backend: Backend) {
  const loaded = yield* backend.loadClassifiers
  const initial = Array.isReadonlyArrayEmpty(loaded)
    ? FIXTURE_CLASSIFIERS
    : loaded
  if (Array.isReadonlyArrayEmpty(loaded)) {
    yield* backend.saveClassifiers(initial)
  }
  const classifiers = yield* SubscriptionRef.make(initial)
  const settled = yield* PubSub.unbounded<ReadonlyArray<Verdict>>()
  const work = yield* PubSub.unbounded<void>()
  const semaphore = yield* Semaphore.make(1)

  const saveClassifiers = Effect.fn('ClassificationStore.saveClassifiers')(
    function* (next: ReadonlyArray<Classifier>) {
      yield* backend.saveClassifiers(next)
      yield* SubscriptionRef.set(classifiers, next)
    },
  )

  const enqueue = Effect.fn('ClassificationStore.enqueue')(function* (
    jobs: ReadonlyArray<Job>,
  ) {
    if (Array.isReadonlyArrayEmpty(jobs)) {
      return
    }
    yield* backend.enqueue(jobs)
    yield* PubSub.publish(work, undefined)
  })

  const settle = Effect.fn('ClassificationStore.settle')(function* (
    job: Job,
    verdicts: ReadonlyArray<Verdict>,
  ) {
    yield* backend.settle(job, verdicts)
    if (Array.isReadonlyArrayNonEmpty(verdicts)) {
      yield* PubSub.publish(settled, verdicts)
    }
  })

  const awaitWork = (timeout: Duration.Duration): Effect.Effect<void> =>
    PubSub.subscribe(work).pipe(
      Effect.flatMap(PubSub.take),
      Effect.scoped,
      Effect.timeoutOption(timeout),
      Effect.asVoid,
    )

  return {
    classifiers,
    saveClassifiers: next => semaphore.withPermits(1)(saveClassifiers(next)),
    enqueue: jobs => semaphore.withPermits(1)(enqueue(jobs)),
    dequeue: limit => semaphore.withPermits(1)(backend.dequeue(limit)),
    settle: (job, verdicts) => semaphore.withPermits(1)(settle(job, verdicts)),
    fail: (job, reason) => semaphore.withPermits(1)(backend.fail(job, reason)),
    pending: semaphore.withPermits(1)(backend.pending),
    verdictsOf: messageIds =>
      semaphore.withPermits(1)(backend.verdictsOf(messageIds)),
    verdicts: Stream.fromPubSub(settled),
    awaitWork,
    clear: semaphore.withPermits(1)(backend.clear),
  } satisfies ClassificationStoreService
})

export class ClassificationStore extends Context.Service<
  ClassificationStore,
  ClassificationStoreService
>()('@robotina/web/ClassificationStore') {
  /** Keeps everything in memory; nothing survives the layer's scope. */
  static readonly layerMemory: Layer.Layer<ClassificationStore> = Layer.effect(
    ClassificationStore,
    Effect.flatMap(makeMemoryBackend, makeStore).pipe(Effect.orDie),
  )

  /**
   * Over an `effect/sql` client: creates the tables when missing, loads the
   * classifiers while building and seeds the fixture ones into an empty
   * table, so the first snapshot is what the last visit left.
   */
  static readonly layerSql: Layer.Layer<
    ClassificationStore,
    ClassificationStoreError,
    SqlClient.SqlClient
  > = Layer.effect(
    ClassificationStore,
    Effect.flatMap(makeSqlBackend, makeStore),
  )
}
