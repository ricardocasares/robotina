import { Array, Function, Match, Option, Record, Schema, pipe } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

import { Protocol } from '@robotina/ai-transformers'

/**
 * Whether a catalogue model's files sit in the browser's Cache API, and how a
 * download that is under way is going. The Models page keeps one value per
 * model id; the engine's `ProgressEvent`s and the cache checks drive it.
 *
 * `Unknown` is the state before the first cache check (the engine is still
 * starting, or the check is in flight). `Downloading` keeps the bytes
 * Transformers.js reported for each file, which the progress bar sums.
 * Reading a cached model back reports the same events as a download, so a
 * cached model that another feature loads passes through `Downloading` too
 * and ends in `Downloaded`.
 */
export const DownloadState = defineTaggedUnion({
  Unknown: {},
  NotDownloaded: {},
  Downloading: { files: Schema.Record(Schema.String, Protocol.FileProgress) },
  Downloaded: { bytes: Schema.Number },
  Removing: {},
  Failed: { reason: Schema.String },
})
export type DownloadState = typeof DownloadState.Type

/** Bytes per file, keyed by the path inside the repository. */
export type Files = Readonly<Record<string, Protocol.FileProgress>>

const NO_FILES: Files = {}

const NO_PROGRESS: Protocol.FileProgress = { loaded: 0, total: 0 }

export const fromCacheCheck = (
  isCached: boolean,
  bytes: number,
): DownloadState =>
  isCached ? DownloadState.Downloaded({ bytes }) : DownloadState.NotDownloaded()

export const loadedBytes = (files: Files): number =>
  pipe(
    Record.values(files),
    Array.reduce(0, (sum, file) => sum + file.loaded),
  )

export const totalBytes = (files: Files): number =>
  pipe(
    Record.values(files),
    Array.reduce(0, (sum, file) => sum + file.total),
  )

const filesOf = (state: DownloadState): Files =>
  state._tag === 'Downloading' ? state.files : NO_FILES

const withFile = (
  files: Files,
  file: string,
  change: (current: Protocol.FileProgress) => Protocol.FileProgress,
): Files =>
  Record.set(
    files,
    file,
    change(
      pipe(
        Record.get(files, file),
        Option.getOrElse(() => NO_PROGRESS),
      ),
    ),
  )

const downloading = (files: Files): DownloadState =>
  DownloadState.Downloading({ files })

/**
 * Applies one engine event to the state of its model. An event for a model
 * that is not downloading starts a download from what the event says, which
 * is also how a model loaded by another feature shows up here.
 *
 * `ModelReady` also arrives without any file event when the model was already
 * resident in the engine; a `Downloaded` model then keeps the size the cache
 * measured instead of dropping to zero bytes.
 */
export const applyProgressEvent = (
  state: DownloadState,
  event: Protocol.ProgressEvent,
): DownloadState => {
  const files = filesOf(state)
  return Match.value(event).pipe(
    Match.withReturnType<DownloadState>(),
    Match.tag('FileInitiate', 'FileDownload', ({ file }) =>
      downloading(withFile(files, file, Function.identity)),
    ),
    Match.tag('FileProgress', ({ file, loaded, total }) =>
      downloading(Record.set(files, file, { loaded, total })),
    ),
    Match.tag('FileDone', ({ file }) =>
      downloading(
        withFile(files, file, current => ({
          loaded: current.total,
          total: current.total,
        })),
      ),
    ),
    Match.tag('ModelProgress', ({ files: reported }) =>
      downloading(Record.union(files, reported, (_, latest) => latest)),
    ),
    Match.tag('ModelReady', () =>
      state._tag === 'Downloaded'
        ? state
        : DownloadState.Downloaded({ bytes: totalBytes(files) }),
    ),
    Match.tag('ModelFailed', ({ error }) =>
      DownloadState.Failed({ reason: error.message }),
    ),
    Match.exhaustive,
  )
}

/** The ratio in `[0, 1]` of a download whose total is known; `None` while it is unknown or nothing is downloading. */
export const progress = (state: DownloadState): Option.Option<number> => {
  if (state._tag !== 'Downloading') {
    return Option.none()
  }
  const total = totalBytes(state.files)
  return total > 0
    ? Option.some(Math.min(1, loadedBytes(state.files) / total))
    : Option.none()
}

/** Whether an operation on the model is in flight, so its row's actions should wait. */
export const isBusy = (state: DownloadState): boolean =>
  DownloadState.match(state, {
    Unknown: () => true,
    NotDownloaded: () => false,
    Downloading: () => true,
    Downloaded: () => false,
    Removing: () => true,
    Failed: () => false,
  })

/** The bytes the model occupies in the cache, once measured. */
export const cachedBytes = (state: DownloadState): Option.Option<number> =>
  state._tag === 'Downloaded' ? Option.some(state.bytes) : Option.none()

/** Whether the model loads without a network: its files are all cached. */
export const isAvailableOffline = (state: DownloadState): boolean =>
  state._tag === 'Downloaded'
