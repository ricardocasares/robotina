import { Effect, Result } from 'effect'

import { afterEach, assert, describe, it, vi } from '@effect/vitest'

import { monoPcm16, stereoPcm24Extensible } from '../fixtures/wav'
import { decode, decodeWav, resample } from './audio'

const tag = (value: string): Array<number> =>
  [...value].map(char => char.charCodeAt(0))
const u16 = (value: number): Array<number> => [value & 255, (value >>> 8) & 255]
const u32 = (value: number): Array<number> => [
  value & 255,
  (value >>> 8) & 255,
  (value >>> 16) & 255,
  (value >>> 24) & 255,
]

/** Builds a WAV file around raw `data` bytes. */
const wav = (options: {
  readonly format: number
  readonly channels: number
  readonly sampleRate: number
  readonly bits: number
  readonly data: ReadonlyArray<number>
  readonly dataSize?: number
}): Uint8Array => {
  const blockAlign = (options.channels * options.bits) / 8
  const fmt = [
    ...u16(options.format),
    ...u16(options.channels),
    ...u32(options.sampleRate),
    ...u32(options.sampleRate * blockAlign),
    ...u16(blockAlign),
    ...u16(options.bits),
  ]
  const body = [
    ...tag('fmt '),
    ...u32(fmt.length),
    ...fmt,
    ...tag('data'),
    ...u32(options.dataSize ?? options.data.length),
    ...options.data,
  ]
  return new Uint8Array([
    ...tag('RIFF'),
    ...u32(4 + body.length),
    ...tag('WAVE'),
    ...body,
  ])
}

const success = (
  result: ReturnType<typeof decodeWav>,
): { samples: Float32Array; sampleRate: number } => {
  assert.isTrue(Result.isSuccess(result), JSON.stringify(result))
  if (Result.isFailure(result)) throw new Error(result.failure)
  return result.success
}

const failure = (result: ReturnType<typeof decodeWav>): string => {
  assert.isTrue(Result.isFailure(result))
  if (Result.isSuccess(result)) throw new Error('expected a failure')
  return result.failure
}

const closeTo = (
  actual: ArrayLike<number>,
  expected: ReadonlyArray<number>,
  tolerance: number,
): void => {
  assert.strictEqual(actual.length, expected.length)
  expected.forEach((value, index) => {
    assert.closeTo(
      actual[index] ?? Number.NaN,
      value,
      tolerance,
      `sample ${index}`,
    )
  })
}

describe('audio.decodeWav', () => {
  it('decodes the mono 16-bit fixture', () => {
    const { samples, sampleRate } = success(decodeWav(monoPcm16))
    assert.strictEqual(sampleRate, 8000)
    const expected = Array.from(
      { length: 64 },
      (_, n) => (16384 * Math.sin((2 * Math.PI * n) / 8)) / 32768,
    )
    closeTo(samples, expected, 1 / 32768)
    assert.closeTo(samples[2] ?? 0, 0.5, 1e-6)
    assert.closeTo(samples[6] ?? 0, -0.5, 1e-6)
  })

  it('decodes the stereo 24-bit extensible fixture, skipping the padded LIST chunk', () => {
    const { samples, sampleRate } = success(decodeWav(stereoPcm24Extensible))
    assert.strictEqual(sampleRate, 16000)
    const expected = Array.from(
      { length: 32 },
      (_, n) => (0.5 * Math.sin((2 * Math.PI * n) / 16) + 0.25) / 2,
    )
    closeTo(samples, expected, 1 / 8388608)
  })

  it('decodes unsigned 8-bit samples', () => {
    const { samples } = success(
      decodeWav(
        wav({
          format: 1,
          channels: 1,
          sampleRate: 8000,
          bits: 8,
          data: [128, 255, 0, 192],
        }),
      ),
    )
    closeTo(samples, [0, 127 / 128, -1, 0.5], 1e-7)
  })

  it('decodes signed 32-bit samples', () => {
    const data = [...u32(0x40000000), ...u32(0x80000000), ...u32(0x7fffffff)]
    const { samples } = success(
      decodeWav(
        wav({ format: 1, channels: 1, sampleRate: 44100, bits: 32, data }),
      ),
    )
    closeTo(samples, [0.5, -1, 1], 1e-6)
  })

  it('decodes 32-bit float samples', () => {
    const floats = new Float32Array([0.25, -0.75, 1])
    const data = Array.from(new Uint8Array(floats.buffer))
    const { samples, sampleRate } = success(
      decodeWav(
        wav({ format: 3, channels: 1, sampleRate: 22050, bits: 32, data }),
      ),
    )
    assert.strictEqual(sampleRate, 22050)
    closeTo(samples, [0.25, -0.75, 1], 0)
  })

  it('averages any number of channels into one', () => {
    // Three channels, two frames: (0.5, -0.5, 0.25) and (1, 0, -1) in 16-bit.
    const s16 = (value: number) => u16(Math.round(value * 32768) & 0xffff)
    const data = [0.5, -0.5, 0.25, 0.9999695, 0, -1].flatMap(s16)
    const { samples } = success(
      decodeWav(
        wav({ format: 1, channels: 3, sampleRate: 16000, bits: 16, data }),
      ),
    )
    closeTo(samples, [0.25 / 3, (0.9999695 + 0 - 1) / 3], 1e-4)
  })

  it('drops a trailing partial frame', () => {
    const { samples } = success(
      decodeWav(
        wav({
          format: 1,
          channels: 2,
          sampleRate: 8000,
          bits: 16,
          data: [0, 0, 0, 0, 1, 0],
        }),
      ),
    )
    assert.strictEqual(samples.length, 1)
  })

  it('clamps a data size that overruns the file', () => {
    const { samples } = success(
      decodeWav(
        wav({
          format: 1,
          channels: 1,
          sampleRate: 8000,
          bits: 16,
          data: [0, 64, 0, 192],
          dataSize: 0xffffffff,
        }),
      ),
    )
    closeTo(samples, [0.5, -0.5], 1e-6)
  })

  it('honours the byte offset of a subarray', () => {
    const padded = new Uint8Array(monoPcm16.length + 5)
    padded.set(monoPcm16, 5)
    const { samples } = success(decodeWav(padded.subarray(5)))
    assert.strictEqual(samples.length, 64)
  })

  it('reports files it cannot decode', () => {
    assert.match(failure(decodeWav(new Uint8Array([1, 2, 3]))), /RIFF/)
    assert.match(failure(decodeWav(new Uint8Array(0))), /RIFF/)
    // WAVE_FORMAT_ADPCM
    assert.match(
      failure(
        decodeWav(
          wav({
            format: 2,
            channels: 1,
            sampleRate: 8000,
            bits: 4,
            data: [0, 0],
          }),
        ),
      ),
      /unsupported encoding/,
    )
    // 20-bit PCM is not a container width.
    assert.match(
      failure(
        decodeWav(
          wav({
            format: 1,
            channels: 1,
            sampleRate: 8000,
            bits: 20,
            data: [0, 0, 0],
          }),
        ),
      ),
      /unsupported encoding/,
    )
    // 16-bit "float".
    assert.match(
      failure(
        decodeWav(
          wav({
            format: 3,
            channels: 1,
            sampleRate: 8000,
            bits: 16,
            data: [0, 0],
          }),
        ),
      ),
      /unsupported encoding/,
    )
    assert.match(
      failure(
        decodeWav(
          wav({ format: 1, channels: 0, sampleRate: 8000, bits: 16, data: [] }),
        ),
      ),
      /channels/,
    )
    assert.match(
      failure(
        decodeWav(
          wav({ format: 1, channels: 1, sampleRate: 0, bits: 16, data: [] }),
        ),
      ),
      /sample rate/,
    )
  })

  it('reports a missing fmt or data chunk and a truncated header', () => {
    const header = [...tag('RIFF'), ...u32(4), ...tag('WAVE')]
    assert.match(failure(decodeWav(new Uint8Array(header))), /fmt/)
    const onlyFmt = new Uint8Array([
      ...header,
      ...tag('fmt '),
      ...u32(16),
      ...u16(1),
      ...u16(1),
      ...u32(8000),
      ...u32(16000),
      ...u16(2),
      ...u16(16),
    ])
    assert.match(failure(decodeWav(onlyFmt)), /data/)
    assert.match(failure(decodeWav(monoPcm16.subarray(0, 30))), /data/)
    assert.match(failure(decodeWav(monoPcm16.subarray(0, 8))), /RIFF/)
  })

  it('does not throw on truncated extensible headers', () => {
    const truncated = stereoPcm24Extensible.subarray(0, 40)
    assert.isTrue(Result.isFailure(decodeWav(truncated)))
  })
})

describe('audio.resample', () => {
  it('returns the input when the rates match', () => {
    const samples = new Float32Array([0.1, 0.2, 0.3])
    assert.strictEqual(resample(samples, 16000, 16000), samples)
  })

  it('returns the input for rates that are not positive and finite', () => {
    const samples = new Float32Array([0.1, 0.2])
    assert.strictEqual(resample(samples, 0, 16000), samples)
    assert.strictEqual(resample(samples, 8000, -1), samples)
    assert.strictEqual(resample(samples, Number.NaN, 8000), samples)
    assert.strictEqual(
      resample(samples, 8000, Number.POSITIVE_INFINITY),
      samples,
    )
  })

  it('returns an empty array unchanged', () => {
    assert.strictEqual(resample(new Float32Array(0), 8000, 16000).length, 0)
  })

  it('interpolates linearly when upsampling', () => {
    const up = resample(new Float32Array([0, 1, 0, -1]), 8000, 16000)
    assert.strictEqual(up.length, 8)
    closeTo(up, [0, 0.5, 1, 0.5, 0, -0.5, -1, -1], 1e-7)
  })

  it('keeps every other sample of a ramp when halving the rate', () => {
    const ramp = Float32Array.from({ length: 8 }, (_, n) => n / 8)
    const down = resample(ramp, 16000, 8000)
    assert.strictEqual(down.length, 4)
    closeTo(down, [0, 2 / 8, 4 / 8, 6 / 8], 1e-7)
  })

  it('scales the length by the rate ratio', () => {
    const { samples } = success(decodeWav(monoPcm16))
    assert.strictEqual(resample(samples, 8000, 16000).length, 128)
    assert.strictEqual(resample(samples, 8000, 4000).length, 32)
    assert.strictEqual(resample(samples, 8000, 12000).length, 96)
  })

  it('keeps a constant signal constant', () => {
    const flat = resample(new Float32Array(10).fill(0.3), 11025, 16000)
    flat.forEach(value => assert.closeTo(value, 0.3, 1e-6))
  })
})

describe('audio.decode', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.effect('decodes WAV selected by media type', () =>
    Effect.gen(function* () {
      const samples = yield* decode(monoPcm16, 'audio/wav', 8000)
      assert.strictEqual(samples.length, 64)
      for (const mediaType of [
        'audio/x-wav',
        'audio/wave',
        'audio/vnd.wave',
        'Audio/WAV; codecs=1',
      ]) {
        assert.strictEqual(
          (yield* decode(monoPcm16, mediaType, 8000)).length,
          64,
        )
      }
    }),
  )

  it.effect('detects WAV by its header whatever the media type says', () =>
    Effect.gen(function* () {
      const samples = yield* decode(monoPcm16, 'application/octet-stream', 8000)
      assert.strictEqual(samples.length, 64)
    }),
  )

  it.effect('resamples to the requested rate', () =>
    Effect.gen(function* () {
      assert.strictEqual(
        (yield* decode(monoPcm16, 'audio/wav', 16000)).length,
        128,
      )
      assert.strictEqual(
        (yield* decode(stereoPcm24Extensible, 'audio/wav', 8000)).length,
        16,
      )
    }),
  )

  it.effect('fails with UnsupportedInput for a broken WAV', () =>
    Effect.gen(function* () {
      const error = yield* decode(
        new Uint8Array([1, 2, 3]),
        'audio/wav',
        16000,
      ).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'TransformersError')
      assert.strictEqual(error.reason, 'UnsupportedInput')
      assert.include(error.message, 'WAV')
    }),
  )

  it.effect(
    'fails with UnsupportedInput naming the media type when there is no AudioContext',
    () =>
      Effect.gen(function* () {
        assert.strictEqual(typeof AudioContext, 'undefined')
        const error = yield* decode(
          new Uint8Array([0xff, 0xfb, 0x90]),
          'audio/mpeg',
          16000,
        ).pipe(Effect.flip)
        assert.strictEqual(error.reason, 'UnsupportedInput')
        assert.include(error.message, 'audio/mpeg')
      }),
  )

  describe('with an AudioContext', () => {
    interface FakeBuffer {
      readonly numberOfChannels: number
      readonly length: number
      readonly getChannelData: (channel: number) => Float32Array
    }

    const stubContext = (buffer: FakeBuffer | Error) => {
      const state = {
        sampleRate: 0,
        closed: false,
        decoded: new Array<ArrayBuffer>(),
      }
      class FakeAudioContext {
        constructor(options: { sampleRate: number }) {
          state.sampleRate = options.sampleRate
        }
        decodeAudioData(data: ArrayBuffer): Promise<FakeBuffer> {
          state.decoded.push(data)
          return buffer instanceof Error
            ? Promise.reject(buffer)
            : Promise.resolve(buffer)
        }
        close(): Promise<void> {
          state.closed = true
          return Promise.resolve()
        }
      }
      vi.stubGlobal('AudioContext', FakeAudioContext)
      return state
    }

    it.effect(
      'downmixes stereo like Transformers.js and closes the context',
      () =>
        Effect.gen(function* () {
          const left = new Float32Array([0.5, -0.25, 1])
          const right = new Float32Array([0.25, 0.25, -1])
          const state = stubContext({
            numberOfChannels: 2,
            length: 3,
            getChannelData: channel => (channel === 0 ? left : right),
          })
          const input = new Uint8Array([1, 2, 3, 4])
          const samples = yield* decode(input, 'audio/mpeg', 16000)
          closeTo(
            samples,
            [
              (Math.SQRT2 * 0.75) / 2,
              (Math.SQRT2 * 0) / 2,
              (Math.SQRT2 * 0) / 2,
            ],
            1e-6,
          )
          assert.strictEqual(state.sampleRate, 16000)
          assert.isTrue(state.closed)
          // The caller's bytes were copied, not detached.
          assert.strictEqual(input.length, 4)
          assert.strictEqual(state.decoded[0]?.byteLength, 4)
        }),
    )

    it.effect('copies a mono buffer instead of exposing its memory', () =>
      Effect.gen(function* () {
        const channel = new Float32Array([0.1, 0.2])
        stubContext({
          numberOfChannels: 1,
          length: 2,
          getChannelData: () => channel,
        })
        const samples = yield* decode(new Uint8Array([1]), 'audio/ogg', 16000)
        closeTo(samples, [0.1, 0.2], 1e-7)
        assert.notStrictEqual(samples.buffer, channel.buffer)
      }),
    )

    it.effect('averages buffers with more than two channels', () =>
      Effect.gen(function* () {
        const channels = [
          new Float32Array([0.3, 0]),
          new Float32Array([0.3, 0]),
          new Float32Array([0.3, 0.9]),
        ]
        stubContext({
          numberOfChannels: 3,
          length: 2,
          getChannelData: channel => channels[channel] ?? new Float32Array(2),
        })
        const samples = yield* decode(new Uint8Array([1]), 'audio/webm', 16000)
        closeTo(samples, [0.3, 0.3], 1e-6)
      }),
    )

    it.effect(
      'fails with UnsupportedInput when the browser cannot decode the bytes',
      () =>
        Effect.gen(function* () {
          const state = stubContext(new Error('EncodingError'))
          const error = yield* decode(
            new Uint8Array([1]),
            'audio/mpeg',
            16000,
          ).pipe(Effect.flip)
          assert.strictEqual(error.reason, 'UnsupportedInput')
          assert.include(error.message, 'audio/mpeg')
          assert.isTrue(state.closed)
        }),
    )

    it.effect('still decodes WAV without touching the AudioContext', () =>
      Effect.gen(function* () {
        const state = stubContext(new Error('must not be called'))
        const samples = yield* decode(monoPcm16, 'audio/wav', 8000)
        assert.strictEqual(samples.length, 64)
        assert.strictEqual(state.decoded.length, 0)
      }),
    )
  })
})
