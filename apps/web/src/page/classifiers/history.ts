import {
  Array,
  Clock,
  Effect,
  HashSet,
  Match,
  Option,
  Schema,
  Stream,
  String,
  SubscriptionRef,
  pipe,
} from 'effect'
import {
  Command,
  ManagedResource,
  Submodel,
  Subscription,
  Update,
} from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Alert,
  Button,
  Card,
  Empty,
  Icon,
  Progress,
  Select,
  Skeleton,
  Spinner,
  Tint,
  Typography,
} from '@robotina/ui'
import type { MessageStoreError } from '@robotina/whatsapp'

import { EngineState } from '../../ai/engine'
import { jobsSince, unansweredBy } from '../../classification/history'
import { ClassificationStoreError, type Job } from '../../classification/store'
import * as ClassificationRun from '../../domain/classificationRun'
import { ClassificationState } from '../../domain/classificationState'
import {
  Classifier,
  ClassifierId,
  Kind,
  byName,
  enabledOf,
} from '../../domain/classifier'
import * as ClassifierColor from '../../domain/classifierColor'
import { Target } from '../../domain/classifierFilter'
import { clock, longDate } from '../../domain/messageTime'
import { classifierNewRouter, classifiersRouter } from '../../route'
import { Database, type DatabaseService } from '../../whatsapp/database'
import * as Status from './status'

/**
 * The Test with history page: how the classifiers answer the stored
 * messages. It belongs to no classifier. The range picks the messages and
 * every answer already given for them shows at once, whatever produced it
 * (the worker as messages came in, or an earlier run); what has no answer
 * yet is a count and an offer to answer it.
 *
 * Answering is a run: the messages of the range that at least one enabled
 * classifier has not answered at its current version are queued for the
 * worker, which answers every enabled classifier for each. Progress is the
 * number of the run's jobs still queued, polled every second while the run
 * is running; leaving the page and coming back finds the run again. When
 * none are left (or the person stops it) the count and the results are read
 * again.
 */

// MODEL

/** The messages of the range at least one enabled classifier has not answered yet, as last counted. */
export const Count = defineTaggedUnion({
  /** Nothing to count: no classifier is on. */
  Idle: {},
  Counting: {},
  Counted: { count: Schema.Int },
  Failed: { reason: Schema.String },
})
export type Count = typeof Count.Type

/** How each enabled classifier answered the messages of the current range. */
export const Results = defineTaggedUnion({
  Idle: {},
  Loading: {},
  Loaded: { results: Schema.Array(ClassificationRun.Answers) },
  Failed: { reason: Schema.String },
})
export type Results = typeof Results.Type

export const Model = Schema.Struct({
  /** Every classifier as last read, on or off. */
  classifiers: Schema.Array(Classifier),
  range: ClassificationRun.Range,
  count: Count,
  results: Results,
  maybeRun: Schema.Option(ClassificationRun.Run),
  /** The run's jobs still queued, as last polled. */
  remaining: Schema.Int,
  isStarting: Schema.Boolean,
  isStopping: Schema.Boolean,
  /** A read of the answers is out while they stay on screen, so a run does not stack them up. */
  isRefreshingResults: Schema.Boolean,
  /** A failure to read the run, start it, stop it or finish it. */
  maybeNotice: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

// MESSAGE

export const Message = defineMessageUnion({
  SelectedRange: { key: Schema.String },
  ClickedRun: {},
  ClickedStop: {},
  ClickedDismissNotice: {},
  CompletedLoadRun: { maybeRun: Schema.Option(ClassificationRun.Run) },
  FailedLoadRun: { reason: Schema.String },
  CompletedCountEligible: { range: ClassificationRun.Range, count: Schema.Int },
  FailedCountEligible: {
    range: ClassificationRun.Range,
    reason: Schema.String,
  },
  CompletedStartRun: { run: ClassificationRun.Run },
  FailedStartRun: { reason: Schema.String },
  CompletedStopRun: { run: ClassificationRun.Run },
  FailedStopRun: { reason: Schema.String },
  ChangedRemaining: { runId: ClassificationRun.RunId, remaining: Schema.Int },
  CompletedFinishRun: { run: ClassificationRun.Run },
  FailedFinishRun: { reason: Schema.String },
  CompletedLoadResults: {
    range: ClassificationRun.Range,
    results: Schema.Array(ClassificationRun.Answers),
  },
  FailedLoadResults: {
    range: ClassificationRun.Range,
    reason: Schema.String,
  },
})
export type Message = typeof Message.Type

// COMMAND

const DATABASE_NOT_OPEN = 'The database is not open yet.'

const MILLIS_PER_SECOND = 1000

type CommandFailure =
  | ManagedResource.ResourceNotAvailable
  | ClassificationStoreError
  | MessageStoreError

const describeFailure = (failure: CommandFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', () => DATABASE_NOT_OPEN),
    Match.tag('ClassificationStoreError', ({ reason }) => reason),
    Match.tag('MessageStoreError', ({ reason }) => reason),
    Match.exhaustive,
  )

const recoverWith =
  <Failed>(onFailure: (reason: string) => Failed) =>
  <Succeeded, R>(
    effect: Effect.Effect<Succeeded, CommandFailure, R>,
  ): Effect.Effect<Succeeded | Failed, never, R> =>
    effect.pipe(
      Effect.catch(failure =>
        Effect.succeed(onFailure(describeFailure(failure))),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(onFailure(globalThis.String(defect))),
      ),
    )

const nowSeconds: Effect.Effect<number> = Clock.currentTimeMillis.pipe(
  Effect.map(millis => Math.floor(millis / MILLIS_PER_SECOND)),
)

type Eligible = Readonly<{
  jobs: ReadonlyArray<Job>
  now: number
}>

/** The stored messages of the range that at least one of the classifiers has no verdict for at its current version, as jobs. */
const eligibleIn = (
  classifiers: ReadonlyArray<Classifier>,
  range: ClassificationRun.Range,
): Effect.Effect<Eligible, CommandFailure, DatabaseService> =>
  Effect.gen(function* () {
    const { messages, chats, classification } = yield* Database.get
    const now = yield* nowSeconds
    const since = ClassificationRun.sinceOf(range, now)
    const directory = yield* SubscriptionRef.get(chats.directory)
    const found = yield* jobsSince(messages, directory, since)
    const scoredKeySets = yield* Effect.forEach(classifiers, classifier =>
      classification
        .scoredKeys(classifier.id, classifier.version, since)
        .pipe(Effect.map(HashSet.fromIterable)),
    )

    return { now, jobs: unansweredBy(found, scoredKeySets) }
  })

/** Reads the latest run, whichever range it covered. */
export const LoadRun = Command.define('LoadRun', {
  messages: [Message.CompletedLoadRun, Message.FailedLoadRun],
  execute: Database.get.pipe(
    Effect.flatMap(({ classification }) => classification.latestRun),
    Effect.map(maybeRun => Message.CompletedLoadRun({ maybeRun })),
    recoverWith(reason => Message.FailedLoadRun({ reason })),
  ),
})

/** Counts the messages of the range that at least one of the enabled classifiers has not answered. */
export const CountEligible = Command.define('CountEligible', {
  args: {
    classifiers: Schema.Array(Classifier),
    range: ClassificationRun.Range,
  },
  messages: [Message.CompletedCountEligible, Message.FailedCountEligible],
  execute: ({ classifiers, range }) =>
    eligibleIn(classifiers, range).pipe(
      Effect.map(({ jobs }) =>
        Message.CompletedCountEligible({ range, count: jobs.length }),
      ),
      recoverWith(reason => Message.FailedCountEligible({ range, reason })),
    ),
})

/** Records a run over the range and queues its unanswered messages for the worker. */
export const StartRun = Command.define('StartRun', {
  args: {
    classifiers: Schema.Array(Classifier),
    range: ClassificationRun.Range,
  },
  messages: [Message.CompletedStartRun, Message.FailedStartRun],
  execute: ({ classifiers, range }) =>
    Effect.gen(function* () {
      const { classification } = yield* Database.get
      const { jobs, now } = yield* eligibleIn(classifiers, range)
      const run = ClassificationRun.start({
        id: crypto.randomUUID(),
        range,
        nowSeconds: now,
        total: jobs.length,
      })
      yield* classification.saveRun(run)
      yield* classification.enqueue(jobs, { runId: run.id })

      return Message.CompletedStartRun({ run })
    }).pipe(recoverWith(reason => Message.FailedStartRun({ reason }))),
})

/** Takes the run's jobs off the queue and marks it stopped. */
export const StopRun = Command.define('StopRun', {
  args: { run: ClassificationRun.Run },
  messages: [Message.CompletedStopRun, Message.FailedStopRun],
  execute: ({ run }) =>
    Effect.gen(function* () {
      const { classification } = yield* Database.get
      yield* classification.stopRun(run.id)
      const stopped = ClassificationRun.stop(run, yield* nowSeconds)
      yield* classification.saveRun(stopped)

      return Message.CompletedStopRun({ run: stopped })
    }).pipe(recoverWith(reason => Message.FailedStopRun({ reason }))),
})

/** Marks the run done once none of its jobs are left. */
export const FinishRun = Command.define('FinishRun', {
  args: { run: ClassificationRun.Run },
  messages: [Message.CompletedFinishRun, Message.FailedFinishRun],
  execute: ({ run }) =>
    Effect.gen(function* () {
      const { classification } = yield* Database.get
      const finished = ClassificationRun.finish(run, yield* nowSeconds)
      yield* classification.saveRun(finished)

      return Message.CompletedFinishRun({ run: finished })
    }).pipe(recoverWith(reason => Message.FailedFinishRun({ reason }))),
})

/** Reads, per classifier, how the messages of the range were answered at its current version. */
export const LoadResults = Command.define('LoadResults', {
  args: {
    classifiers: Schema.Array(Classifier),
    range: ClassificationRun.Range,
  },
  messages: [Message.CompletedLoadResults, Message.FailedLoadResults],
  execute: ({ classifiers, range }) =>
    Effect.gen(function* () {
      const { classification } = yield* Database.get
      const since = ClassificationRun.sinceOf(range, yield* nowSeconds)
      const results = yield* Effect.forEach(classifiers, classifier =>
        classification
          .labelCounts(classifier.id, classifier.version, since)
          .pipe(
            Effect.map(counts => ({
              classifierId: classifier.id,
              buckets: ClassificationRun.distribution(counts, classifier.kind),
            })),
          ),
      )

      return Message.CompletedLoadResults({ range, results })
    }).pipe(
      recoverWith(reason => Message.FailedLoadResults({ range, reason })),
    ),
})

// INIT

type UpdateReturn = Update.Return<Model, Message, DatabaseService>

type UpdateStep = Update.Step<Model, Message, DatabaseService>

const enabledIn = (model: Model): ReadonlyArray<Classifier> =>
  enabledOf(model.classifiers)

const loadRun: UpdateStep = model => ({ model, commands: [LoadRun()] })

/** Counts the unanswered messages of the range, or nothing when no classifier is on. */
const countAgain: UpdateStep = model =>
  Array.match(enabledIn(model), {
    onEmpty: () => ({
      model: modifyFields(model, { count: () => Count.Idle() }),
    }),
    onNonEmpty: classifiers => ({
      model: modifyFields(model, { count: () => Count.Counting() }),
      commands: [CountEligible({ classifiers, range: model.range })],
    }),
  })

/** Reads the answers of the range, or nothing when no classifier is on. */
const readResults: UpdateStep = model =>
  Array.match(enabledIn(model), {
    onEmpty: () => ({
      model: modifyFields(model, { results: () => Results.Idle() }),
    }),
    onNonEmpty: classifiers => ({
      model: modifyFields(model, { results: () => Results.Loading() }),
      commands: [LoadResults({ classifiers, range: model.range })],
    }),
  })

/** Reads the answers of the range again without letting go of what they show, so they fill up in place. */
const refreshResults: UpdateStep = model =>
  Array.match(enabledIn(model), {
    onEmpty: () => ({ model }),
    onNonEmpty: classifiers => ({
      model: modifyFields(model, { isRefreshingResults: () => true }),
      commands: [LoadResults({ classifiers, range: model.range })],
    }),
  })

const readAgain: UpdateStep = model =>
  Update.combine(model, [countAgain, readResults])

/** The run ended: what the bars show stays until the last answers are in. */
const readAfterRun: UpdateStep = model =>
  Update.combine(model, [countAgain, refreshResults])

export const init = (classifiers: ReadonlyArray<Classifier>): UpdateReturn =>
  Update.combine(
    {
      classifiers,
      range: ClassificationRun.DEFAULT_RANGE,
      count: Count.Idle(),
      results: Results.Idle(),
      maybeRun: Option.none(),
      remaining: 0,
      isStarting: false,
      isStopping: false,
      isRefreshingResults: false,
      maybeNotice: Option.none(),
    },
    [loadRun, countAgain, readResults],
  )

/**
 * The list read the classifiers again. The page lists only the ones still
 * enabled, so a classifier switched off drops out of the results at once.
 * A classifier switched on, or saved at a new version, has no results read
 * for it yet: it reads as having no answers until the next entry reads them.
 * The list only changes from other pages, which this one is not shown on.
 */
export const receiveClassifiers = (
  model: Model,
  classifiers: ReadonlyArray<Classifier>,
): Model => modifyFields(model, { classifiers: () => classifiers })

// UPDATE

/** A read that fails while answers are showing leaves them: the next one will bring them up to date. */
const isLoadedResults = (results: Results): boolean =>
  Results.matchOrElse<boolean>(results, { Loaded: () => true }, () => false)

const isRangeCurrent = (
  model: Model,
  range: ClassificationRun.Range,
): boolean =>
  ClassificationRun.rangeKey(range) === ClassificationRun.rangeKey(model.range)

const maybeRunningRun = (model: Model): Option.Option<ClassificationRun.Run> =>
  Option.filter(model.maybeRun, ClassificationRun.isRunning)

const isRunning = (model: Model): boolean =>
  Option.isSome(maybeRunningRun(model))

const canStart = (model: Model): boolean =>
  !model.isStarting &&
  !isRunning(model) &&
  Count.matchOrElse<boolean>(
    model.count,
    { Counted: ({ count }) => count > 0 },
    () => false,
  )

const setRun =
  (run: ClassificationRun.Run): UpdateStep =>
  model => ({
    model: modifyFields(model, { maybeRun: () => Option.some(run) }),
  })

const failWith = (model: Model, reason: string): Model =>
  modifyFields(model, { maybeNotice: () => Option.some(reason) })

const selectRange = (model: Model, range: ClassificationRun.Range) =>
  Update.combine(model, [
    stepModel => ({
      model: modifyFields(stepModel, { range: () => range }),
    }),
    readAgain,
  ])

/** Answers came in: the bars fill up as they do, one read at a time; a read still out will bring them. */
const fillResults =
  (hasChanged: boolean): UpdateStep =>
  model =>
    hasChanged && !model.isRefreshingResults && isLoadedResults(model.results)
      ? refreshResults(model)
      : { model }

const changeRemaining = (
  model: Model,
  run: ClassificationRun.Run,
  remaining: number,
): UpdateReturn => {
  const next = modifyFields(model, { remaining: () => remaining })
  const filled = fillResults(remaining !== model.remaining)(next)

  return remaining === 0 && !model.isStopping
    ? {
        model: filled.model,
        commands: [...(filled.commands ?? []), FinishRun({ run })],
      }
    : filled
}

const startRun = (model: Model): UpdateReturn =>
  Array.match(enabledIn(model), {
    onEmpty: () => ({ model }),
    onNonEmpty: classifiers => ({
      model: modifyFields(model, { isStarting: () => true }),
      commands: [StartRun({ classifiers, range: model.range })],
    }),
  })

export const update = (model: Model, message: Message): UpdateReturn =>
  Message.match<UpdateReturn>(message, {
    SelectedRange: ({ key }) =>
      Option.match(ClassificationRun.findRange(key), {
        onNone: () => ({ model }),
        onSome: range => selectRange(model, range),
      }),

    ClickedRun: () => (canStart(model) ? startRun(model) : { model }),

    ClickedStop: () =>
      model.isStopping
        ? { model }
        : Option.match(maybeRunningRun(model), {
            onNone: () => ({ model }),
            onSome: run => ({
              model: modifyFields(model, { isStopping: () => true }),
              commands: [StopRun({ run })],
            }),
          }),

    ClickedDismissNotice: () => ({
      model: modifyFields(model, { maybeNotice: () => Option.none() }),
    }),

    CompletedLoadRun: ({ maybeRun }) =>
      Option.match(maybeRun, {
        onNone: () => ({
          model: modifyFields(model, { maybeRun: () => Option.none() }),
        }),
        onSome: run => ({
          model: modifyFields(model, {
            maybeRun: () => maybeRun,
            remaining: () => (ClassificationRun.isRunning(run) ? run.total : 0),
          }),
        }),
      }),

    FailedLoadRun: ({ reason }) => ({ model: failWith(model, reason) }),

    CompletedCountEligible: ({ range, count }) => ({
      model: isRangeCurrent(model, range)
        ? modifyFields(model, { count: () => Count.Counted({ count }) })
        : model,
    }),

    FailedCountEligible: ({ range, reason }) => ({
      model: isRangeCurrent(model, range)
        ? modifyFields(model, { count: () => Count.Failed({ reason }) })
        : model,
    }),

    CompletedStartRun: ({ run }) => ({
      model: modifyFields(model, {
        maybeRun: () => Option.some(run),
        remaining: () => run.total,
        isStarting: () => false,
      }),
    }),

    FailedStartRun: ({ reason }) => ({
      model: failWith(modifyFields(model, { isStarting: () => false }), reason),
    }),

    CompletedStopRun: ({ run }) =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, { isStopping: () => false }),
        }),
        setRun(run),
        readAfterRun,
      ]),

    FailedStopRun: ({ reason }) => ({
      model: failWith(modifyFields(model, { isStopping: () => false }), reason),
    }),

    ChangedRemaining: ({ runId, remaining }) =>
      Option.match(maybeRunningRun(model), {
        onNone: () => ({ model }),
        onSome: run =>
          run.id === runId ? changeRemaining(model, run, remaining) : { model },
      }),

    CompletedFinishRun: ({ run }) =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, { remaining: () => 0 }),
        }),
        setRun(run),
        readAfterRun,
      ]),

    FailedFinishRun: ({ reason }) => ({ model: failWith(model, reason) }),

    CompletedLoadResults: ({ range, results }) => ({
      model: isRangeCurrent(model, range)
        ? modifyFields(model, {
            results: () => Results.Loaded({ results }),
            isRefreshingResults: () => false,
          })
        : modifyFields(model, { isRefreshingResults: () => false }),
    }),

    FailedLoadResults: ({ range, reason }) => ({
      model: modifyFields(model, {
        isRefreshingResults: () => false,
        results: results =>
          isRangeCurrent(model, range) && !isLoadedResults(results)
            ? Results.Failed({ reason })
            : results,
      }),
    }),
  })

// SUBSCRIPTION

const POLL_INTERVAL = '1 second'

const remainingOf = (
  runId: ClassificationRun.RunId,
): Stream.Stream<Message, never, DatabaseService> =>
  Stream.tick(POLL_INTERVAL).pipe(
    Stream.mapEffect(() =>
      Database.get.pipe(
        Effect.flatMap(({ classification }) =>
          classification.remainingOf(runId),
        ),
        Effect.map(remaining =>
          Option.some(Message.ChangedRemaining({ runId, remaining })),
        ),
        Effect.catch(() => Effect.succeed(Option.none<Message>())),
      ),
    ),
    Stream.filter(Option.isSome),
    Stream.map(maybeMessage => maybeMessage.value),
  )

/** While a run is running, how many of its jobs are left, every second. The run's id is the dependency: a new run restarts the poll and a finished one ends it. */
export const subscriptions = Subscription.make<
  Model,
  Message,
  DatabaseService
>()(entry => ({
  runProgress: entry(
    { maybeRunId: Schema.Option(Schema.String) },
    {
      modelToDependencies: model => ({
        maybeRunId: Option.map(maybeRunningRun(model), run => run.id),
      }),
      dependenciesToStream: ({ maybeRunId }) =>
        Option.match(maybeRunId, {
          onNone: () => Stream.empty,
          onSome: remainingOf,
        }),
    },
  ),
}))

// VIEW

export type ViewInputs = Readonly<{
  engine: EngineState
  classification: ClassificationState
  /** The chat list, filtered to one answer of one classifier. */
  toChatHref: (classifierId: ClassifierId, target: Target) => string
}>

const NOTE_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const FAILURE_CLASS_NAME = 'text-xs/relaxed text-destructive'

const ROW_LINK_CLASS_NAME =
  'block rounded-md px-2 py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30'

const PERCENT = 100

const RANGE_ID = 'classifier-history-range'

const RUN_PROGRESS_ID = 'classifier-history-progress'

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? '' : 's'}`

const isEngineReady = (engine: EngineState): boolean =>
  EngineState.matchOrElse<boolean>(engine, { Ready: () => true }, () => false)

const note = (text: string, h: HtmlBuilder<Message>): Html =>
  h.p([h.Class(NOTE_CLASS_NAME)], [text])

const rangeSelect = (model: Model, h: HtmlBuilder<Message>): Html =>
  Select.view(
    {
      id: RANGE_ID,
      value: ClassificationRun.rangeKey(model.range),
      onChange: key => Message.SelectedRange({ key }),
      label: ['Messages from'],
      className: 'w-48',
      children: Array.map(ClassificationRun.RANGES, range =>
        Select.option(
          {
            value: ClassificationRun.rangeKey(range),
            children: [ClassificationRun.rangeLabel(range)],
          },
          h,
        ),
      ),
    },
    h,
  )

const answerButton = (
  model: Model,
  count: number,
  engine: EngineState,
  h: HtmlBuilder<Message>,
): Html => {
  const isDisabled = model.isStarting || !isEngineReady(engine)

  return Button.view(
    {
      variant: 'default',
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedRun() }),
      children: [
        model.isStarting
          ? Spinner.view({ size: 'sm', label: 'Getting started' }, h)
          : Icon.play(''),
        `Answer ${plural(count, 'message')}`,
      ],
    },
    h,
  )
}

const durationNote = (count: number, h: HtmlBuilder<Message>): Html =>
  note(
    `${String.capitalize(ClassificationRun.describeDuration(ClassificationRun.estimateSeconds(count)))}. You can leave this page; it keeps going.`,
    h,
  )

const engineNote = (engine: EngineState, h: HtmlBuilder<Message>): Html =>
  EngineState.match<Html>(engine, {
    Starting: () => note('The engine is starting.', h),
    Ready: () => h.empty,
    Failed: () => note('The engine is not running.', h),
  })

const offerNote = (
  count: number,
  engine: EngineState,
  h: HtmlBuilder<Message>,
): Html =>
  isEngineReady(engine) ? durationNote(count, h) : engineNote(engine, h)

/** Whether the results read and found no answer at all: with nothing left to answer either, the range holds no message. */
const hasNoAnswers = (model: Model): boolean =>
  Results.matchOrElse<boolean>(
    model.results,
    {
      Loaded: ({ results }) =>
        Array.every(
          results,
          ({ buckets }) => ClassificationRun.totalOf(buckets) === 0,
        ),
    },
    () => false,
  )

const offer = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  isRunning(model)
    ? h.empty
    : Count.match<Html>(model.count, {
        Idle: () => h.empty,
        Counting: () =>
          h.p(
            [h.Class(`${NOTE_CLASS_NAME} flex items-center gap-2 pb-1.5`)],
            [
              Spinner.view({ size: 'sm', label: 'Counting messages' }, h),
              'Counting…',
            ],
          ),
        Counted: ({ count }) =>
          count === 0
            ? h.p(
                [h.Class(`${NOTE_CLASS_NAME} pb-1.5`)],
                [
                  hasNoAnswers(model)
                    ? 'There are no messages in this range yet.'
                    : 'Every message in this range has an answer.',
                ],
              )
            : h.div(
                [h.Class('flex flex-wrap items-center gap-x-3 gap-y-1')],
                [
                  answerButton(model, count, inputs.engine, h),
                  offerNote(count, inputs.engine, h),
                ],
              ),
        Failed: ({ reason }) =>
          h.p([h.Class(`${FAILURE_CLASS_NAME} pb-1.5`)], [reason]),
      })

const stopButton = (model: Model, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'sm',
      isDisabled: model.isStopping,
      ...(model.isStopping ? {} : { onClick: Message.ClickedStop() }),
      children: [
        model.isStopping
          ? Spinner.view({ size: 'sm', label: 'Stopping' }, h)
          : Icon.circleX(''),
        'Stop',
      ],
    },
    h,
  )

const runningSection = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(maybeRunningRun(model), {
    onNone: () => h.empty,
    onSome: run => {
      const done = ClassificationRun.doneOf(run, model.remaining)

      return h.div(
        [h.Class('flex items-end gap-3')],
        [
          Progress.view(
            {
              id: RUN_PROGRESS_ID,
              value: done,
              max: run.total,
              label: ['Answering'],
              valueLabel: [`${done} of ${run.total}`],
              className: 'flex-1',
            },
            h,
          ),
          stopButton(model, h),
        ],
      )
    },
  })

const dismissButton = (h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'ghost',
      size: 'icon-sm',
      onClick: Message.ClickedDismissNotice(),
      attributes: [h.AriaLabel('Dismiss')],
      children: [Icon.x('')],
    },
    h,
  )

const notice = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(model.maybeNotice, {
    onNone: () => h.empty,
    onSome: reason =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['Something went wrong'],
          description: [reason],
          action: dismissButton(h),
        },
        h,
      ),
  })

const targetOf = (classifier: Classifier, label: string): Target =>
  Kind.matchOrElse<Target>(
    classifier.kind,
    {
      Score: ({ levels }) =>
        pipe(
          Array.findFirstIndex(levels, level => level.label === label),
          Option.match({
            onNone: () => Target.Label({ label }),
            onSome: index =>
              index === levels.length - 1
                ? Target.Label({ label })
                : Target.AtLeast({ level: label }),
          }),
        ),
    },
    () => Target.Label({ label }),
  )

const bucketRow = (
  classifier: Classifier,
  bucket: ClassificationRun.Bucket,
  index: number,
  total: number,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const percent = Math.round((bucket.count / total) * PERCENT)

  return h.keyed('li')(
    bucket.label,
    Tint.attributes(ClassifierColor.answerHue(classifier, bucket.label), h),
    [
      h.a(
        [
          h.Href(
            inputs.toChatHref(
              classifier.id,
              targetOf(classifier, bucket.label),
            ),
          ),
          h.Class(ROW_LINK_CLASS_NAME),
        ],
        [
          Progress.view(
            {
              id: `classifier-history-bar-${classifier.id}-${index}`,
              value: bucket.count,
              max: total,
              label: [bucket.label],
              valueLabel: [`${bucket.count} · ${percent}%`],
              indicatorClassName: 'bg-tint',
            },
            h,
          ),
        ],
      ),
    ],
  )
}

const answersOf = (
  classifier: Classifier,
  buckets: ReadonlyArray<ClassificationRun.Bucket>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const total = ClassificationRun.totalOf(buckets)

  return total === 0
    ? note('No answers in this range yet.', h)
    : h.ul(
        [h.Class('flex flex-col gap-1')],
        Array.map(buckets, (bucket, index) =>
          bucketRow(classifier, bucket, index, total, inputs, h),
        ),
      )
}

const classifierCard = (
  classifier: Classifier,
  buckets: ReadonlyArray<ClassificationRun.Bucket>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('div')(
    classifier.id,
    [],
    [
      Card.view(
        {
          children: [
            Card.header(
              {
                children: [
                  Card.title(
                    {
                      className: 'flex items-center gap-2',
                      children: [
                        Tint.dot(classifier.hue, h),
                        h.span([], [classifier.name]),
                      ],
                    },
                    h,
                  ),
                  Card.description({ children: [classifier.question] }, h),
                  Card.action(
                    {
                      children: [
                        h.span(
                          [h.Class(`${NOTE_CLASS_NAME} tabular-nums`)],
                          [
                            plural(
                              ClassificationRun.totalOf(buckets),
                              'answer',
                            ),
                          ],
                        ),
                      ],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            Card.content(
              { children: [answersOf(classifier, buckets, inputs, h)] },
              h,
            ),
          ],
        },
        h,
      ),
    ],
  )

const loadingResults = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class('flex flex-col gap-3'),
      h.Role('status'),
      h.AriaLabel('Loading the answers'),
      h.AriaBusy(true),
    ],
    Array.makeBy(3, index =>
      h.keyed('div')(
        `skeleton-${index}`,
        [],
        [Skeleton.view({ className: 'h-6 w-full' }, h)],
      ),
    ),
  )

const resultsView = (
  model: Model,
  enabled: ReadonlyArray<Classifier>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Results.match<Html>(model.results, {
    Idle: () => h.empty,
    Loading: () => loadingResults(h),
    Loaded: ({ results }) =>
      h.div(
        [h.Class('flex flex-col gap-4')],
        Array.map(Array.sort(enabled, byName), classifier =>
          classifierCard(
            classifier,
            ClassificationRun.bucketsOf(results, classifier.id),
            inputs,
            h,
          ),
        ),
      ),
    Failed: ({ reason }) =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The answers could not be read'],
          description: [reason],
        },
        h,
      ),
  })

const lastRunLine = (run: ClassificationRun.Run): string => {
  const [verb, at] = ClassificationRun.Status.match<readonly [string, number]>(
    run.status,
    {
      Running: () => ['started', run.startedAt],
      Done: ({ finishedAt }) => ['finished', finishedAt],
      Stopped: ({ stoppedAt }) => ['stopped', stoppedAt],
    },
  )

  return `Last run: ${ClassificationRun.rangeLabel(run.range).toLowerCase()}, ${plural(run.total, 'message')}, ${verb} ${longDate(at)} ${clock(at)}`
}

const lastRun = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(
    Option.filter(model.maybeRun, run => !ClassificationRun.isRunning(run)),
    {
      onNone: () => h.empty,
      onSome: run => note(lastRunLine(run), h),
    },
  )

const emptyState = (
  config: Readonly<{
    title: string
    description: string
    action: string
    href: string
  }>,
  h: HtmlBuilder<Message>,
): Html =>
  Empty.view(
    {
      className: 'border',
      children: [
        Empty.header(
          {
            children: [
              Empty.media({ variant: 'icon', children: [Icon.clock('')] }, h),
              Empty.title({ children: [config.title] }, h),
              Empty.description({ children: [config.description] }, h),
            ],
          },
          h,
        ),
        Empty.content(
          {
            children: [
              h.a(
                [
                  h.Href(config.href),
                  h.Class(Button.className({ variant: 'default', size: 'sm' })),
                ],
                [config.action],
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const blocked = (model: Model, h: HtmlBuilder<Message>): Html =>
  Array.isReadonlyArrayEmpty(model.classifiers)
    ? emptyState(
        {
          title: 'Define a classifier first',
          description:
            'A classifier is a question Robotina answers about every message. Define one to see how it answers the messages you already have.',
          action: 'Define a classifier',
          href: classifierNewRouter(),
        },
        h,
      )
    : emptyState(
        {
          title: 'Every classifier is off',
          description:
            'Turn one on to see how it answers the messages you already have.',
          action: 'Go to your classifiers',
          href: classifiersRouter(),
        },
        h,
      )

const answering = (
  model: Model,
  enabled: ReadonlyArray<Classifier>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-4')],
    [
      h.div(
        [h.Class('flex flex-wrap items-end gap-x-3 gap-y-2')],
        [rangeSelect(model, h), offer(model, inputs, h)],
      ),
      runningSection(model, h),
      Status.view(inputs.classification, h),
      notice(model, h),
      resultsView(model, enabled, inputs, h),
      lastRun(model, h),
    ],
  )

const body = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(enabledIn(model), {
    onEmpty: () => blocked(model, h),
    onNonEmpty: enabled => answering(model, enabled, inputs, h),
  })

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    h.div(
      [h.Class('flex flex-col gap-4')],
      [
        h.div(
          [h.Class('flex flex-col gap-1')],
          [
            h.h2([h.Class(Typography.large)], ['Test with history']),
            h.p(
              [h.Class(Typography.muted)],
              [
                'See how your classifiers answer the messages you already have.',
              ],
            ),
          ],
        ),
        body(model, inputs, h),
      ],
    ),
)
