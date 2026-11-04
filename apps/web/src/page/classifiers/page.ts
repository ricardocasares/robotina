import {
  Array,
  Clock,
  Effect,
  Match,
  Option,
  Record,
  Schema,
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
  Badge,
  Button,
  Disclosure,
  Empty,
  Icon,
  Item,
  Nav,
  Select,
  Skeleton,
  Spinner,
  Switch,
  Tint,
  Typography,
} from '@robotina/ui'

import { Engine, type EngineService, EngineState } from '../../ai/engine'
import { ClassificationStoreError } from '../../classification/store'
import { isModelCached } from '../../classification/worker'
import {
  AppSettings,
  DECISION_MODEL_IDS,
  businessDescription,
  decisionModelId,
  modelName,
  withBusinessDescription,
  withDecisionModel,
} from '../../domain/appSettings'
import type { ClassificationState } from '../../domain/classificationState'
import {
  Classifier,
  ClassifierId,
  byName,
  findById,
  kindLabel,
} from '../../domain/classifier'
import {
  TestCase,
  describePassRate,
  passRate,
} from '../../domain/classifierTest'
import * as ExampleSet from '../../domain/exampleSet'
import {
  type ClassifiersRoute,
  chatFilteredHref,
  classifierEditRouter,
  classifierHistoryRouter,
  classifierNewRouter,
  classifierTestsHref,
  classifiersRouter,
  settingsModelsRouter,
} from '../../route'
import { SettingsStoreError } from '../../settings/store'
import { Database, type DatabaseService } from '../../whatsapp/database'
import * as Editor from './editor'
import * as History from './history'
import * as Status from './status'
import * as Tests from './tests'

/**
 * The Classifiers area, a top-level destination of the app: a heading, a
 * second sidebar and the page the route names beside it (below the `@3xl`
 * container width the sidebar stacks above the content).
 *
 * - **Classifiers**: the list (colour, name, question, the on switch, how the
 *   tests stand, a notice when past answers lag an edit), where things stand
 *   in plain words, and the decision model tucked away under Advanced.
 * - **Define new**, and a stored classifier's own address: the editor.
 * - **Run tests**: every classifier's tests (`Tests`).
 * - **Test with history**: every enabled classifier over stored messages
 *   (`History`).
 *
 * The list is read from the store on entry and after every change the page
 * makes; the child pages are Submodels built from the route's target once
 * the list is loaded, and live while they are shown. A fresh classifier's
 * editor is the exception: it outlives a walk around the sidebar, so what the
 * person typed is not lost, until they save or cancel.
 */

// MODEL

/** What the route asks the area to open; `None` is the list. */
export const Target = defineTaggedUnion({
  New: {},
  Existing: { id: ClassifierId },
  Tests: { maybeClassifierId: Schema.Option(ClassifierId) },
  History: {},
})
export type Target = typeof Target.Type

/** The classifiers and the stale counts as last read from the store. */
export const Loaded = defineTaggedUnion({
  Idle: {},
  Loading: {},
  Loaded: {
    classifiers: Schema.Array(Classifier),
    /** Classifier id → verdicts from an earlier version; absent when none. */
    staleCounts: Schema.Record(Schema.String, Schema.Int),
  },
  Failed: { reason: Schema.String },
})
export type Loaded = typeof Loaded.Type

/** A short line the list shows after an action, dismissable. */
export const Notice = defineTaggedUnion({
  /** Saved from the editor; the list says what to do next. */
  Saved: { classifier: Classifier, isNew: Schema.Boolean },
  Deleted: { name: Schema.String },
  /** The ready-made set is in; the list says where to look. */
  ExamplesLoaded: {},
  Queued: { id: ClassifierId, count: Schema.Int },
  Failed: { reason: Schema.String },
})
export type Notice = typeof Notice.Type

/** A save of the settings in flight, or the reason the last one failed. */
export const SettingsSave = defineTaggedUnion({
  Idle: {},
  Saving: {},
  Failed: { reason: Schema.String },
})
export type SettingsSave = typeof SettingsSave.Type

export const Model = Schema.Struct({
  loaded: Loaded,
  /** Every classifier's test cases, as last read with the list, for the pass rates. */
  tests: Schema.Array(TestCase),
  maybeTarget: Schema.Option(Target),
  maybeEditor: Schema.Option(Editor.Model),
  /** A fresh classifier's editor while a stored one is open in `maybeEditor`. */
  maybeParkedEditor: Schema.Option(Editor.Model),
  maybeTests: Schema.Option(Tests.Model),
  maybeHistory: Schema.Option(History.Model),
  /** Classifiers with an enable toggle or a re-run in flight. */
  busy: Schema.Array(ClassifierId),
  maybeNotice: Schema.Option(Notice),
  /** The settings as last read; Advanced shows the decision model once they are. */
  maybeSettings: Schema.Option(AppSettings),
  settingsSave: SettingsSave,
  isAdvancedOpen: Schema.Boolean,
  isLoadingExamples: Schema.Boolean,
  /** Which of `DECISION_MODEL_IDS` the browser holds; `None` until the engine answered. */
  maybeDownloaded: Schema.Option(Schema.Array(Schema.String)),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  loaded: Loaded.Idle(),
  tests: [],
  maybeTarget: Option.none(),
  maybeEditor: Option.none(),
  maybeParkedEditor: Option.none(),
  maybeTests: Option.none(),
  maybeHistory: Option.none(),
  busy: [],
  maybeNotice: Option.none(),
  maybeSettings: Option.none(),
  settingsSave: SettingsSave.Idle(),
  isAdvancedOpen: false,
  isLoadingExamples: false,
  maybeDownloaded: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotEditorMessage: { message: Editor.Message },
  GotTestsMessage: { message: Tests.Message },
  GotHistoryMessage: { message: History.Message },
  ToggledEnabled: { id: ClassifierId, isEnabled: Schema.Boolean },
  ClickedRerun: { id: ClassifierId },
  ClickedRetryLoad: {},
  ClickedDismissNotice: {},
  CompletedLoadClassifiers: {
    classifiers: Schema.Array(Classifier),
    staleCounts: Schema.Record(Schema.String, Schema.Int),
    tests: Schema.Array(TestCase),
  },
  FailedLoadClassifiers: { reason: Schema.String },
  CompletedUpdateClassifier: { classifier: Classifier },
  FailedUpdateClassifier: { id: ClassifierId, reason: Schema.String },
  CompletedRequeueStale: { id: ClassifierId, count: Schema.Int },
  FailedRequeueStale: { id: ClassifierId, reason: Schema.String },
  CompletedLoadSettings: { settings: AppSettings },
  FailedLoadSettings: { reason: Schema.String },
  CompletedCheckDecisionModels: { downloaded: Schema.Array(Schema.String) },
  FailedCheckDecisionModels: { reason: Schema.String },
  SelectedDecisionModel: { modelId: Schema.String },
  ToggledAdvanced: { isOpen: Schema.Boolean },
  ClickedLoadExamples: {},
  CompletedLoadExamples: {},
  FailedLoadExamples: { reason: Schema.String },
  CompletedSaveSettings: { settings: AppSettings },
  FailedSaveSettings: { reason: Schema.String },
})
export type Message = typeof Message.Type

/** What the root must act on: the area wants another address shown (the list after a save, a delete or a cancel). */
export const OutMessage = defineTaggedUnion({
  RequestedNavigate: { href: Schema.String },
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

const DATABASE_NOT_OPEN = 'The database is not open yet.'

const ENGINE_NOT_RUNNING = 'The engine is not running.'

type CommandFailure =
  | ManagedResource.ResourceNotAvailable
  | ClassificationStoreError
  | SettingsStoreError

const describeFailure = (failure: CommandFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', () => DATABASE_NOT_OPEN),
    Match.tag('ClassificationStoreError', ({ reason }) => reason),
    Match.tag('SettingsStoreError', ({ reason }) => reason),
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
      Effect.catchDefect(defect => Effect.succeed(onFailure(String(defect)))),
    )

/** Reads the classifiers, how many verdicts of each lag its version, and every test case. */
export const LoadClassifiers = Command.define('LoadClassifiers', {
  messages: [Message.CompletedLoadClassifiers, Message.FailedLoadClassifiers],
  execute: Database.get.pipe(
    Effect.flatMap(({ classification }) =>
      Effect.all({
        classifiers: SubscriptionRef.get(classification.classifiers),
        staleCounts: classification.staleCounts,
        tests: classification.tests,
      }),
    ),
    Effect.map(({ classifiers, staleCounts, tests }) =>
      Message.CompletedLoadClassifiers({ classifiers, staleCounts, tests }),
    ),
    recoverWith(reason => Message.FailedLoadClassifiers({ reason })),
  ),
})

/** Saves a classifier as it is: the enable toggle, which never bumps the version. */
export const UpdateClassifier = Command.define('UpdateClassifier', {
  args: { classifier: Classifier },
  messages: [Message.CompletedUpdateClassifier, Message.FailedUpdateClassifier],
  execute: ({ classifier }) =>
    Database.get.pipe(
      Effect.flatMap(({ classification }) =>
        classification.saveClassifier(classifier),
      ),
      Effect.as(Message.CompletedUpdateClassifier({ classifier })),
      recoverWith(reason =>
        Message.FailedUpdateClassifier({ id: classifier.id, reason }),
      ),
    ),
})

/** Queues the messages whose verdict for the classifier lags its version, so the worker scores them again. */
export const RequeueStale = Command.define('RequeueStale', {
  args: { id: ClassifierId },
  messages: [Message.CompletedRequeueStale, Message.FailedRequeueStale],
  execute: ({ id }) =>
    Database.get.pipe(
      Effect.flatMap(({ classification }) => classification.requeueStale(id)),
      Effect.map(count => Message.CompletedRequeueStale({ id, count })),
      recoverWith(reason => Message.FailedRequeueStale({ id, reason })),
    ),
})

/** Reads the app's settings. */
export const LoadSettings = Command.define('LoadSettings', {
  messages: [Message.CompletedLoadSettings, Message.FailedLoadSettings],
  execute: Database.get.pipe(
    Effect.flatMap(({ settings }) => SubscriptionRef.get(settings.settings)),
    Effect.map(settings => Message.CompletedLoadSettings({ settings })),
    recoverWith(reason => Message.FailedLoadSettings({ reason })),
  ),
})

/** Asks the engine which of the decision models the pipeline is built for are in the browser. */
export const CheckDecisionModels = Command.define('CheckDecisionModels', {
  messages: [
    Message.CompletedCheckDecisionModels,
    Message.FailedCheckDecisionModels,
  ],
  execute: Engine.get.pipe(
    Effect.flatMap(engine =>
      Effect.forEach(DECISION_MODEL_IDS, modelId =>
        isModelCached(engine, modelId).pipe(
          Effect.map(isCached =>
            isCached ? Option.some(modelId) : Option.none<string>(),
          ),
        ),
      ),
    ),
    Effect.map(checked =>
      Message.CompletedCheckDecisionModels({
        downloaded: Array.getSomes(checked),
      }),
    ),
    Effect.catchTag('ResourceNotAvailable', () =>
      Effect.succeed(
        Message.FailedCheckDecisionModels({ reason: ENGINE_NOT_RUNNING }),
      ),
    ),
    Effect.catchDefect(defect =>
      Effect.succeed(
        Message.FailedCheckDecisionModels({ reason: String(defect) }),
      ),
    ),
  ),
})

/** Chooses the decision model, over the settings as they are now, so what another page saved stays. */
export const SaveDecisionModel = Command.define('SaveDecisionModel', {
  args: { modelId: Schema.String },
  messages: [Message.CompletedSaveSettings, Message.FailedSaveSettings],
  execute: ({ modelId }) =>
    Database.get.pipe(
      Effect.flatMap(database =>
        SubscriptionRef.get(database.settings.settings).pipe(
          Effect.map(settings => withDecisionModel(settings, modelId)),
          Effect.tap(database.settings.save),
        ),
      ),
      Effect.map(settings => Message.CompletedSaveSettings({ settings })),
      recoverWith(reason => Message.FailedSaveSettings({ reason })),
    ),
})

/** Saves the ready-made classifiers and their tests, and the business description when the person has not written one. */
export const LoadExamples = Command.define('LoadExamples', {
  messages: [Message.CompletedLoadExamples, Message.FailedLoadExamples],
  execute: Effect.gen(function* () {
    const { classification, settings } = yield* Database.get
    const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
    const stored = yield* SubscriptionRef.get(classification.classifiers)
    const examples = ExampleSet.build(
      seconds,
      Array.map(stored, ({ hue }) => hue),
    )
    yield* Effect.forEach(examples.classifiers, classification.saveClassifier, {
      discard: true,
    })
    yield* classification.saveTests(examples.tests)
    const current = yield* SubscriptionRef.get(settings.settings)
    if (businessDescription(current) === '') {
      yield* settings.save(
        withBusinessDescription(current, ExampleSet.BUSINESS),
      )
    }

    return Message.CompletedLoadExamples()
  }).pipe(recoverWith(reason => Message.FailedLoadExamples({ reason }))),
})

// UPDATE

export type Requirements = DatabaseService | EngineService

export type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage,
  Requirements
>

type UpdateStep = Update.Step<Model, Message, Requirements>

const targetOf = (route: ClassifiersRoute): Option.Option<Target> =>
  Match.value(route).pipe(
    Match.withReturnType<Option.Option<Target>>(),
    Match.tag('Classifiers', () => Option.none()),
    Match.tag('ClassifierNew', () => Option.some(Target.New())),
    Match.tag('ClassifierEdit', ({ id }) =>
      Option.some(Target.Existing({ id })),
    ),
    Match.tag('ClassifierTests', ({ classifier }) =>
      Option.some(Target.Tests({ maybeClassifierId: classifier })),
    ),
    Match.tag('ClassifierHistory', () => Option.some(Target.History())),
    Match.exhaustive,
  )

/** The classifiers as last loaded, for a parent that shows them elsewhere. */
export const classifiersOf = (model: Model): ReadonlyArray<Classifier> =>
  Loaded.matchOrElse<ReadonlyArray<Classifier>>(
    model.loaded,
    { Loaded: ({ classifiers }) => classifiers },
    () => Array.empty(),
  )

const findClassifier = (
  model: Model,
  id: ClassifierId,
): Option.Option<Classifier> => findById(classifiersOf(model), id)

const modifyLoaded = (
  model: Model,
  onLoaded: (
    classifiers: ReadonlyArray<Classifier>,
    staleCounts: Record<string, number>,
  ) => Loaded,
): Model =>
  modifyFields(model, {
    loaded: loaded =>
      Loaded.matchOrElse<Loaded>(
        loaded,
        {
          Loaded: ({ classifiers, staleCounts }) =>
            onLoaded(classifiers, staleCounts),
        },
        () => loaded,
      ),
  })

const modifyClassifiers = (
  model: Model,
  onClassifiers: (
    classifiers: ReadonlyArray<Classifier>,
  ) => ReadonlyArray<Classifier>,
): Model =>
  modifyLoaded(model, (classifiers, staleCounts) =>
    Loaded.Loaded({ classifiers: onClassifiers(classifiers), staleCounts }),
  )

const modifyStaleCounts = (
  model: Model,
  onStaleCounts: (
    staleCounts: Record<string, number>,
  ) => Record<string, number>,
): Model =>
  modifyLoaded(model, (classifiers, staleCounts) =>
    Loaded.Loaded({ classifiers, staleCounts: onStaleCounts(staleCounts) }),
  )

const upsertClassifier = (
  classifiers: ReadonlyArray<Classifier>,
  classifier: Classifier,
): ReadonlyArray<Classifier> =>
  Array.some(classifiers, ({ id }) => id === classifier.id)
    ? Array.map(classifiers, current =>
        current.id === classifier.id ? classifier : current,
      )
    : Array.append(classifiers, classifier)

const removeClassifier = (
  classifiers: ReadonlyArray<Classifier>,
  id: ClassifierId,
): ReadonlyArray<Classifier> =>
  Array.filter(classifiers, classifier => classifier.id !== id)

const isBusy = (model: Model, id: ClassifierId): boolean =>
  Array.contains(model.busy, id)

const markBusy = (model: Model, id: ClassifierId): Model =>
  modifyFields(model, { busy: busy => Array.append(busy, id) })

const clearBusy = (model: Model, id: ClassifierId): Model =>
  modifyFields(model, {
    busy: busy => Array.filter(busy, busyId => busyId !== id),
  })

const showNotice = (model: Model, notice: Notice): Model =>
  modifyFields(model, { maybeNotice: () => Option.some(notice) })

const nameOf = (model: Model, id: ClassifierId): string =>
  Option.match(findClassifier(model, id), {
    onNone: () => 'the classifier',
    onSome: ({ name }) => name,
  })

const isEditorFor = (
  maybeEditor: Option.Option<Editor.Model>,
  maybeId: Option.Option<ClassifierId>,
): boolean =>
  Option.exists(maybeEditor, editor =>
    Option.match(maybeId, {
      onNone: () => Option.isNone(Editor.maybeId(editor)),
      onSome: id => Option.exists(Editor.maybeId(editor), open => open === id),
    }),
  )

const maybeFreshEditor = (model: Model): Option.Option<Editor.Model> =>
  isEditorFor(model.maybeEditor, Option.none())
    ? model.maybeEditor
    : Option.none()

/** The editor the target asks for: the open one when it is already for that target, else one built from the list; on a page with no editor, a fresh one stays open behind it. */
const editorFor = (model: Model): Option.Option<Editor.Model> =>
  Option.match(model.maybeTarget, {
    onNone: () => maybeFreshEditor(model),
    onSome: target =>
      Target.match(target, {
        New: () =>
          Option.orElse(maybeFreshEditor(model), () =>
            Option.orElse(model.maybeParkedEditor, () =>
              Option.some(Editor.init(Editor.Source.New())),
            ),
          ),
        Existing: ({ id }) =>
          isEditorFor(model.maybeEditor, Option.some(id))
            ? model.maybeEditor
            : Option.map(findClassifier(model, id), classifier =>
                Editor.init(Editor.Source.Existing({ classifier })),
              ),
        Tests: () => maybeFreshEditor(model),
        History: () => maybeFreshEditor(model),
      }),
  })

/** A fresh editor a stored one takes the place of is parked, until Define new takes it back. */
const syncEditor: UpdateStep = model => {
  const nextEditor = editorFor(model)

  return {
    model: modifyFields(model, {
      maybeEditor: () => nextEditor,
      maybeParkedEditor: () =>
        isEditorFor(nextEditor, Option.none())
          ? Option.none()
          : Option.orElse(
              maybeFreshEditor(model),
              () => model.maybeParkedEditor,
            ),
    }),
  }
}

const toTestsMessage = (message: Tests.Message): Message =>
  Message.GotTestsMessage({ message })

const toHistoryMessage = (message: History.Message): Message =>
  Message.GotHistoryMessage({ message })

const isListLoaded = (model: Model): boolean =>
  Loaded.matchOrElse<boolean>(model.loaded, { Loaded: () => true }, () => false)

const maybeTestsFilter = (
  model: Model,
): Option.Option<Option.Option<ClassifierId>> =>
  Option.flatMap(model.maybeTarget, target =>
    Target.matchOrElse<Option.Option<Option.Option<ClassifierId>>>(
      target,
      { Tests: ({ maybeClassifierId }) => Option.some(maybeClassifierId) },
      () => Option.none(),
    ),
  )

/**
 * The Run tests page's Model for the target: the open one, given the list
 * and the filter again since either may have changed, one built from the list
 * when the target names the page, and none on any other page.
 */
const syncTests: UpdateStep = model =>
  Option.match(isListLoaded(model) ? maybeTestsFilter(model) : Option.none(), {
    onNone: () => ({
      model: modifyFields(model, { maybeTests: () => Option.none() }),
    }),
    onSome: maybeFilter =>
      Option.match(model.maybeTests, {
        onNone: () => {
          const testsInit = Tests.init(classifiersOf(model), maybeFilter)

          return {
            model: modifyFields(model, {
              maybeTests: () => Option.some(testsInit.model),
            }),
            commands: Command.mapMessages(testsInit.commands, toTestsMessage),
          }
        },
        onSome: tests => ({
          model: modifyFields(model, {
            maybeTests: () =>
              Option.some(
                Tests.receiveFilter(
                  Tests.receiveClassifiers(tests, classifiersOf(model)),
                  maybeFilter,
                ),
              ),
          }),
        }),
      }),
  })

const isHistoryTarget = (model: Model): boolean =>
  Option.exists(model.maybeTarget, target =>
    Target.matchOrElse<boolean>(target, { History: () => true }, () => false),
  )

/** The Test with history page's Model for the target, as `syncTests` keeps the Run tests page's. */
const syncHistory: UpdateStep = model => {
  if (!isHistoryTarget(model) || !isListLoaded(model)) {
    return {
      model: modifyFields(model, { maybeHistory: () => Option.none() }),
    }
  }

  return Option.match(model.maybeHistory, {
    onNone: () => {
      const historyInit = History.init(classifiersOf(model))

      return {
        model: modifyFields(model, {
          maybeHistory: () => Option.some(historyInit.model),
        }),
        commands: Command.mapMessages(historyInit.commands, toHistoryMessage),
      }
    },
    onSome: history => ({
      model: modifyFields(model, {
        maybeHistory: () =>
          Option.some(
            History.receiveClassifiers(history, classifiersOf(model)),
          ),
      }),
    }),
  })
}

/** What the list shows while it is read again: what it holds stays, an unread or failed list reads as loading. */
const reading = (loaded: Loaded): Loaded =>
  Loaded.matchOrElse<Loaded>(loaded, { Loaded: () => loaded }, () =>
    Loaded.Loading(),
  )

const loadClassifiers: UpdateStep = model => ({
  model: modifyFields(model, { loaded: reading }),
  commands: [LoadClassifiers()],
})

/** The settings and the downloaded decision models are read for the list route, where the card shows them. */
const loadSettingsWhenList: UpdateStep = model =>
  Option.isNone(model.maybeTarget)
    ? { model, commands: [LoadSettings(), CheckDecisionModels()] }
    : { model }

const setTarget =
  (maybeTarget: Option.Option<Target>): UpdateStep =>
  model => ({ model: modifyFields(model, { maybeTarget: () => maybeTarget }) })

const isSavingSettings = (model: Model): boolean =>
  SettingsSave.matchOrElse<boolean>(
    model.settingsSave,
    { Saving: () => true },
    () => false,
  )

const selectDecisionModel = (model: Model, modelId: string): UpdateReturn =>
  Option.match(model.maybeSettings, {
    onNone: () => ({ model }),
    onSome: settings =>
      isSavingSettings(model) || decisionModelId(settings) === modelId
        ? { model }
        : {
            model: modifyFields(model, {
              maybeSettings: () =>
                Option.some(withDecisionModel(settings, modelId)),
              settingsSave: () => SettingsSave.Saving(),
            }),
            commands: [SaveDecisionModel({ modelId })],
          },
  })

const listAddress = classifiersRouter()

const closeEditor = (model: Model): Model =>
  modifyFields(model, { maybeEditor: () => Option.none() })

const savedClassifier =
  (
    classifier: Classifier,
  ): Update.StepWithOutMessage<Model, Message, OutMessage, Requirements> =>
  stepModel => ({
    model: showNotice(
      closeEditor(
        modifyClassifiers(stepModel, classifiers =>
          upsertClassifier(classifiers, classifier),
        ),
      ),
      Notice.Saved({
        classifier,
        isNew: Option.isSome(maybeFreshEditor(stepModel)),
      }),
    ),
    commands: [LoadClassifiers()],
    outMessage: OutMessage.RequestedNavigate({ href: listAddress }),
  })

const deletedClassifier =
  (
    id: ClassifierId,
  ): Update.StepWithOutMessage<Model, Message, OutMessage, Requirements> =>
  stepModel => ({
    model: showNotice(
      closeEditor(
        modifyStaleCounts(
          modifyClassifiers(stepModel, classifiers =>
            removeClassifier(classifiers, id),
          ),
          staleCounts => Record.remove(staleCounts, id),
        ),
      ),
      Notice.Deleted({ name: nameOf(stepModel, id) }),
    ),
    outMessage: OutMessage.RequestedNavigate({ href: listAddress }),
  })

const cancelledEditing: Update.StepWithOutMessage<
  Model,
  Message,
  OutMessage,
  Requirements
> = stepModel => ({
  model: closeEditor(stepModel),
  outMessage: OutMessage.RequestedNavigate({ href: listAddress }),
})

const foldEditor = Update.foldChild({
  update: Editor.update,
  read: (model: Model) => model.maybeEditor,
  write: (model: Model, nextEditor: Editor.Model): Model =>
    modifyFields(model, { maybeEditor: () => Option.some(nextEditor) }),
  toParentMessage: (message: Editor.Message): Message =>
    Message.GotEditorMessage({ message }),
  foldOutMessage: Editor.OutMessage.match<
    Update.StepWithOutMessage<Model, Message, OutMessage, Requirements>
  >({
    Saved: ({ classifier }) => savedClassifier(classifier),
    Deleted: ({ id }) => deletedClassifier(id),
    Cancelled: () => cancelledEditing,
  }),
})

const foldTests = Update.foldChild({
  update: Tests.update,
  read: (model: Model) => model.maybeTests,
  write: (model: Model, nextTests: Tests.Model): Model =>
    modifyFields(model, { maybeTests: () => Option.some(nextTests) }),
  toParentMessage: toTestsMessage,
})

const foldHistory = Update.foldChild({
  update: History.update,
  read: (model: Model) => model.maybeHistory,
  write: (model: Model, nextHistory: History.Model): Model =>
    modifyFields(model, { maybeHistory: () => Option.some(nextHistory) }),
  toParentMessage: toHistoryMessage,
})

const toggleEnabled = (
  model: Model,
  classifier: Classifier,
  isEnabled: boolean,
): UpdateReturn => {
  const toggled = modifyFields(classifier, { isEnabled: () => isEnabled })

  return {
    model: markBusy(
      modifyClassifiers(model, classifiers =>
        upsertClassifier(classifiers, toggled),
      ),
      classifier.id,
    ),
    commands: [UpdateClassifier({ classifier: toggled })],
  }
}

const restoreEnabled = (model: Model, id: ClassifierId): Model =>
  modifyClassifiers(model, classifiers =>
    Array.map(classifiers, classifier =>
      classifier.id === id
        ? modifyFields(classifier, { isEnabled: isEnabled => !isEnabled })
        : classifier,
    ),
  )

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotEditorMessage: ({ message: editorMessage }) =>
      foldEditor(model, editorMessage),

    GotTestsMessage: ({ message: testsMessage }) =>
      foldTests(model, testsMessage),

    GotHistoryMessage: ({ message: historyMessage }) =>
      foldHistory(model, historyMessage),

    ToggledEnabled: ({ id, isEnabled }) =>
      Option.match(findClassifier(model, id), {
        onNone: () => ({ model }),
        onSome: classifier =>
          isBusy(model, id) || classifier.isEnabled === isEnabled
            ? { model }
            : toggleEnabled(model, classifier, isEnabled),
      }),

    ClickedRerun: ({ id }) =>
      isBusy(model, id)
        ? { model }
        : { model: markBusy(model, id), commands: [RequeueStale({ id })] },

    ClickedRetryLoad: () => loadClassifiers(model),

    ClickedDismissNotice: () => ({
      model: modifyFields(model, { maybeNotice: () => Option.none() }),
    }),

    CompletedLoadClassifiers: ({ classifiers, staleCounts, tests }) =>
      Update.combine(
        modifyFields(model, {
          loaded: () => Loaded.Loaded({ classifiers, staleCounts }),
          tests: () => tests,
        }),
        [syncEditor, syncTests, syncHistory],
      ),

    FailedLoadClassifiers: ({ reason }) => ({
      model:
        reason === DATABASE_NOT_OPEN
          ? model
          : modifyFields(model, { loaded: () => Loaded.Failed({ reason }) }),
    }),

    CompletedUpdateClassifier: ({ classifier }) => ({
      model: clearBusy(
        modifyClassifiers(model, classifiers =>
          upsertClassifier(classifiers, classifier),
        ),
        classifier.id,
      ),
    }),

    FailedUpdateClassifier: ({ id, reason }) => ({
      model: showNotice(
        clearBusy(restoreEnabled(model, id), id),
        Notice.Failed({
          reason: `Could not update ${nameOf(model, id)}. ${reason}`,
        }),
      ),
    }),

    CompletedRequeueStale: ({ id, count }) => ({
      model: showNotice(
        clearBusy(
          modifyStaleCounts(model, staleCounts =>
            Record.remove(staleCounts, id),
          ),
          id,
        ),
        Notice.Queued({ id, count }),
      ),
    }),

    FailedRequeueStale: ({ id, reason }) => ({
      model: showNotice(
        clearBusy(model, id),
        Notice.Failed({
          reason: `Could not re-run ${nameOf(model, id)}. ${reason}`,
        }),
      ),
    }),

    CompletedLoadSettings: ({ settings }) => ({
      model: modifyFields(model, {
        maybeSettings: () => Option.some(settings),
      }),
    }),

    FailedLoadSettings: ({ reason }) => ({
      model:
        reason === DATABASE_NOT_OPEN
          ? model
          : showNotice(
              model,
              Notice.Failed({
                reason: `Could not read the settings. ${reason}`,
              }),
            ),
    }),

    CompletedCheckDecisionModels: ({ downloaded }) => ({
      model: modifyFields(model, {
        maybeDownloaded: () => Option.some(downloaded),
      }),
    }),

    FailedCheckDecisionModels: () => ({ model }),

    SelectedDecisionModel: ({ modelId }) => selectDecisionModel(model, modelId),

    ToggledAdvanced: ({ isOpen }) => ({
      model: modifyFields(model, { isAdvancedOpen: () => isOpen }),
    }),

    ClickedLoadExamples: () =>
      model.isLoadingExamples
        ? { model }
        : {
            model: modifyFields(model, { isLoadingExamples: () => true }),
            commands: [LoadExamples()],
          },

    CompletedLoadExamples: () => ({
      model: showNotice(
        modifyFields(model, { isLoadingExamples: () => false }),
        Notice.ExamplesLoaded(),
      ),
      commands: [LoadClassifiers()],
    }),

    FailedLoadExamples: ({ reason }) => ({
      model: showNotice(
        modifyFields(model, { isLoadingExamples: () => false }),
        Notice.Failed({ reason: `Could not load the examples. ${reason}` }),
      ),
    }),

    CompletedSaveSettings: ({ settings }) => ({
      model: modifyFields(model, {
        maybeSettings: () => Option.some(settings),
        settingsSave: () => SettingsSave.Idle(),
      }),
    }),

    FailedSaveSettings: ({ reason }) => ({
      model: modifyFields(model, {
        settingsSave: () => SettingsSave.Failed({ reason }),
      }),
      commands: [LoadSettings()],
    }),
  })

/** A notice answers what just happened on the list, so it goes once the person moves on to another page. */
const dropNoticeOffTheList: UpdateStep = model => ({
  model: Option.isNone(model.maybeTarget)
    ? model
    : modifyFields(model, { maybeNotice: () => Option.none() }),
})

/**
 * The route named one of the area's addresses: the editor and the child pages
 * open on what it names (once the list is loaded) or close, and the list is
 * read again. The root calls it on every entry.
 */
export const enterRoute = (
  model: Model,
  route: ClassifiersRoute,
): Update.Return<Model, Message, Requirements> =>
  Update.combine(model, [
    setTarget(targetOf(route)),
    dropNoticeOffTheList,
    syncEditor,
    syncTests,
    syncHistory,
    loadClassifiers,
    loadSettingsWhenList,
  ])

/** Reads the list and the stale counts again, and the settings on the list route. The root calls it when the database or the engine becomes ready while the area is shown. */
export const refresh = (
  model: Model,
): Update.Return<Model, Message, Requirements> =>
  Update.combine(model, [loadClassifiers, loadSettingsWhenList])

// SUBSCRIPTION

/** The run over history's progress, while its page is shown. */
export const subscriptions = Subscription.lift(History.subscriptions)<
  Model,
  Message
>({
  read: model => model.maybeHistory,
  toParentMessage: toHistoryMessage,
})

// VIEW

export type ViewInputs = Readonly<{
  route: ClassifiersRoute
  classification: ClassificationState
  engine: EngineState
}>

const AREA_DESCRIPTION =
  'The questions Robotina answers about every incoming message.'

const TEXT_LINK_CLASS_NAME =
  'font-medium text-primary underline-offset-4 hover:underline'

const ROW_LINK_CLASS_NAME =
  'group/row-link flex min-w-0 flex-col gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30'

const ROW_TITLE_CLASS_NAME = 'group-hover/row-link:underline'

const TESTS_LINK_CLASS_NAME =
  'inline-flex items-center gap-1 text-xs font-normal text-muted-foreground underline-offset-4 hover:underline'

const SWATCH_CLASS_NAME =
  'flex size-8 items-center justify-center rounded-md bg-tint-soft text-tint-text'

const ACTIONS_CLASS_NAME = 'max-sm:basis-full max-sm:justify-end'

// THE SIDEBAR

/** Beside the content it stays in view while the page scrolls; above the content it is a row that scrolls sideways, so it does not push the page down. */
const SECTION_NAV_CLASS_NAME =
  '@3xl:sticky @3xl:top-4 @max-3xl:overflow-x-auto @max-3xl:[&_ul]:flex-row @max-3xl:[&_ul]:gap-1 @max-3xl:[&_li]:w-auto'

const SECTION_LINK_CLASS_NAME = '@max-3xl:w-auto @max-3xl:whitespace-nowrap'

const Section = Schema.Literals([
  'Classifiers',
  'Define new',
  'Run tests',
  'Test with history',
])
type Section = typeof Section.Type

const SECTIONS: ReadonlyArray<Section> = Section.literals

const sectionOf = (route: ClassifiersRoute): Section =>
  Match.value(route).pipe(
    Match.withReturnType<Section>(),
    Match.tag('Classifiers', 'ClassifierEdit', () => 'Classifiers'),
    Match.tag('ClassifierNew', () => 'Define new'),
    Match.tag('ClassifierTests', () => 'Run tests'),
    Match.tag('ClassifierHistory', () => 'Test with history'),
    Match.exhaustive,
  )

const sectionHref = (section: Section): string =>
  Match.value(section).pipe(
    Match.when('Classifiers', () => classifiersRouter()),
    Match.when('Define new', () => classifierNewRouter()),
    Match.when('Run tests', () => classifierTestsHref()),
    Match.when('Test with history', () => classifierHistoryRouter()),
    Match.exhaustive,
  )

const sectionIcon = (section: Section): Html =>
  Match.value(section).pipe(
    Match.withReturnType<Html>(),
    Match.when('Classifiers', () => Icon.tags('')),
    Match.when('Define new', () => Icon.plus('')),
    Match.when('Run tests', () => Icon.flaskConical('')),
    Match.when('Test with history', () => Icon.clock('')),
    Match.exhaustive,
  )

const sectionNav = (current: Section, h: HtmlBuilder<Message>): Html =>
  Nav.view<Message, Section>(
    {
      items: SECTIONS,
      ariaLabel: 'Classifiers sections',
      orientation: 'vertical',
      toHref: sectionHref,
      isItemCurrent: section => section === current,
      itemToContent: section => [section],
      itemToIcon: sectionIcon,
      className: SECTION_NAV_CLASS_NAME,
      itemClassName: SECTION_LINK_CLASS_NAME,
    },
    h,
  )

// THE NOTICE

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

const textLink = (href: string, text: string, h: HtmlBuilder<Message>): Html =>
  h.a([h.Href(href), h.Class(TEXT_LINK_CLASS_NAME)], [text])

const queuedTitle = (count: number): string =>
  Match.value(count).pipe(
    Match.when(0, () => 'Nothing to update'),
    Match.when(1, () => 'Updating 1 answer'),
    Match.orElse(() => `Updating ${count} answers`),
  )

const queuedDescription = (
  model: Model,
  id: ClassifierId,
  count: number,
): string =>
  count === 0
    ? `Every answer of ${nameOf(model, id)} is up to date.`
    : `Robotina is answering them again with the new version of ${nameOf(model, id)}.`

/** After a save the person's next question is whether it works, so the notice points at the two ways to find out. */
const savedDescription = (
  classifier: Classifier,
  isNew: boolean,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html | string> => [
  isNew
    ? 'New messages get an answer from now on. See if it answers well: '
    : 'See if it still answers well: ',
  textLink(
    classifierTestsHref(Option.some(classifier.id)),
    isNew ? 'add some tests' : 'run its tests',
    h,
  ),
  ' or ',
  textLink(classifierHistoryRouter(), 'try it on your past messages', h),
  '.',
]

const notice = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(model.maybeNotice, {
    onNone: () => h.empty,
    onSome: current =>
      Notice.match<Html>(current, {
        Saved: ({ classifier, isNew }) =>
          Alert.view(
            {
              role: 'status',
              icon: Icon.check(''),
              title: [`${classifier.name} is saved`],
              description: savedDescription(classifier, isNew, h),
              action: dismissButton(h),
            },
            h,
          ),
        ExamplesLoaded: () =>
          Alert.view(
            {
              role: 'status',
              icon: Icon.check(''),
              title: ['The Dunder Mifflin examples are ready'],
              description: [
                'One classifier of each kind, with their tests. ',
                textLink(classifierTestsHref(), 'Run the tests', h),
                ' or ',
                textLink(
                  classifierEditRouter({ id: ExampleSet.FIRST_ID }),
                  'open Department',
                  h,
                ),
                ' to see how one is written. Delete them whenever you like.',
              ],
              action: dismissButton(h),
            },
            h,
          ),
        Deleted: ({ name }) =>
          Alert.view(
            {
              role: 'status',
              icon: Icon.check(''),
              title: [`${name} is deleted`],
              action: dismissButton(h),
            },
            h,
          ),
        Queued: ({ id, count }) =>
          Alert.view(
            {
              role: 'status',
              icon: Icon.check(''),
              title: [queuedTitle(count)],
              description: [queuedDescription(model, id, count)],
              action: dismissButton(h),
            },
            h,
          ),
        Failed: ({ reason }) =>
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
      }),
  })

// ADVANCED

const MODEL_SELECT_ID = 'classification-model'

const NOT_DOWNLOADED = ' (not downloaded)'

const isEngineReady = (engine: EngineState): boolean =>
  EngineState.matchOrElse<boolean>(engine, { Ready: () => true }, () => false)

/** The downloaded models of the pipeline in the catalogue's order, and the chosen one even when it is not. */
const modelChoices = (
  chosen: string,
  downloaded: ReadonlyArray<string>,
): ReadonlyArray<Readonly<{ modelId: string; isDownloaded: boolean }>> =>
  pipe(
    DECISION_MODEL_IDS,
    Array.filter(
      modelId => modelId === chosen || Array.contains(downloaded, modelId),
    ),
    Array.map(modelId => ({
      modelId,
      isDownloaded: Array.contains(downloaded, modelId),
    })),
  )

const modelsLink = (text: string, h: HtmlBuilder<Message>): Html =>
  textLink(settingsModelsRouter({ kind: 'decision' }), text, h)

const modelDescription = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html | string> =>
  Option.match(model.maybeDownloaded, {
    onNone: () => [
      isEngineReady(inputs.engine)
        ? 'Checking which models are downloaded…'
        : 'Waiting for the engine to say which models are downloaded.',
    ],
    onSome: downloaded =>
      Array.isReadonlyArrayEmpty(downloaded)
        ? ['Download one on the ', modelsLink('Models page', h), '.']
        : [
            'The model that answers your questions. kev 0.6B answers in well under a second; kev 4B is more accurate and needs a capable GPU. Download others on the ',
            modelsLink('Models page', h),
            '.',
          ],
  })

const modelSelect = (
  model: Model,
  settings: AppSettings,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const chosen = decisionModelId(settings)

  return Select.view(
    {
      id: MODEL_SELECT_ID,
      value: chosen,
      onChange: modelId => Message.SelectedDecisionModel({ modelId }),
      isDisabled:
        isSavingSettings(model) || Option.isNone(model.maybeDownloaded),
      label: ['Decision model'],
      description: modelDescription(model, inputs, h),
      children: Array.map(
        modelChoices(
          chosen,
          Option.getOrElse(model.maybeDownloaded, () => []),
        ),
        ({ modelId, isDownloaded }) =>
          Select.option(
            {
              value: modelId,
              children: [
                `${modelName(modelId)}${isDownloaded ? '' : NOT_DOWNLOADED}`,
              ],
            },
            h,
          ),
      ),
    },
    h,
  )
}

const settingsFailure = (model: Model, h: HtmlBuilder<Message>): Html =>
  SettingsSave.matchOrElse<Html>(
    model.settingsSave,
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

const advanced = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(model.maybeSettings, {
    onNone: () => h.empty,
    onSome: settings =>
      Disclosure.accordion(
        {
          children: [
            Disclosure.view(
              {
                id: 'classifiers-advanced',
                isOpen: model.isAdvancedOpen,
                onToggle: isOpen => Message.ToggledAdvanced({ isOpen }),
                label: ['Advanced'],
                children: [
                  h.div(
                    [h.Class('flex flex-col gap-3 pt-1')],
                    [
                      modelSelect(model, settings, inputs, h),
                      settingsFailure(model, h),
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
  })

// THE LIST

const staleLine = (count: number): string =>
  `You changed this question. ${count} past ${count === 1 ? 'message still has its answer' : 'messages still have their answers'} from before.`

const rerunButton = (
  classifier: Classifier,
  isRunning: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'sm',
      isDisabled: isRunning,
      onClick: Message.ClickedRerun({ id: classifier.id }),
      attributes: [h.AriaLabel(`Update the answers of ${classifier.name}`)],
      children: [
        isRunning
          ? Spinner.view({ size: 'sm', label: 'Updating' }, h)
          : Icon.refreshCw(''),
        'Update answers',
      ],
    },
    h,
  )

const staleFooter = (
  classifier: Classifier,
  count: number,
  isRunning: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  Item.footer(
    {
      children: [
        h.p([h.Class('text-muted-foreground')], [staleLine(count)]),
        rerunButton(classifier, isRunning, h),
      ],
    },
    h,
  )

const enabledSwitch = (
  classifier: Classifier,
  isRunning: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  Switch.view(
    {
      id: `classifier-enabled-${classifier.id}`,
      isChecked: classifier.isEnabled,
      onToggle: isChecked =>
        Message.ToggledEnabled({ id: classifier.id, isEnabled: isChecked }),
      label: ['On'],
      isDisabled: isRunning,
    },
    h,
  )

/** How the classifier's tests stand, as a link to them; with no test yet, the invitation to add one. */
const testsLink = (
  model: Model,
  classifier: Classifier,
  h: HtmlBuilder<Message>,
): Html => {
  const text = Option.getOrElse(
    describePassRate(passRate(model.tests, classifier)),
    () => 'No tests yet',
  )

  return h.a(
    [
      h.Href(classifierTestsHref(Option.some(classifier.id))),
      h.Class(TESTS_LINK_CLASS_NAME),
      h.AriaLabel(`${classifier.name} tests: ${text}`),
    ],
    [Icon.flaskConical('size-3 shrink-0'), text],
  )
}

const swatch = (classifier: Classifier, h: HtmlBuilder<Message>): Html =>
  h.span(
    [
      ...Tint.attributes(classifier.hue, h),
      h.DataAttribute('slot', 'classifier-swatch'),
      h.Class(SWATCH_CLASS_NAME),
    ],
    [Icon.tags('size-4')],
  )

const row = (
  model: Model,
  classifier: Classifier,
  staleCounts: Record<string, number>,
  isRunning: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  Item.view(
    {
      key: classifier.id,
      variant: 'outline',
      isListItem: true,
      children: [
        Item.media({ children: [swatch(classifier, h)] }, h),
        Item.content(
          {
            children: [
              h.a(
                [
                  h.Href(classifierEditRouter({ id: classifier.id })),
                  h.Class(ROW_LINK_CLASS_NAME),
                ],
                [
                  Item.title(
                    {
                      className: ROW_TITLE_CLASS_NAME,
                      children: [
                        classifier.name,
                        Badge.view(
                          {
                            variant: 'outline',
                            children: [kindLabel(classifier.kind)],
                          },
                          h,
                        ),
                      ],
                    },
                    h,
                  ),
                  Item.description({ children: [classifier.question] }, h),
                ],
              ),
              testsLink(model, classifier, h),
            ],
          },
          h,
        ),
        Item.actions(
          {
            className: ACTIONS_CLASS_NAME,
            children: [enabledSwitch(classifier, isRunning, h)],
          },
          h,
        ),
        ...Option.match(Record.get(staleCounts, classifier.id), {
          onNone: () => [],
          onSome: count => [staleFooter(classifier, count, isRunning, h)],
        }),
      ],
    },
    h,
  )

const rows = (
  model: Model,
  classifiers: ReadonlyArray<Classifier>,
  staleCounts: Record<string, number>,
  h: HtmlBuilder<Message>,
): Html =>
  Item.group(
    {
      children: Array.map(Array.sort(classifiers, byName), classifier =>
        row(model, classifier, staleCounts, isBusy(model, classifier.id), h),
      ),
    },
    h,
  )

const loadExamplesButton = (model: Model, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      isDisabled: model.isLoadingExamples,
      ...(model.isLoadingExamples
        ? {}
        : { onClick: Message.ClickedLoadExamples() }),
      children: [
        model.isLoadingExamples
          ? Spinner.view({ size: 'sm', label: 'Loading the examples' }, h)
          : Icon.sparkles(''),
        'Load the Dunder Mifflin examples',
      ],
    },
    h,
  )

const emptyList = (model: Model, h: HtmlBuilder<Message>): Html =>
  Empty.view(
    {
      className: 'border',
      children: [
        Empty.header(
          {
            children: [
              Empty.media({ variant: 'icon', children: [Icon.tags('')] }, h),
              Empty.title({ children: ['No classifiers yet'] }, h),
              Empty.description(
                {
                  children: [
                    'A classifier is a question about your messages, like “Which department is this for?” or “Is this urgent?”. Robotina answers it for every message that comes in.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Empty.content(
          {
            children: [
              h.a(
                [
                  h.Href(classifierNewRouter()),
                  h.Class(Button.className({ variant: 'default' })),
                ],
                [Icon.plus(''), 'Define your first classifier'],
              ),
              loadExamplesButton(model, h),
              h.p(
                [h.Class(Typography.muted)],
                [
                  'Not sure where to start? The examples show how it all works.',
                ],
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const loadingList = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class('flex flex-col gap-4'),
      h.Role('status'),
      h.AriaLabel('Loading the classifiers'),
      h.AriaBusy(true),
    ],
    Array.makeBy(3, index =>
      h.keyed('div')(
        `skeleton-${index}`,
        [],
        [Skeleton.view({ className: 'h-16 w-full' }, h)],
      ),
    ),
  )

const loadFailure = (reason: string, h: HtmlBuilder<Message>): Html =>
  Alert.view(
    {
      variant: 'destructive',
      className: 'has-data-[slot=alert-action]:pr-24',
      icon: Icon.triangleAlert(''),
      title: ['The classifiers could not be read'],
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

const listContent = (model: Model, h: HtmlBuilder<Message>): Html =>
  Loaded.match<Html>(model.loaded, {
    Idle: () => loadingList(h),
    Loading: () => loadingList(h),
    Loaded: ({ classifiers, staleCounts }) =>
      Array.match(classifiers, {
        onEmpty: () => emptyList(model, h),
        onNonEmpty: nonEmpty => rows(model, nonEmpty, staleCounts, h),
      }),
    Failed: ({ reason }) => loadFailure(reason, h),
  })

const hasClassifiers = (model: Model): boolean =>
  Array.isReadonlyArrayNonEmpty(classifiersOf(model))

const listPage = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-4')],
    [
      hasClassifiers(model) ? Status.view(inputs.classification, h) : h.empty,
      notice(model, h),
      listContent(model, h),
      advanced(model, inputs, h),
    ],
  )

// THE EDITOR

const backLink = (h: HtmlBuilder<Message>): Html =>
  h.a(
    [
      h.Href(listAddress),
      h.Class(
        Button.className({
          variant: 'ghost',
          size: 'sm',
          className: '-ml-2 self-start',
        }),
      ),
    ],
    [Icon.arrowLeft(''), 'Classifiers'],
  )

const notFound = (h: HtmlBuilder<Message>): Html =>
  Alert.view(
    {
      icon: Icon.triangleAlert(''),
      title: ['This classifier no longer exists'],
      description: [
        'It may have been deleted. ',
        textLink(listAddress, 'See all classifiers', h),
      ],
    },
    h,
  )

/** What the list's state says while a child page's model is not there: loading, the classifier is gone, or the read failed. */
const missingContent = (model: Model, h: HtmlBuilder<Message>): Html =>
  Loaded.match<Html>(model.loaded, {
    Idle: () => loadingList(h),
    Loading: () => loadingList(h),
    Loaded: () => notFound(h),
    Failed: ({ reason }) => loadFailure(reason, h),
  })

const editorContent = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(model.maybeEditor, {
    onSome: editor =>
      h.submodel({
        slotId: 'classifier-editor',
        model: editor,
        view: Editor.view,
        viewInputs: { engine: inputs.engine },
        toParentMessage: message => Message.GotEditorMessage({ message }),
      }),
    onNone: () => missingContent(model, h),
  })

const newPage = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-4')],
    [
      h.div(
        [h.Class('flex flex-col gap-1')],
        [
          h.h2([h.Class(Typography.large)], ['Define new']),
          h.p(
            [h.Class(Typography.muted)],
            [
              'Write a question and the answers it can have. Try it on a message before you save it.',
            ],
          ),
        ],
      ),
      editorContent(model, inputs, h),
    ],
  )

const editHeading = (
  model: Model,
  id: ClassifierId,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(findClassifier(model, id), {
    onNone: () => h.h2([h.Class(Typography.large)], ['Classifier']),
    onSome: classifier =>
      h.div(
        [h.Class('flex flex-wrap items-center justify-between gap-2')],
        [
          h.h2(
            [h.Class(`${Typography.large} flex items-center gap-2`)],
            [Tint.dot(classifier.hue, h), classifier.name],
          ),
          testsLink(model, classifier, h),
        ],
      ),
  })

const editPage = (
  model: Model,
  inputs: ViewInputs,
  id: ClassifierId,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-4')],
    [backLink(h), editHeading(model, id, h), editorContent(model, inputs, h)],
  )

// THE OTHER PAGES

const testsPage = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(model.maybeTests, {
    onSome: tests =>
      h.submodel({
        slotId: 'classifier-tests',
        model: tests,
        view: Tests.view,
        viewInputs: { engine: inputs.engine },
        toParentMessage: toTestsMessage,
      }),
    onNone: () => missingContent(model, h),
  })

const historyPage = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(model.maybeHistory, {
    onSome: history =>
      h.submodel({
        slotId: 'classifier-history',
        model: history,
        view: History.view,
        viewInputs: {
          engine: inputs.engine,
          classification: inputs.classification,
          toChatHref: chatFilteredHref,
        },
        toParentMessage: toHistoryMessage,
      }),
    onNone: () => missingContent(model, h),
  })

const sectionPage = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Match.value(inputs.route).pipe(
    Match.withReturnType<Html>(),
    Match.tag('Classifiers', () => listPage(model, inputs, h)),
    Match.tag('ClassifierNew', () => newPage(model, inputs, h)),
    Match.tag('ClassifierEdit', ({ id }) => editPage(model, inputs, id, h)),
    Match.tag('ClassifierTests', () => testsPage(model, inputs, h)),
    Match.tag('ClassifierHistory', () => historyPage(model, inputs, h)),
    Match.exhaustive,
  )

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    h.div(
      [h.Class('@container flex flex-col gap-6 p-4 md:p-6')],
      [
        h.div(
          [h.Class('flex flex-col gap-1')],
          [
            h.h1([h.Class(Typography.h4)], ['Classifiers']),
            h.p([h.Class(Typography.muted)], [AREA_DESCRIPTION]),
          ],
        ),
        h.div(
          [
            h.Class(
              'grid grid-cols-[minmax(0,1fr)] items-start gap-6 @3xl:grid-cols-[11rem_minmax(0,1fr)]',
            ),
          ],
          [
            sectionNav(sectionOf(inputs.route), h),
            sectionPage(model, inputs, h),
          ],
        ),
      ],
    ),
)
