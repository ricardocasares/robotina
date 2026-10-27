import { Effect, Option, Stream, SubscriptionRef } from 'effect'
import type { Scope } from 'effect'

import type { FileProgress, ModelInfo, ProgressEvent } from './Protocol'
import type { TransformersClientService } from './TransformersClient'
import type { TransformersError } from './TransformersError'

/**
 * Folds the `ProgressEvent` stream of `TransformersClient.progress` into the
 * per-model snapshots a progress UI renders: bytes loaded and total across
 * all files, a `[0, 1]` ratio, and the terminal state with its `ModelInfo` or
 * error. `reduce` is pure; `snapshots` and `forModel` run it over a stream.
 *
 * @module
 */

/** The state of one model's load. */
export interface Snapshot {
  readonly modelId: string
  readonly status: 'loading' | 'ready' | 'failed'
  /** Bytes per file, keyed by the file path inside the repository. */
  readonly files: Readonly<Record<string, FileProgress>>
  /** Sum of `files[*].loaded`. */
  readonly loaded: number
  /** Sum of `files[*].total`; `0` until the first size is known. */
  readonly total: number
  /** `loaded / total` in `[0, 1]`, `0` while `total` is unknown, `1` once ready. */
  readonly progress: number
  readonly info?: ModelInfo
  readonly error?: TransformersError
}

const initial = (modelId: string): Snapshot => ({
  modelId,
  status: 'loading',
  files: {},
  loaded: 0,
  total: 0,
  progress: 0,
})

const withTotals = (
  snapshot: Omit<Snapshot, 'loaded' | 'total' | 'progress'>,
): Snapshot => {
  let loaded = 0
  let total = 0
  for (const file of Object.values(snapshot.files)) {
    loaded += file.loaded
    total += file.total
  }
  const progress =
    snapshot.status === 'ready'
      ? 1
      : total > 0
        ? Math.min(1, loaded / total)
        : 0
  return { ...snapshot, loaded, total, progress }
}

const withFile = (
  snapshot: Snapshot,
  file: string,
  update: (current: FileProgress) => FileProgress,
): Snapshot =>
  withTotals({
    ...snapshot,
    files: {
      ...snapshot.files,
      [file]: update(snapshot.files[file] ?? { loaded: 0, total: 0 }),
    },
  })

/**
 * Applies one event to the snapshot of its model. A file or aggregate event
 * arriving after the model was ready or failed starts a fresh load, which is
 * what happens when a disposed model is loaded again.
 */
export const reduce = (
  snapshot: Snapshot | undefined,
  event: ProgressEvent,
): Snapshot => {
  const current =
    snapshot === undefined ||
    (snapshot.status !== 'loading' &&
      event._tag !== 'ModelReady' &&
      event._tag !== 'ModelFailed')
      ? initial(event.modelId)
      : snapshot
  switch (event._tag) {
    case 'FileInitiate':
    case 'FileDownload':
      return withFile(current, event.file, file => file)
    case 'FileProgress':
      return withFile(current, event.file, () => ({
        loaded: event.loaded,
        total: event.total,
      }))
    case 'FileDone':
      return withFile(current, event.file, file => ({
        loaded: file.total,
        total: file.total,
      }))
    case 'ModelProgress':
      return withTotals({
        ...current,
        files: { ...current.files, ...event.files },
      })
    case 'ModelReady': {
      const files = Object.fromEntries(
        Object.entries(current.files).map(([name, file]) => [
          name,
          { loaded: file.total, total: file.total },
        ]),
      )
      return withTotals({
        modelId: current.modelId,
        status: 'ready',
        files,
        info: event.info,
      })
    }
    case 'ModelFailed':
      return withTotals({
        modelId: current.modelId,
        status: 'failed',
        files: current.files,
        error: event.error,
      })
  }
}

const updateMap = (
  map: ReadonlyMap<string, Snapshot>,
  event: ProgressEvent,
): ReadonlyMap<string, Snapshot> => {
  const next = new Map(map)
  next.set(event.modelId, reduce(map.get(event.modelId), event))
  return next
}

/**
 * Subscribes to `TransformersClient.progress` and folds the events into a
 * `SubscriptionRef` of snapshots keyed by model id. The subscription exists
 * once this returns, so a load started right after is observed from its first
 * event; the fold runs in a fiber bound to the scope. Build it where the UI
 * lives and read `SubscriptionRef.changes` from there.
 */
export const snapshots = Effect.fnUntraced(function* (
  progress: TransformersClientService['progress'],
) {
  const ref = yield* SubscriptionRef.make<ReadonlyMap<string, Snapshot>>(
    new Map(),
  )
  const events = yield* progress
  yield* events.pipe(
    Stream.runForEach(event =>
      SubscriptionRef.update(ref, map => updateMap(map, event)),
    ),
    Effect.forkScoped,
  )
  return ref
})

/**
 * Subscribes and yields the successive snapshots of one model, one per event
 * that concerns it.
 */
export const forModel = (
  progress: TransformersClientService['progress'],
  modelId: string,
): Effect.Effect<Stream.Stream<Snapshot>, never, Scope.Scope> =>
  Effect.map(progress, events =>
    events.pipe(
      Stream.filter(event => event.modelId === modelId),
      Stream.mapAccum(
        () => Option.none<Snapshot>(),
        (state, event) => {
          const next = reduce(Option.getOrUndefined(state), event)
          return [Option.some(next), [next]] as const
        },
      ),
    ),
  )
