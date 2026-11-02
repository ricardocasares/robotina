import { Array, Option, Record } from 'effect'
import { Command as FoldkitCommand } from 'foldkit'
import {
  Command,
  type Locator,
  all,
  click,
  expect,
  expectAll,
  expectOutMessage,
  filter,
  first,
  given,
  role,
  scene,
  selector,
  text,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import type { Protocol } from '@robotina/ai-transformers'
import { Tabs } from '@robotina/ui'

import { EngineState } from '../../../ai/engine'
import { DownloadState } from '../../../domain/downloadState'
import * as ModelCatalogue from '../../../domain/modelCatalogue'
import {
  type CacheEntry,
  CancelDownload,
  CheckCache,
  Download,
  Message,
  type Model,
  OutMessage,
  Remove,
  init,
  update,
  view,
} from './page'

const SMOL = 'HuggingFaceTB/SmolLM2-360M-Instruct'
const KEV = 'onnx-community/kev-0.6b-ONNX'

const SMOL_NAME = 'SmolLM2 360M'

const RUNTIME: Protocol.RuntimeInfo = {
  version: 'test',
  environment: 'window',
  webgpu: true,
  fp16: true,
}

const sceneView = withViewInputs(view, {
  kind: 'language',
  engine: EngineState.Ready({ runtime: RUNTIME }),
  connectivity: 'Online',
})

const withDownloads = (
  states: Readonly<Record<string, DownloadState>>,
): Model =>
  modifyFields(init(), {
    downloads: downloads =>
      Record.union(downloads, states, (_, latest) => latest),
  })

const notDownloaded = withDownloads(
  Record.fromIterableWith(ModelCatalogue.CATALOGUE, entry => [
    entry.id,
    DownloadState.NotDownloaded(),
  ]),
)

const notCached = (modelId: string): CacheEntry => ({
  modelId,
  isCached: false,
  bytes: 0,
})

const rowOf = (name: string): Locator =>
  first(filter(all.role('listitem'), { hasText: name }))

const inRow = (name: string, locator: Locator): Locator =>
  within(rowOf(name), locator)

const downloadButton = role('button', { name: 'Download · 273 MB' })

describe('the rows', () => {
  test('list every model of the kind by name, and no other', () => {
    scene(
      { update, view: sceneView() },
      given(notDownloaded),
      ...Array.map(ModelCatalogue.ofKind('language'), entry =>
        expect(text(entry.name)).toExist(),
      ),
      ...Array.map(ModelCatalogue.ofKind('decision'), entry =>
        expect(text(entry.name)).not.toExist(),
      ),
      expectAll(all.role('listitem')).toHaveCount(
        ModelCatalogue.ofKind('language').length,
      ),
    )
  })

  test('follow the kind the tabs show', () => {
    scene(
      { update, view: sceneView({ kind: 'decision' }) },
      given(notDownloaded),
      ...Array.map(ModelCatalogue.ofKind('decision'), entry =>
        expect(text(entry.name)).toExist(),
      ),
      ...Array.map(ModelCatalogue.ofKind('language'), entry =>
        expect(text(entry.name)).not.toExist(),
      ),
      expect(role('heading', { name: 'Decision models' })).toExist(),
      expect(role('tab', { name: 'Decision models' })).toHaveAttr(
        'aria-selected',
        'true',
      ),
      expect(role('tab', { name: 'Language models' })).toHaveAttr(
        'aria-selected',
        'false',
      ),
    )
  })

  test('describe the model, its publisher, size and capabilities', () => {
    scene(
      { update, view: sceneView() },
      given(notDownloaded),
      expect(role('heading', { name: 'Language models' })).toExist(),
      expect(text(ModelCatalogue.kindDescription('language'))).toExist(),
      expect(inRow(SMOL_NAME, text('Hugging Face · 360M · 273 MB'))).toExist(),
      expect(inRow(SMOL_NAME, selector('[data-slot="item-title"]'))).toHaveText(
        SMOL_NAME,
      ),
      expect(
        inRow(SMOL_NAME, selector('[data-slot="item-actions"]')),
      ).toHaveClass('max-sm:basis-full'),
      expect(
        inRow(
          SMOL_NAME,
          text(
            'The smallest chat model that follows instructions well. Quick to download and quick to answer.',
          ),
        ),
      ).toExist(),
      expect(inRow(SMOL_NAME, text('Chat'))).toExist(),
      expect(inRow(SMOL_NAME, text('Tools'))).toExist(),
      expect(inRow(SMOL_NAME, text('Vision'))).not.toExist(),
    )
  })

  test('hold nothing clickable and show placeholders until the cache has been read', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expectAll(all.selector('[data-slot="skeleton"]')).toHaveCount(
        ModelCatalogue.ofKind('language').length,
      ),
      expect(downloadButton).not.toExist(),
      expect(role('button', { name: 'Remove' })).not.toExist(),
      expect(role('button', { name: 'Retry' })).not.toExist(),
    )
  })
})

describe('a model that is not downloaded', () => {
  test('offers its download with the size', () => {
    scene(
      { update, view: sceneView() },
      given(notDownloaded),
      expect(inRow(SMOL_NAME, downloadButton)).toBeEnabled(),
      expect(
        inRow(SMOL_NAME, text('Connect to the internet to download.')),
      ).not.toExist(),
    )
  })

  test('cannot be downloaded offline, and says why', () => {
    scene(
      { update, view: sceneView({ connectivity: 'Offline' }) },
      given(notDownloaded),
      expect(inRow(SMOL_NAME, downloadButton)).toBeDisabled(),
      expect(
        inRow(SMOL_NAME, text('Connect to the internet to download.')),
      ).toExist(),
    )
  })

  test('starts downloading when the button is clicked', () => {
    scene(
      { update, view: sceneView() },
      given(notDownloaded),
      click(inRow(SMOL_NAME, downloadButton)),
      Command.expectExact(Download({ modelId: SMOL })),
      expect(
        inRow(
          SMOL_NAME,
          role('progressbar', { name: 'Downloading SmolLM2 360M' }),
        ),
      ).toExist(),
      expect(inRow(SMOL_NAME, downloadButton)).not.toExist(),
      Command.resolve(
        Download,
        Message.FailedDownload({
          modelId: SMOL,
          reason: 'The download failed: Failed to fetch',
        }),
      ),
      expect(
        inRow(SMOL_NAME, text('The download failed: Failed to fetch')),
      ).toExist(),
      expect(inRow(SMOL_NAME, role('button', { name: 'Retry' }))).toBeEnabled(),
    )
  })
})

describe('a model that is downloading', () => {
  const half = withDownloads({
    [SMOL]: DownloadState.Downloading({
      files: { 'onnx/model.onnx': { loaded: 100_000_000, total: 200_000_000 } },
    }),
  })

  const actions = inRow(SMOL_NAME, selector('[data-slot="item-actions"]'))

  const bar = within(
    actions,
    role('progressbar', { name: 'Downloading SmolLM2 360M' }),
  )

  test('shows how far it got in the actions slot, labelled with the name of the model', () => {
    scene(
      { update, view: sceneView() },
      given(half),
      expect(bar).toHaveAttr('aria-valuenow', '50'),
      expect(bar).toHaveAttr('aria-valuetext', '100 MB of 200 MB'),
      expect(within(actions, text('100 MB of 200 MB'))).toExist(),
    )
  })

  test('shows an indeterminate bar until the size is known', () => {
    scene(
      { update, view: sceneView() },
      given(
        withDownloads({ [SMOL]: DownloadState.Downloading({ files: {} }) }),
      ),
      expect(bar).toExist(),
      expect(bar).not.toHaveAttr('aria-valuenow'),
      expect(bar).toHaveAttr('data-state', 'indeterminate'),
      expect(within(actions, text('Starting…'))).toExist(),
    )
  })

  const cancel = within(actions, role('button', { name: 'Cancel' }))

  test('offers a Cancel link beside the value and nothing else to click', () => {
    scene(
      { update, view: sceneView() },
      given(half),
      expect(cancel).toBeEnabled(),
      expect(cancel).toHaveClass('text-primary'),
      expect(cancel).toHaveClass('h-5'),
      expect(inRow(SMOL_NAME, role('button'))).toExist(),
      expect(inRow(SMOL_NAME, downloadButton)).not.toExist(),
      expect(
        inRow(SMOL_NAME, role('button', { name: 'Remove' })),
      ).not.toExist(),
      expect(inRow(SMOL_NAME, text('Downloading…'))).not.toExist(),
    )
  })

  test('is stopped when Cancel is clicked, and can be downloaded again', () => {
    scene(
      { update, view: sceneView() },
      given(half),
      click(cancel),
      Command.expectExact(CancelDownload({ modelId: SMOL })),
      Command.resolve(
        CancelDownload({ modelId: SMOL }),
        Message.CompletedCancelDownload({
          modelId: SMOL,
          outcome: FoldkitCommand.Interruptible.Outcome.Interrupted(),
        }),
      ),
      Command.resolve(
        CheckCache,
        Message.CompletedCheckCache({ entries: [notCached(SMOL)] }),
      ),
      expect(bar).not.toExist(),
      expect(inRow(SMOL_NAME, downloadButton)).toBeEnabled(),
    )
  })

  test('has no footer line', () => {
    scene(
      { update, view: sceneView() },
      given(half),
      expect(
        inRow(SMOL_NAME, selector('[data-slot="item-footer"]')),
      ).not.toExist(),
    )
  })

  test('keeps its progress bar and Cancel offline, since the download is under way', () => {
    scene(
      { update, view: sceneView({ connectivity: 'Offline' }) },
      given(half),
      expect(bar).toExist(),
      expect(cancel).toBeEnabled(),
      expect(
        inRow(SMOL_NAME, selector('[data-slot="item-footer"]')),
      ).not.toExist(),
    )
  })
})

describe('the actions slot', () => {
  const actions = inRow(SMOL_NAME, selector('[data-slot="item-actions"]'))

  const states: ReadonlyArray<readonly [string, DownloadState]> = [
    ['unknown', DownloadState.Unknown()],
    ['not downloaded', DownloadState.NotDownloaded()],
    ['downloading', DownloadState.Downloading({ files: {} })],
    ['downloaded', DownloadState.Downloaded({ bytes: 271_000_000 })],
    ['failed', DownloadState.Failed({ reason: 'The download failed' })],
  ]

  test.each(states)(
    'keeps the height of a button while the model is %s',
    (_, state) => {
      scene(
        { update, view: sceneView() },
        given(withDownloads({ [SMOL]: state })),
        expect(actions).toHaveClass('min-h-7'),
        expect(actions).toHaveClass('max-sm:basis-full'),
        expect(actions).toHaveClass('max-sm:justify-end'),
      )
    },
  )

  test('gives the progress bar the height of a button and a fixed width', () => {
    const progressBox = inRow(
      SMOL_NAME,
      selector('[data-slot="item-actions"] div'),
    )

    scene(
      { update, view: sceneView() },
      given(
        withDownloads({ [SMOL]: DownloadState.Downloading({ files: {} }) }),
      ),
      expect(progressBox).toHaveClass('h-7'),
      expect(progressBox).toHaveClass('w-52'),
    )
  })
})

describe('a downloaded model', () => {
  const downloaded = withDownloads({
    [SMOL]: DownloadState.Downloaded({ bytes: 271_000_000 }),
  })

  test('shows the size in the cache and Remove, and no badge', () => {
    scene(
      { update, view: sceneView() },
      given(downloaded),
      expect(inRow(SMOL_NAME, text('Downloaded'))).not.toExist(),
      expect(inRow(SMOL_NAME, text('Hugging Face · 360M · 271 MB'))).toExist(),
      expect(
        inRow(SMOL_NAME, role('button', { name: 'Remove' })),
      ).toBeEnabled(),
      expect(inRow(SMOL_NAME, downloadButton)).not.toExist(),
    )
  })

  test('can still be removed offline', () => {
    scene(
      { update, view: sceneView({ connectivity: 'Offline' }) },
      given(downloaded),
      expect(
        inRow(SMOL_NAME, role('button', { name: 'Remove' })),
      ).toBeEnabled(),
    )
  })

  test('is removed with the Remove button', () => {
    scene(
      { update, view: sceneView() },
      given(downloaded),
      click(inRow(SMOL_NAME, role('button', { name: 'Remove' }))),
      Command.expectExact(Remove({ modelId: SMOL })),
      expect(inRow(SMOL_NAME, text('Removing…'))).toExist(),
      expect(
        inRow(SMOL_NAME, role('button', { name: 'Remove' })),
      ).not.toExist(),
      Command.resolve(Remove, Message.CompletedRemove({ modelId: SMOL })),
      Command.resolve(
        CheckCache,
        Message.CompletedCheckCache({ entries: [notCached(SMOL)] }),
      ),
      expect(inRow(SMOL_NAME, downloadButton)).toBeEnabled(),
      expect(inRow(SMOL_NAME, text('Downloaded'))).not.toExist(),
    )
  })
})

describe('a model that failed', () => {
  const failed = withDownloads({
    [SMOL]: DownloadState.Failed({ reason: 'The download failed' }),
  })

  test('shows the reason and offers a retry', () => {
    scene(
      { update, view: sceneView() },
      given(failed),
      expect(inRow(SMOL_NAME, text('The download failed'))).toExist(),
      expect(inRow(SMOL_NAME, role('button', { name: 'Retry' }))).toBeEnabled(),
    )
  })

  test('downloads again on retry', () => {
    scene(
      { update, view: sceneView() },
      given(failed),
      click(inRow(SMOL_NAME, role('button', { name: 'Retry' }))),
      Command.expectExact(Download({ modelId: SMOL })),
      expect(inRow(SMOL_NAME, text('The download failed'))).not.toExist(),
      Command.resolve(
        Download,
        Message.FailedDownload({ modelId: SMOL, reason: 'Still failing' }),
      ),
      expect(inRow(SMOL_NAME, text('Still failing'))).toExist(),
    )
  })
})

describe('the engine line', () => {
  test('says the engine is starting', () => {
    scene(
      { update, view: sceneView({ engine: EngineState.Starting() }) },
      given(init()),
      expect(text('Starting the engine…')).toExist(),
    )
  })

  test('names the backend once the engine is ready', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(text('WebGPU with fp16')).toExist(),
      expect(text('Starting the engine…')).not.toExist(),
    )
  })

  test('says why the engine failed and asks the parent to start it again', () => {
    scene(
      {
        update,
        view: sceneView({
          engine: EngineState.Failed({ reason: 'No worker could be reached' }),
        }),
      },
      given(init()),
      expect(role('alert')).toContainText('No worker could be reached'),
      click(role('button', { name: 'Start again' })),
      expectOutMessage(OutMessage.RequestedEngineRestart()),
    )
  })
})

describe('the storage line', () => {
  const twoDownloaded = withDownloads({
    [SMOL]: DownloadState.Downloaded({ bytes: 273_000_000 }),
    [KEV]: DownloadState.Downloaded({ bytes: 335_000_000 }),
  })

  test('sums the downloaded models of every kind', () => {
    scene(
      { update, view: sceneView() },
      given(twoDownloaded),
      expect(text('Models use 608 MB on this device')).toExist(),
      expect(text(/available/)).not.toExist(),
    )
  })

  test('adds the quota when the browser reports it', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(twoDownloaded, {
          maybeStorageEstimate: () =>
            Option.some({ usedBytes: 700_000_000, quotaBytes: 54_000_000_000 }),
        }),
      ),
      expect(text('of 54 GB available')).toExist(),
    )
  })

  test('is zero before anything is downloaded', () => {
    scene(
      { update, view: sceneView() },
      given(notDownloaded),
      expect(text('Models use 0 B on this device')).toExist(),
    )
  })
})

describe('the offline notice', () => {
  test('is shown as a status while offline', () => {
    scene(
      { update, view: sceneView({ connectivity: 'Offline' }) },
      given(notDownloaded),
      expect(role('status')).toContainText("You're offline"),
      expect(role('status')).toContainText(
        'Downloaded models still work; new downloads wait for a connection.',
      ),
    )
  })

  test('is absent while online', () => {
    scene(
      { update, view: sceneView() },
      given(notDownloaded),
      expect(role('status')).not.toExist(),
    )
  })
})

describe('a failed cache check', () => {
  const failedCheck = modifyFields(init(), {
    maybeCacheCheckFailure: () => Option.some('The engine is not running.'),
  })

  test('is reported with a way to check again', () => {
    scene(
      { update, view: sceneView() },
      given(failedCheck),
      expect(
        text(
          'Could not check the downloaded models: The engine is not running.',
        ),
      ).toExist(),
      click(role('button', { name: 'Check again' })),
      Command.expectExact(CheckCache),
      Command.resolve(
        CheckCache,
        Message.CompletedCheckCache({ entries: [notCached(SMOL)] }),
      ),
      expect(text(/Could not check the downloaded models/)).not.toExist(),
      expect(role('button', { name: 'Check again' })).not.toExist(),
    )
  })

  test('is not shown when the cache could be read', () => {
    scene(
      { update, view: sceneView() },
      given(notDownloaded),
      expect(text(/Could not check the downloaded models/)).not.toExist(),
    )
  })
})

describe('the tabs', () => {
  test('use the filled variant', () => {
    scene(
      { update, view: sceneView() },
      given(notDownloaded),
      expect(role('tablist')).toHaveAttr('data-variant', 'default'),
      expect(role('tablist')).toHaveClass('bg-muted'),
    )
  })

  test('ask the parent for the kind that was chosen', () => {
    scene(
      { update, view: sceneView() },
      given(notDownloaded),
      expect(role('tab', { name: 'Language models' })).toHaveAttr(
        'aria-selected',
        'true',
      ),
      click(role('tab', { name: 'Decision models' })),
      expectOutMessage(OutMessage.RequestedKind({ kind: 'decision' })),
      Command.resolve(Tabs.FocusTab, Tabs.Message.CompletedFocusTab()),
    )
  })
})
