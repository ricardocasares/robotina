import { assert, describe, it } from '@effect/vitest'

import {
  NOISE_HEADER,
  introHeader,
  makeDecoder,
  makeEncoder,
  stripIntroHeader,
} from './FrameCodec'

const bytes = (...values: ReadonlyArray<number>) => new Uint8Array(values)
const toArray = (value: Uint8Array) => Array.from(value)

describe('FrameCodec', () => {
  it('prefixes the intro header on the first frame only', () => {
    const encoder = makeEncoder()
    const first = encoder.encode(bytes(1, 2, 3))
    const second = encoder.encode(bytes(4))

    assert.deepStrictEqual(toArray(first), [87, 65, 6, 3, 0, 0, 3, 1, 2, 3])
    assert.deepStrictEqual(toArray(second), [0, 0, 1, 4])
  })

  it('embeds routing info in the intro header', () => {
    const header = introHeader(bytes(9, 9))
    assert.deepStrictEqual(
      toArray(header),
      [0x45, 0x44, 0, 1, 0, 0, 2, 9, 9, 87, 65, 6, 3],
    )
    const stripped = stripIntroHeader(header)
    assert.deepStrictEqual(toArray(stripped.routingInfo ?? bytes()), [9, 9])
    assert.strictEqual(stripped.rest.length, 0)
  })

  it('strips a plain intro header', () => {
    const encoded = makeEncoder().encode(bytes(7))
    const { routingInfo, rest } = stripIntroHeader(encoded)
    assert.isUndefined(routingInfo)
    assert.deepStrictEqual(toArray(rest), [0, 0, 1, 7])
    assert.deepStrictEqual(toArray(NOISE_HEADER), [87, 65, 6, 3])
  })

  it('reassembles frames split across feeds and splits coalesced ones', () => {
    const decoder = makeDecoder()
    const a = bytes(0, 0, 2, 10, 11)
    const b = bytes(0, 0, 3, 20, 21, 22)
    const stream = new Uint8Array([...a, ...b])

    assert.deepStrictEqual(decoder.feed(stream.subarray(0, 4)), [])
    assert.strictEqual(decoder.pending(), 4)
    const frames = decoder.feed(stream.subarray(4))
    assert.deepStrictEqual(frames.map(toArray), [
      [10, 11],
      [20, 21, 22],
    ])
    assert.strictEqual(decoder.pending(), 0)
  })

  it('handles a length prefix split across feeds', () => {
    const decoder = makeDecoder()
    assert.deepStrictEqual(decoder.feed(bytes(0)), [])
    assert.deepStrictEqual(decoder.feed(bytes(0, 1)), [])
    assert.deepStrictEqual(decoder.feed(bytes(42)).map(toArray), [[42]])
  })

  it('encodes a 20-bit length', () => {
    const payload = new Uint8Array(70_000)
    const frame = makeEncoder().encode(payload)
    assert.deepStrictEqual(toArray(frame.subarray(4, 7)), [0x01, 0x11, 0x70])
    assert.deepStrictEqual(
      makeDecoder()
        .feed(frame.subarray(4))
        .map(f => f.length),
      [70_000],
    )
  })
})

describe('FrameCodec server encoder', () => {
  it('sends bare frames when the intro header is disabled', () => {
    const encoder = makeEncoder({ introHeader: false })
    assert.deepStrictEqual(
      toArray(encoder.encode(bytes(1, 2))),
      [0, 0, 2, 1, 2],
    )
    assert.deepStrictEqual(toArray(encoder.encode(bytes(3))), [0, 0, 1, 3])
  })
})
