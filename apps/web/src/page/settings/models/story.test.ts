import {
  Array,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Order,
  Record,
  Ref,
  Stream,
} from 'effect'
import { Command as FoldkitCommand } from 'foldkit'
import {
  Command,
  expectNoOutMessage,
  expectOutMessage,
  given,
  message,
  model,
  story,
} from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  ModelCache,
  TransformersClient,
  transformersError,
} from '@robotina/ai-transformers'
import type { CachedFile, Protocol } from '@robotina/ai-transformers'
import { FakeClient } from '@robotina/ai-transformers/testing'
import { Tabs } from '@robotina/ui'

import { DownloadBus, type DownloadBusService } from '../../../ai/download'
import { Engine, type EngineService } from '../../../ai/engine'
import { DownloadState } from '../../../domain/downloadState'
import * as ModelCatalogue from '../../../domain/modelCatalogue'
import {
  type CacheEntry,
  CancelDownload,
  CheckCache,
  Download,
  EstimateStorage,
  Message,
  type Model,
  OutMessage,
  type ProgressSource,
  Remove,
  init,
  refresh,
  subscriptions,
  update,
} from './page'

const mocks = vi.hoisted(() => ({ download: vi.fn() }))

vi.mock('../../../ai/download', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../ai/download')>()),
  download: mocks.download,
}))

const SMOL = 'HuggingFaceTB/SmolLM2-360M-Instruct'
const QWEN = 'onnx-community/Qwen3-0.6B-ONNX'
const KEV = 'onnx-community/kev-0.6b-ONNX'

const Interrupted = FoldkitCommand.Interruptible.Outcome.Interrupted()
const NotFound = FoldkitCommand.Interruptible.Outcome.NotFound()

const SMOL_BYTES = 273_000_000
const CACHED_BYTES = 271_000_000
const MODEL_FILE = 'onnx/model_q4f16.onnx'

const withDownloads = (
  states: Readonly<Record<string, DownloadState>>,
): Model =>
  modifyFields(init(), {
    downloads: downloads =>
      Record.union(downloads, states, (_, latest) => latest),
  })

const stateOf = (current: Model, modelId: string): DownloadState | undefined =>
  Option.getOrUndefined(Record.get(current.downloads, modelId))

const cacheEntry = (
  modelId: string,
  isCached: boolean,
  bytes: number,
): CacheEntry => ({ modelId, isCached, bytes })

const fileProgress = (
  modelId: string,
  loaded: number,
  total: number,
): Protocol.ProgressEvent => ({
  _tag: 'FileProgress',
  modelId,
  file: MODEL_FILE,
  loaded,
  total,
})

const modelReady = (modelId: string): Protocol.ProgressEvent => ({
  _tag: 'ModelReady',
  modelId,
  info: FakeClient.defaultInfo({ modelId, task: 'text-generation' }),
})

const downloadingHalf = DownloadState.Downloading({
  files: { [MODEL_FILE]: { loaded: 100, total: 200 } },
})

describe('init', () => {
  test('lists every catalogue model as unknown', () => {
    const { downloads } = init()

    expect(Array.sort(Record.keys(downloads), Order.String)).toEqual(
      Array.sort(
        Array.map(ModelCatalogue.CATALOGUE, entry => entry.id),
        Order.String,
      ),
    )
    expect(
      Array.every(Record.values(downloads), state => state._tag === 'Unknown'),
    ).toBe(true)
  })

  test('knows no storage estimate and no cache failure yet', () => {
    const initial = init()

    expect(initial.maybeStorageEstimate).toEqual(Option.none())
    expect(initial.maybeCacheCheckFailure).toEqual(Option.none())
  })
})

describe('Download', () => {
  test('starts at once, shows the catalogue size once it completes, then the size in the cache', () => {
    story(
      update,
      given(withDownloads({ [SMOL]: DownloadState.NotDownloaded() })),
      message(Message.ClickedDownload({ modelId: SMOL })),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(
          DownloadState.Downloading({ files: {} }),
        )
      }),
      Command.expectExact(Download({ modelId: SMOL })),
      Command.resolve(Download, Message.CompletedDownload({ modelId: SMOL })),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(
          DownloadState.Downloaded({ bytes: SMOL_BYTES }),
        )
      }),
      Command.expectExact(CheckCache),
      Command.resolve(
        CheckCache,
        Message.CompletedCheckCache({
          entries: [cacheEntry(SMOL, true, CACHED_BYTES)],
        }),
      ),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(
          DownloadState.Downloaded({ bytes: CACHED_BYTES }),
        )
      }),
    )
  })

  test('completing after progress was reported keeps the bytes that were reported', () => {
    story(
      update,
      given(withDownloads({ [SMOL]: downloadingHalf })),
      message(Message.CompletedDownload({ modelId: SMOL })),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(
          DownloadState.Downloaded({ bytes: 200 }),
        )
      }),
      Command.resolve(
        CheckCache,
        Message.CompletedCheckCache({
          entries: [cacheEntry(SMOL, true, CACHED_BYTES)],
        }),
      ),
    )
  })

  test('a failed row is retried the same way', () => {
    story(
      update,
      given(
        withDownloads({ [SMOL]: DownloadState.Failed({ reason: 'offline' }) }),
      ),
      message(Message.ClickedDownload({ modelId: SMOL })),
      model(current => {
        expect(stateOf(current, SMOL)?._tag).toBe('Downloading')
      }),
      Command.expectExact(Download({ modelId: SMOL })),
      Command.resolve(
        Download,
        Message.FailedDownload({
          modelId: SMOL,
          reason: 'The download failed',
        }),
      ),
    )
  })

  test.each([
    ['unknown', DownloadState.Unknown()],
    ['downloading', DownloadState.Downloading({ files: {} })],
    ['removing', DownloadState.Removing()],
  ])('does nothing while the row is %s', (_, state) => {
    const start = withDownloads({ [SMOL]: state })

    story(
      update,
      given(start),
      message(Message.ClickedDownload({ modelId: SMOL })),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })

  test('does nothing for a model outside the catalogue', () => {
    const start = init()

    story(
      update,
      given(start),
      message(Message.ClickedDownload({ modelId: 'someone/else' })),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })

  test('a failure leaves the reason on the row', () => {
    story(
      update,
      given(withDownloads({ [SMOL]: DownloadState.NotDownloaded() })),
      message(Message.ClickedDownload({ modelId: SMOL })),
      Command.resolve(
        Download,
        Message.FailedDownload({
          modelId: SMOL,
          reason: 'The download failed',
        }),
      ),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(
          DownloadState.Failed({ reason: 'The download failed' }),
        )
      }),
    )
  })

  test('a failure for a model outside the catalogue adds no row', () => {
    const start = init()

    story(
      update,
      given(start),
      message(
        Message.FailedDownload({ modelId: 'someone/else', reason: 'no' }),
      ),
      model(current => {
        expect(current.downloads).toEqual(start.downloads)
      }),
    )
  })
})

const fromEngine = (event: Protocol.ProgressEvent): Message =>
  Message.ReceivedProgressEvent({ event, source: 'Engine' })

const fromDownload = (event: Protocol.ProgressEvent): Message =>
  Message.ReceivedProgressEvent({ event, source: 'Download' })

describe('Cancel', () => {
  test('stops the download and reads the cache again', () => {
    story(
      update,
      given(withDownloads({ [SMOL]: DownloadState.NotDownloaded() })),
      message(Message.ClickedDownload({ modelId: SMOL })),
      message(Message.ClickedCancelDownload({ modelId: SMOL })),
      Command.expectExact(
        Download({ modelId: SMOL }),
        CancelDownload({ modelId: SMOL }),
      ),
      Command.resolve(
        CancelDownload({ modelId: SMOL }),
        Message.CompletedCancelDownload({
          modelId: SMOL,
          outcome: Interrupted,
        }),
      ),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(DownloadState.NotDownloaded())
      }),
      Command.expectExact(CheckCache),
      Command.resolve(
        CheckCache,
        Message.CompletedCheckCache({ entries: [cacheEntry(SMOL, false, 0)] }),
      ),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(DownloadState.NotDownloaded())
      }),
    )
  })

  test('changes nothing when no download was running', () => {
    const start = withDownloads({ [SMOL]: downloadingHalf })

    story(
      update,
      given(start),
      message(Message.ClickedCancelDownload({ modelId: SMOL })),
      Command.resolve(
        CancelDownload({ modelId: SMOL }),
        Message.CompletedCancelDownload({ modelId: SMOL, outcome: NotFound }),
      ),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })

  test('an event the worker had in flight cannot revive the row', () => {
    story(
      update,
      given(withDownloads({ [SMOL]: downloadingHalf })),
      message(
        Message.CompletedCancelDownload({
          modelId: SMOL,
          outcome: Interrupted,
        }),
      ),
      Command.resolve(
        CheckCache,
        Message.CompletedCheckCache({ entries: [cacheEntry(SMOL, false, 0)] }),
      ),
      message(fromDownload(fileProgress(SMOL, 150, 200))),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(DownloadState.NotDownloaded())
      }),
      Command.expectNone(),
    )
  })
})

describe('Progress events', () => {
  test('from a download update the row that is downloading', () => {
    story(
      update,
      given(
        withDownloads({ [SMOL]: DownloadState.Downloading({ files: {} }) }),
      ),
      message(fromDownload(fileProgress(SMOL, 100, 200))),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(downloadingHalf)
      }),
      Command.expectNone(),
    )
  })

  test.each([
    ['not downloaded', DownloadState.NotDownloaded()],
    ['downloaded', DownloadState.Downloaded({ bytes: SMOL_BYTES })],
    ['failed', DownloadState.Failed({ reason: 'offline' })],
    ['unknown', DownloadState.Unknown()],
  ])('from a download are ignored while the row is %s', (_, state) => {
    const start = withDownloads({ [SMOL]: state })

    story(
      update,
      given(start),
      message(fromDownload(fileProgress(SMOL, 100, 200))),
      message(fromDownload(modelReady(SMOL))),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })

  test('from the engine update the row of their model', () => {
    story(
      update,
      given(
        withDownloads({ [SMOL]: DownloadState.Downloading({ files: {} }) }),
      ),
      message(fromEngine(fileProgress(SMOL, 100, 200))),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(downloadingHalf)
      }),
      Command.expectNone(),
    )
  })

  test('from the engine start a download on an idle row, as a model another feature loads shows up', () => {
    story(
      update,
      given(withDownloads({ [SMOL]: DownloadState.NotDownloaded() })),
      message(fromEngine(fileProgress(SMOL, 100, 200))),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(downloadingHalf)
      }),
      Command.expectNone(),
    )
  })

  test.each([['Engine' as const], ['Download' as const]])(
    'from the %s for a model outside the catalogue change nothing',
    source => {
      const start = withDownloads({
        [SMOL]: DownloadState.Downloading({ files: {} }),
      })

      story(
        update,
        given(start),
        message(
          Message.ReceivedProgressEvent({
            event: fileProgress('someone/else', 1, 2),
            source,
          }),
        ),
        model(current => {
          expect(current).toBe(start)
        }),
        Command.expectNone(),
      )
    },
  )

  test.each([['Engine' as const], ['Download' as const]])(
    'from the %s, a ready model lands in downloaded and has its size read from the cache',
    source => {
      story(
        update,
        given(withDownloads({ [SMOL]: downloadingHalf })),
        message(
          Message.ReceivedProgressEvent({ event: modelReady(SMOL), source }),
        ),
        model(current => {
          expect(stateOf(current, SMOL)).toEqual(
            DownloadState.Downloaded({ bytes: 200 }),
          )
        }),
        Command.expectExact(CheckCache),
        Command.resolve(
          CheckCache,
          Message.CompletedCheckCache({
            entries: [cacheEntry(SMOL, true, SMOL_BYTES)],
          }),
        ),
        model(current => {
          expect(stateOf(current, SMOL)).toEqual(
            DownloadState.Downloaded({ bytes: SMOL_BYTES }),
          )
        }),
      )
    },
  )

  test('from the engine, a ready model that is downloaded already keeps its size', () => {
    const start = withDownloads({
      [SMOL]: DownloadState.Downloaded({ bytes: SMOL_BYTES }),
    })

    story(
      update,
      given(start),
      message(fromEngine(modelReady(SMOL))),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })

  test('a failed load shows its reason', () => {
    story(
      update,
      given(withDownloads({ [SMOL]: downloadingHalf })),
      message(
        fromDownload({
          _tag: 'ModelFailed',
          modelId: SMOL,
          error: transformersError('Download', {
            modelId: SMOL,
            detail: 'Failed to fetch',
          }),
        }),
      ),
      model(current => {
        expect(stateOf(current, SMOL)?._tag).toBe('Failed')
      }),
    )
  })
})

describe('Remove', () => {
  const downloaded = withDownloads({
    [SMOL]: DownloadState.Downloaded({ bytes: SMOL_BYTES }),
  })

  test('shows the row as removing at once, then as not downloaded', () => {
    story(
      update,
      given(downloaded),
      message(Message.ClickedRemove({ modelId: SMOL })),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(DownloadState.Removing())
      }),
      Command.expectExact(Remove({ modelId: SMOL })),
      Command.resolve(Remove, Message.CompletedRemove({ modelId: SMOL })),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(DownloadState.NotDownloaded())
      }),
      Command.expectExact(CheckCache),
      Command.resolve(
        CheckCache,
        Message.CompletedCheckCache({ entries: [cacheEntry(SMOL, false, 0)] }),
      ),
    )
  })

  test('a failure leaves the reason on the row', () => {
    story(
      update,
      given(downloaded),
      message(Message.ClickedRemove({ modelId: SMOL })),
      Command.resolve(
        Remove,
        Message.FailedRemove({
          modelId: SMOL,
          reason: 'The browser storage is unavailable',
        }),
      ),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(
          DownloadState.Failed({
            reason:
              'Could not remove the files. The browser storage is unavailable',
          }),
        )
      }),
    )
  })

  test('does nothing while the row is busy', () => {
    const removing = withDownloads({ [SMOL]: DownloadState.Removing() })

    story(
      update,
      given(removing),
      message(Message.ClickedRemove({ modelId: SMOL })),
      model(current => {
        expect(current).toBe(removing)
      }),
      Command.expectNone(),
    )
  })
})

describe('Cache check', () => {
  test('overwrites the idle rows and leaves the rows in flight alone', () => {
    story(
      update,
      given(
        withDownloads({
          [SMOL]: DownloadState.Unknown(),
          [QWEN]: DownloadState.Failed({ reason: 'offline' }),
          [KEV]: DownloadState.Downloading({ files: {} }),
          'onnx-community/open-jev-deberta-v3-large-ONNX':
            DownloadState.Removing(),
        }),
      ),
      message(
        Message.CompletedCheckCache({
          entries: [
            cacheEntry(SMOL, true, SMOL_BYTES),
            cacheEntry(QWEN, false, 0),
            cacheEntry(KEV, true, 335_000_000),
            cacheEntry(
              'onnx-community/open-jev-deberta-v3-large-ONNX',
              true,
              1,
            ),
            cacheEntry('someone/else', true, 1),
          ],
        }),
      ),
      model(current => {
        expect(stateOf(current, SMOL)).toEqual(
          DownloadState.Downloaded({ bytes: SMOL_BYTES }),
        )
        expect(stateOf(current, QWEN)).toEqual(DownloadState.NotDownloaded())
        expect(stateOf(current, KEV)).toEqual(
          DownloadState.Downloading({ files: {} }),
        )
        expect(
          stateOf(current, 'onnx-community/open-jev-deberta-v3-large-ONNX'),
        ).toEqual(DownloadState.Removing())
        expect(stateOf(current, 'someone/else')).toBeUndefined()
      }),
      Command.expectNone(),
    )
  })

  test('a failure is remembered until a check succeeds', () => {
    story(
      update,
      given(init()),
      message(
        Message.FailedCheckCache({ reason: 'The engine is not running.' }),
      ),
      model(current => {
        expect(current.maybeCacheCheckFailure).toEqual(
          Option.some('The engine is not running.'),
        )
        expect(stateOf(current, SMOL)).toEqual(DownloadState.Unknown())
      }),
      message(Message.ClickedRetryCheck()),
      Command.expectExact(CheckCache),
      Command.resolve(
        CheckCache,
        Message.CompletedCheckCache({ entries: [cacheEntry(SMOL, false, 0)] }),
      ),
      model(current => {
        expect(current.maybeCacheCheckFailure).toEqual(Option.none())
        expect(stateOf(current, SMOL)).toEqual(DownloadState.NotDownloaded())
      }),
    )
  })

  test('refresh checks the cache and the storage without touching the rows', () => {
    const start = withDownloads({
      [SMOL]: DownloadState.Downloaded({ bytes: SMOL_BYTES }),
    })

    const result = refresh(start)

    expect(result.model).toBe(start)
    expect(Array.map(result.commands ?? [], command => command.name)).toEqual([
      CheckCache().name,
      EstimateStorage().name,
    ])
  })
})

describe('Storage estimate', () => {
  const estimate = { usedBytes: 10_000, quotaBytes: 54_000_000_000 }

  test('is kept when the browser reports it, and dropped when it stops', () => {
    story(
      update,
      given(init()),
      message(
        Message.CompletedEstimateStorage({
          maybeEstimate: Option.some(estimate),
        }),
      ),
      model(current => {
        expect(current.maybeStorageEstimate).toEqual(Option.some(estimate))
      }),
      message(
        Message.CompletedEstimateStorage({ maybeEstimate: Option.none() }),
      ),
      model(current => {
        expect(current.maybeStorageEstimate).toEqual(Option.none())
      }),
    )
  })
})

describe('Tabs and engine', () => {
  test('choosing a tab asks the parent for its kind, and the page never stores it', () => {
    const start = init()

    story(
      update,
      given(start),
      message(
        Message.GotTabsMessage({
          message: Tabs.Message.SelectedTab({ index: 1, value: 'decision' }),
        }),
      ),
      expectOutMessage(OutMessage.RequestedKind({ kind: 'decision' })),
      model(current => {
        expect(current.downloads).toBe(start.downloads)
      }),
      Command.resolve(Tabs.FocusTab, Tabs.Message.CompletedFocusTab()),
    )
  })

  test('focusing a tab asks for nothing', () => {
    story(
      update,
      given(init()),
      message(
        Message.GotTabsMessage({
          message: Tabs.Message.FocusedTab({ index: 1 }),
        }),
      ),
      expectNoOutMessage(),
      Command.resolve(Tabs.FocusTab, Tabs.Message.CompletedFocusTab()),
    )
  })

  test('starting the engine again is the parent’s to do', () => {
    const start = init()

    story(
      update,
      given(start),
      message(Message.ClickedRestartEngine()),
      expectOutMessage(OutMessage.RequestedEngineRestart()),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })
})

// COMMANDS

const cachedFile = (modelId: string, size: number): CachedFile => ({
  modelId,
  url: `https://huggingface.co/${modelId}/resolve/main/${MODEL_FILE}`,
  file: MODEL_FILE,
  size,
})

const makeEngine = (cached: ReadonlyArray<CachedFile> = []) =>
  Effect.gen(function* () {
    const fake = yield* FakeClient.make({ generate: () => [], cached })
    const context = yield* Layer.build(
      ModelCache.layer.pipe(
        Layer.provide(Layer.succeed(TransformersClient, fake.client)),
      ),
    )
    const engine: Engine = {
      client: fake.client,
      cache: Context.get(context, ModelCache),
      runtime: FakeClient.defaultRuntime,
    }
    return { fake, engine }
  }).pipe(Effect.scoped)

type Requirements = EngineService | DownloadBus

const makeBus = Layer.build(DownloadBus.layer).pipe(
  Effect.map(context => Context.get(context, DownloadBus)),
  Effect.scoped,
)

const withServices = <A>(
  effect: Effect.Effect<A, never, Requirements>,
  maybeEngine: Option.Option<Engine>,
  bus: DownloadBusService,
): Effect.Effect<A> =>
  effect.pipe(
    Effect.provideService(Engine._tag, Ref.makeUnsafe(maybeEngine)),
    Effect.provideService(DownloadBus, bus),
  )

const withEngine = <A>(
  effect: Effect.Effect<A, never, Requirements>,
  maybeEngine: Option.Option<Engine>,
): Effect.Effect<A> =>
  makeBus.pipe(Effect.flatMap(bus => withServices(effect, maybeEngine, bus)))

const ENGINE_NOT_RUNNING = 'The engine is not running.'

describe('CheckCache', () => {
  test('reports, for every catalogue model, whether it is cached and what it takes', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { engine } = yield* makeEngine([
          cachedFile(SMOL, SMOL_BYTES / 2),
          cachedFile(SMOL, SMOL_BYTES / 2),
        ])
        return yield* withEngine(CheckCache().effect, Option.some(engine))
      }),
    )

    expect(result).toEqual(
      Message.CompletedCheckCache({
        entries: Array.map(ModelCatalogue.CATALOGUE, ({ id }) =>
          id === SMOL
            ? cacheEntry(id, true, SMOL_BYTES)
            : cacheEntry(id, false, 0),
        ),
      }),
    )
  })

  test('says the engine is not running when there is none', async () => {
    const result = await Effect.runPromise(
      withEngine(CheckCache().effect, Option.none()),
    )

    expect(result).toEqual(
      Message.FailedCheckCache({ reason: ENGINE_NOT_RUNNING }),
    )
  })
})

describe('Download command', () => {
  const spec = ModelCatalogue.toSpec(
    Option.getOrThrow(ModelCatalogue.findById(SMOL)),
  )

  afterEach(() => {
    mocks.download.mockReset()
  })

  const closing = (
    closed: Ref.Ref<boolean>,
    started?: Deferred.Deferred<void>,
  ) =>
    Effect.acquireRelease(
      Effect.sync(() => FakeClient.defaultInfo(spec)),
      () => Ref.set(closed, true),
    ).pipe(
      Effect.tap(() =>
        started === undefined
          ? Effect.void
          : Deferred.succeed(started, undefined),
      ),
    )

  test('downloads the model in a scope that closes once it is over', async () => {
    const closed = Ref.makeUnsafe(false)
    mocks.download.mockReturnValue(closing(closed))

    const result = await Effect.runPromise(
      withEngine(Download({ modelId: SMOL }).effect, Option.none()),
    )

    expect(result).toEqual(Message.CompletedDownload({ modelId: SMOL }))
    expect(mocks.download).toHaveBeenCalledWith(spec)
    expect(Ref.getUnsafe(closed)).toBe(true)
  })

  test('says why a download failed', async () => {
    mocks.download.mockReturnValue(
      Effect.fail(transformersError('Download', { detail: 'Failed to fetch' })),
    )

    const result = await Effect.runPromise(
      withEngine(Download({ modelId: SMOL }).effect, Option.none()),
    )

    expect(result).toEqual(
      Message.FailedDownload({
        modelId: SMOL,
        reason: 'The download failed: Failed to fetch',
      }),
    )
  })

  test('refuses a model outside the catalogue', async () => {
    const result = await Effect.runPromise(
      withEngine(Download({ modelId: 'someone/else' }).effect, Option.none()),
    )

    expect(result).toEqual(
      Message.FailedDownload({
        modelId: 'someone/else',
        reason: 'Unknown model',
      }),
    )
    expect(mocks.download).not.toHaveBeenCalled()
  })

  test('is stopped by the cancel command, which lets go of what it holds', async () => {
    const closed = Ref.makeUnsafe(false)

    const { outcome, exit } = await Effect.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        mocks.download.mockReturnValue(
          closing(closed, started).pipe(Effect.andThen(Effect.never)),
        )
        const fiber = yield* withEngine(
          Download({ modelId: SMOL }).effect,
          Option.none(),
        ).pipe(Effect.forkChild)
        yield* Deferred.await(started)
        const outcome = yield* CancelDownload({ modelId: SMOL }).effect
        return { outcome, exit: yield* Fiber.await(fiber) }
      }),
    )

    expect(outcome).toEqual(
      Message.CompletedCancelDownload({ modelId: SMOL, outcome: Interrupted }),
    )
    expect(Exit.isFailure(exit)).toBe(true)
    expect(Ref.getUnsafe(closed)).toBe(true)
  })

  test('has nothing to stop when no download is running', async () => {
    const outcome = await Effect.runPromise(
      CancelDownload({ modelId: SMOL }).effect,
    )

    expect(outcome).toEqual(
      Message.CompletedCancelDownload({ modelId: SMOL, outcome: NotFound }),
    )
  })
})

describe('Remove command', () => {
  test('deletes the cached files of the model and nothing else', async () => {
    const { result, cached } = await Effect.runPromise(
      Effect.gen(function* () {
        const { fake, engine } = yield* makeEngine([
          cachedFile(SMOL, SMOL_BYTES),
          cachedFile(QWEN, 1),
        ])
        const result = yield* withEngine(
          Remove({ modelId: SMOL }).effect,
          Option.some(engine),
        )
        return { result, cached: yield* Ref.get(fake.cached) }
      }),
    )

    expect(result).toEqual(Message.CompletedRemove({ modelId: SMOL }))
    expect(Array.map(cached, file => file.modelId)).toEqual([QWEN])
  })

  test('says the engine is not running when there is none', async () => {
    const result = await Effect.runPromise(
      withEngine(Remove({ modelId: SMOL }).effect, Option.none()),
    )

    expect(result).toEqual(
      Message.FailedRemove({ modelId: SMOL, reason: ENGINE_NOT_RUNNING }),
    )
  })
})

describe('EstimateStorage', () => {
  const run = () => Effect.runPromise(EstimateStorage().effect)

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('reads the usage and the quota from the browser', async () => {
    vi.stubGlobal('navigator', {
      storage: { estimate: () => Promise.resolve({ usage: 10, quota: 1000 }) },
    })

    expect(await run()).toEqual(
      Message.CompletedEstimateStorage({
        maybeEstimate: Option.some({ usedBytes: 10, quotaBytes: 1000 }),
      }),
    )
  })

  test.each([
    ['has no storage API', {}],
    [
      'fails to estimate',
      { storage: { estimate: () => Promise.reject(new Error('denied')) } },
    ],
    [
      'reports no quota',
      { storage: { estimate: () => Promise.resolve({ usage: 10 }) } },
    ],
  ])('says nothing when the browser %s', async (_, stubbedNavigator) => {
    vi.stubGlobal('navigator', stubbedNavigator)

    expect(await run()).toEqual(
      Message.CompletedEstimateStorage({ maybeEstimate: Option.none() }),
    )
  })
})

describe('progress subscription', () => {
  const stream = subscriptions.progress.dependenciesToStream({})

  const isFrom =
    (source: ProgressSource) =>
    (item: Message): boolean =>
      item._tag === 'ReceivedProgressEvent' && item.source === source

  const spec = ModelCatalogue.toSpec(
    Option.getOrThrow(ModelCatalogue.findById(SMOL)),
  )

  test('forwards the events of the engine, tagged as the engine', async () => {
    const messages = await Effect.runPromise(
      Effect.gen(function* () {
        const bus = yield* makeBus
        const { fake, engine } = yield* makeEngine()
        const collected = yield* withServices(
          Stream.runCollect(
            Stream.take(Stream.filter(stream, isFrom('Engine')), 1),
          ),
          Option.some(engine),
          bus,
        ).pipe(Effect.forkChild)
        const loadAgain = Effect.scoped(fake.client.load(spec)).pipe(
          Effect.andThen(Effect.sleep('5 millis')),
          Effect.forever,
        )
        return yield* Effect.race(Fiber.join(collected), loadAgain)
      }),
    )

    expect(messages).toEqual([
      Message.ReceivedProgressEvent({
        event: modelReady(SMOL),
        source: 'Engine',
      }),
    ])
  })

  test('forwards the events of the downloads, tagged as downloads, with no engine at all', async () => {
    const messages = await Effect.runPromise(
      Effect.gen(function* () {
        const bus = yield* makeBus
        const collected = yield* withServices(
          Stream.runCollect(
            Stream.take(Stream.filter(stream, isFrom('Download')), 1),
          ),
          Option.none(),
          bus,
        ).pipe(Effect.forkChild)
        const publishAgain = bus
          .publish(fileProgress(SMOL, 1, 2))
          .pipe(Effect.andThen(Effect.sleep('5 millis')), Effect.forever)
        return yield* Effect.race(Fiber.join(collected), publishAgain)
      }),
    )

    expect(messages).toEqual([
      Message.ReceivedProgressEvent({
        event: fileProgress(SMOL, 1, 2),
        source: 'Download',
      }),
    ])
  })
})
