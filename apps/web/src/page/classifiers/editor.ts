import {
  Array,
  Clock,
  Effect,
  Match,
  Option,
  Record,
  Result,
  Schema,
  String,
  SubscriptionRef,
} from 'effect'
import type { AiError } from 'effect/ai'
import { Command, ManagedResource, Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { DecisionQuestions } from '@robotina/ai-transformers'
import {
  Alert,
  Button,
  Card,
  Dialog,
  Disclosure,
  Icon,
  Input,
  Progress,
  RadioGroup,
  Spinner,
  Switch,
  Textarea,
  Tint,
  Typography,
} from '@robotina/ui'

import { Engine, type EngineService, EngineState } from '../../ai/engine'
import type { ClassificationStoreError } from '../../classification/store'
import { decideOnce, isModelCached } from '../../classification/worker'
import { decisionModelId, modelName } from '../../domain/appSettings'
import { Input as ClassificationInput } from '../../domain/classificationInput'
import {
  Classifier,
  ClassifierId,
  KIND_TAGS,
  KindTag,
  tagDescription,
  tagLabel,
} from '../../domain/classifier'
import * as ClassifierColor from '../../domain/classifierColor'
import * as ClassifierDraft from '../../domain/classifierDraft'
import * as ClassifierSample from '../../domain/classifierSample'
import { clock, dayKey } from '../../domain/messageTime'
import {
  Answer,
  distribution,
  labelOf,
  maybeConfidence,
  maybeRating,
  strengthOf,
} from '../../domain/verdict'
import { settingsModelsRouter } from '../../route'
import { Database, type DatabaseService } from '../../whatsapp/database'

/**
 * The classifier editor: the Define form (name and question, the kind of
 * answer with its options, levels or yes/no descriptions, the enabled and
 * show-in-chat switches, Save and Delete) beside the try-it panel, which
 * scores a sample message against the unsaved definition. The draft keeps
 * every kind's fields, so switching kinds loses nothing until the save.
 *
 * The draft is only ever changed through `classifierDraft`'s functions. A
 * field shows its issues once the person has edited it, or after a Save
 * click on an invalid draft marks the whole form touched.
 */

// MODEL

/** What the editor opened on: a fresh classifier, or a stored one. */
export const Source = defineTaggedUnion({
  New: {},
  Existing: { classifier: Classifier },
})
export type Source = typeof Source.Type

/** The fields whose issues show once the person has touched them. */
export const FieldId = Schema.Literals([
  'name',
  'question',
  'options',
  'levels',
  'yes',
  'no',
])
export type FieldId = typeof FieldId.Type

export const SaveState = defineTaggedUnion({
  Idle: {},
  Saving: {},
  Failed: { reason: Schema.String },
})
export type SaveState = typeof SaveState.Type

export const DeleteState = defineTaggedUnion({
  Idle: {},
  Deleting: {},
  Failed: { reason: Schema.String },
})
export type DeleteState = typeof DeleteState.Type

/** Why a try could not run. */
export const TryFailure = defineTaggedUnion({
  /** The chosen decision model is not in the browser; the panel links to the Models page. */
  ModelNotDownloaded: { modelId: Schema.String },
  /** The engine is not running. */
  EngineUnavailable: {},
  Other: { reason: Schema.String },
})
export type TryFailure = typeof TryFailure.Type

export const TryState = defineTaggedUnion({
  Idle: {},
  Running: {},
  /** The model answered: the state it read and what it said. */
  Done: { input: ClassificationInput, answer: Answer },
  /** The model read the state but could not answer the question (an option list it cannot score). */
  Unanswered: { input: ClassificationInput },
  Failed: { failure: TryFailure },
})
export type TryState = typeof TryState.Type

export const Model = Schema.Struct({
  source: Source,
  draft: ClassifierDraft.Draft,
  touched: Schema.Array(FieldId),
  kindRadio: RadioGroup.Model,
  sample: ClassifierSample.Sample,
  isContextOpen: Schema.Boolean,
  isStateOpen: Schema.Boolean,
  tryState: TryState,
  save: SaveState,
  confirmDelete: Dialog.Model,
  deletion: DeleteState,
})
export type Model = typeof Model.Type

export const KIND_RADIO_ID = 'classifier-kind'

export const CONFIRM_DELETE_DIALOG_ID = 'classifier-delete-dialog'

export const init = (source: Source): Model => ({
  source,
  draft: Source.match(source, {
    New: () => ClassifierDraft.empty(),
    Existing: ({ classifier }) => ClassifierDraft.fromClassifier(classifier),
  }),
  touched: [],
  kindRadio: RadioGroup.init({ id: KIND_RADIO_ID }),
  sample: ClassifierSample.empty(),
  isContextOpen: false,
  isStateOpen: false,
  tryState: TryState.Idle(),
  save: SaveState.Idle(),
  confirmDelete: Dialog.init({
    id: CONFIRM_DELETE_DIALOG_ID,
    isAnimated: true,
  }),
  deletion: DeleteState.Idle(),
})

/** The id of the classifier being edited, if it is stored. */
export const maybeId = (model: Model): Option.Option<ClassifierId> =>
  Source.matchOrElse<Option.Option<ClassifierId>>(
    model.source,
    { Existing: ({ classifier }) => Option.some(classifier.id) },
    () => Option.none(),
  )

const maybeExisting = (model: Model): Option.Option<Classifier> =>
  Source.matchOrElse<Option.Option<Classifier>>(
    model.source,
    { Existing: ({ classifier }) => Option.some(classifier) },
    () => Option.none(),
  )

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedName: { value: Schema.String },
  UpdatedQuestion: { value: Schema.String },
  GotKindRadioMessage: { message: RadioGroup.Message },
  SelectedKind: { kind: KindTag },
  UpdatedLabel: {
    kind: ClassifierDraft.ListKind,
    index: Schema.Int,
    value: Schema.String,
  },
  UpdatedDescription: {
    kind: ClassifierDraft.ListKind,
    index: Schema.Int,
    value: Schema.String,
  },
  ClickedAddOption: { kind: ClassifierDraft.ListKind },
  ClickedRemoveOption: { kind: ClassifierDraft.ListKind, index: Schema.Int },
  ClickedMoveOption: {
    kind: ClassifierDraft.ListKind,
    index: Schema.Int,
    direction: ClassifierDraft.Direction,
  },
  UpdatedYes: { value: Schema.String },
  UpdatedNo: { value: Schema.String },
  ToggledEnabled: { isEnabled: Schema.Boolean },
  ToggledShowsInChat: { showsInChat: Schema.Boolean },
  ClickedSave: {},
  ClickedCancel: {},
  CompletedSaveClassifier: { classifier: Classifier },
  FailedSaveClassifier: { reason: Schema.String },
  ClickedDelete: {},
  GotConfirmDeleteMessage: { message: Dialog.Message },
  ClickedConfirmDelete: {},
  CompletedDeleteClassifier: { id: ClassifierId },
  FailedDeleteClassifier: { reason: Schema.String },
  UpdatedSampleText: { value: Schema.String },
  UpdatedSampleContext: { value: Schema.String },
  ToggledContext: { isOpen: Schema.Boolean },
  ToggledState: { isOpen: Schema.Boolean },
  ClickedTry: {},
  CompletedTryClassifier: {
    input: ClassificationInput,
    maybeAnswer: Schema.Option(Answer),
  },
  FailedTryClassifier: { failure: TryFailure },
})
export type Message = typeof Message.Type

/** What the page must act on: the classifier was saved or deleted, so the list changes and the editor closes. */
export const OutMessage = defineTaggedUnion({
  Saved: { classifier: Classifier },
  Deleted: { id: ClassifierId },
  /** The person gave up on what they typed. */
  Cancelled: {},
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

export type Requirements = DatabaseService | EngineService

type StoreFailure =
  | ManagedResource.ResourceNotAvailable
  | ClassificationStoreError

const DATABASE_NOT_OPEN = 'The database is not open yet.'

const MILLIS_PER_SECOND = 1000

const TRY_CLASSIFIER_ID = 'try'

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

const newId: Effect.Effect<ClassifierId> = Effect.sync(() =>
  crypto.randomUUID(),
)

/** Writes the draft as a classifier: a new one gets a fresh id, an existing one keeps its own. */
export const SaveClassifier = Command.define('SaveClassifier', {
  args: {
    draft: ClassifierDraft.Draft,
    maybeExisting: Schema.Option(Classifier),
  },
  messages: [Message.CompletedSaveClassifier, Message.FailedSaveClassifier],
  execute: ({ draft, maybeExisting: existing }) =>
    Effect.gen(function* () {
      const id = yield* Option.match(existing, {
        onNone: () => newId,
        onSome: ({ id: existingId }) => Effect.succeed(existingId),
      })
      const seconds = yield* nowSeconds
      const { classification } = yield* Database.get
      const stored = yield* SubscriptionRef.get(classification.classifiers)
      const classifier = ClassifierDraft.toClassifier(
        draft,
        id,
        existing,
        seconds,
        Array.map(stored, ({ hue }) => hue),
      )
      yield* classification.saveClassifier(classifier)

      return Message.CompletedSaveClassifier({ classifier })
    }).pipe(
      recoverStoreWith(reason => Message.FailedSaveClassifier({ reason })),
    ),
})

/** Forgets the classifier and the verdicts it produced. */
export const DeleteClassifier = Command.define('DeleteClassifier', {
  args: { id: ClassifierId },
  messages: [Message.CompletedDeleteClassifier, Message.FailedDeleteClassifier],
  execute: ({ id }) =>
    Database.get.pipe(
      Effect.flatMap(({ classification }) =>
        classification.deleteClassifier(id),
      ),
      Effect.as(Message.CompletedDeleteClassifier({ id })),
      recoverStoreWith(reason => Message.FailedDeleteClassifier({ reason })),
    ),
})

type TryMessage =
  | typeof Message.CompletedTryClassifier.Type
  | typeof Message.FailedTryClassifier.Type

const sentAtOf = (seconds: number): string =>
  `${dayKey(seconds)} ${clock(seconds)}`

/** The decision model the settings name, read when the try runs so a switch on the Classifiers page counts at once. */
const chosenModelId: Effect.Effect<
  string,
  ManagedResource.ResourceNotAvailable,
  DatabaseService
> = Database.get.pipe(
  Effect.flatMap(({ settings }) => SubscriptionRef.get(settings.settings)),
  Effect.map(decisionModelId),
)

const tryOnce = (
  engine: Engine,
  modelId: string,
  draft: ClassifierDraft.Draft,
  sample: ClassifierSample.Sample,
): Effect.Effect<TryMessage, AiError.AiError> =>
  Effect.gen(function* () {
    const isCached = yield* isModelCached(engine, modelId)
    if (!isCached) {
      return Message.FailedTryClassifier({
        failure: TryFailure.ModelNotDownloaded({ modelId }),
      })
    }

    const seconds = yield* nowSeconds
    const input = ClassifierSample.toInput(sample, sentAtOf(seconds))
    const classifier = ClassifierDraft.toClassifier(
      draft,
      TRY_CLASSIFIER_ID,
      Option.none(),
      seconds,
    )
    const answers = yield* decideOnce(engine, modelId, input, [classifier])

    return Message.CompletedTryClassifier({
      input,
      maybeAnswer: Option.flatten(Record.get(answers, TRY_CLASSIFIER_ID)),
    })
  })

const failedTry = (
  failure: TryFailure,
): typeof Message.FailedTryClassifier.Type =>
  Message.FailedTryClassifier({ failure })

/** Scores the sample against the unsaved draft with the chosen decision model: the id it is scored under is never stored. */
export const TryClassifier = Command.define('TryClassifier', {
  args: { draft: ClassifierDraft.Draft, sample: ClassifierSample.Sample },
  messages: [Message.CompletedTryClassifier, Message.FailedTryClassifier],
  execute: ({ draft, sample }) =>
    Engine.get.pipe(
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.fail(TryFailure.EngineUnavailable()),
      ),
      Effect.flatMap(engine =>
        chosenModelId.pipe(
          Effect.catchTag('ResourceNotAvailable', () =>
            Effect.fail(TryFailure.Other({ reason: DATABASE_NOT_OPEN })),
          ),
          Effect.flatMap(modelId =>
            tryOnce(engine, modelId, draft, sample).pipe(
              Effect.catch(error =>
                Effect.fail(TryFailure.Other({ reason: error.message })),
              ),
            ),
          ),
        ),
      ),
      Effect.catch(failure => Effect.succeed(failedTry(failure))),
      Effect.catchDefect(defect =>
        Effect.succeed(
          failedTry(TryFailure.Other({ reason: globalThis.String(defect) })),
        ),
      ),
    ),
})

// UPDATE

export type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage,
  Requirements
>

const KindRadio = RadioGroup.create<KindTag>()

const selectKind = (model: Model, kind: KindTag): Model =>
  modifyFields(model, {
    draft: draft => ClassifierDraft.selectKind(draft, kind),
  })

const foldKindRadio = Update.foldChild({
  update: KindRadio.update,
  read: (model: Model) => Option.some(model.kindRadio),
  write: (model: Model, nextKindRadio: RadioGroup.Model): Model =>
    modifyFields(model, { kindRadio: () => nextKindRadio }),
  toParentMessage: (message: RadioGroup.Message): Message =>
    Message.GotKindRadioMessage({ message }),
  foldOutMessage: RadioGroup.OutMessage.match<
    Update.Step<Model, Message>,
    RadioGroup.OutMessage<KindTag>
  >({
    Selected:
      ({ value }) =>
      stepModel => ({ model: selectKind(stepModel, value) }),
  }),
})

const confirmDeleteFold = {
  read: (model: Model) => Option.some(model.confirmDelete),
  write: (model: Model, nextConfirmDelete: Dialog.Model): Model =>
    modifyFields(model, { confirmDelete: () => nextConfirmDelete }),
  toParentMessage: (message: Dialog.Message): Message =>
    Message.GotConfirmDeleteMessage({ message }),
  foldOutMessage: Dialog.OutMessage.match<Update.Step<Model, Message>>({
    Opened: () => stepModel => ({ model: stepModel }),
    Closed: () => stepModel => ({ model: stepModel }),
  }),
}

const foldConfirmDelete = Update.foldChild({
  update: Dialog.update,
  ...confirmDeleteFold,
})

const openConfirmDelete = Update.foldChildStep({
  update: Dialog.open,
  ...confirmDeleteFold,
})

const closeConfirmDelete = Update.foldChildStep({
  update: Dialog.close,
  ...confirmDeleteFold,
})

const listFieldOf = (kind: ClassifierDraft.ListKind): FieldId =>
  kind === 'Choice' ? 'options' : 'levels'

const touch = (model: Model, field: FieldId): Model =>
  modifyFields(model, {
    touched: touched =>
      Array.contains(touched, field) ? touched : Array.append(touched, field),
  })

const touchAll = (model: Model): Model =>
  modifyFields(model, { touched: () => FieldId.literals })

const editDraft = (
  model: Model,
  change: (draft: ClassifierDraft.Draft) => ClassifierDraft.Draft,
): Model => modifyFields(model, { draft: change })

const editSample = (
  model: Model,
  change: (sample: ClassifierSample.Sample) => ClassifierSample.Sample,
): Model => modifyFields(model, { sample: change })

const isSaving = (model: Model): boolean =>
  SaveState.matchOrElse<boolean>(
    model.save,
    { Saving: () => true },
    () => false,
  )

const isRunning = (model: Model): boolean =>
  TryState.matchOrElse<boolean>(
    model.tryState,
    { Running: () => true },
    () => false,
  )

const canTry = (model: Model): boolean =>
  ClassifierSample.hasText(model.sample) &&
  ClassifierDraft.isValid(model.draft) &&
  !isRunning(model)

const save = (model: Model): UpdateReturn => {
  if (isSaving(model)) {
    return { model }
  }
  if (!ClassifierDraft.isValid(model.draft)) {
    return { model: touchAll(model) }
  }

  return {
    model: modifyFields(model, { save: () => SaveState.Saving() }),
    commands: [
      SaveClassifier({
        draft: model.draft,
        maybeExisting: maybeExisting(model),
      }),
    ],
  }
}

const confirmDelete = (model: Model): UpdateReturn =>
  Option.match(maybeId(model), {
    onNone: () => ({ model }),
    onSome: id =>
      Update.combine(model, [
        closeConfirmDelete,
        stepModel => ({
          model: modifyFields(stepModel, {
            deletion: () => DeleteState.Deleting(),
          }),
          commands: [DeleteClassifier({ id })],
        }),
      ]),
  })

const tryDraft = (model: Model): UpdateReturn =>
  canTry(model)
    ? {
        model: modifyFields(model, { tryState: () => TryState.Running() }),
        commands: [TryClassifier({ draft: model.draft, sample: model.sample })],
      }
    : { model }

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    UpdatedName: ({ value }) => ({
      model: touch(
        editDraft(model, draft => ClassifierDraft.setName(draft, value)),
        'name',
      ),
    }),

    UpdatedQuestion: ({ value }) => ({
      model: touch(
        editDraft(model, draft => ClassifierDraft.setQuestion(draft, value)),
        'question',
      ),
    }),

    GotKindRadioMessage: ({ message: radioMessage }) =>
      foldKindRadio(model, radioMessage),

    SelectedKind: ({ kind }) => ({ model: selectKind(model, kind) }),

    UpdatedLabel: ({ kind, index, value }) => ({
      model: touch(
        editDraft(model, draft =>
          ClassifierDraft.setLabel(draft, kind, index, value),
        ),
        listFieldOf(kind),
      ),
    }),

    UpdatedDescription: ({ kind, index, value }) => ({
      model: editDraft(model, draft =>
        ClassifierDraft.setDescription(draft, kind, index, value),
      ),
    }),

    ClickedAddOption: ({ kind }) => ({
      model: editDraft(model, draft => ClassifierDraft.addOption(draft, kind)),
    }),

    ClickedRemoveOption: ({ kind, index }) => ({
      model: editDraft(model, draft =>
        ClassifierDraft.removeOption(draft, kind, index),
      ),
    }),

    ClickedMoveOption: ({ kind, index, direction }) => ({
      model: editDraft(model, draft =>
        ClassifierDraft.moveOption(draft, kind, index, direction),
      ),
    }),

    UpdatedYes: ({ value }) => ({
      model: touch(
        editDraft(model, draft => ClassifierDraft.setYes(draft, value)),
        'yes',
      ),
    }),

    UpdatedNo: ({ value }) => ({
      model: touch(
        editDraft(model, draft => ClassifierDraft.setNo(draft, value)),
        'no',
      ),
    }),

    ToggledEnabled: ({ isEnabled }) => ({
      model: editDraft(model, draft =>
        ClassifierDraft.setEnabled(draft, isEnabled),
      ),
    }),

    ToggledShowsInChat: ({ showsInChat }) => ({
      model: editDraft(model, draft =>
        ClassifierDraft.setShowsInChat(draft, showsInChat),
      ),
    }),

    ClickedSave: () => save(model),

    ClickedCancel: () => ({ model, outMessage: OutMessage.Cancelled() }),

    CompletedSaveClassifier: ({ classifier }) => ({
      model: modifyFields(model, { save: () => SaveState.Idle() }),
      outMessage: OutMessage.Saved({ classifier }),
    }),

    FailedSaveClassifier: ({ reason }) => ({
      model: modifyFields(model, { save: () => SaveState.Failed({ reason }) }),
    }),

    ClickedDelete: () =>
      Option.match(maybeId(model), {
        onNone: () => ({ model }),
        onSome: () =>
          openConfirmDelete(
            modifyFields(model, { deletion: () => DeleteState.Idle() }),
          ),
      }),

    GotConfirmDeleteMessage: ({ message: dialogMessage }) =>
      foldConfirmDelete(model, dialogMessage),

    ClickedConfirmDelete: () => confirmDelete(model),

    CompletedDeleteClassifier: ({ id }) => ({
      model: modifyFields(model, { deletion: () => DeleteState.Idle() }),
      outMessage: OutMessage.Deleted({ id }),
    }),

    FailedDeleteClassifier: ({ reason }) => ({
      model: modifyFields(model, {
        deletion: () => DeleteState.Failed({ reason }),
      }),
    }),

    UpdatedSampleText: ({ value }) => ({
      model: editSample(model, sample =>
        modifyFields(sample, { text: () => value }),
      ),
    }),

    UpdatedSampleContext: ({ value }) => ({
      model: editSample(model, sample =>
        modifyFields(sample, { context: () => value }),
      ),
    }),

    ToggledContext: ({ isOpen }) => ({
      model: modifyFields(model, { isContextOpen: () => isOpen }),
    }),

    ToggledState: ({ isOpen }) => ({
      model: modifyFields(model, { isStateOpen: () => isOpen }),
    }),

    ClickedTry: () => tryDraft(model),

    CompletedTryClassifier: ({ input, maybeAnswer }) => ({
      model: modifyFields(model, {
        tryState: () =>
          Option.match(maybeAnswer, {
            onNone: () => TryState.Unanswered({ input }),
            onSome: answer => TryState.Done({ input, answer }),
          }),
      }),
    }),

    FailedTryClassifier: ({ failure }) => ({
      model: modifyFields(model, {
        tryState: () => TryState.Failed({ failure }),
      }),
    }),
  })

// VIEW

export type ViewInputs = Readonly<{
  engine: EngineState
}>

type Content = ReadonlyArray<Html | string>

const EDITOR_CLASS_NAME = '@container'

const GRID_CLASS_NAME =
  'grid items-start gap-6 @4xl:grid-cols-[minmax(0,1fr)_22rem]'

const COLUMN_CLASS_NAME = 'flex min-w-0 flex-col gap-6'

const SECTION_CLASS_NAME = 'flex flex-col gap-3'

const FIELDS_CLASS_NAME = 'flex flex-col gap-4'

const LIST_CLASS_NAME = 'flex flex-col gap-3'

const ROW_CLASS_NAME = 'flex flex-col gap-1'

const ROW_FIELDS_CLASS_NAME = 'flex items-start gap-2'

const ROW_INPUTS_CLASS_NAME = 'grid min-w-0 flex-1 gap-2 @md:grid-cols-2'

/** Centres the dot on the first line of inputs. */
const ROW_DOT_CLASS_NAME = 'mt-3'

const ROW_BUTTONS_CLASS_NAME = 'flex shrink-0 items-center gap-0.5 pt-0.5'

const FIELD_NO_LABEL_CLASS_NAME = 'gap-0 [&>label]:sr-only'

const CAPTION_CLASS_NAME =
  'text-[0.625rem] tracking-wide text-muted-foreground uppercase'

const NOTE_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const WARNING_CLASS_NAME =
  'flex items-start gap-1 text-xs/relaxed text-muted-foreground [&_svg]:mt-0.5 [&_svg]:size-3 [&_svg]:shrink-0'

const ERROR_CLASS_NAME = 'text-xs/relaxed text-destructive'

const ACTIONS_CLASS_NAME = 'flex flex-wrap items-center gap-2'

const LINK_CLASS_NAME = 'underline underline-offset-3 hover:text-foreground'

const PRE_CLASS_NAME =
  'max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-[0.6875rem] leading-relaxed whitespace-pre-wrap'

const RESULT_CLASS_NAME = 'flex flex-col gap-3'

const PERCENT = 100

const ONE_DECIMAL = 1

const percentOf = (probability: number): number =>
  Math.round(probability * PERCENT)

const heading = (title: string, h: HtmlBuilder<Message>): Html =>
  h.h3([h.Class(Typography.small)], [title])

const note = (children: Content, h: HtmlBuilder<Message>): Html =>
  h.p([h.Class(NOTE_CLASS_NAME)], children)

const errorLine = (reason: string, h: HtmlBuilder<Message>): Html =>
  h.p([h.Role('alert'), h.Class(ERROR_CLASS_NAME)], [reason])

// ISSUES

const fieldOfIssue = (issue: ClassifierDraft.Issue): FieldId =>
  ClassifierDraft.Issue.match<FieldId>(issue, {
    MissingName: () => 'name',
    MissingQuestion: () => 'question',
    TooFewOptions: ({ kind }) => listFieldOf(kind),
    TooManyLevels: () => 'levels',
    MissingLabel: ({ kind }) => listFieldOf(kind),
    DuplicateLabel: ({ kind }) => listFieldOf(kind),
  })

/** The issues of the fields the person has touched. */
const shownIssues = (model: Model): ReadonlyArray<ClassifierDraft.Issue> =>
  Array.filter(ClassifierDraft.issues(model.draft), issue =>
    Array.contains(model.touched, fieldOfIssue(issue)),
  )

const errorOf = (
  issues: ReadonlyArray<ClassifierDraft.Issue>,
  field: FieldId,
): Content | undefined =>
  Option.getOrUndefined(
    Option.map(
      Array.findFirst(issues, issue => fieldOfIssue(issue) === field),
      issue => [ClassifierDraft.describeIssue(issue)],
    ),
  )

const rowErrorOf = (
  issues: ReadonlyArray<ClassifierDraft.Issue>,
  kind: ClassifierDraft.ListKind,
  index: number,
): Content | undefined =>
  Option.getOrUndefined(
    Option.map(
      Array.findFirst(issues, issue =>
        ClassifierDraft.Issue.matchOrElse<boolean>(
          issue,
          {
            MissingLabel: row => row.kind === kind && row.index === index,
            DuplicateLabel: row => row.kind === kind && row.index === index,
          },
          () => false,
        ),
      ),
      issue => [ClassifierDraft.describeIssue(issue)],
    ),
  )

const listErrors = (
  issues: ReadonlyArray<ClassifierDraft.Issue>,
  kind: ClassifierDraft.ListKind,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-1')],
    Array.filterMap(issues, issue =>
      ClassifierDraft.Issue.matchOrElse<Result.Result<Html, void>>(
        issue,
        {
          TooFewOptions: few =>
            few.kind === kind
              ? Result.succeed(
                  errorLine(ClassifierDraft.describeIssue(issue), h),
                )
              : Result.failVoid,
          TooManyLevels: () =>
            kind === 'Score'
              ? Result.succeed(
                  errorLine(ClassifierDraft.describeIssue(issue), h),
                )
              : Result.failVoid,
        },
        () => Result.failVoid,
      ),
    ),
  )

const rowWarnings = (
  warnings: ReadonlyArray<ClassifierDraft.Warning>,
  kind: ClassifierDraft.ListKind,
  index: number,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [],
    Array.filterMap(warnings, warning =>
      ClassifierDraft.Warning.match<Result.Result<Html, void>>(warning, {
        CatchAllLabel: catchAll =>
          catchAll.kind === kind && catchAll.index === index
            ? Result.succeed(
                h.p(
                  [h.Role('status'), h.Class(WARNING_CLASS_NAME)],
                  [
                    Icon.triangleAlert(''),
                    ClassifierDraft.describeWarning(warning),
                  ],
                ),
              )
            : Result.failVoid,
      }),
    ),
  )

// THE QUESTION

const nameField = (model: Model, h: HtmlBuilder<Message>): Html =>
  Input.view(
    {
      id: 'classifier-name',
      value: model.draft.name,
      onInput: value => Message.UpdatedName({ value }),
      placeholder: 'Area',
      label: ['Name'],
      description: ['Short. It shows on the coloured chip in your chats.'],
      error: errorOf(shownIssues(model), 'name'),
    },
    h,
  )

const questionHint = (h: HtmlBuilder<Message>): Content => [
  h.span(
    [h.Class('block')],
    [
      'Call the text ',
      h.em([], ['message']),
      ' in your question: ',
      h.em([], ['Which part of the business is message for?']),
      ' ',
      h.em([], ['Does message need a person to answer today?']),
    ],
  ),
  h.span([h.Class('block')], ['Write it in the language of the messages.']),
]

const questionField = (model: Model, h: HtmlBuilder<Message>): Html =>
  Textarea.view(
    {
      id: 'classifier-question',
      value: model.draft.question,
      onInput: value => Message.UpdatedQuestion({ value }),
      rows: 3,
      label: ['Question'],
      description: questionHint(h),
      error: errorOf(shownIssues(model), 'question'),
    },
    h,
  )

const questionSection = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(SECTION_CLASS_NAME)],
    [
      heading('The question', h),
      h.div(
        [h.Class(FIELDS_CLASS_NAME)],
        [nameField(model, h), questionField(model, h)],
      ),
    ],
  )

// THE KIND OF ANSWER

const kindRadio = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.kindRadio.id,
    model: model.kindRadio,
    view: KindRadio.view,
    viewInputs: {
      options: KIND_TAGS,
      selectedValue: Option.some(model.draft.kind),
      ariaLabel: 'Kind of answer',
      optionToLabel: kind => [tagLabel(kind)],
      optionToDescription: kind => [tagDescription(kind)],
    },
    toParentMessage: message => Message.GotKindRadioMessage({ message }),
  })

const nounOf = (kind: ClassifierDraft.ListKind): string =>
  kind === 'Choice' ? 'Option' : 'Level'

const optionId = (
  kind: ClassifierDraft.ListKind,
  index: number,
  part: string,
): string => `classifier-option-${String.toLowerCase(kind)}-${index}-${part}`

const iconButton = (
  config: Readonly<{
    name: string
    icon: Html
    isDisabled: boolean
    onClick: Message
  }>,
  h: HtmlBuilder<Message>,
): Html =>
  Button.view(
    {
      variant: 'ghost',
      size: 'icon-sm',
      isDisabled: config.isDisabled,
      ...(config.isDisabled ? {} : { onClick: config.onClick }),
      attributes: [h.AriaLabel(config.name)],
      children: [config.icon],
    },
    h,
  )

const moveButtons = (
  kind: ClassifierDraft.ListKind,
  index: number,
  count: number,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  kind === 'Score'
    ? [
        iconButton(
          {
            name: `Move level ${index + 1} up`,
            icon: Icon.arrowUp(''),
            isDisabled: index === 0,
            onClick: Message.ClickedMoveOption({
              kind,
              index,
              direction: 'Up',
            }),
          },
          h,
        ),
        iconButton(
          {
            name: `Move level ${index + 1} down`,
            icon: Icon.arrowDown(''),
            isDisabled: index === count - 1,
            onClick: Message.ClickedMoveOption({
              kind,
              index,
              direction: 'Down',
            }),
          },
          h,
        ),
      ]
    : []

const maybeCaptionText = (
  kind: ClassifierDraft.ListKind,
  index: number,
  count: number,
): Option.Option<string> => {
  if (kind !== 'Score') {
    return Option.none()
  }
  if (index === 0) {
    return Option.some('lowest')
  }

  return index === count - 1 ? Option.some('highest') : Option.none()
}

const caption = (
  kind: ClassifierDraft.ListKind,
  index: number,
  count: number,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeCaptionText(kind, index, count), {
    onNone: () => h.empty,
    onSome: text => h.span([h.Class(CAPTION_CLASS_NAME)], [text]),
  })

const optionRow = (
  model: Model,
  kind: ClassifierDraft.ListKind,
  option: ClassifierDraft.OptionDraft,
  index: number,
  count: number,
  maybeClassifier: Option.Option<Classifier>,
  h: HtmlBuilder<Message>,
): Html => {
  const noun = nounOf(kind)

  return h.keyed('li')(
    `${kind}-${index}`,
    [h.Class(ROW_CLASS_NAME)],
    [
      caption(kind, index, count, h),
      h.div(
        [h.Class(ROW_FIELDS_CLASS_NAME)],
        [
          Option.match(maybeClassifier, {
            onNone: () => h.empty,
            onSome: ({ hue }) =>
              Tint.dot(ClassifierColor.listHue(kind, hue, index, count), h, {
                className: ROW_DOT_CLASS_NAME,
              }),
          }),
          h.div(
            [h.Class(ROW_INPUTS_CLASS_NAME)],
            [
              Input.view(
                {
                  id: optionId(kind, index, 'label'),
                  value: option.label,
                  onInput: value =>
                    Message.UpdatedLabel({ kind, index, value }),
                  placeholder: 'Answer',
                  label: [`${noun} ${index + 1} label`],
                  className: FIELD_NO_LABEL_CLASS_NAME,
                  error: rowErrorOf(shownIssues(model), kind, index),
                },
                h,
              ),
              Input.view(
                {
                  id: optionId(kind, index, 'description'),
                  value: option.description,
                  onInput: value =>
                    Message.UpdatedDescription({ kind, index, value }),
                  placeholder: 'What it looks like (optional)',
                  label: [`${noun} ${index + 1} description`],
                  className: FIELD_NO_LABEL_CLASS_NAME,
                },
                h,
              ),
            ],
          ),
          h.div(
            [h.Class(ROW_BUTTONS_CLASS_NAME)],
            [
              ...moveButtons(kind, index, count, h),
              iconButton(
                {
                  name: `Remove ${String.toLowerCase(noun)} ${index + 1}`,
                  icon: Icon.x(''),
                  isDisabled: !ClassifierDraft.canRemoveOption(
                    model.draft,
                    kind,
                  ),
                  onClick: Message.ClickedRemoveOption({ kind, index }),
                },
                h,
              ),
            ],
          ),
        ],
      ),
      rowWarnings(ClassifierDraft.warnings(model.draft), kind, index, h),
    ],
  )
}

const choiceNote = (h: HtmlBuilder<Message>): Html =>
  note(
    [
      'Leave out an ',
      h.em([], ['other']),
      ' option: Robotina tends to pick it too often. A message that fits none simply gets no strong answer.',
    ],
    h,
  )

const scoreNote = (h: HtmlBuilder<Message>): Html =>
  note(
    [
      'Three levels work better than five. If a yes/no says the same thing (',
      h.em([], ['does this need an answer today?']),
      '), it works better still.',
    ],
    h,
  )

const listEditor = (
  model: Model,
  kind: ClassifierDraft.ListKind,
  h: HtmlBuilder<Message>,
): Html => {
  const list = ClassifierDraft.listOf(model.draft, kind)
  const noun = String.toLowerCase(nounOf(kind))

  return h.div(
    [h.Class(SECTION_CLASS_NAME)],
    [
      h.ul(
        [h.Class(LIST_CLASS_NAME)],
        Array.map(list, (option, index) =>
          optionRow(
            model,
            kind,
            option,
            index,
            list.length,
            maybeExisting(model),
            h,
          ),
        ),
      ),
      listErrors(shownIssues(model), kind, h),
      h.div(
        [],
        [
          Button.view(
            {
              variant: 'outline',
              size: 'sm',
              isDisabled: !ClassifierDraft.canAddOption(model.draft, kind),
              ...(ClassifierDraft.canAddOption(model.draft, kind)
                ? { onClick: Message.ClickedAddOption({ kind }) }
                : {}),
              children: [Icon.plus(''), `Add ${noun}`],
            },
            h,
          ),
        ],
      ),
      kind === 'Choice' ? choiceNote(h) : scoreNote(h),
    ],
  )
}

const yesNoEditor = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(FIELDS_CLASS_NAME)],
    [
      Textarea.view(
        {
          id: 'classifier-yes',
          value: model.draft.yes,
          onInput: value => Message.UpdatedYes({ value }),
          rows: 2,
          label: ['What a yes looks like'],
          description: ['Optional. A sentence or two helps the model.'],
        },
        h,
      ),
      Textarea.view(
        {
          id: 'classifier-no',
          value: model.draft.no,
          onInput: value => Message.UpdatedNo({ value }),
          rows: 2,
          label: ['What a no looks like'],
          description: ['Optional.'],
        },
        h,
      ),
    ],
  )

const kindEditor = (model: Model, h: HtmlBuilder<Message>): Html =>
  Match.value(model.draft.kind).pipe(
    Match.withReturnType<Html>(),
    Match.when('Choice', () => listEditor(model, 'Choice', h)),
    Match.when('Score', () => listEditor(model, 'Score', h)),
    Match.when('YesNo', () => yesNoEditor(model, h)),
    Match.exhaustive,
  )

const kindSection = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(SECTION_CLASS_NAME)],
    [
      heading('The kind of answer', h),
      kindRadio(model, h),
      kindEditor(model, h),
    ],
  )

// SAVE

const versionNote = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(maybeExisting(model), {
    onNone: () => h.empty,
    onSome: existing =>
      ClassifierDraft.changesDefinition(model.draft, existing)
        ? Alert.view(
            {
              role: 'status',
              icon: Icon.info(''),
              description: [
                'You changed the question. Past messages keep their old answers until you update them from the list.',
              ],
            },
            h,
          )
        : h.empty,
  })

const saveButton = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isBusy = isSaving(model)
  const isDisabled = isBusy || !ClassifierDraft.isValid(model.draft)

  return Button.view(
    {
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedSave() }),
      children: isBusy
        ? [Spinner.view({ size: 'sm', label: 'Saving' }, h), 'Saving…']
        : ['Save'],
    },
    h,
  )
}

const deleteButton = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(maybeId(model), {
    onNone: () => h.empty,
    onSome: () => {
      const isBusy = DeleteState.matchOrElse<boolean>(
        model.deletion,
        { Deleting: () => true },
        () => false,
      )

      return Button.view(
        {
          variant: 'outline',
          className: 'text-destructive hover:text-destructive',
          isDisabled: isBusy,
          ...(isBusy ? {} : { onClick: Message.ClickedDelete() }),
          children: isBusy
            ? [Spinner.view({ size: 'sm', label: 'Deleting' }, h), 'Deleting…']
            : [Icon.trash(''), 'Delete'],
        },
        h,
      )
    },
  })

const saveFailure = (model: Model, h: HtmlBuilder<Message>): Html =>
  SaveState.matchOrElse<Html>(
    model.save,
    {
      Failed: ({ reason }) =>
        Alert.view(
          {
            variant: 'destructive',
            icon: Icon.triangleAlert(''),
            title: ['The classifier could not be saved'],
            description: [reason],
          },
          h,
        ),
    },
    () => h.empty,
  )

const deleteFailure = (model: Model, h: HtmlBuilder<Message>): Html =>
  DeleteState.matchOrElse<Html>(
    model.deletion,
    {
      Failed: ({ reason }) =>
        Alert.view(
          {
            variant: 'destructive',
            icon: Icon.triangleAlert(''),
            title: ['The classifier could not be deleted'],
            description: [reason],
          },
          h,
        ),
    },
    () => h.empty,
  )

const incompleteHint = (model: Model, h: HtmlBuilder<Message>): Html =>
  ClassifierDraft.isValid(model.draft)
    ? h.empty
    : h.span([h.Class(NOTE_CLASS_NAME)], ['Complete the form to save.'])

const saveSection = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class(SECTION_CLASS_NAME)],
    [
      heading('Save', h),
      Switch.view(
        {
          id: 'classifier-enabled',
          isChecked: model.draft.isEnabled,
          onToggle: isEnabled => Message.ToggledEnabled({ isEnabled }),
          label: ['On'],
          description: ['Robotina answers this for every incoming message.'],
        },
        h,
      ),
      Switch.view(
        {
          id: 'classifier-shows-in-chat',
          isChecked: model.draft.showsInChat,
          onToggle: showsInChat => Message.ToggledShowsInChat({ showsInChat }),
          label: ['Show in chat'],
          description: ['A coloured chip under each message with its answer.'],
        },
        h,
      ),
      versionNote(model, h),
      saveFailure(model, h),
      deleteFailure(model, h),
      h.div(
        [h.Class(ACTIONS_CLASS_NAME)],
        [
          saveButton(model, h),
          Button.view(
            {
              variant: 'ghost',
              onClick: Message.ClickedCancel(),
              children: ['Cancel'],
            },
            h,
          ),
          incompleteHint(model, h),
          h.div([h.Class('ml-auto')], [deleteButton(model, h)]),
        ],
      ),
    ],
  )

// THE DELETE DIALOG

const deleteDialog = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(maybeExisting(model), {
    onNone: () => h.empty,
    onSome: existing =>
      h.submodel({
        slotId: model.confirmDelete.id,
        model: model.confirmDelete,
        view: Dialog.view,
        viewInputs: {
          hasDescription: true,
          toContent: ({ title, description, initialFocus, closeButton }) => [
            Dialog.header(
              {
                children: [
                  Dialog.title(
                    {
                      attributes: title,
                      children: ['Delete this classifier?'],
                    },
                    h,
                  ),
                  Dialog.description(
                    {
                      attributes: description,
                      children: [
                        `"${existing.name}", its tests and every answer it gave are deleted from this browser. This cannot be undone.`,
                      ],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            Dialog.footer(
              {
                children: [
                  Dialog.closeButton(
                    {
                      attributes: [...closeButton, ...initialFocus],
                      children: ['Cancel'],
                    },
                    h,
                  ),
                  Button.view(
                    {
                      variant: 'destructive',
                      onClick: Message.ClickedConfirmDelete(),
                      children: [Icon.trash(''), 'Delete'],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
          ],
        },
        toParentMessage: message =>
          Message.GotConfirmDeleteMessage({ message }),
      }),
  })

// THE TRY-IT PANEL

const stateDisclosure = (
  model: Model,
  input: ClassificationInput,
  h: HtmlBuilder<Message>,
): Html =>
  Disclosure.accordion(
    {
      children: [
        Disclosure.view(
          {
            id: 'classifier-state',
            isOpen: model.isStateOpen,
            onToggle: isOpen => Message.ToggledState({ isOpen }),
            label: ['What the model read'],
            children: [
              h.pre(
                [h.Class(PRE_CLASS_NAME)],
                [DecisionQuestions.render(input)],
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const bar = (
  index: number,
  entry: Readonly<{ label: string; probability: number }>,
  maybeHue: Option.Option<number>,
  h: HtmlBuilder<Message>,
): Html => {
  const percent = percentOf(entry.probability)

  return h.keyed('li')(
    `${index}`,
    Option.match(maybeHue, {
      onNone: () => [],
      onSome: hue => Tint.attributes(hue, h),
    }),
    [
      Progress.view(
        {
          id: `classifier-try-bar-${index}`,
          value: percent,
          max: PERCENT,
          label: [entry.label],
          valueLabel: [`${percent}%`],
          ...(Option.isSome(maybeHue) ? { indicatorClassName: 'bg-tint' } : {}),
        },
        h,
      ),
    ],
  )
}

const confidenceLines = (
  answer: Answer,
  barCount: number,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Array.getSomes([
    Option.map(maybeConfidence(answer), confidence =>
      note([`Confidence ${percentOf(confidence)}%`], h),
    ),
    Option.map(maybeRating(answer), rating =>
      note(
        [`Expected level ${(rating + 1).toFixed(ONE_DECIMAL)} of ${barCount}`],
        h,
      ),
    ),
  ])

const doneResult = (
  model: Model,
  input: ClassificationInput,
  answer: Answer,
  h: HtmlBuilder<Message>,
): Html => {
  const kind = ClassifierDraft.toKind(model.draft)
  const bars = distribution(answer, kind)
  const maybeClassifier = maybeExisting(model)

  return h.div(
    [h.Role('status'), h.Class(RESULT_CLASS_NAME)],
    [
      h.p(
        [h.Class('flex items-baseline justify-between gap-2')],
        [
          h.span([h.Class(Typography.large)], [labelOf(answer)]),
          h.span(
            [h.Class(`${Typography.muted} tabular-nums`)],
            [`${percentOf(strengthOf(answer))}%`],
          ),
        ],
      ),
      h.ul(
        [h.Class('flex flex-col gap-2')],
        Array.map(bars, (entry, index) =>
          bar(
            index,
            entry,
            Option.map(maybeClassifier, ({ hue }) =>
              ClassifierColor.listHue(kind._tag, hue, index, bars.length),
            ),
            h,
          ),
        ),
      ),
      ...confidenceLines(answer, bars.length, h),
      stateDisclosure(model, input, h),
    ],
  )
}

const unansweredResult = (
  model: Model,
  input: ClassificationInput,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Role('status'), h.Class(RESULT_CLASS_NAME)],
    [
      Alert.view(
        {
          icon: Icon.info(''),
          title: ['Robotina could not answer this question'],
          description: [
            'It read the message but gave no answer. Try fewer or shorter options, or a clearer question.',
          ],
        },
        h,
      ),
      stateDisclosure(model, input, h),
    ],
  )

const modelsLink = (modelId: string, h: HtmlBuilder<Message>): Html =>
  h.a(
    [
      h.Href(settingsModelsRouter({ kind: 'decision' })),
      h.Class(LINK_CLASS_NAME),
    ],
    [`Download ${modelName(modelId)}`],
  )

const failedResult = (failure: TryFailure, h: HtmlBuilder<Message>): Html =>
  TryFailure.match<Html>(failure, {
    ModelNotDownloaded: ({ modelId }) =>
      Alert.view(
        {
          icon: Icon.triangleAlert(''),
          title: [`${modelName(modelId)} is not downloaded`],
          description: [
            'Trying a message needs the decision model in this browser. ',
            modelsLink(modelId, h),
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
          title: ['The message could not be tried'],
          description: [reason],
        },
        h,
      ),
  })

const tryResult = (model: Model, h: HtmlBuilder<Message>): Html =>
  TryState.match<Html>(model.tryState, {
    Idle: () => h.empty,
    Running: () =>
      h.p(
        [h.Role('status'), h.Class(NOTE_CLASS_NAME)],
        ['Reading the message…'],
      ),
    Done: ({ input, answer }) => doneResult(model, input, answer, h),
    Unanswered: ({ input }) => unansweredResult(model, input, h),
    Failed: ({ failure }) => failedResult(failure, h),
  })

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

const contextDisclosure = (model: Model, h: HtmlBuilder<Message>): Html =>
  Disclosure.accordion(
    {
      children: [
        Disclosure.view(
          {
            id: 'classifier-context',
            isOpen: model.isContextOpen,
            onToggle: isOpen => Message.ToggledContext({ isOpen }),
            label: ['Earlier messages'],
            children: [
              Textarea.view(
                {
                  id: 'classifier-sample-context',
                  value: model.sample.context,
                  onInput: value => Message.UpdatedSampleContext({ value }),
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

const tryButton = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const isDisabled = !canTry(model) || !isEngineReady(inputs.engine)

  return Button.view(
    {
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedTry() }),
      children: isRunning(model)
        ? [Spinner.view({ size: 'sm', label: 'Trying' }, h), 'Try']
        : [Icon.play(''), 'Try'],
    },
    h,
  )
}

const tryPanel = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title(
                {
                  className: 'flex items-center gap-1.5',
                  children: [Icon.flaskConical('size-4'), 'Try it'],
                },
                h,
              ),
              Card.description(
                {
                  children: [
                    'See how Robotina would answer a message, even before you save.',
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
                  id: 'classifier-sample',
                  value: model.sample.text,
                  onInput: value => Message.UpdatedSampleText({ value }),
                  rows: 3,
                  placeholder: 'Hola, ¿tienen turno para mañana?',
                  label: ['Message'],
                },
                h,
              ),
              contextDisclosure(model, h),
              h.div(
                [h.Class(ACTIONS_CLASS_NAME)],
                [tryButton(model, inputs, h), engineNotice(inputs.engine, h)],
              ),
              tryResult(model, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

// EDITOR

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    h.div(
      [h.Class(EDITOR_CLASS_NAME)],
      [
        h.div(
          [h.Class(GRID_CLASS_NAME)],
          [
            h.div(
              [h.Class(COLUMN_CLASS_NAME)],
              [
                questionSection(model, h),
                kindSection(model, h),
                saveSection(model, inputs, h),
              ],
            ),
            tryPanel(model, inputs, h),
          ],
        ),
        deleteDialog(model, h),
      ],
    ),
)
