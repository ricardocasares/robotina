import { Effect, Result } from 'effect'
import type { Scope } from 'effect'

import { transformersError } from '../TransformersError'
import type { TransformersError } from '../TransformersError'

/**
 * Turns audio bytes into the mono `Float32Array` samples at the sample rate a
 * model's feature extractor expects. WAV is decoded in plain TypeScript, so it
 * works everywhere, including workers. Other containers (MP3, OGG, WebM, …)
 * need the browser's `AudioContext`, which only exists on the main thread.
 *
 * @module
 */

/** Mono samples in `[-1, 1]` and the rate they were recorded at. */
export interface DecodedAudio {
  readonly samples: Float32Array
  readonly sampleRate: number
}

const wavMediaTypes: ReadonlySet<string> = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
])

/** `audio/WAV; codecs=1` → `audio/wav`. */
const baseMediaType = (mediaType: string): string =>
  (mediaType.split(';')[0] ?? '').trim().toLowerCase()

const tagAt = (bytes: Uint8Array, offset: number): string =>
  String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  )

const hasWavHeader = (bytes: Uint8Array): boolean =>
  bytes.length >= 12 && tagAt(bytes, 0) === 'RIFF' && tagAt(bytes, 8) === 'WAVE'

/** Whether the bytes are WAV: by media type, or by their `RIFF…WAVE` header. */
const isWav = (bytes: Uint8Array, mediaType: string): boolean =>
  wavMediaTypes.has(baseMediaType(mediaType)) || hasWavHeader(bytes)

const FORMAT_PCM = 1
const FORMAT_FLOAT = 3
const FORMAT_EXTENSIBLE = 0xfffe

interface WavFormat {
  /** `1` integer PCM or `3` IEEE float, after resolving the extensible header. */
  readonly format: number
  readonly channels: number
  readonly sampleRate: number
  readonly bitsPerSample: number
}

interface ChunkRange {
  readonly offset: number
  readonly size: number
}

interface WavChunks {
  readonly fmt: ChunkRange | undefined
  readonly data: ChunkRange | undefined
}

/**
 * Walks the RIFF chunks (each padded to an even size) up to the `data` chunk.
 * A chunk size that overruns the file (a truncated or streamed file) is
 * clamped to the bytes present.
 */
const findChunks = (bytes: Uint8Array, view: DataView): WavChunks => {
  let fmt: ChunkRange | undefined
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = tagAt(bytes, offset)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    const available = bytes.length - body
    const clamped = { offset: body, size: Math.min(size, available) }
    if (id === 'fmt ') fmt = clamped
    if (id === 'data') return { fmt, data: clamped }
    offset = body + size + (size & 1)
  }
  return { fmt, data: undefined }
}

const readFormat = (
  view: DataView,
  chunk: ChunkRange,
): Result.Result<WavFormat, string> => {
  if (chunk.size < 16 || chunk.offset + 16 > view.byteLength) {
    return Result.fail('the fmt chunk is too short')
  }
  const at = chunk.offset
  const tag = view.getUint16(at, true)
  const extensible = tag === FORMAT_EXTENSIBLE && chunk.size >= 26
  const format = extensible ? view.getUint16(at + 24, true) : tag
  const channels = view.getUint16(at + 2, true)
  const sampleRate = view.getUint32(at + 4, true)
  const bitsPerSample = view.getUint16(at + 14, true)
  if (channels < 1) return Result.fail('the file declares no channels')
  if (sampleRate < 1) return Result.fail('the file declares no sample rate')
  const supported =
    (format === FORMAT_PCM && [8, 16, 24, 32].includes(bitsPerSample)) ||
    (format === FORMAT_FLOAT && bitsPerSample === 32)
  return supported
    ? Result.succeed({ format, channels, sampleRate, bitsPerSample })
    : Result.fail(
        `unsupported encoding (format ${format}, ${bitsPerSample} bits per sample)`,
      )
}

/** Reads one sample at `offset` as a float in `[-1, 1]`. */
type SampleReader = (view: DataView, offset: number) => number

const readSample = (format: WavFormat): SampleReader => {
  if (format.format === FORMAT_FLOAT) {
    return (view, offset) => view.getFloat32(offset, true)
  }
  switch (format.bitsPerSample) {
    case 8:
      return (view, offset) => (view.getUint8(offset) - 128) / 128
    case 16:
      return (view, offset) => view.getInt16(offset, true) / 32768
    case 24:
      return (view, offset) => {
        const value =
          view.getUint8(offset) |
          (view.getUint8(offset + 1) << 8) |
          (view.getUint8(offset + 2) << 16)
        return (value & 0x800000 ? value - 0x1000000 : value) / 8388608
      }
    default:
      return (view, offset) => view.getInt32(offset, true) / 2147483648
  }
}

/** Reads `frames` interleaved frames and averages their channels. */
const readMono = (
  view: DataView,
  data: ChunkRange,
  format: WavFormat,
): Float32Array => {
  const read = readSample(format)
  const width = format.bitsPerSample / 8
  const frameSize = width * format.channels
  const frames = Math.floor(data.size / frameSize)
  const samples = new Float32Array(frames)
  for (let frame = 0; frame < frames; frame++) {
    const start = data.offset + frame * frameSize
    let sum = 0
    for (let channel = 0; channel < format.channels; channel++) {
      sum += read(view, start + channel * width)
    }
    samples[frame] = sum / format.channels
  }
  return samples
}

/**
 * Decodes a WAV file. Accepts integer PCM at 8, 16, 24 and 32 bits and 32-bit
 * float, in the plain or the `WAVE_FORMAT_EXTENSIBLE` header, with any number
 * of channels: they are averaged into one. Fails with a message when the bytes
 * are not a WAV file this decoder understands. Pure: no I/O, never throws.
 */
export const decodeWav = (
  bytes: Uint8Array,
): Result.Result<DecodedAudio, string> => {
  if (!hasWavHeader(bytes)) return Result.fail('missing RIFF/WAVE header')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const { fmt, data } = findChunks(bytes, view)
  if (fmt === undefined) return Result.fail('missing fmt chunk')
  if (data === undefined) return Result.fail('missing data chunk')
  return readFormat(view, fmt).pipe(
    Result.map(format => ({
      samples: readMono(view, data, format),
      sampleRate: format.sampleRate,
    })),
  )
}

/**
 * Converts `samples` from `from` to `to` hertz by linear interpolation. Returns
 * the input unchanged when the rates are equal or either is not a positive
 * finite number. Pure.
 */
export const resample = (
  samples: Float32Array,
  from: number,
  to: number,
): Float32Array => {
  const valid =
    Number.isFinite(from) && Number.isFinite(to) && from > 0 && to > 0
  if (!valid || from === to || samples.length === 0) return samples
  const length = Math.max(1, Math.round((samples.length * to) / from))
  const resampled = new Float32Array(length)
  const last = samples.length - 1
  for (let index = 0; index < length; index++) {
    const position = (index * from) / to
    const lower = Math.min(Math.floor(position), last)
    const upper = Math.min(lower + 1, last)
    const fraction = position - lower
    resampled[index] =
      (samples[lower] ?? 0) * (1 - fraction) + (samples[upper] ?? 0) * fraction
  }
  return resampled
}

const unsupportedAudio = (detail: string, cause?: unknown): TransformersError =>
  transformersError('UnsupportedInput', { detail, cause })

const decodeWavTo = (
  bytes: Uint8Array,
  sampleRate: number,
): Effect.Effect<Float32Array, TransformersError> =>
  Effect.fromResult(decodeWav(bytes)).pipe(
    Effect.mapError(message =>
      unsupportedAudio(`Invalid WAV audio: ${message}`),
    ),
    Effect.map(wav => resample(wav.samples, wav.sampleRate, sampleRate)),
  )

/**
 * Folds a decoded buffer to mono the way Transformers.js `load_audio` does
 * for stereo (`sqrt(2) * (left + right) / 2`, FFmpeg's `-ac 1`). One channel is
 * copied (the buffer's own memory must not leak into a request that is
 * transferred to a worker) and more than two are averaged.
 */
const toMono = (buffer: AudioBuffer): Float32Array => {
  const channels = buffer.numberOfChannels
  if (channels === 1) return buffer.getChannelData(0).slice()
  const mono = new Float32Array(buffer.length)
  const scale = channels === 2 ? Math.SQRT2 / 2 : 1 / channels
  for (let channel = 0; channel < channels; channel++) {
    const data = buffer.getChannelData(channel)
    for (let index = 0; index < mono.length; index++) {
      mono[index] = (mono[index] ?? 0) + (data[index] ?? 0) * scale
    }
  }
  return mono
}

const openContext = (
  sampleRate: number,
  mediaType: string,
): Effect.Effect<AudioContext, TransformersError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.try({
      try: () => new AudioContext({ sampleRate }),
      catch: cause =>
        unsupportedAudio(
          `Cannot create an AudioContext at ${sampleRate} Hz to decode ${mediaType} audio`,
          cause,
        ),
    }),
    context => Effect.ignore(Effect.tryPromise(() => context.close())),
  )

const decodeWithContext = (
  bytes: Uint8Array,
  mediaType: string,
  sampleRate: number,
): Effect.Effect<Float32Array, TransformersError> =>
  Effect.scoped(
    openContext(sampleRate, mediaType).pipe(
      Effect.flatMap(context =>
        Effect.tryPromise({
          // `decodeAudioData` detaches the buffer it is given, so hand it a copy.
          try: () => context.decodeAudioData(bytes.slice().buffer),
          catch: cause =>
            unsupportedAudio(`Cannot decode ${mediaType} audio`, cause),
        }),
      ),
      Effect.map(toMono),
    ),
  )

/**
 * Decodes audio bytes into mono samples at `sampleRate` hertz.
 *
 * WAV (by media type or `RIFF…WAVE` header) goes through `decodeWav` and
 * `resample` and works in every thread. Any other format is decoded by
 * `AudioContext({ sampleRate })` when it exists, which resamples natively; in
 * environments without one (workers, Node) it fails with `UnsupportedInput`
 * naming the media type, because the bytes cannot be read there.
 */
export const decode = (
  bytes: Uint8Array,
  mediaType: string,
  sampleRate: number,
): Effect.Effect<Float32Array, TransformersError> =>
  isWav(bytes, mediaType)
    ? decodeWavTo(bytes, sampleRate)
    : Effect.suspend(() =>
        typeof AudioContext === 'undefined'
          ? Effect.fail(
              unsupportedAudio(
                `Cannot decode ${mediaType} audio without AudioContext (unavailable in workers); pass WAV instead`,
              ),
            )
          : decodeWithContext(bytes, mediaType, sampleRate),
      )
