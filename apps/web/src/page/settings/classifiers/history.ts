import {
  Array,
  Clock,
  Effect,
  HashSet,
  Match,
  Option,
  Schema,
  Stream,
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
  Icon,
  Progress,
  Select,
  Skeleton,
  Spinner,
  Typography,
} from '@robotina/ui'
import type { MessageStoreError } from '@robotina/whatsapp'

import { EngineState } from '../../../ai/engine'
import { jobsSince } from '../../../classification/history'
import {
  ClassificationStoreError,
  type Job,
  jobKeyOf,
} from '../../../classification/store'
import { MODEL_NOT_DOWNLOADED } from '../../../classification/worker'
import * as ClassificationRun from '../../../domain/classificationRun'
import { ClassificationState } from '../../../domain/classificationState'
import { Classifier, Kind } from '../../../domain/classifier'
import { Target } from '../../../domain/classifierFilter'
import { clock, longDate } from '../../../domain/messageTime'
import { settingsModelsRouter } from '../../../route'
import { Database, type DatabaseService } from '../../../whatsapp/database'

/**
 * The History tab of a classifier: the person picks a range, sees how many
 * stored messages would be scored and a rough time, starts a run (which
 * queues those messages for the worker), watches its progress and, once it
 * is over, reads how the classifier's answers are spread over the range,
 * each answer linking to the chat list filtered to it.
 *
 * Progress is the number of the run's jobs still queued, polled every
 * second while the run is running. When none are left the tab marks the run
 * done and reads the distribution.
 */

// MODEL

/** The messages a run over the current range would score, as last counted. */
export const Count = defineTaggedUnion({
  Idle: {},
  Counting: {},
  Counted: { count: Schema.Int },
  Failed: { reason: Schema.String },
})
export type Count = typeof Count.Type

/** How the classifier's answers are spread over the latest run's range. */
export const Distribution = defineTaggedUnion({
  Idle: {},
  Loading: {},
  Loaded: { buckets: Schema.Array(ClassificationRun.Bucket) },
  Failed: { reason: Schema.String },
})
export type Distribution = typeof Distribution.Type

export const Model = Schema.Struct({
  classifier: Classifier,
  range: ClassificationRun.Range,
  count: Count,
  maybeRun: Schema.Option(ClassificationRun.Run),
  /** The run's jobs still queued, as last polled. */
  remaining: Schema.Int,
  isStarting: Schema.Boolean,
  isStopping: Schema.Boolean,
  distribution: Distribution,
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
  CompletedLoadDistribution: {
    buckets: Schema.Array(ClassificationRun.Bucket),
  },
  FailedLoadDistribution: { reason: Schema.String },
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

type Eligible = Readonly<{ jobs: ReadonlyArray<Job>; now: number }>

/** The stored messages of the range that have no verdict from this version of the classifier yet, as jobs. */
const eligibleIn = (
  classifier: Classifier,
  range: ClassificationRun.Range,
): Effect.Effect<Eligible, CommandFailure, DatabaseService> =>
  Effect.gen(function* () {
    const { messages, chats, classification } = yield* Database.get
    const now = yield* nowSeconds
    const since = ClassificationRun.sinceOf(range, now)
    const directory = yield* SubscriptionRef.get(chats.directory)
    const found = yield* jobsSince(messages, directory, since)
    const scored = HashSet.fromIterable(
      yield* classification.scoredKeys(
        classifier.id,
        classifier.version,
        since,
      ),
    )

    return {
      now,
      jobs: Array.filter(found, job => !HashSet.has(scored, jobKeyOf(job))),
    }
  })

/** Reads the classifier's latest run. */
export const LoadRun = Command.define('LoadRun', {
  args: { classifierId: Schema.String },
  messages: [Message.CompletedLoadRun, Message.FailedLoadRun],
  execute: ({ classifierId }) =>
    Database.get.pipe(
      Effect.flatMap(({ classification }) =>
        classification.latestRunOf(classifierId),
      ),
      Effect.map(maybeRun => Message.CompletedLoadRun({ maybeRun })),
      recoverWith(reason => Message.FailedLoadRun({ reason })),
    ),
})

/** Counts the messages a run over the range would score. */
export const CountEligible = Command.define('CountEligible', {
  args: { classifier: Classifier, range: ClassificationRun.Range },
  messages: [Message.CompletedCountEligible, Message.FailedCountEligible],
  execute: ({ classifier, range }) =>
    eligibleIn(classifier, range).pipe(
      Effect.map(({ jobs }) =>
        Message.CompletedCountEligible({ range, count: jobs.length }),
      ),
      recoverWith(reason => Message.FailedCountEligible({ range, reason })),
    ),
})

/** Records a run over the range and queues its messages for the worker. */
export const StartRun = Command.define('StartRun', {
  args: { classifier: Classifier, range: ClassificationRun.Range },
  messages: [Message.CompletedStartRun, Message.FailedStartRun],
  execute: ({ classifier, range }) =>
    Effect.gen(function* () {
      const { classification } = yield* Database.get
      const { jobs, now } = yield* eligibleIn(classifier, range)
      const run = ClassificationRun.start({
        id: crypto.randomUUID(),
        classifierId: classifier.id,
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

/** Reads how the classifier's answers at its version are spread since a time. */
export const LoadDistribution = Command.define('LoadDistribution', {
  args: { classifier: Classifier, since: Schema.Int },
  messages: [Message.CompletedLoadDistribution, Message.FailedLoadDistribution],
  execute: ({ classifier, since }) =>
    Database.get.pipe(
      Effect.flatMap(({ classification }) =>
        classification.labelCounts(classifier.id, classifier.version, since),
      ),
      Effect.map(counts =>
        Message.CompletedLoadDistribution({
          buckets: ClassificationRun.distribution(counts, classifier.kind),
        }),
      ),
      recoverWith(reason => Message.FailedLoadDistribution({ reason })),
    ),
})

// INIT

type UpdateReturn = Update.Return<Model, Message, DatabaseService>

type UpdateStep = Update.Step<Model, Message, DatabaseService>

export const init = (classifier: Classifier): UpdateReturn => ({
  model: {
    classifier,
    range: ClassificationRun.DEFAULT_RANGE,
    count: Count.Counting(),
    maybeRun: Option.none(),
    remaining: 0,
    isStarting: false,
    isStopping: false,
    distribution: Distribution.Idle(),
    maybeNotice: Option.none(),
  },
  commands: [
    LoadRun({ classifierId: classifier.id }),
    CountEligible({
      classifier,
      range: ClassificationRun.DEFAULT_RANGE,
    }),
  ],
})

/** The list read the classifier again (a save bumped its version, or it was switched on or off). */
export const receiveClassifier = (
  model: Model,
  classifier: Classifier,
): Model => modifyFields(model, { classifier: () => classifier })

// UPDATE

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

const countAgain: UpdateStep = model => ({
  model: modifyFields(model, { count: () => Count.Counting() }),
  commands: [
    CountEligible({ classifier: model.classifier, range: model.range }),
  ],
})

const readDistribution =
  (run: ClassificationRun.Run): UpdateStep =>
  model => ({
    model: modifyFields(model, { distribution: () => Distribution.Loading() }),
    commands: [
      LoadDistribution({ classifier: model.classifier, since: run.since }),
    ],
  })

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
    countAgain,
  ])

const changeRemaining = (
  model: Model,
  run: ClassificationRun.Run,
  remaining: number,
): UpdateReturn => {
  const next = modifyFields(model, { remaining: () => remaining })

  return remaining === 0 && !model.isStopping
    ? { model: next, commands: [FinishRun({ run })] }
    : { model: next }
}

export const update = (model: Model, message: Message): UpdateReturn =>
  Message.match<UpdateReturn>(message, {
    SelectedRange: ({ key }) =>
      Option.match(ClassificationRun.findRange(key), {
        onNone: () => ({ model }),
        onSome: range => selectRange(model, range),
      }),

    ClickedRun: () =>
      canStart(model)
        ? {
            model: modifyFields(model, { isStarting: () => true }),
            commands: [
              StartRun({ classifier: model.classifier, range: model.range }),
            ],
          }
        : { model },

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
        onSome: run =>
          ClassificationRun.isRunning(run)
            ? {
                model: modifyFields(model, {
                  maybeRun: () => maybeRun,
                  remaining: () => run.total,
                }),
              }
            : Update.combine(model, [setRun(run), readDistribution(run)]),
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
        distribution: () => Distribution.Idle(),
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
        readDistribution(run),
        countAgain,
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
        readDistribution(run),
        countAgain,
      ]),

    FailedFinishRun: ({ reason }) => ({ model: failWith(model, reason) }),

    CompletedLoadDistribution: ({ buckets }) => ({
      model: modifyFields(model, {
        distribution: () => Distribution.Loaded({ buckets }),
      }),
    }),

    FailedLoadDistribution: ({ reason }) => ({
      model: modifyFields(model, {
        distribution: () => Distribution.Failed({ reason }),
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
  /** The chat list, filtered to one answer of this classifier. */
  toChatHref: (target: Target) => string
}>

const NOTE_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const FAILURE_CLASS_NAME = 'text-xs/relaxed text-destructive'

const STATUS_LINE_CLASS_NAME =
  'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/relaxed text-muted-foreground'

const FAILED_STATUS_LINE_CLASS_NAME =
  'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/relaxed text-destructive'

const TEXT_LINK_CLASS_NAME =
  'font-medium text-primary underline-offset-4 hover:underline'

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

const countedLine = (count: number): string =>
  count === 0
    ? 'Nothing to score in this range'
    : `${plural(count, 'message')} to score · ${ClassificationRun.describeDuration(ClassificationRun.estimateSeconds(count))}`

const countLine = (model: Model, h: HtmlBuilder<Message>): Html =>
  isRunning(model)
    ? h.empty
    : Count.match<Html>(model.count, {
        Idle: () => h.empty,
        Counting: () =>
          h.p(
            [h.Class(`${NOTE_CLASS_NAME} flex items-center gap-2`)],
            [
              Spinner.view({ size: 'sm', label: 'Counting messages' }, h),
              'Counting…',
            ],
          ),
        Counted: ({ count }) => note(countedLine(count), h),
        Failed: ({ reason }) => h.p([h.Class(FAILURE_CLASS_NAME)], [reason]),
      })

const rangeSelect = (model: Model, h: HtmlBuilder<Message>): Html =>
  Select.view(
    {
      id: RANGE_ID,
      value: ClassificationRun.rangeKey(model.range),
      onChange: key => Message.SelectedRange({ key }),
      label: ['Range'],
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

const runButton = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const isDisabled =
    !canStart(model) ||
    !isEngineReady(inputs.engine) ||
    !model.classifier.isEnabled

  return Button.view(
    {
      variant: 'default',
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedRun() }),
      children: [
        model.isStarting
          ? Spinner.view({ size: 'sm', label: 'Starting the run' }, h)
          : Icon.play(''),
        'Run',
      ],
    },
    h,
  )
}

const engineNote = (engine: EngineState, h: HtmlBuilder<Message>): Html =>
  EngineState.match<Html>(engine, {
    Starting: () => note('The engine is starting.', h),
    Ready: () => h.empty,
    Failed: () => note('The engine is not running.', h),
  })

const enableNote = (model: Model, h: HtmlBuilder<Message>): Html =>
  model.classifier.isEnabled
    ? h.empty
    : note('Enable the classifier to score it', h)

const statusLine = (
  classification: ClassificationState,
  h: HtmlBuilder<Message>,
): Html =>
  ClassificationState.match<Html>(classification, {
    Off: ({ reason }) =>
      h.p(
        [h.Class(STATUS_LINE_CLASS_NAME)],
        [
          Icon.scale('size-3.5 shrink-0'),
          reason === MODEL_NOT_DOWNLOADED
            ? h.span([], ['Off · kev 0.6B is not downloaded'])
            : h.span([], [`Off · ${reason}`]),
          reason === MODEL_NOT_DOWNLOADED
            ? h.a(
                [
                  h.Href(settingsModelsRouter({ kind: 'decision' })),
                  h.Class(TEXT_LINK_CLASS_NAME),
                ],
                ['Download kev 0.6B'],
              )
            : h.empty,
        ],
      ),
    Idle: () =>
      h.p(
        [h.Class(STATUS_LINE_CLASS_NAME)],
        [Icon.scale('size-3.5 shrink-0'), h.span([], ['Idle'])],
      ),
    Working: ({ pending }) =>
      h.p(
        [h.Class(STATUS_LINE_CLASS_NAME)],
        [
          Spinner.view({ size: 'sm', label: 'Classifying messages' }, h),
          h.span([], [`Working · ${pending} pending`]),
        ],
      ),
    Failed: ({ reason }) =>
      h.p(
        [h.Class(FAILED_STATUS_LINE_CLASS_NAME)],
        [
          Icon.triangleAlert('size-3.5 shrink-0'),
          h.span([], [`Failed · ${reason}`]),
        ],
      ),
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

const stopButton = (model: Model, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'sm',
      isDisabled: model.isStopping,
      ...(model.isStopping ? {} : { onClick: Message.ClickedStop() }),
      children: [
        model.isStopping
          ? Spinner.view({ size: 'sm', label: 'Stopping the run' }, h)
          : Icon.circleX(''),
        'Stop',
      ],
    },
    h,
  )

const runningSection = (
  model: Model,
  run: ClassificationRun.Run,
  h: HtmlBuilder<Message>,
): Html => {
  const done = ClassificationRun.doneOf(run, model.remaining)

  return h.div(
    [h.Class('flex items-end gap-3')],
    [
      Progress.view(
        {
          id: RUN_PROGRESS_ID,
          value: done,
          max: run.total,
          label: ['Scoring'],
          valueLabel: [`${done} of ${run.total}`],
          className: 'flex-1',
        },
        h,
      ),
      stopButton(model, h),
    ],
  )
}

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
    [],
    [
      h.a(
        [
          h.Href(inputs.toChatHref(targetOf(classifier, bucket.label))),
          h.Class(ROW_LINK_CLASS_NAME),
        ],
        [
          Progress.view(
            {
              id: `classifier-history-bar-${index}`,
              value: bucket.count,
              max: total,
              label: [bucket.label],
              valueLabel: [`${bucket.count} · ${percent}%`],
            },
            h,
          ),
        ],
      ),
    ],
  )
}

const loadedDistribution = (
  classifier: Classifier,
  buckets: ReadonlyArray<ClassificationRun.Bucket>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const total = ClassificationRun.totalOf(buckets)

  return total === 0
    ? note('No verdicts in this range yet.', h)
    : h.ul(
        [h.Class('flex flex-col gap-1')],
        Array.map(buckets, (bucket, index) =>
          bucketRow(classifier, bucket, index, total, inputs, h),
        ),
      )
}

const loadingDistribution = (h: HtmlBuilder<Message>): Html =>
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

const distributionView = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Distribution.match<Html>(model.distribution, {
    Idle: () => h.empty,
    Loading: () => loadingDistribution(h),
    Loaded: ({ buckets }) =>
      loadedDistribution(model.classifier, buckets, inputs, h),
    Failed: ({ reason }) =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The answers could not be counted'],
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

const finishedSection = (
  model: Model,
  run: ClassificationRun.Run,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-3')],
    [note(lastRunLine(run), h), distributionView(model, inputs, h)],
  )

const runSection = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(model.maybeRun, {
    onNone: () => h.empty,
    onSome: run =>
      ClassificationRun.isRunning(run)
        ? runningSection(model, run, h)
        : finishedSection(model, run, inputs, h),
  })

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    h.div(
      [h.Class('flex flex-col gap-4')],
      [
        h.div(
          [h.Class('flex flex-col gap-1')],
          [
            h.h2([h.Class(Typography.large)], ['History']),
            h.p(
              [h.Class(Typography.muted)],
              [
                'Score the messages already stored, then see how the answers are spread.',
              ],
            ),
          ],
        ),
        h.div(
          [h.Class('flex flex-wrap items-end gap-3')],
          [rangeSelect(model, h), runButton(model, inputs, h)],
        ),
        countLine(model, h),
        enableNote(model, h),
        engineNote(inputs.engine, h),
        statusLine(inputs.classification, h),
        notice(model, h),
        runSection(model, inputs, h),
      ],
    ),
)
