import {
  Array,
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Record,
  Ref,
  Schema,
  Stream,
  SubscriptionRef,
  pipe,
} from 'effect'
import type { Cause, Scope } from 'effect'
import { Decision, DecisionModel } from 'effect/ai'
import type { AiError } from 'effect/ai'

import {
  Protocol,
  TransformersClient,
  TransformersDecisionModel,
} from '@robotina/ai-transformers'
import type { MessageStore } from '@robotina/whatsapp'

import type { Engine } from '../ai/engine'
import { decisionModelId, modelName } from '../domain/appSettings'
import { userOf } from '../domain/chatJid'
import type { ChatJid } from '../domain/chatJid'
import { type ChatMessage, fromStored } from '../domain/chatMessage'
import * as ClassificationInput from '../domain/classificationInput'
import { ClassificationState } from '../domain/classificationState'
import { type Classifier, enabledOf, toDecisions } from '../domain/classifier'
import * as Directory from '../domain/directory'
import * as ModelCatalogue from '../domain/modelCatalogue'
import { type Answer, type Verdict, fromOutcome } from '../domain/verdict'
import type { Database } from '../whatsapp/database'
import { type ClassificationStoreService, type Job } from './store'

/**
 * The classification worker: drains the queue the projector fills, one
 * batch at a time, scoring every enabled classifier for a message in one
 * forward pass of the decision model on the shared engine. The queue is
 * its whole state, so it needs no resume logic: the root runs it as a
 * subscription whenever the database and the engine are ready, and a boot
 * after a closed tab simply drains what is left. `run` reports where it
 * stands for the shell's icon.
 */

/** Jobs taken off the queue per pass. */
export const BATCH_SIZE = 8

/** Bubbles read before the message as its context. */
export const CONTEXT_MESSAGES = 12

/** Characters of context the input keeps at most, about 2,000 tokens; the message itself is never cut. */
export const CHARACTER_BUDGET = 8_000

/** How long an idle worker sleeps before looking at the queue again when nothing woke it. */
export const IDLE_WAIT = Duration.seconds(10)

/** How long the worker waits before trying again after a failure of the engine or the store. */
export const RETRY_WAIT = Duration.seconds(30)

/** Scores the enabled classifiers for one input: an answer per classifier id, `None` where the model could not answer. */
export type Decide = (
  input: ClassificationInput.Input,
  classifiers: ReadonlyArray<Classifier>,
) => Effect.Effect<Record<string, Option.Option<Answer>>, AiError.AiError>

export type Dependencies = Readonly<{
  store: ClassificationStoreService
  messages: MessageStore['Service']
  directory: SubscriptionRef.SubscriptionRef<Directory.Directory>
  decide: Decide
  modelId: string
}>

// ONE JOB

const chatNameOf = (directory: Directory.Directory, chatJid: ChatJid): string =>
  Option.match(Record.get(directory.chats, chatJid), {
    onNone: () => userOf(chatJid),
    onSome: chat => Directory.chatName(directory, chat),
  })

const senderNameOf =
  (directory: Directory.Directory) =>
  (message: ChatMessage): string =>
    Directory.senderName(
      directory,
      Option.getOrElse(message.maybeSender, () => message.chatJid),
      message.maybePushName,
    )

/** The bubbles before `message` in its chat, oldest first. */
const contextOf = (messages: MessageStore['Service'], message: ChatMessage) =>
  messages
    .list(message.chatJid, {
      before: message.timestamp + 1,
      limit: CONTEXT_MESSAGES + 1,
    })
    .pipe(
      Effect.map(stored =>
        pipe(
          stored,
          Array.map(fromStored),
          Array.getSomes,
          Array.filter(earlier => earlier.timestamp <= message.timestamp),
          Array.reverse,
        ),
      ),
    )

const toVerdicts = (
  job: Job,
  classifiers: ReadonlyArray<Classifier>,
  answers: Record<string, Option.Option<Answer>>,
  modelId: string,
  decidedAt: number,
): ReadonlyArray<Verdict> =>
  pipe(
    classifiers,
    Array.map(classifier =>
      Option.map(
        Option.flatten(Record.get(answers, classifier.id)),
        (answer): Verdict => ({
          chatJid: job.chatJid,
          messageId: job.messageId,
          timestamp: job.timestamp,
          classifierId: classifier.id,
          version: classifier.version,
          modelId,
          answer,
          decidedAt,
        }),
      ),
    ),
    Array.getSomes,
  )

/**
 * The verdicts for one job: the message and its context from the store,
 * named through the directory, scored by `decide`. A message the store no
 * longer holds, or one without text, yields no verdicts.
 */
export const classify = Effect.fn('ClassificationWorker.classify')(function* (
  { store, messages, directory, decide, modelId }: Dependencies,
  job: Job,
) {
  const classifiers = enabledOf(yield* SubscriptionRef.get(store.classifiers))
  const maybeMessage = Option.flatMap(yield* messages.get(job.key), fromStored)
  if (Option.isNone(maybeMessage) || Array.isReadonlyArrayEmpty(classifiers)) {
    return []
  }
  const message = maybeMessage.value
  const earlier = yield* contextOf(messages, message)
  const snapshot = yield* SubscriptionRef.get(directory)
  const maybeInput = ClassificationInput.build(
    {
      name: chatNameOf(snapshot, message.chatJid),
      kind: Option.match(Record.get(snapshot.chats, message.chatJid), {
        onNone: () => 'Person' as const,
        onSome: chat => chat.kind,
      }),
    },
    earlier,
    message,
    senderNameOf(snapshot),
  )
  if (Option.isNone(maybeInput)) {
    return []
  }
  const input = ClassificationInput.trim(
    maybeInput.value,
    text => text.length,
    CHARACTER_BUDGET,
  )
  const answers = yield* decide(input, classifiers)
  const decidedAt = Math.floor((yield* Clock.currentTimeMillis) / 1000)

  return toVerdicts(job, classifiers, answers, modelId, decidedAt)
})

const describeFailure = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure)

/** One job: scored and settled, or marked failed with the reason; never fails itself. */
const process = (dependencies: Dependencies, job: Job): Effect.Effect<void> =>
  classify(dependencies, job).pipe(
    Effect.flatMap(verdicts => dependencies.store.settle(job, verdicts)),
    Effect.catch(failure =>
      dependencies.store
        .fail(job, describeFailure(failure))
        .pipe(Effect.ignoreCause),
    ),
    Effect.catchDefect(defect =>
      dependencies.store
        .fail(job, describeFailure(defect))
        .pipe(Effect.ignoreCause),
    ),
  )

/** Takes one batch off the queue and settles it; how many jobs it took. */
export const drainOnce = Effect.fn('ClassificationWorker.drainOnce')(function* (
  dependencies: Dependencies,
) {
  const jobs = yield* dependencies.store.dequeue(BATCH_SIZE)
  yield* Effect.forEach(jobs, job => process(dependencies, job), {
    discard: true,
  })

  return jobs.length
})

// THE LOOP

export const NO_CLASSIFIER = 'no classifier is enabled'

type StateQueue = Queue.Queue<ClassificationState, Cause.Done>

const isSameState = Schema.toEquivalence(ClassificationState)

/** Offers a state to the stream when it differs from the last one offered. */
const report = (
  queue: StateQueue,
  last: Ref.Ref<Option.Option<ClassificationState>>,
  state: ClassificationState,
): Effect.Effect<void> =>
  Ref.get(last).pipe(
    Effect.flatMap(maybeLast =>
      Option.exists(maybeLast, previous => isSameState(previous, state))
        ? Effect.void
        : Ref.set(last, Option.some(state)).pipe(
            Effect.andThen(Queue.offer(queue, state)),
          ),
    ),
  )

const step = (
  dependencies: Dependencies,
  queue: StateQueue,
  last: Ref.Ref<Option.Option<ClassificationState>>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const classifiers = enabledOf(
      yield* SubscriptionRef.get(dependencies.store.classifiers),
    )
    if (Array.isReadonlyArrayEmpty(classifiers)) {
      yield* report(
        queue,
        last,
        ClassificationState.Off({ reason: NO_CLASSIFIER }),
      )
      yield* Effect.sleep(IDLE_WAIT)
      return
    }
    const pending = yield* dependencies.store.pending
    yield* report(
      queue,
      last,
      pending > 0
        ? ClassificationState.Working({ pending })
        : ClassificationState.Idle(),
    )
    const processed = yield* drainOnce(dependencies)
    if (processed === 0) {
      yield* dependencies.store.awaitWork(IDLE_WAIT)
    }
  }).pipe(
    Effect.catch(failure =>
      report(
        queue,
        last,
        ClassificationState.Failed({ reason: describeFailure(failure) }),
      ).pipe(Effect.andThen(Effect.sleep(RETRY_WAIT))),
    ),
  )

/**
 * Drains the queue for as long as the stream is consumed, reporting each
 * change of state: `Off` while no classifier is enabled, `Working` with
 * the count left, `Idle` once the queue is empty, `Failed` (and a pause)
 * when the store or the model let it down.
 */
export const run = (
  dependencies: Dependencies,
): Stream.Stream<ClassificationState> =>
  Stream.callback<ClassificationState>(queue =>
    Ref.make(Option.none<ClassificationState>()).pipe(
      Effect.flatMap(last => Effect.forever(step(dependencies, queue, last))),
    ),
  )

// THE ENGINE

const NOT_DOWNLOADED = ' is not downloaded'

/** The `Off` reason while the chosen decision model is not in the browser: `kev 4B is not downloaded`. */
export const modelNotDownloaded = (modelId: string): string =>
  `${modelName(modelId)}${NOT_DOWNLOADED}`

/** The name of the model an `Off` reason says is missing, so a page can link to its download without knowing the setting. */
export const maybeMissingModel = (reason: string): Option.Option<string> =>
  reason.endsWith(NOT_DOWNLOADED)
    ? Option.some(reason.slice(0, -NOT_DOWNLOADED.length))
    : Option.none()

/** What the engine loads for a model id: the catalogue's spec, or a bare decision spec for an id it does not list. */
export const specOf = (modelId: string): Protocol.ModelSpec =>
  Option.match(ModelCatalogue.findById(modelId), {
    onNone: () => ({ modelId, task: 'decision' }),
    onSome: ModelCatalogue.toSpec,
  })

const toAnswers = (
  classifiers: ReadonlyArray<Classifier>,
  outcomes: Record<string, Decision.Outcome<Decision.Any>>,
): Record<string, Option.Option<Answer>> =>
  Record.fromEntries(
    Array.map(classifiers, classifier => [
      classifier.id,
      Option.flatMap(Record.get(outcomes, classifier.id), outcome =>
        fromOutcome(classifier.kind, outcome),
      ),
    ]),
  )

/** The decision model of `modelId` on the engine, held resident in the scope; `decide` scores through it. */
const makeDecide = (
  engine: Engine,
  modelId: string,
): Effect.Effect<Decide, AiError.AiError, Scope.Scope> =>
  Effect.gen(function* () {
    const spec = specOf(modelId)
    const context = yield* Layer.build(
      TransformersDecisionModel.layer({
        model: modelId,
        config: spec.dtype === undefined ? {} : { dtype: spec.dtype },
      }).pipe(Layer.provide(Layer.succeed(TransformersClient, engine.client))),
    )
    const decisionModel = Context.get(context, DecisionModel.DecisionModel)

    return (input, classifiers) =>
      DecisionModel.decideSettled(
        Decision.make({
          input: ClassificationInput.Input,
          decisions: toDecisions(classifiers),
        }),
        { input },
      ).pipe(
        Effect.provideService(DecisionModel.DecisionModel, decisionModel),
        Effect.map(response => toAnswers(classifiers, response.outcomes)),
      )
  })

/** Whether the model's files are in the browser; a failing check counts as not downloaded. */
export const isModelCached = (
  engine: Engine,
  modelId: string,
): Effect.Effect<boolean> =>
  engine.client
    .isCached(specOf(modelId))
    .pipe(Effect.catch(() => Effect.succeed(false)))

/**
 * Runs `use` with a `decide` over the model loaded on the engine, held
 * resident until `use` returns: the way to score several inputs (a Tests
 * tab's Run all) without loading the model for each. The engine keeps the
 * model resident for a while after, so a later call does not load it again.
 */
export const withDecide = <A, E>(
  engine: Engine,
  modelId: string,
  use: (decide: Decide) => Effect.Effect<A, E>,
): Effect.Effect<A, E | AiError.AiError> =>
  Effect.scoped(makeDecide(engine, modelId).pipe(Effect.flatMap(use)))

/**
 * Scores the classifiers given (enabled or not) for one input, loading the
 * model on the engine for the call: the try-it panel's way to run a
 * definition that is not saved.
 */
export const decideOnce = (
  engine: Engine,
  modelId: string,
  input: ClassificationInput.Input,
  classifiers: ReadonlyArray<Classifier>,
): Effect.Effect<Record<string, Option.Option<Answer>>, AiError.AiError> =>
  withDecide(engine, modelId, decide => decide(input, classifiers))

/**
 * The loop for one decision model: waits (checking every `IDLE_WAIT`)
 * until the model is downloaded, then holds it resident and drains the
 * queue. The stream ends only when it is interrupted, which releases the
 * model.
 */
const startWith = (
  engine: Engine,
  database: Database,
  modelId: string,
): Stream.Stream<ClassificationState> =>
  Stream.callback<ClassificationState>(queue =>
    Effect.gen(function* () {
      const last = yield* Ref.make(Option.none<ClassificationState>())
      const waitForModel = Effect.gen(function* () {
        const isCached = yield* isModelCached(engine, modelId)
        if (!isCached) {
          yield* report(
            queue,
            last,
            ClassificationState.Off({ reason: modelNotDownloaded(modelId) }),
          )
          yield* Effect.sleep(IDLE_WAIT)
        }
        return isCached
      })
      yield* Effect.repeat(waitForModel, { until: isCached => isCached })
      const decide = yield* makeDecide(engine, modelId)
      yield* Stream.runForEach(
        run({
          store: database.classification,
          messages: database.messages,
          directory: database.chats.directory,
          decide,
          modelId,
        }),
        state => Queue.offer(queue, state),
      )
    }).pipe(
      Effect.catch(failure =>
        Queue.offer(
          queue,
          ClassificationState.Failed({ reason: describeFailure(failure) }),
        ),
      ),
    ),
  )

/**
 * The worker bound to the app's engine and database: runs the loop for
 * the decision model the settings name, and starts over with the next
 * model (the previous one released) whenever a save changes it. The
 * queue in the database makes the switch harmless.
 */
export const start = (
  engine: Engine,
  database: Database,
): Stream.Stream<ClassificationState> =>
  SubscriptionRef.changes(database.settings.settings).pipe(
    Stream.map(decisionModelId),
    Stream.changes,
    Stream.switchMap(modelId => startWith(engine, database, modelId)),
  )
