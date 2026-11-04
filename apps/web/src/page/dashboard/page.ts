import {
  Array,
  Clock,
  Effect,
  Match,
  Option,
  Schema,
  Stream,
  SubscriptionRef,
} from 'effect'
import {
  Command,
  type ManagedResource,
  Submodel,
  Subscription,
  type Update,
} from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Alert, Icon, Skeleton, Typography } from '@robotina/ui'

import { answersSince } from '../../classification/history'
import type { ClassificationStoreError } from '../../classification/store'
import * as ClassificationRun from '../../domain/classificationRun'
import type { ClassificationState } from '../../domain/classificationState'
import { Classifier, byName, enabledOf } from '../../domain/classifier'
import * as EmptyState from '../../layout/emptyState'
import {
  chatFilteredHref,
  classifierNewRouter,
  classifiersRouter,
} from '../../route'
import {
  Database,
  type DatabaseService,
  DatabaseState,
} from '../../whatsapp/database'
import * as Answers from '../classifiers/answers'
import * as Status from '../classifiers/status'

/**
 * The dashboard, at `/`: how the classifiers answered the messages of a range,
 * one card per enabled classifier in a grid, with a bar per answer that links
 * to the chats that got it. It only reads: answering what has no answer yet is
 * the Test in chats page's.
 *
 * It reads when the page is entered and when the database opens under it, and
 * again as the worker settles verdicts while it is shown, so the bars fill up
 * in place. Only the first read and a change of range show the loading state.
 */

// MODEL

/** The classifiers and how the enabled ones answered the current range, as last read. */
export const Results = defineTaggedUnion({
  Loading: {},
  Loaded: {
    /** Every classifier, on or off. */
    classifiers: Schema.Array(Classifier),
    answers: Schema.Array(ClassificationRun.Answers),
  },
  Failed: { reason: Schema.String },
})
export type Results = typeof Results.Type

/** Whether a read is out, and whether verdicts settled after it left, which it may have missed. */
export const Reading = defineTaggedUnion({
  Idle: {},
  Out: {},
  OutAndBehind: {},
})
export type Reading = typeof Reading.Type

export const Model = Schema.Struct({
  range: ClassificationRun.Range,
  results: Results,
  reading: Reading,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  range: ClassificationRun.DEFAULT_RANGE,
  results: Results.Loading(),
  reading: Reading.Idle(),
})

// MESSAGE

export const Message = defineMessageUnion({
  SelectedRange: { key: Schema.String },
  ReceivedVerdicts: {},
  CompletedLoadAnswers: {
    range: ClassificationRun.Range,
    classifiers: Schema.Array(Classifier),
    answers: Schema.Array(ClassificationRun.Answers),
  },
  FailedLoadAnswers: {
    range: ClassificationRun.Range,
    reason: Schema.String,
  },
})
export type Message = typeof Message.Type

// COMMAND

const DATABASE_NOT_OPEN = 'The database is not open yet.'

const MILLIS_PER_SECOND = 1000

const describeFailure = (
  failure: ManagedResource.ResourceNotAvailable | ClassificationStoreError,
): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', () => DATABASE_NOT_OPEN),
    Match.tag('ClassificationStoreError', ({ reason }) => reason),
    Match.exhaustive,
  )

/** Reads the classifiers and how the enabled ones answered the messages of the range at their current version. */
export const LoadAnswers = Command.define('LoadAnswers', {
  args: { range: ClassificationRun.Range },
  messages: [Message.CompletedLoadAnswers, Message.FailedLoadAnswers],
  execute: ({ range }) =>
    Effect.gen(function* () {
      const { classification } = yield* Database.get
      const classifiers = yield* SubscriptionRef.get(classification.classifiers)
      const millis = yield* Clock.currentTimeMillis
      const answers = yield* answersSince(
        classification,
        enabledOf(classifiers),
        ClassificationRun.sinceOf(
          range,
          Math.floor(millis / MILLIS_PER_SECOND),
        ),
      )

      return Message.CompletedLoadAnswers({ range, classifiers, answers })
    }).pipe(
      Effect.catch(failure =>
        Effect.succeed(
          Message.FailedLoadAnswers({
            range,
            reason: describeFailure(failure),
          }),
        ),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(
          Message.FailedLoadAnswers({ range, reason: String(defect) }),
        ),
      ),
    ),
})

// UPDATE

type UpdateReturn = Update.Return<Model, Message, DatabaseService>

type UpdateStep = Update.Step<Model, Message, DatabaseService>

const isRangeCurrent = (
  model: Model,
  range: ClassificationRun.Range,
): boolean =>
  ClassificationRun.rangeKey(range) === ClassificationRun.rangeKey(model.range)

/** What shows stays until the answer arrives; only a failure gives way to the loading state. */
const read: UpdateStep = model => ({
  model: modifyFields(model, {
    reading: () => Reading.Out(),
    results: results =>
      Results.matchOrElse<Results>(
        results,
        { Failed: () => Results.Loading() },
        () => results,
      ),
  }),
  commands: [LoadAnswers({ range: model.range })],
})

/** The parent's way in: the page was entered or the database opened, so the answers are read whatever is out. */
export const refresh: UpdateStep = read

/** Answers came in: one read at a time, and one more after it if it may have missed them. */
const readWhenSettled = (model: Model): UpdateReturn =>
  Reading.match<UpdateReturn>(model.reading, {
    Idle: () => read(model),
    Out: () => ({
      model: modifyFields(model, { reading: () => Reading.OutAndBehind() }),
    }),
    OutAndBehind: () => ({ model }),
  })

const settleRead: UpdateStep = model =>
  Reading.matchOrElse<UpdateReturn>(
    model.reading,
    { OutAndBehind: () => read(model) },
    () => ({
      model: modifyFields(model, { reading: () => Reading.Idle() }),
    }),
  )

/** A read that fails while answers are showing leaves them: the next one will bring them up to date. */
const keepOrFail = (results: Results, reason: string): Results =>
  Results.matchOrElse<Results>(results, { Loaded: () => results }, () =>
    Results.Failed({ reason }),
  )

export const update = (model: Model, message: Message): UpdateReturn =>
  Message.match<UpdateReturn>(message, {
    SelectedRange: ({ key }) =>
      Option.match(ClassificationRun.findRange(key), {
        onNone: () => ({ model }),
        onSome: range =>
          read(
            modifyFields(model, {
              range: () => range,
              results: () => Results.Loading(),
            }),
          ),
      }),

    ReceivedVerdicts: () => readWhenSettled(model),

    CompletedLoadAnswers: ({ range, classifiers, answers }) =>
      isRangeCurrent(model, range)
        ? settleRead(
            modifyFields(model, {
              results: () => Results.Loaded({ classifiers, answers }),
            }),
          )
        : { model },

    FailedLoadAnswers: ({ range, reason }) =>
      isRangeCurrent(model, range)
        ? settleRead(
            modifyFields(model, {
              results: results => keepOrFail(results, reason),
            }),
          )
        : { model },
  })

// SUBSCRIPTION

/** Every batch of verdicts the worker settles. */
const verdictBatches: Stream.Stream<Message, never, DatabaseService> =
  Stream.unwrap(
    Database.get.pipe(
      Effect.map(({ classification }) =>
        classification.verdicts.pipe(
          Stream.map(() => Message.ReceivedVerdicts()),
        ),
      ),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(Stream.empty),
      ),
    ),
  )

/** The parent runs `newAnswers` only while the page is shown and the database is ready. */
export const subscriptions = Subscription.make<
  Model,
  Message,
  DatabaseService
>()(entry => ({
  newAnswers: entry(
    {},
    {
      modelToDependencies: () => ({}),
      dependenciesToStream: () => verdictBatches,
    },
  ),
}))

// VIEW

export type ViewInputs = Readonly<{
  database: DatabaseState
  classification: ClassificationState
}>

const RANGE_ID = 'dashboard-range'

const GRID_CLASS_NAME =
  'grid grid-cols-[minmax(0,1fr)] gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3 @7xl:grid-cols-4'

const SKELETON_CARDS = 3

const failure = (
  title: string,
  reason: string,
  h: HtmlBuilder<Message>,
): Html =>
  Alert.view(
    {
      variant: 'destructive',
      icon: Icon.triangleAlert(''),
      title: [title],
      description: [reason],
    },
    h,
  )

const loadingGrid = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class(GRID_CLASS_NAME),
      h.Role('status'),
      h.AriaLabel('Loading the answers'),
      h.AriaBusy(true),
    ],
    Array.makeBy(SKELETON_CARDS, index =>
      h.keyed('div')(
        `skeleton-${index}`,
        [],
        [Skeleton.view({ className: 'h-44 w-full rounded-lg' }, h)],
      ),
    ),
  )

const noClassifierOn = (
  classifiers: ReadonlyArray<Classifier>,
  h: HtmlBuilder<Message>,
): Html =>
  Array.isReadonlyArrayEmpty(classifiers)
    ? EmptyState.view(
        {
          className: 'border',
          icon: Icon.tags(''),
          title: 'No classifiers yet',
          actions: [
            EmptyState.link(
              {
                href: classifierNewRouter(),
                icon: Icon.plus(''),
                label: 'Define your first classifier',
              },
              h,
            ),
          ],
        },
        h,
      )
    : EmptyState.view(
        {
          className: 'border',
          icon: Icon.tags(''),
          title: 'Every classifier is off',
          actions: [
            EmptyState.link(
              { href: classifiersRouter(), label: 'Go to your classifiers' },
              h,
            ),
          ],
        },
        h,
      )

const grid = (
  enabled: ReadonlyArray<Classifier>,
  answers: ReadonlyArray<ClassificationRun.Answers>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class(GRID_CLASS_NAME)],
    Array.map(Array.sort(enabled, byName), classifier =>
      Answers.card(
        {
          classifier,
          buckets: ClassificationRun.bucketsOf(answers, classifier.id),
          toChatHref: chatFilteredHref,
        },
        h,
      ),
    ),
  )

const content = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  DatabaseState.matchOrElse<Html>(
    inputs.database,
    {
      Failed: ({ reason }) =>
        failure('The database could not be opened', reason, h),
    },
    () =>
      Results.match<Html>(model.results, {
        Loading: () => loadingGrid(h),
        Loaded: ({ classifiers, answers }) =>
          Array.match(enabledOf(classifiers), {
            onEmpty: () => noClassifierOn(classifiers, h),
            onNonEmpty: enabled => grid(enabled, answers, h),
          }),
        Failed: ({ reason }) =>
          failure('The answers could not be read', reason, h),
      }),
  )

/** Whether there are answers to pick a range for: not with the database down or no classifier on. */
const hasAnswersToShow = (model: Model, inputs: ViewInputs): boolean =>
  inputs.database._tag !== 'Failed' &&
  Results.matchOrElse<boolean>(
    model.results,
    {
      Loaded: ({ classifiers }) =>
        Array.isReadonlyArrayNonEmpty(enabledOf(classifiers)),
    },
    () => true,
  )

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) => {
    const showsControls = hasAnswersToShow(model, inputs)

    return h.div(
      [h.Class('@container flex flex-col gap-4 p-4 md:p-6')],
      [
        h.div(
          [h.Class('flex flex-wrap items-end justify-between gap-x-3 gap-y-2')],
          [
            h.h1([h.Class(Typography.h4)], ['Dashboard']),
            showsControls
              ? Answers.rangeSelect(
                  {
                    id: RANGE_ID,
                    range: model.range,
                    onChange: key => Message.SelectedRange({ key }),
                  },
                  h,
                )
              : h.empty,
          ],
        ),
        showsControls ? Status.view(inputs.classification, h) : h.empty,
        content(model, inputs, h),
      ],
    )
  },
)
