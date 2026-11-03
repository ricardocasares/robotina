import {
  Array,
  Effect,
  Match,
  Option,
  Record,
  Schema,
  SubscriptionRef,
} from 'effect'
import { Command, ManagedResource, Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Alert,
  Badge,
  Button,
  Empty,
  Icon,
  Item,
  Skeleton,
  Spinner,
  Switch,
  Typography,
} from '@robotina/ui'

import type { EngineService, EngineState } from '../../../ai/engine'
import { ClassificationStoreError } from '../../../classification/store'
import { MODEL_NOT_DOWNLOADED } from '../../../classification/worker'
import { ClassificationState } from '../../../domain/classificationState'
import {
  Classifier,
  ClassifierId,
  byName,
  findById,
  kindLabel,
} from '../../../domain/classifier'
import {
  type ClassifiersRoute,
  settingsClassifierNewRouter,
  settingsClassifierRouter,
  settingsClassifiersRouter,
  settingsModelsRouter,
} from '../../../route'
import { Database, type DatabaseService } from '../../../whatsapp/database'
import * as Editor from './editor'

/**
 * The Classifiers section of the settings area: the list of the person's
 * classifiers (name, kind, the enabled switch, a stale notice with Re-run
 * when verdicts lag the version), the worker's status line, and the editor
 * for the classifier the route names. The list is read from the store on
 * entry and after every change the page makes; the editor is a Submodel
 * built from the route's target once the list is loaded.
 *
 * The editor is synced from the target and the list after every entry and
 * every load: a reload never discards an editor that is already open for
 * the same target, so edits survive the list being read again.
 */

// MODEL

/** What the route asks the editor to open. */
export const Target = defineTaggedUnion({
  New: {},
  Existing: { id: ClassifierId },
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
  Queued: { id: ClassifierId, count: Schema.Int },
  Failed: { reason: Schema.String },
})
export type Notice = typeof Notice.Type

export const Model = Schema.Struct({
  loaded: Loaded,
  maybeTarget: Schema.Option(Target),
  maybeEditor: Schema.Option(Editor.Model),
  /** Classifiers with an enable toggle or a re-run in flight. */
  busy: Schema.Array(ClassifierId),
  maybeNotice: Schema.Option(Notice),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  loaded: Loaded.Idle(),
  maybeTarget: Option.none(),
  maybeEditor: Option.none(),
  busy: [],
  maybeNotice: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotEditorMessage: { message: Editor.Message },
  ToggledEnabled: { id: ClassifierId, isEnabled: Schema.Boolean },
  ClickedRerun: { id: ClassifierId },
  ClickedRetryLoad: {},
  ClickedDismissNotice: {},
  CompletedLoadClassifiers: {
    classifiers: Schema.Array(Classifier),
    staleCounts: Schema.Record(Schema.String, Schema.Int),
  },
  FailedLoadClassifiers: { reason: Schema.String },
  CompletedUpdateClassifier: { classifier: Classifier },
  FailedUpdateClassifier: { id: ClassifierId, reason: Schema.String },
  CompletedRequeueStale: { id: ClassifierId, count: Schema.Int },
  FailedRequeueStale: { id: ClassifierId, reason: Schema.String },
})
export type Message = typeof Message.Type

/** What the root must act on: the page wants another address shown (the list after a save or a delete). */
export const OutMessage = defineTaggedUnion({
  RequestedNavigate: { href: Schema.String },
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

const DATABASE_NOT_OPEN = 'The database is not open yet.'

type CommandFailure =
  | ManagedResource.ResourceNotAvailable
  | ClassificationStoreError

const describeFailure = (failure: CommandFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', () => DATABASE_NOT_OPEN),
    Match.tag('ClassificationStoreError', ({ reason }) => reason),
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

/** Reads the classifiers and how many verdicts of each lag its version. */
export const LoadClassifiers = Command.define('LoadClassifiers', {
  messages: [Message.CompletedLoadClassifiers, Message.FailedLoadClassifiers],
  execute: Database.get.pipe(
    Effect.flatMap(({ classification }) =>
      Effect.all({
        classifiers: SubscriptionRef.get(classification.classifiers),
        staleCounts: classification.staleCounts,
      }),
    ),
    Effect.map(({ classifiers, staleCounts }) =>
      Message.CompletedLoadClassifiers({ classifiers, staleCounts }),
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
    Match.tag('SettingsClassifiers', () => Option.none()),
    Match.tag('SettingsClassifierNew', () => Option.some(Target.New())),
    Match.tag('SettingsClassifier', ({ id }) =>
      Option.some(Target.Existing({ id })),
    ),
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

/** The editor the target asks for: the open one when it is already for that target, else one built from the list. */
const editorFor = (model: Model): Option.Option<Editor.Model> =>
  Option.flatMap(model.maybeTarget, target =>
    Target.match(target, {
      New: () =>
        isEditorFor(model.maybeEditor, Option.none())
          ? model.maybeEditor
          : Option.some(Editor.init(Editor.Source.New())),
      Existing: ({ id }) =>
        isEditorFor(model.maybeEditor, Option.some(id))
          ? model.maybeEditor
          : Option.map(findClassifier(model, id), classifier =>
              Editor.init(Editor.Source.Existing({ classifier })),
            ),
    }),
  )

const syncEditor: UpdateStep = model => ({
  model: modifyFields(model, { maybeEditor: () => editorFor(model) }),
})

/** What the list shows while it is read again: what it holds stays, an unread or failed list reads as loading. */
const reading = (loaded: Loaded): Loaded =>
  Loaded.matchOrElse<Loaded>(loaded, { Loaded: () => loaded }, () =>
    Loaded.Loading(),
  )

const loadClassifiers: UpdateStep = model => ({
  model: modifyFields(model, { loaded: reading }),
  commands: [LoadClassifiers()],
})

const setTarget =
  (maybeTarget: Option.Option<Target>): UpdateStep =>
  model => ({ model: modifyFields(model, { maybeTarget: () => maybeTarget }) })

const listAddress = settingsClassifiersRouter()

const savedClassifier =
  (
    classifier: Classifier,
  ): Update.StepWithOutMessage<Model, Message, OutMessage, Requirements> =>
  stepModel => ({
    model: modifyClassifiers(stepModel, classifiers =>
      upsertClassifier(classifiers, classifier),
    ),
    commands: [LoadClassifiers()],
    outMessage: OutMessage.RequestedNavigate({ href: listAddress }),
  })

const deletedClassifier =
  (
    id: ClassifierId,
  ): Update.StepWithOutMessage<Model, Message, OutMessage, Requirements> =>
  stepModel => ({
    model: modifyStaleCounts(
      modifyClassifiers(stepModel, classifiers =>
        removeClassifier(classifiers, id),
      ),
      staleCounts => Record.remove(staleCounts, id),
    ),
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
  }),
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

    CompletedLoadClassifiers: ({ classifiers, staleCounts }) =>
      syncEditor(
        modifyFields(model, {
          loaded: () => Loaded.Loaded({ classifiers, staleCounts }),
        }),
      ),

    FailedLoadClassifiers: ({ reason }) => ({
      model: modifyFields(model, { loaded: () => Loaded.Failed({ reason }) }),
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
  })

/**
 * The route named one of the section's addresses: the editor opens on the
 * classifier it names (once the list is loaded) or closes, and the list is
 * read again. The root calls it on every entry.
 */
export const enterRoute = (
  model: Model,
  route: ClassifiersRoute,
): Update.Return<Model, Message, Requirements> =>
  Update.combine(model, [
    setTarget(targetOf(route)),
    syncEditor,
    loadClassifiers,
  ])

/** Reads the list and the stale counts again. The root calls it when the database becomes ready while the section is shown. */
export const refresh = (
  model: Model,
): Update.Return<Model, Message, Requirements> => loadClassifiers(model)

// VIEW

export type ViewInputs = Readonly<{
  route: ClassifiersRoute
  classification: ClassificationState
  engine: EngineState
}>

const STATUS_LINE_CLASS_NAME =
  'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/relaxed text-muted-foreground'

const FAILED_STATUS_LINE_CLASS_NAME =
  'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/relaxed text-destructive'

const TEXT_LINK_CLASS_NAME =
  'font-medium text-primary underline-offset-4 hover:underline'

const ROW_LINK_CLASS_NAME =
  'group/row-link flex min-w-0 flex-col gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30'

const ROW_TITLE_CLASS_NAME = 'group-hover/row-link:underline'

const ACTIONS_CLASS_NAME = 'max-sm:basis-full max-sm:justify-end'

const DESCRIPTION = 'The questions Robotina asks of every incoming message.'

const newClassifierLink = (h: HtmlBuilder<Message>): Html =>
  h.a(
    [
      h.Href(settingsClassifierNewRouter()),
      h.Class(Button.className({ variant: 'default' })),
    ],
    [Icon.plus(''), 'New classifier'],
  )

const isEmptyList = (model: Model): boolean =>
  Loaded.matchOrElse<boolean>(
    model.loaded,
    { Loaded: ({ classifiers }) => Array.isReadonlyArrayEmpty(classifiers) },
    () => false,
  )

const listHeader = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap items-start justify-between gap-3')],
    [
      h.div(
        [h.Class('flex flex-col gap-1')],
        [
          h.h2([h.Class(Typography.large)], ['Classifiers']),
          h.p([h.Class(Typography.muted)], [DESCRIPTION]),
        ],
      ),
      isEmptyList(model) ? h.empty : newClassifierLink(h),
    ],
  )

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

const queuedTitle = (count: number): string =>
  Match.value(count).pipe(
    Match.when(0, () => 'Nothing to score again'),
    Match.when(1, () => 'Queued 1 message'),
    Match.orElse(() => `Queued ${count} messages`),
  )

const queuedDescription = (
  model: Model,
  id: ClassifierId,
  count: number,
): string =>
  count === 0
    ? `Every verdict of ${nameOf(model, id)} is up to date.`
    : `Robotina will score them again with the current version of ${nameOf(model, id)}.`

const notice = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(model.maybeNotice, {
    onNone: () => h.empty,
    onSome: current =>
      Notice.match<Html>(current, {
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

const staleLine = (count: number): string =>
  `${count} ${count === 1 ? 'message' : 'messages'} scored with the previous version`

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
      attributes: [h.AriaLabel(`Re-run ${classifier.name}`)],
      children: [
        isRunning
          ? Spinner.view({ size: 'sm', label: 'Re-running' }, h)
          : Icon.refreshCw(''),
        'Re-run',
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
      label: ['Enabled'],
      isDisabled: isRunning,
    },
    h,
  )

const row = (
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
        Item.media({ variant: 'icon', children: [Icon.tags('')] }, h),
        Item.content(
          {
            children: [
              h.a(
                [
                  h.Href(settingsClassifierRouter({ id: classifier.id })),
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
        row(classifier, staleCounts, isBusy(model, classifier.id), h),
      ),
    },
    h,
  )

const emptyList = (h: HtmlBuilder<Message>): Html =>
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
                    'Write a question about your messages and Robotina scores every incoming one.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Empty.content({ children: [newClassifierLink(h)] }, h),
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
        onEmpty: () => emptyList(h),
        onNonEmpty: nonEmpty => rows(model, nonEmpty, staleCounts, h),
      }),
    Failed: ({ reason }) => loadFailure(reason, h),
  })

const listPage = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-4')],
    [
      listHeader(model, h),
      statusLine(inputs.classification, h),
      notice(model, h),
      listContent(model, h),
    ],
  )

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

const headingOf = (model: Model, route: ClassifiersRoute): string =>
  Match.value(route).pipe(
    Match.withReturnType<string>(),
    Match.tag('SettingsClassifiers', () => 'Classifiers'),
    Match.tag('SettingsClassifierNew', () => 'New classifier'),
    Match.tag('SettingsClassifier', ({ id }) =>
      Option.match(findClassifier(model, id), {
        onNone: () => 'Classifier',
        onSome: ({ name }) => name,
      }),
    ),
    Match.exhaustive,
  )

const notFound = (h: HtmlBuilder<Message>): Html =>
  Alert.view(
    {
      icon: Icon.triangleAlert(''),
      title: ['This classifier no longer exists'],
      description: [
        'It may have been deleted. ',
        h.a(
          [h.Href(listAddress), h.Class(TEXT_LINK_CLASS_NAME)],
          ['See all classifiers'],
        ),
      ],
    },
    h,
  )

const editorSlot = (
  editor: Editor.Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: 'classifier-editor',
    model: editor,
    view: Editor.view,
    viewInputs: { engine: inputs.engine, listHref: listAddress },
    toParentMessage: message => Message.GotEditorMessage({ message }),
  })

const editorContent = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(model.maybeEditor, {
    onSome: editor => editorSlot(editor, inputs, h),
    onNone: () =>
      Loaded.match<Html>(model.loaded, {
        Idle: () => loadingList(h),
        Loading: () => loadingList(h),
        Loaded: () => notFound(h),
        Failed: ({ reason }) => loadFailure(reason, h),
      }),
  })

const editorPage = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-4')],
    [
      backLink(h),
      h.h2([h.Class(Typography.large)], [headingOf(model, inputs.route)]),
      editorContent(model, inputs, h),
    ],
  )

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    Match.value(inputs.route).pipe(
      Match.withReturnType<Html>(),
      Match.tag('SettingsClassifiers', () => listPage(model, inputs, h)),
      Match.tag('SettingsClassifierNew', 'SettingsClassifier', () =>
        editorPage(model, inputs, h),
      ),
      Match.exhaustive,
    ),
)
