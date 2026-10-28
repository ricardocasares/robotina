import { Effect } from 'effect'

import { RawImage } from '@huggingface/transformers'

import type { AudioPart, ImagePart } from '../../Protocol'
import { transformersError } from '../../TransformersError'
import type { TransformersError } from '../../TransformersError'
import { describeCause } from './guards'

/**
 * Media parts → what processors take: images become `RawImage`s (decoded
 * with `createImageBitmap` and `OffscreenCanvas`, present in windows and
 * workers), audio is resampled to the feature extractor's rate.
 *
 * @module
 */

const fromBytes = (
  part: Extract<ImagePart['source'], { kind: 'bytes' }>,
  modelId: string,
): Effect.Effect<RawImage, TransformersError> =>
  Effect.tryPromise({
    // Copied: the buffer may be transferred away once the request is done.
    try: () =>
      RawImage.fromBlob(
        new Blob([new Uint8Array(part.data)], { type: part.mediaType }),
      ),
    catch: cause =>
      transformersError('UnsupportedInput', {
        modelId,
        detail: `cannot decode ${part.mediaType} image: ${describeCause(cause)}`,
        cause,
      }),
  })

const fromUrl = (
  url: string,
  modelId: string,
): Effect.Effect<RawImage, TransformersError> =>
  Effect.tryPromise({
    try: () => RawImage.fromURL(url),
    catch: cause =>
      transformersError('Download', {
        modelId,
        detail: `cannot load image ${url}: ${describeCause(cause)}`,
        cause,
      }),
  })

/** Decodes one image part. Undecodable bytes are `UnsupportedInput`, unreachable URLs `Download`. */
export const toRawImage = (
  part: ImagePart,
  modelId: string,
): Effect.Effect<RawImage, TransformersError> =>
  part.source.kind === 'bytes'
    ? fromBytes(part.source, modelId)
    : fromUrl(part.source.url, modelId)

/**
 * Linear-interpolation resampling of mono PCM. Returns a copy even when the
 * rates match, because the caller's buffer may be transferred away.
 */
export const resample = (
  samples: Float32Array,
  from: number,
  to: number,
): Float32Array => {
  if (from === to || from <= 0 || to <= 0 || samples.length === 0) {
    return Float32Array.from(samples)
  }
  const length = Math.max(1, Math.round((samples.length * to) / from))
  const ratio = from / to
  const output = new Float32Array(length)
  const last = samples.length - 1
  for (let index = 0; index < length; index++) {
    const position = index * ratio
    const left = Math.min(Math.floor(position), last)
    const right = Math.min(left + 1, last)
    const weight = position - left
    output[index] =
      (samples[left] ?? 0) * (1 - weight) + (samples[right] ?? 0) * weight
  }
  return output
}

/** The samples of an audio part at `sampleRate` hertz. */
export const toSamples = (part: AudioPart, sampleRate: number): Float32Array =>
  resample(part.samples, part.sampleRate, sampleRate)
