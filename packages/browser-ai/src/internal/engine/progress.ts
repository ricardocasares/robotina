import { PubSub } from 'effect'

import type { ProgressCallback, ProgressInfo } from '@huggingface/transformers'

import type { FileProgress, ProgressEvent } from '../../Protocol'

/**
 * Transformers.js `progress_callback` payloads → `ProgressEvent`s. Every
 * `from_pretrained` call of one load shares a callback made by
 * `progressCallback`, so a single stream carries the whole load.
 *
 * @module
 */

const finite = (value: number): number => (Number.isFinite(value) ? value : 0)

const toFiles = (
  files: Readonly<Record<string, { loaded: number; total: number }>>,
): Record<string, FileProgress> =>
  Object.fromEntries(
    Object.entries(files).map(([file, progress]) => [
      file,
      { loaded: finite(progress.loaded), total: finite(progress.total) },
    ]),
  )

/**
 * Maps one library event. `ready` has no counterpart: the engine emits
 * `ModelReady` itself once the model passed its own checks.
 */
export const toProgressEvent = (
  modelId: string,
  info: ProgressInfo,
): ProgressEvent | undefined => {
  switch (info.status) {
    case 'initiate':
      return { _tag: 'FileInitiate', modelId, file: info.file }
    case 'download':
      return { _tag: 'FileDownload', modelId, file: info.file }
    case 'progress':
      return {
        _tag: 'FileProgress',
        modelId,
        file: info.file,
        loaded: finite(info.loaded),
        total: finite(info.total),
      }
    case 'done':
      return { _tag: 'FileDone', modelId, file: info.file }
    case 'progress_total':
      return {
        _tag: 'ModelProgress',
        modelId,
        loaded: finite(info.loaded),
        total: finite(info.total),
        files: toFiles(info.files),
      }
    case 'ready':
      return undefined
  }
}

/** A `progress_callback` that publishes the mapped events of `modelId`. */
export const progressCallback =
  (pubsub: PubSub.PubSub<ProgressEvent>, modelId: string): ProgressCallback =>
  info => {
    const event = toProgressEvent(modelId, info)
    if (event !== undefined) PubSub.publishUnsafe(pubsub, event)
  }
