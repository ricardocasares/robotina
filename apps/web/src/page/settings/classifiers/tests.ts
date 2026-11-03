import { Array, Clock, Effect, Match, Option, Record, Schema } from 'effect'
import { Command, ManagedResource, Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Alert,
  Button,
  Card,
  Disclosure,
  Empty,
  Icon,
  Select,
  Skeleton,
  Spinner,
  Table,
  Textarea,
  Typography,
} from '@robotina/ui'

import { Engine, type EngineService, EngineState } from '../../../ai/engine'
import type { ClassificationStoreError } from '../../../classification/store'
import {
  DECISION_MODEL_ID,
  type Decide,
  isModelCached,
  withDecide,
} from '../../../classification/worker'
import { Classifier, ClassifierId } from '../../../domain/classifier'
import {
  findTarget,
  targetKey,
  targetLabel,
  targetsOf,
} from '../../../domain/classifierFilter'
import * as ClassifierSample from '../../../domain/classifierSample'
import * as ClassifierTest from '../../../domain/classifierTest'
import { TestCase, TestCaseId } from '../../../domain/classifierTest'
import { clock, dayKey } from '../../../domain/messageTime'
import { labelOf, strengthOf } from '../../../domain/verdict'
import { settingsModelsRouter } from '../../../route'
import { Database, type DatabaseService } from '../../../whatsapp/database'

/**
 * The Tests tab of a classifier: the examples the person keeps with the
 * answer they expect, run all at once against the saved classifier with the
 * decision model, and a form to type a new one. A case remembers the
 * classifier version it ran under, so a saved edit to the question makes the
 * table read as not run until the next Run all.
 */

// MODEL

export const Loaded = defineTaggedUnion({
  Loading: {},
  Loaded: { tests: Schema.Array(TestCase) },
  Failed: { reason: Schema.String },
})
export type Loaded = typeof Loaded.Type

/** The "Add a test" form: `targetKey` is the key of one of the classifier's targets. */
export const Draft = Schema.Struct({
  text: Schema.String,
  context: Schema.String,
  targetKey: Schema.String,
})
export type Draft = typeof Draft.Type

export const AddState = defineTaggedUnion({
  Idle: {},
  Saving: {},
  Failed: { reason: Schema.String },
})
export type AddState = typeof AddState.Type

/** Why Run all could not run. */
export const RunFailure = defineTaggedUnion({
  /** kev is not in the browser; the tab links to the Models page. */
  ModelNotDownloaded: {},
  /** The engine is not running. */
  EngineUnavailable: {},
  Other: { reason: Schema.String },
})
export type RunFailure = typeof RunFailure.Type

export const RunState = defineTaggedUnion({
  Idle: {},
  Running: { total: Schema.Int },
  Failed: { failure: RunFailure },
})
export type RunState = typeof RunState.Type

export const Model = Schema.Struct({
  classifier: Classifier,
  loaded: Loaded,
  draft: Draft,
  isContextOpen: Schema.Boolean,
  add: AddState,
  run: RunState,
  deleting: Schema.Array(TestCaseId),
})
export type Model = typeof Model.Type

// MESSAGE

export const Message = defineMessageUnion({
  CompletedLoadTests: { tests: Schema.Array(TestCase) },
  FailedLoadTests: { reason: Schema.String },
  ClickedRetryLoad: {},
  UpdatedDraftText: { value: Schema.String },
  UpdatedDraftContext: { value: Schema.String },
  ToggledContext: { isOpen: Schema.Boolean },
  SelectedExpected: { key: Schema.String },
  ClickedAdd: {},
  CompletedSaveTest: { test: TestCase },
  FailedSaveTest: { reason: Schema.String },
  ClickedDelete: { id: TestCaseId },
  CompletedDeleteTest: { id: TestCaseId },
  FailedDeleteTest: { id: TestCaseId, reason: Schema.String },
  ClickedRunAll: {},
  CompletedRunTests: { tests: Schema.Array(TestCase) },
  FailedRunTests: { failure: RunFailure },
})
export type Message = typeof Message.Type

// COMMAND

export type Requirements = DatabaseService | EngineService

type StoreFailure =
  | ManagedResource.ResourceNotAvailable
  | ClassificationStoreError

const DATABASE_NOT_OPEN = 'The database is not open yet.'

const TARGET_GONE =
  'That answer is no longer one of the classifier’s options. Pick another and add the test again.'

const MILLIS_PER_SECOND = 1000

const describeStoreFailure = (failure: StoreFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', () => DATABASE_NOT_OPEN),
    Match.tag('ClassificationStoreError', ({ reason }) => reason),
    Match.exhaustive,
  )

const recoverStoreWith =
  <Failed>(onFailure: (reason: string) => Failed) =>
  <Succeeded, R>(
    effect: Effect.Effect<Succeeded, StoreFailure, R>,
  ): Effect.Effect<Succeeded | Failed, never, R> =>
    effect.pipe(
      Effect.catch(failure =>
        Effect.succeed(onFailure(describeStoreFailure(failure))),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(onFailure(globalThis.String(defect))),
      ),
    )

const nowSeconds: Effect.Effect<number> = Clock.currentTimeMillis.pipe(
  Effect.map(millis => Math.floor(millis / MILLIS_PER_SECOND)),
)

const newId: Effect.Effect<TestCaseId> = Effect.sync(() => crypto.randomUUID())

const sentAtOf = (seconds: number): string =>
  `${dayKey(seconds)} ${clock(seconds)}`

/** Reads the classifier's test cases. */
export const LoadTests = Command.define('LoadTests', {
  args: { classifierId: ClassifierId },
  messages: [Message.CompletedLoadTests, Message.FailedLoadTests],
  execute: ({ classifierId }) =>
    Database.get.pipe(
      Effect.flatMap(({ classification }) =>
        classification.testsOf(classifierId),
      ),
      Effect.map(tests => Message.CompletedLoadTests({ tests })),
      recoverStoreWith(reason => Message.FailedLoadTests({ reason })),
    ),
})

/** Keeps the draft as a typed case of the classifier: a fresh id and the clock's time are read here. */
export const SaveTest = Command.define('SaveTest', {
  args: { classifier: Classifier, draft: Draft },
  messages: [Message.CompletedSaveTest, Message.FailedSaveTest],
  execute: ({ classifier, draft }) =>
    Option.match(findTarget(classifier, draft.targetKey), {
      onNone: () =>
        Effect.succeed(Message.FailedSaveTest({ reason: TARGET_GONE })),
      onSome: expected =>
        Effect.gen(function* () {
          const id = yield* newId
          const createdAt = yield* nowSeconds
          const test = ClassifierTest.make({
            id,
            classifierId: classifier.id,
            text: draft.text,
            context: draft.context,
            expected,
            source: 'Typed',
            createdAt,
          })
          const { classification } = yield* Database.get
          yield* classification.saveTests([test])

          return Message.CompletedSaveTest({ test })
        }).pipe(recoverStoreWith(reason => Message.FailedSaveTest({ reason }))),
    }),
})

/** Forgets the case. */
export const DeleteTest = Command.define('DeleteTest', {
  args: { id: TestCaseId },
  messages: [Message.CompletedDeleteTest, Message.FailedDeleteTest],
  execute: ({ id }) =>
    Database.get.pipe(
      Effect.flatMap(({ classification }) => classification.deleteTest(id)),
      Effect.as(Message.CompletedDeleteTest({ id })),
      recoverStoreWith(reason => Message.FailedDeleteTest({ id, reason })),
    ),
})

type RunMessage =
  | typeof Message.CompletedRunTests.Type
  | typeof Message.FailedRunTests.Type

const failedRun = (failure: RunFailure): RunMessage =>
  Message.FailedRunTests({ failure })

const scoreOne = (
  decide: Decide,
  classifier: Classifier,
  test: TestCase,
): Effect.Effect<TestCase> =>
  Effect.gen(function* () {
    const seconds = yield* nowSeconds
    const input = ClassifierSample.toInput(
      ClassifierTest.toSample(test),
      sentAtOf(seconds),
    )
    const answers = yield* decide(input, [classifier])

    return ClassifierTest.judge(
      test,
      classifier,
      Option.flatten(Record.get(answers, classifier.id)),
    )
  }).pipe(
    Effect.catch(error =>
      Effect.succeed(
        ClassifierTest.markErrored(test, classifier, error.message),
      ),
    ),
  )

const runOn = (
  engine: Engine,
  classifier: Classifier,
  tests: ReadonlyArray<TestCase>,
): Effect.Effect<RunMessage, never, DatabaseService> =>
  Effect.gen(function* () {
    const isCached = yield* isModelCached(engine, DECISION_MODEL_ID)
    if (!isCached) {
      return failedRun(RunFailure.ModelNotDownloaded())
    }

    const judged = yield* withDecide(engine, DECISION_MODEL_ID, decide =>
      Effect.forEach(tests, test => scoreOne(decide, classifier, test)),
    ).pipe(
      Effect.catch(error =>
        Effect.fail(RunFailure.Other({ reason: error.message })),
      ),
    )
    const { classification } = yield* Database.get.pipe(
      Effect.catch(failure =>
        Effect.fail(
          RunFailure.Other({ reason: describeStoreFailure(failure) }),
        ),
      ),
    )
    yield* classification
      .saveTests(judged)
      .pipe(
        Effect.catch(failure =>
          Effect.fail(
            RunFailure.Other({ reason: describeStoreFailure(failure) }),
          ),
        ),
      )

    return Message.CompletedRunTests({ tests: judged })
  }).pipe(Effect.catch(failure => Effect.succeed(failedRun(failure))))

/** Scores every case against the saved classifier with one load of the decision model, and stores what each said. */
export const RunTests = Command.define('RunTests', {
  args: { classifier: Classifier, tests: Schema.Array(TestCase) },
  messages: [Message.CompletedRunTests, Message.FailedRunTests],
  execute: ({ classifier, tests }) =>
    Engine.get.pipe(
      Effect.flatMap(engine => runOn(engine, classifier, tests)),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(failedRun(RunFailure.EngineUnavailable())),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(
          failedRun(RunFailure.Other({ reason: globalThis.String(defect) })),
        ),
      ),
    ),
})

// INIT

export type UpdateReturn = Update.Return<Model, Message, Requirements>

const firstTargetKey = (classifier: Classifier): string =>
  Option.match(Array.head(targetsOf(classifier)), {
    onNone: () => '',
    onSome: targetKey,
  })

export const init = (classifier: Classifier): UpdateReturn => ({
  model: {
    classifier,
    loaded: Loaded.Loading(),
    draft: { text: '', context: '', targetKey: firstTargetKey(classifier) },
    isContextOpen: false,
    add: AddState.Idle(),
    run: RunState.Idle(),
    deleting: [],
  },
  commands: [LoadTests({ classifierId: classifier.id })],
})

/** The list read the classifier again, a save having bumped its version: outcomes of earlier versions read as not run by themselves. */
export const receiveClassifier = (
  model: Model,
  classifier: Classifier,
): Model =>
  modifyFields(model, {
    classifier: () => classifier,
    draft: draft =>
      Option.isSome(findTarget(classifier, draft.targetKey))
        ? draft
        : modifyFields(draft, { targetKey: () => firstTargetKey(classifier) }),
  })

// UPDATE

const editDraft = (model: Model, onDraft: (draft: Draft) => Draft): Model =>
  modifyFields(model, { draft: onDraft })

const modifyTests = (
  model: Model,
  onTests: (tests: ReadonlyArray<TestCase>) => ReadonlyArray<TestCase>,
): Model =>
  modifyFields(model, {
    loaded: loaded =>
      Loaded.matchOrElse<Loaded>(
        loaded,
        { Loaded: ({ tests }) => Loaded.Loaded({ tests: onTests(tests) }) },
        () => loaded,
      ),
  })

const loadedTests = (model: Model): Option.Option<ReadonlyArray<TestCase>> =>
  Loaded.matchOrElse<Option.Option<ReadonlyArray<TestCase>>>(
    model.loaded,
    { Loaded: ({ tests }) => Option.some(tests) },
    () => Option.none(),
  )

const isSaving = (model: Model): boolean =>
  AddState.matchOrElse<boolean>(model.add, { Saving: () => true }, () => false)

const isRunning = (model: Model): boolean =>
  RunState.matchOrElse<boolean>(model.run, { Running: () => true }, () => false)

const upsertTest = (
  tests: ReadonlyArray<TestCase>,
  test: TestCase,
): ReadonlyArray<TestCase> =>
  Array.some(tests, ({ id }) => id === test.id)
    ? Array.map(tests, current => (current.id === test.id ? test : current))
    : Array.append(tests, test)

const replaceById = (
  tests: ReadonlyArray<TestCase>,
  replacements: ReadonlyArray<TestCase>,
): ReadonlyArray<TestCase> =>
  Array.map(tests, current =>
    Option.getOrElse(
      Array.findFirst(replacements, ({ id }) => id === current.id),
      () => current,
    ),
  )

const withoutId = (
  ids: ReadonlyArray<TestCaseId>,
  id: TestCaseId,
): ReadonlyArray<TestCaseId> => Array.filter(ids, current => current !== id)

const addTest = (model: Model): UpdateReturn =>
  ClassifierTest.hasText(model.draft.text) && !isSaving(model)
    ? {
        model: modifyFields(model, { add: () => AddState.Saving() }),
        commands: [
          SaveTest({ classifier: model.classifier, draft: model.draft }),
        ],
      }
    : { model }

const runAll = (model: Model): UpdateReturn =>
  Option.match(loadedTests(model), {
    onNone: () => ({ model }),
    onSome: tests =>
      Array.match(tests, {
        onEmpty: () => ({ model }),
        onNonEmpty: () =>
          isRunning(model)
            ? { model }
            : {
                model: modifyFields(model, {
                  run: () => RunState.Running({ total: tests.length }),
                }),
                commands: [RunTests({ classifier: model.classifier, tests })],
              },
      }),
  })

const deleteTest = (model: Model, id: TestCaseId): UpdateReturn =>
  Array.contains(model.deleting, id)
    ? { model }
    : {
        model: modifyFields(model, {
          deleting: deleting => Array.append(deleting, id),
        }),
        commands: [DeleteTest({ id })],
      }

const retryLoad = (model: Model): UpdateReturn =>
  Loaded.matchOrElse<UpdateReturn>(
    model.loaded,
    {
      Failed: () => ({
        model: modifyFields(model, { loaded: () => Loaded.Loading() }),
        commands: [LoadTests({ classifierId: model.classifier.id })],
      }),
    },
    () => ({ model }),
  )

const selectExpected = (model: Model, key: string): Model =>
  Option.isSome(findTarget(model.classifier, key))
    ? editDraft(model, draft => modifyFields(draft, { targetKey: () => key }))
    : model

export const update = (model: Model, message: Message): UpdateReturn =>
  Message.match<UpdateReturn>(message, {
    CompletedLoadTests: ({ tests }) => ({
      model: modifyFields(model, { loaded: () => Loaded.Loaded({ tests }) }),
    }),

    FailedLoadTests: ({ reason }) => ({
      model: modifyFields(model, { loaded: () => Loaded.Failed({ reason }) }),
    }),

    ClickedRetryLoad: () => retryLoad(model),

    UpdatedDraftText: ({ value }) => ({
      model: editDraft(model, draft =>
        modifyFields(draft, { text: () => value }),
      ),
    }),

    UpdatedDraftContext: ({ value }) => ({
      model: editDraft(model, draft =>
        modifyFields(draft, { context: () => value }),
      ),
    }),

    ToggledContext: ({ isOpen }) => ({
      model: modifyFields(model, { isContextOpen: () => isOpen }),
    }),

    SelectedExpected: ({ key }) => ({ model: selectExpected(model, key) }),

    ClickedAdd: () => addTest(model),

    CompletedSaveTest: ({ test }) => ({
      model: modifyFields(
        modifyTests(model, tests => upsertTest(tests, test)),
        {
          add: () => AddState.Idle(),
          draft: draft =>
            modifyFields(draft, { text: () => '', context: () => '' }),
        },
      ),
    }),

    FailedSaveTest: ({ reason }) => ({
      model: modifyFields(model, { add: () => AddState.Failed({ reason }) }),
    }),

    ClickedDelete: ({ id }) => deleteTest(model, id),

    CompletedDeleteTest: ({ id }) => ({
      model: modifyFields(
        modifyTests(model, tests =>
          Array.filter(tests, test => test.id !== id),
        ),
        { deleting: deleting => withoutId(deleting, id) },
      ),
    }),

    FailedDeleteTest: ({ id, reason }) => ({
      model: modifyFields(model, {
        deleting: deleting => withoutId(deleting, id),
        add: add => (isSaving(model) ? add : AddState.Failed({ reason })),
      }),
    }),

    ClickedRunAll: () => runAll(model),

    CompletedRunTests: ({ tests }) => ({
      model: modifyFields(
        modifyTests(model, current => replaceById(current, tests)),
        { run: () => RunState.Idle() },
      ),
    }),

    FailedRunTests: ({ failure }) => ({
      model: modifyFields(model, { run: () => RunState.Failed({ failure }) }),
    }),
  })

// VIEW

export type ViewInputs = Readonly<{ engine: EngineState }>

type Content = ReadonlyArray<Html | string>

const TESTS_CLASS_NAME = 'flex flex-col gap-6'

const HEADER_CLASS_NAME = 'flex flex-wrap items-center justify-between gap-3'

const SECTION_CLASS_NAME = 'flex flex-col gap-3'

const NOTE_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const LINK_CLASS_NAME = 'underline underline-offset-3 hover:text-foreground'

const ACTIONS_CLASS_NAME = 'flex flex-wrap items-center gap-2'

const MESSAGE_CELL_CLASS_NAME = 'max-w-md min-w-48 whitespace-normal'

const RESULT_CLASS_NAME = 'inline-flex items-center gap-1'

const NOT_RUN = '–'

const PERCENT = 100

const percentOf = (probability: number): string =>
  `${Math.round(probability * PERCENT)}%`

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? '' : 's'}`

const note = (children: Content, h: HtmlBuilder<Message>): Html =>
  h.p([h.Class(NOTE_CLASS_NAME)], children)

const isEngineReady = (engine: EngineState): boolean =>
  EngineState.matchOrElse<boolean>(engine, { Ready: () => true }, () => false)

const engineNotice = (engine: EngineState, h: HtmlBuilder<Message>): Html =>
  EngineState.matchOrElse<Html>(
    engine,
    {
      Starting: () => note(['The engine is starting.'], h),
      Failed: () => note(['The engine is not running.'], h),
    },
    () => h.empty,
  )

const modelsLink = (h: HtmlBuilder<Message>): Html =>
  h.a(
    [
      h.Href(settingsModelsRouter({ kind: 'decision' })),
      h.Class(LINK_CLASS_NAME),
    ],
    ['Download kev 0.6B'],
  )

const failedRunAlert = (failure: RunFailure, h: HtmlBuilder<Message>): Html =>
  RunFailure.match<Html>(failure, {
    ModelNotDownloaded: () =>
      Alert.view(
        {
          icon: Icon.triangleAlert(''),
          title: ['kev 0.6B is not downloaded'],
          description: [
            'Run all scores the tests with the decision model in this browser. ',
            modelsLink(h),
            '.',
          ],
        },
        h,
      ),
    EngineUnavailable: () =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The engine is not running'],
        },
        h,
      ),
    Other: ({ reason }) =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The tests could not run'],
          description: [reason],
        },
        h,
      ),
  })

const runAlert = (model: Model, h: HtmlBuilder<Message>): Html =>
  RunState.matchOrElse<Html>(
    model.run,
    { Failed: ({ failure }) => failedRunAlert(failure, h) },
    () => h.empty,
  )

// HEADER

const passRateLine = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(loadedTests(model), {
    onNone: () => h.empty,
    onSome: tests =>
      Option.match(
        ClassifierTest.describePassRate(
          ClassifierTest.passRate(tests, model.classifier),
        ),
        {
          onNone: () => h.empty,
          onSome: description =>
            h.p([h.Class(Typography.muted)], [description]),
        },
      ),
  })

const canRun = (model: Model, inputs: ViewInputs): boolean =>
  Option.match(loadedTests(model), {
    onNone: () => false,
    onSome: Array.isReadonlyArrayNonEmpty,
  }) &&
  !isRunning(model) &&
  !isSaving(model) &&
  Array.isReadonlyArrayEmpty(model.deleting) &&
  isEngineReady(inputs.engine)

const runAllContent = (model: Model, h: HtmlBuilder<Message>): Content =>
  RunState.matchOrElse<Content>(
    model.run,
    {
      Running: ({ total }) => [
        Spinner.view({ size: 'sm', label: 'Running' }, h),
        `Running ${plural(total, 'test')}…`,
      ],
    },
    () => [Icon.play(''), 'Run all'],
  )

const runAllButton = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const isDisabled = !canRun(model, inputs)

  return Button.view(
    {
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedRunAll() }),
      children: runAllContent(model, h),
    },
    h,
  )
}

// THE CASES

const loadingCases = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class('flex flex-col gap-2'),
      h.Role('status'),
      h.AriaLabel('Loading the tests'),
      h.AriaBusy(true),
    ],
    Array.makeBy(3, index =>
      h.keyed('div')(
        `skeleton-${index}`,
        [],
        [Skeleton.view({ className: 'h-9 w-full' }, h)],
      ),
    ),
  )

const loadFailure = (reason: string, h: HtmlBuilder<Message>): Html =>
  Alert.view(
    {
      variant: 'destructive',
      className: 'has-data-[slot=alert-action]:pr-24',
      icon: Icon.triangleAlert(''),
      title: ['The tests could not be read'],
      description: [reason],
      action: Button.view(
        {
          variant: 'outline',
          size: 'sm',
          onClick: Message.ClickedRetryLoad(),
          children: ['Try again'],
        },
        h,
      ),
    },
    h,
  )

const emptyCases = (h: HtmlBuilder<Message>): Html =>
  Empty.view(
    {
      className: 'border',
      children: [
        Empty.header(
          {
            children: [
              Empty.media(
                { variant: 'icon', children: [Icon.flaskConical('')] },
                h,
              ),
              Empty.title({ children: ['No tests yet'] }, h),
              Empty.description(
                {
                  children: [
                    'Type an example below, or pick a message in a chat and choose ',
                    h.em([], ['Use as test example']),
                    '.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const messageCell = (test: TestCase, h: HtmlBuilder<Message>): Html =>
  Table.cell(
    {
      className: MESSAGE_CELL_CLASS_NAME,
      children: [
        h.span(
          [h.Class('flex items-start gap-1.5')],
          [
            ClassifierTest.hasText(test.context)
              ? h.span(
                  [
                    h.Role('img'),
                    h.AriaLabel('With earlier messages'),
                    h.Title('With earlier messages'),
                    h.Class('mt-0.5 text-muted-foreground'),
                  ],
                  [Icon.messageSquare('size-3.5')],
                )
              : h.empty,
            h.span([], [test.text]),
          ],
        ),
      ],
    },
    h,
  )

const notRun = (h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.Title('Not run with this version'), h.Class('text-muted-foreground')],
    [NOT_RUN],
  )

const outcomeView = (
  outcome: ClassifierTest.Outcome,
  h: HtmlBuilder<Message>,
): Html =>
  ClassifierTest.Outcome.match<Html>(outcome, {
    Passed: ({ answer }) =>
      h.span(
        [h.Class(RESULT_CLASS_NAME)],
        [
          Icon.circleCheck('size-3.5 text-primary'),
          h.span([h.Class('tabular-nums')], [percentOf(strengthOf(answer))]),
        ],
      ),
    Failed: ({ answer }) =>
      h.span(
        [h.Class(`${RESULT_CLASS_NAME} text-destructive`)],
        [
          Icon.circleX('size-3.5'),
          h.span(
            [h.Class('tabular-nums')],
            [`said ${labelOf(answer)} · ${percentOf(strengthOf(answer))}`],
          ),
        ],
      ),
    Unanswered: () => h.span([h.Class('text-muted-foreground')], ['No answer']),
    Errored: ({ reason }) =>
      h.span([h.Class('whitespace-normal text-destructive')], [reason]),
  })

const lastRunCell = (
  model: Model,
  test: TestCase,
  h: HtmlBuilder<Message>,
): Html =>
  Table.cell(
    {
      children: [
        Option.match(ClassifierTest.currentOutcome(test, model.classifier), {
          onNone: () => notRun(h),
          onSome: outcome => outcomeView(outcome, h),
        }),
      ],
    },
    h,
  )

const deleteButton = (
  model: Model,
  test: TestCase,
  h: HtmlBuilder<Message>,
): Html => {
  const isDeleting = Array.contains(model.deleting, test.id)

  return Button.view(
    {
      variant: 'ghost',
      size: 'icon-sm',
      isDisabled: isDeleting,
      ...(isDeleting
        ? {}
        : { onClick: Message.ClickedDelete({ id: test.id }) }),
      attributes: [h.AriaLabel('Delete test'), h.Title('Delete test')],
      children: [
        isDeleting
          ? Spinner.view({ size: 'sm', label: 'Deleting' }, h)
          : Icon.trash(''),
      ],
    },
    h,
  )
}

const caseRow = (model: Model, test: TestCase, h: HtmlBuilder<Message>): Html =>
  Table.row(
    {
      key: test.id,
      children: [
        messageCell(test, h),
        Table.cell({ children: [targetLabel(test.expected)] }, h),
        lastRunCell(model, test, h),
        Table.cell(
          {
            className: 'w-px text-right',
            children: [deleteButton(model, test, h)],
          },
          h,
        ),
      ],
    },
    h,
  )

const casesTable = (
  model: Model,
  tests: ReadonlyArray<TestCase>,
  h: HtmlBuilder<Message>,
): Html =>
  Table.view(
    {
      head: [
        Table.row(
          {
            children: [
              Table.head({ children: ['Message'] }, h),
              Table.head({ children: ['Expected'] }, h),
              Table.head({ children: ['Last run'] }, h),
              Table.head(
                {
                  children: [h.span([h.Class('sr-only')], ['Actions'])],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
      body: Array.map(Array.sort(tests, ClassifierTest.byCreation), test =>
        caseRow(model, test, h),
      ),
      containerClassName: 'rounded-lg border',
    },
    h,
  )

const casesSection = (model: Model, h: HtmlBuilder<Message>): Html =>
  Loaded.match<Html>(model.loaded, {
    Loading: () => loadingCases(h),
    Failed: ({ reason }) => loadFailure(reason, h),
    Loaded: ({ tests }) =>
      Array.match(tests, {
        onEmpty: () => emptyCases(h),
        onNonEmpty: nonEmpty => casesTable(model, nonEmpty, h),
      }),
  })

// THE FORM

const contextDisclosure = (model: Model, h: HtmlBuilder<Message>): Html =>
  Disclosure.accordion(
    {
      children: [
        Disclosure.view(
          {
            id: 'classifier-test-context',
            isOpen: model.isContextOpen,
            onToggle: isOpen => Message.ToggledContext({ isOpen }),
            label: ['Earlier messages'],
            children: [
              Textarea.view(
                {
                  id: 'classifier-test-context-text',
                  value: model.draft.context,
                  onInput: value => Message.UpdatedDraftContext({ value }),
                  rows: 3,
                  label: ['Earlier messages, one per line'],
                  className: '[&>label]:sr-only',
                  description: [
                    'One per line, as ',
                    h.em([], ['Lucía: got it, thanks']),
                    '; ',
                    h.em([], ['You:']),
                    ' for your side.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const expectedSelect = (model: Model, h: HtmlBuilder<Message>): Html =>
  Select.view(
    {
      id: 'classifier-test-expected',
      value: model.draft.targetKey,
      onChange: key => Message.SelectedExpected({ key }),
      label: ['Expected answer'],
      children: Array.map(targetsOf(model.classifier), target =>
        Select.option(
          { value: targetKey(target), children: [targetLabel(target)] },
          h,
        ),
      ),
    },
    h,
  )

const addButton = (model: Model, h: HtmlBuilder<Message>): Html => {
  const saving = isSaving(model)
  const isDisabled = saving || !ClassifierTest.hasText(model.draft.text)

  return Button.view(
    {
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedAdd() }),
      children: saving
        ? [Spinner.view({ size: 'sm', label: 'Adding' }, h), 'Add']
        : [Icon.plus(''), 'Add'],
    },
    h,
  )
}

const addFailure = (model: Model, h: HtmlBuilder<Message>): Html =>
  AddState.matchOrElse<Html>(
    model.add,
    {
      Failed: ({ reason }) =>
        Alert.view(
          {
            variant: 'destructive',
            icon: Icon.triangleAlert(''),
            title: ['The change could not be saved'],
            description: [reason],
          },
          h,
        ),
    },
    () => h.empty,
  )

const addCard = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Add a test'] }, h),
              Card.description(
                {
                  children: [
                    'A message and the answer the classifier should give for it.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-4',
            children: [
              Textarea.view(
                {
                  id: 'classifier-test-text',
                  value: model.draft.text,
                  onInput: value => Message.UpdatedDraftText({ value }),
                  rows: 3,
                  placeholder: 'Hola, ¿tienen turno para mañana?',
                  label: ['Message'],
                },
                h,
              ),
              contextDisclosure(model, h),
              expectedSelect(model, h),
              h.div([h.Class(ACTIONS_CLASS_NAME)], [addButton(model, h)]),
              addFailure(model, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

// TESTS

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    h.div(
      [h.Class(TESTS_CLASS_NAME)],
      [
        h.div(
          [h.Class(SECTION_CLASS_NAME)],
          [
            h.div(
              [h.Class(HEADER_CLASS_NAME)],
              [passRateLine(model, h), runAllButton(model, inputs, h)],
            ),
            engineNotice(inputs.engine, h),
            runAlert(model, h),
            casesSection(model, h),
          ],
        ),
        addCard(model, h),
      ],
    ),
)
