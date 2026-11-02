import { Array, Effect, Match, Option, Record, Schema, Stream } from 'effect'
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

import { Protocol } from '@robotina/ai-transformers'
import type {
  TransformersError,
  TransformersErrorReason,
} from '@robotina/ai-transformers'
import {
  Alert,
  Button,
  Icon,
  Item,
  Spinner,
  Tabs,
  Typography,
} from '@robotina/ui'

import { DownloadBus, download } from '../../../ai/download'
import {
  Engine,
  type EngineService,
  EngineState,
  describeRuntime,
} from '../../../ai/engine'
import { formatBytes } from '../../../domain/bytes'
import { type Connectivity, isOnline } from '../../../domain/connectivity'
import {
  DownloadState,
  type Files,
  applyProgressEvent,
  cachedBytes,
  fromCacheCheck,
  isBusy,
  totalBytes,
} from '../../../domain/downloadState'
import * as ModelCatalogue from '../../../domain/modelCatalogue'
import * as Row from './row'

/**
 * The Models page: two tabs (language and decision models), each listing the
 * catalogue entries of its kind with what the browser holds of them, a
 * download (with progress) or remove action per row, and the storage the
 * cache takes.
 *
 * The page keeps one `DownloadState` per catalogue id. Cache checks, the
 * engine's progress events and the results of its own Commands all write to
 * it; a state that is in flight (`Downloading`, `Removing`) is never replaced
 * by a cache check. The selected kind lives in the URL, so the page asks its
 * parent to navigate instead of storing it.
 */

// MODEL

/** What the browser says about the storage of this origin, in bytes. */
export const StorageEstimate = Schema.Struct({
  usedBytes: Schema.Number,
  quotaBytes: Schema.Number,
})
export type StorageEstimate = typeof StorageEstimate.Type

/** What the cache holds of one model: whether it loads without a download, and the bytes its files take. */
export const CacheEntry = Schema.Struct({
  modelId: Schema.String,
  isCached: Schema.Boolean,
  bytes: Schema.Number,
})
export type CacheEntry = typeof CacheEntry.Type

export const Model = Schema.Struct({
  tabs: Tabs.Model,
  downloads: Schema.Record(Schema.String, DownloadState),
  maybeStorageEstimate: Schema.Option(StorageEstimate),
  maybeCacheCheckFailure: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

type Downloads = Model['downloads']

export const init = (): Model => ({
  tabs: Tabs.init({ id: 'settings-models-tabs' }),
  downloads: Record.fromIterableWith(ModelCatalogue.CATALOGUE, entry => [
    entry.id,
    DownloadState.Unknown(),
  ]),
  maybeStorageEstimate: Option.none(),
  maybeCacheCheckFailure: Option.none(),
})

// MESSAGE

/** Where a progress event came from: the app engine (a model another feature loads) or the worker of a download this page started. */
export const ProgressSource = Schema.Literals(['Engine', 'Download'])
export type ProgressSource = typeof ProgressSource.Type

export const Message = defineMessageUnion({
  GotTabsMessage: { message: Tabs.Message },
  ClickedDownload: { modelId: Schema.String },
  ClickedCancelDownload: { modelId: Schema.String },
  ClickedRemove: { modelId: Schema.String },
  ClickedRetryCheck: {},
  ClickedRestartEngine: {},
  ReceivedProgressEvent: {
    event: Protocol.ProgressEvent,
    source: ProgressSource,
  },
  CompletedCheckCache: { entries: Schema.Array(CacheEntry) },
  FailedCheckCache: { reason: Schema.String },
  CompletedDownload: { modelId: Schema.String },
  FailedDownload: { modelId: Schema.String, reason: Schema.String },
  CompletedCancelDownload: {
    modelId: Schema.String,
    outcome: Command.Interruptible.Outcome,
  },
  CompletedRemove: { modelId: Schema.String },
  FailedRemove: { modelId: Schema.String, reason: Schema.String },
  CompletedEstimateStorage: { maybeEstimate: Schema.Option(StorageEstimate) },
})
export type Message = typeof Message.Type

/** What the parent must act on: a tab was chosen, so the URL should change; or the engine should start again. */
export const OutMessage = defineTaggedUnion({
  RequestedKind: { kind: ModelCatalogue.ModelKind },
  RequestedEngineRestart: {},
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

const ENGINE_NOT_RUNNING = 'The engine is not running.'

const CACHE_CHECK_CONCURRENCY = 4

const REASON_SUMMARIES: Readonly<Record<TransformersErrorReason, string>> = {
  ModelNotFound: 'The model was not found',
  Download: 'The download failed',
  UnsupportedModel: 'This device cannot run the model',
  UnsupportedInput: 'The model cannot take that input',
  Device: 'The graphics runtime failed',
  Load: 'The model could not be loaded',
  Generation: 'The model failed while answering',
  Cache: 'The browser storage is unavailable',
  Transport: 'The engine stopped responding',
  Unknown: 'Something went wrong',
}

const describeTransformersError = (error: TransformersError): string =>
  Option.match(Option.fromNullishOr(error.detail), {
    onNone: () => REASON_SUMMARIES[error.reason],
    onSome: detail => `${REASON_SUMMARIES[error.reason]}: ${detail}`,
  })

type CommandFailure = TransformersError | ManagedResource.ResourceNotAvailable

const describeFailure = (failure: CommandFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', () => ENGINE_NOT_RUNNING),
    Match.tag('TransformersError', describeTransformersError),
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

const checkEntry = (engine: Engine, entry: ModelCatalogue.ModelEntry) =>
  Effect.all({
    isCached: engine.client.isCached(ModelCatalogue.toSpec(entry)),
    bytes: engine.cache.size(entry.id),
  }).pipe(
    Effect.map(({ isCached, bytes }) => ({
      modelId: entry.id,
      isCached,
      bytes,
    })),
  )

export const CheckCache = Command.define('CheckCache', {
  messages: [Message.CompletedCheckCache, Message.FailedCheckCache],
  execute: Engine.get.pipe(
    Effect.flatMap(engine =>
      Effect.forEach(
        ModelCatalogue.CATALOGUE,
        entry => checkEntry(engine, entry),
        { concurrency: CACHE_CHECK_CONCURRENCY },
      ),
    ),
    Effect.map(entries => Message.CompletedCheckCache({ entries })),
    recoverWith(reason => Message.FailedCheckCache({ reason })),
  ),
})

export const Download = Command.define('Download', {
  args: { modelId: Schema.String },
  messages: [Message.CompletedDownload, Message.FailedDownload],
  interrupt: { keyFields: ['modelId'], toKey: ({ modelId }) => modelId },
  execute: ({ modelId }) =>
    Option.match(ModelCatalogue.findById(modelId), {
      onNone: () =>
        Effect.succeed(
          Message.FailedDownload({ modelId, reason: 'Unknown model' }),
        ),
      onSome: entry =>
        Effect.scoped(download(ModelCatalogue.toSpec(entry))).pipe(
          Effect.as(Message.CompletedDownload({ modelId })),
          recoverWith(reason => Message.FailedDownload({ modelId, reason })),
        ),
    }),
})

/** Stops the download of `modelId`: its worker is terminated with the Command's scope. */
export const CancelDownload = ({ modelId }: Readonly<{ modelId: string }>) =>
  Download.Interrupt({ modelId }, outcome =>
    Message.CompletedCancelDownload({ modelId, outcome }),
  )

export const Remove = Command.define('Remove', {
  args: { modelId: Schema.String },
  messages: [Message.CompletedRemove, Message.FailedRemove],
  execute: ({ modelId }) =>
    Engine.get.pipe(
      Effect.flatMap(({ cache }) => cache.remove(modelId)),
      Effect.as(Message.CompletedRemove({ modelId })),
      recoverWith(reason => Message.FailedRemove({ modelId, reason })),
    ),
})

const toStorageEstimate = (
  usage: number | undefined,
  quota: number | undefined,
): Option.Option<StorageEstimate> =>
  Option.all({
    usedBytes: Option.fromNullishOr(usage),
    quotaBytes: Option.fromNullishOr(quota),
  }).pipe(Option.filter(({ quotaBytes }) => quotaBytes > 0))

export const EstimateStorage = Command.define('EstimateStorage', {
  messages: [Message.CompletedEstimateStorage],
  execute: Effect.suspend(() =>
    Option.match(Option.fromNullishOr(navigator.storage), {
      onNone: () => Effect.succeed(Option.none<StorageEstimate>()),
      onSome: storage =>
        Effect.tryPromise(() => storage.estimate()).pipe(
          Effect.map(({ usage, quota }) => toStorageEstimate(usage, quota)),
        ),
    }),
  ).pipe(
    Effect.catch(() => Effect.succeed(Option.none<StorageEstimate>())),
    Effect.catchDefect(() => Effect.succeed(Option.none<StorageEstimate>())),
    Effect.map(maybeEstimate =>
      Message.CompletedEstimateStorage({ maybeEstimate }),
    ),
  ),
})

// UPDATE

/** What the Commands and the subscription of the page run on: the app engine, and the bus the downloads publish their progress on. */
type Requirements = EngineService | DownloadBus

type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage,
  Requirements
>

type UpdateStep = Update.Step<Model, Message, Requirements>

const ModelTabs = Tabs.create<ModelCatalogue.ModelKind>()

const foldTabs = Update.foldChild({
  update: ModelTabs.update,
  read: (model: Model) => Option.some(model.tabs),
  write: (model, nextTabs) => modifyFields(model, { tabs: () => nextTabs }),
  toParentMessage: message => Message.GotTabsMessage({ message }),
  foldOutMessage: Tabs.OutMessage.match<
    Update.StepWithOutMessage<Model, Message, OutMessage>,
    Tabs.OutMessage<ModelCatalogue.ModelKind>
  >({
    Selected:
      ({ value }) =>
      stepModel => ({
        model: stepModel,
        outMessage: OutMessage.RequestedKind({ kind: value }),
      }),
  }),
})

const setDownload =
  (modelId: string, state: DownloadState): UpdateStep =>
  model => ({
    model: modifyFields(model, {
      downloads: downloads =>
        Record.has(downloads, modelId)
          ? Record.set(downloads, modelId, state)
          : downloads,
    }),
  })

const checkCache: UpdateStep = model => ({
  model,
  commands: [CheckCache()],
})

const startDownload =
  (modelId: string): UpdateStep =>
  model => ({
    model: modifyFields(model, {
      downloads: Record.set(modelId, DownloadState.Downloading({ files: {} })),
    }),
    commands: [Download({ modelId })],
  })

const startRemove =
  (modelId: string): UpdateStep =>
  model => ({
    model: modifyFields(model, {
      downloads: Record.set(modelId, DownloadState.Removing()),
    }),
    commands: [Remove({ modelId })],
  })

const withRow = (
  model: Model,
  modelId: string,
  onRow: (state: DownloadState) => UpdateReturn,
): UpdateReturn =>
  Option.match(Record.get(model.downloads, modelId), {
    onNone: () => ({ model }),
    onSome: onRow,
  })

const isInFlight = (state: DownloadState): boolean =>
  DownloadState.matchOrElse<boolean>(
    state,
    { Downloading: () => true, Removing: () => true },
    () => false,
  )

const applyCacheCheck = (
  downloads: Downloads,
  entries: ReadonlyArray<CacheEntry>,
): Downloads =>
  Array.reduce(entries, downloads, (current, { modelId, isCached, bytes }) =>
    Option.match(Record.get(current, modelId), {
      onNone: () => current,
      onSome: state =>
        isInFlight(state)
          ? current
          : Record.set(current, modelId, fromCacheCheck(isCached, bytes)),
    }),
  )

const bytesOnceDone = (modelId: string, files: Files): number =>
  totalBytes(files) > 0
    ? totalBytes(files)
    : Option.match(ModelCatalogue.findById(modelId), {
        onNone: () => 0,
        onSome: entry => entry.downloadBytes,
      })

const downloadedOnceDone = (
  modelId: string,
  state: DownloadState,
): DownloadState =>
  DownloadState.matchOrElse<DownloadState>(
    state,
    {
      Downloading: ({ files }) =>
        DownloadState.Downloaded({ bytes: bytesOnceDone(modelId, files) }),
    },
    () => state,
  )

const isRedundantReady = (
  state: DownloadState,
  event: Protocol.ProgressEvent,
): boolean => state._tag === 'Downloaded' && event._tag === 'ModelReady'

const isIgnoredEvent = (
  state: DownloadState,
  event: Protocol.ProgressEvent,
  source: ProgressSource,
): boolean =>
  Match.value(source).pipe(
    Match.withReturnType<boolean>(),
    Match.when('Engine', () => isRedundantReady(state, event)),
    Match.when('Download', () => state._tag !== 'Downloading'),
    Match.exhaustive,
  )

const applyEvent = (
  model: Model,
  state: DownloadState,
  event: Protocol.ProgressEvent,
): UpdateReturn =>
  Update.combine(model, [
    setDownload(event.modelId, applyProgressEvent(state, event)),
    ...(event._tag === 'ModelReady' ? [checkCache] : []),
  ])

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotTabsMessage: ({ message: tabsMessage }) => foldTabs(model, tabsMessage),

    ClickedDownload: ({ modelId }) =>
      withRow(model, modelId, state =>
        isBusy(state) ? { model } : startDownload(modelId)(model),
      ),

    ClickedCancelDownload: ({ modelId }) => ({
      model,
      commands: [CancelDownload({ modelId })],
    }),

    ClickedRemove: ({ modelId }) =>
      withRow(model, modelId, state =>
        isBusy(state) ? { model } : startRemove(modelId)(model),
      ),

    ClickedRetryCheck: () => checkCache(model),

    ClickedRestartEngine: () => ({
      model,
      outMessage: OutMessage.RequestedEngineRestart(),
    }),

    ReceivedProgressEvent: ({ event, source }) =>
      withRow(model, event.modelId, state =>
        isIgnoredEvent(state, event, source)
          ? { model }
          : applyEvent(model, state, event),
      ),

    CompletedCheckCache: ({ entries }) => ({
      model: modifyFields(model, {
        downloads: downloads => applyCacheCheck(downloads, entries),
        maybeCacheCheckFailure: () => Option.none(),
      }),
    }),

    FailedCheckCache: ({ reason }) => ({
      model: modifyFields(model, {
        maybeCacheCheckFailure: () => Option.some(reason),
      }),
    }),

    CompletedDownload: ({ modelId }) =>
      withRow(model, modelId, state =>
        Update.combine(model, [
          setDownload(modelId, downloadedOnceDone(modelId, state)),
          checkCache,
        ]),
      ),

    FailedDownload: ({ modelId, reason }) =>
      setDownload(modelId, DownloadState.Failed({ reason }))(model),

    CompletedCancelDownload: ({ modelId, outcome }) =>
      Command.Interruptible.Outcome.match<UpdateReturn>(outcome, {
        Interrupted: () =>
          Update.combine(model, [
            setDownload(modelId, DownloadState.NotDownloaded()),
            checkCache,
          ]),
        NotFound: () => ({ model }),
      }),

    CompletedRemove: ({ modelId }) =>
      Update.combine(model, [
        setDownload(modelId, DownloadState.NotDownloaded()),
        checkCache,
      ]),

    FailedRemove: ({ modelId, reason }) =>
      setDownload(
        modelId,
        DownloadState.Failed({
          reason: `Could not remove the files. ${reason}`,
        }),
      )(model),

    CompletedEstimateStorage: ({ maybeEstimate }) => ({
      model: modifyFields(model, {
        maybeStorageEstimate: () => maybeEstimate,
      }),
    }),
  })

/** Re-checks the cache and the storage estimate. The parent calls it when the engine becomes ready and when the page is entered; the rows are not reset. */
export const refresh = (
  model: Model,
): Update.Return<Model, Message, Requirements> => ({
  model,
  commands: [CheckCache(), EstimateStorage()],
})

// SUBSCRIPTION

const engineProgress: Stream.Stream<Message, never, EngineService> =
  Stream.unwrap(
    Engine.get.pipe(
      Effect.flatMap(({ client }) => client.progress),
      Effect.map(
        Stream.map(event =>
          Message.ReceivedProgressEvent({ event, source: 'Engine' }),
        ),
      ),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(Stream.empty),
      ),
    ),
  )

const downloadProgress: Stream.Stream<Message, never, DownloadBus> =
  Stream.unwrap(
    DownloadBus.pipe(
      Effect.flatMap(bus => bus.subscribe),
      Effect.map(
        Stream.map(event =>
          Message.ReceivedProgressEvent({ event, source: 'Download' }),
        ),
      ),
    ),
  )

const progressMessages: Stream.Stream<Message, never, Requirements> =
  Stream.merge(engineProgress, downloadProgress)

export const subscriptions = Subscription.make<Model, Message, Requirements>()(
  entry => ({
    progress: entry(
      {},
      {
        modelToDependencies: () => ({}),
        dependenciesToStream: () => progressMessages,
      },
    ),
  }),
)

// VIEW

export type ViewInputs = Readonly<{
  kind: ModelCatalogue.ModelKind
  engine: EngineState
  connectivity: Connectivity
}>

const STATUS_LINE_CLASS_NAME =
  'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/relaxed text-muted-foreground'

const FAILURE_LINE_CLASS_NAME =
  'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/relaxed text-destructive'

const tabContent = (
  kind: ModelCatalogue.ModelKind,
): ReadonlyArray<Html | string> => [
  Match.value(kind).pipe(
    Match.withReturnType<Html>(),
    Match.when('language', () => Icon.messageSquare('')),
    Match.when('decision', () => Icon.scale('')),
    Match.exhaustive,
  ),
  ModelCatalogue.kindLabel(kind),
]

const heading = (
  kind: ModelCatalogue.ModelKind,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-1')],
    [
      h.h2([h.Class(Typography.large)], [ModelCatalogue.kindLabel(kind)]),
      h.p([h.Class(Typography.muted)], [ModelCatalogue.kindDescription(kind)]),
    ],
  )

const engineLine = (engine: EngineState, h: HtmlBuilder<Message>): Html =>
  EngineState.match<Html>(engine, {
    Starting: () =>
      h.p(
        [h.Class(STATUS_LINE_CLASS_NAME)],
        [
          Spinner.view({ size: 'sm', label: 'Starting the engine' }, h),
          'Starting the engine…',
        ],
      ),
    Ready: ({ runtime }) =>
      h.p(
        [h.Class(STATUS_LINE_CLASS_NAME)],
        [
          Icon.cpu('size-3.5 shrink-0'),
          h.span(
            [],
            [
              'Runs on ',
              h.span(
                [h.Class('font-medium text-foreground')],
                [describeRuntime(runtime)],
              ),
            ],
          ),
        ],
      ),
    Failed: ({ reason }) =>
      Alert.view(
        {
          variant: 'destructive',
          className: 'has-data-[slot=alert-action]:pr-24',
          icon: Icon.triangleAlert(''),
          title: ['The engine could not start'],
          description: [reason],
          action: Button.view(
            {
              variant: 'outline',
              size: 'sm',
              onClick: Message.ClickedRestartEngine(),
              children: ['Start again'],
            },
            h,
          ),
        },
        h,
      ),
  })

const storageTotal = (model: Model): number =>
  Array.reduce(
    Record.values(model.downloads),
    0,
    (total, state) => total + Option.getOrElse(cachedBytes(state), () => 0),
  )

const quotaLabel = (
  maybeEstimate: Option.Option<StorageEstimate>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Option.match(maybeEstimate, {
    onNone: () => [],
    onSome: ({ quotaBytes }) => [
      h.span([h.AriaHidden(true)], ['·']),
      h.span([], [`of ${formatBytes(quotaBytes)} available`]),
    ],
  })

const storageLine = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class(STATUS_LINE_CLASS_NAME)],
    [
      Icon.hardDrive('size-3.5 shrink-0'),
      h.span(
        [h.Class('font-medium text-foreground')],
        [`Models use ${formatBytes(storageTotal(model))} on this device`],
      ),
      ...quotaLabel(model.maybeStorageEstimate, h),
    ],
  )

const offlineNotice = (
  connectivity: Connectivity,
  h: HtmlBuilder<Message>,
): Html =>
  isOnline(connectivity)
    ? h.empty
    : Alert.view(
        {
          role: 'status',
          icon: Icon.wifiOff(''),
          title: ["You're offline"],
          description: [
            'Downloaded models still work; new downloads wait for a connection.',
          ],
        },
        h,
      )

const cacheCheckFailure = (
  maybeReason: Option.Option<string>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeReason, {
    onNone: () => h.empty,
    onSome: reason =>
      h.p(
        [h.Class(FAILURE_LINE_CLASS_NAME)],
        [
          Icon.triangleAlert('size-3.5 shrink-0'),
          h.span([], [`Could not check the downloaded models: ${reason}`]),
          Button.view(
            {
              variant: 'ghost',
              size: 'sm',
              onClick: Message.ClickedRetryCheck(),
              children: ['Check again'],
            },
            h,
          ),
        ],
      ),
  })

const rows = (
  model: Model,
  { kind, connectivity }: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Item.group(
    {
      children: Array.map(ModelCatalogue.ofKind(kind), entry =>
        Row.view(
          {
            entry,
            state: Option.getOrElse(Record.get(model.downloads, entry.id), () =>
              DownloadState.Unknown(),
            ),
            connectivity,
            onDownload: Message.ClickedDownload({ modelId: entry.id }),
            onCancel: Message.ClickedCancelDownload({ modelId: entry.id }),
            onRemove: Message.ClickedRemove({ modelId: entry.id }),
          },
          h,
        ),
      ),
    },
    h,
  )

const panel = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  heading(inputs.kind, h),
  h.div(
    [h.Class('flex flex-col gap-2')],
    [engineLine(inputs.engine, h), storageLine(model, h)],
  ),
  offlineNotice(inputs.connectivity, h),
  cacheCheckFailure(model.maybeCacheCheckFailure, h),
  rows(model, inputs, h),
]

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    h.submodel({
      slotId: model.tabs.id,
      model: model.tabs,
      view: ModelTabs.view,
      viewInputs: {
        tabs: ModelCatalogue.MODEL_KINDS,
        selectedValue: inputs.kind,
        ariaLabel: 'Kinds of models',
        tabToContent: tabContent,
        panelToContent: () => panel(model, inputs, h),
        panelClassName: 'flex flex-col gap-4 pt-2',
      },
      toParentMessage: message => Message.GotTabsMessage({ message }),
    }),
)
