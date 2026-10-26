import { Effect, Result } from 'effect'
import { Hex } from 'effect/encoding'

import { assert, describe, it } from '@effect/vitest'

import {
  BinaryDecodeError,
  decode,
  decodeUncompressed,
  encode,
} from './BinaryCodec'
import { node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import * as F from './fixtures/binary'
import {
  DOUBLE_BYTE_TOKENS,
  SINGLE_BYTE_TOKENS,
  TOKEN_MAP,
} from './internal/binaryTokens'

const utf8 = (text: string) => new TextEncoder().encode(text)

const fromHex = (hex: string): Uint8Array => {
  const bytes = Hex.decode(hex)
  if (Result.isFailure(bytes)) return assert.fail(`not hex: ${hex}`)
  return bytes.success
}

const unwrap = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) {
    return assert.fail(`expected success, got ${String(result.failure)}`)
  }
  return result.success
}

const reasonOf = (bytes: Uint8Array): string => {
  const result = decodeUncompressed(bytes)
  if (Result.isFailure(result)) return result.failure.reason
  return assert.fail(`expected a decode error for ${Hex.encode(bytes)}`)
}

const pattern = (length: number, step: number) =>
  Uint8Array.from({ length }, (_, i) => (i * step + 3) % 256)

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i])

const deflate = (data: Uint8Array) =>
  Effect.promise(async () => {
    const stream = new Blob([data.slice()])
      .stream()
      .pipeThrough(new CompressionStream('deflate'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  })

interface Fixture {
  readonly name: string
  readonly hex: string
  readonly node: BinaryNode
  /** What decoding yields when it is not the node itself. */
  readonly decoded?: BinaryNode
}

const fixtures: ReadonlyArray<Fixture> = [
  {
    name: 'IQ_PING',
    hex: F.IQ_PING,
    node: node(
      'iq',
      { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p', id: '1234.56-7' },
      [node('ping')],
    ),
  },
  {
    name: 'MESSAGE_ENC',
    hex: F.MESSAGE_ENC,
    node: node(
      'message',
      {
        to: '5511999999999@s.whatsapp.net',
        type: 'text',
        id: '3EB0C767D0FF3F4E5C0A',
      },
      [
        node('participants', {}, [
          node('to', { jid: '5511888888888:2@s.whatsapp.net' }, [
            node('enc', { v: '2', type: 'pkmsg' }, pattern(20, 7)),
          ]),
        ]),
        node('device-identity', {}, pattern(5, 11)),
      ],
    ),
  },
  {
    name: 'STRING_CONTENT',
    hex: F.STRING_CONTENT,
    node: node('list', {}, [
      node('item', {}, 'available'),
      node('item', {}, '15551234567'),
      node('item', {}, 'ABCDEF'),
      node('item', {}, '5511999999999@s.whatsapp.net'),
    ]),
  },
  {
    name: 'RAW_TEXT',
    hex: F.RAW_TEXT,
    node: node('body', {}, 'hello world'),
    decoded: node('body', {}, utf8('hello world')),
  },
  {
    name: 'BYTE_CONTENT',
    hex: F.BYTE_CONTENT,
    node: node(
      'enc',
      { v: '2', type: 'msg' },
      Uint8Array.from([0, 1, 2, 3, 0xff]),
    ),
  },
  {
    name: 'DOUBLE_TOKENS',
    hex: F.DOUBLE_TOKENS,
    node: node('presence', {
      a: 'read-self',
      b: DOUBLE_BYTE_TOKENS[1]?.[5] ?? '',
      c: DOUBLE_BYTE_TOKENS[2]?.[100] ?? '',
      d: DOUBLE_BYTE_TOKENS[3]?.[255] ?? '',
    }),
  },
  {
    name: 'NIBBLE_PACKED',
    hex: F.NIBBLE_PACKED,
    node: node('user', {
      id: '15551234567',
      t: '1700000000',
      p: '12-34.56',
      q: '7.',
    }),
  },
  {
    name: 'HEX_PACKED',
    hex: F.HEX_PACKED,
    node: node('user', {
      id: '3EB0A1B2C3D4E5F60718',
      h: 'ABCDEF1',
      lower: 'abcdef',
    }),
  },
  {
    name: 'AD_JID',
    hex: F.AD_JID,
    node: node('participant', { jid: '123456789:4@s.whatsapp.net' }),
  },
  {
    name: 'JIDS',
    hex: F.JIDS,
    node: node(
      'jids',
      {},
      [
        '5@lid',
        '1234567890123:12@lid',
        '123:99@hosted',
        '123:99@hosted.lid',
        '120363025246125486-1234567890@g.us',
        'status@broadcast',
        '@g.us',
        '123:0@s.whatsapp.net',
        '5511999999999@c.us',
        'abc@bot',
      ].map(jid => node('a', { jid })),
    ),
    // Device 0 is written as an AD_JID, which reads back without the suffix.
    decoded: node(
      'jids',
      {},
      [
        '5@lid',
        '1234567890123:12@lid',
        '123:99@hosted',
        '123:99@hosted.lid',
        '120363025246125486-1234567890@g.us',
        'status@broadcast',
        '@g.us',
        '123@s.whatsapp.net',
        '5511999999999@c.us',
        'abc@bot',
      ].map(jid => node('a', { jid })),
    ),
  },
  {
    name: 'BLOB_BOUNDARIES',
    hex: F.BLOB_BOUNDARIES,
    node: node('blobs', {}, [
      node('a', {}, pattern(255, 5)),
      node('a', {}, pattern(256, 3)),
      node('a', {}, pattern(1000, 13)),
    ]),
  },
  {
    name: 'EMPTY_ATTR',
    hex: F.EMPTY_ATTR,
    node: node('a', { x: '', y: '1' }),
  },
  {
    name: 'EMPTY_LIST',
    hex: F.EMPTY_LIST,
    node: node('list', {}, []),
  },
  {
    name: 'UNICODE_ATTR',
    hex: F.UNICODE_ATTR,
    node: node('message', { notify: 'Zoë ☃ \u{1F600}' }),
  },
  {
    name: 'CHILDREN_255',
    hex: F.CHILDREN_255,
    node: node(
      'list',
      {},
      Array.from({ length: 255 }, () => node('user')),
    ),
  },
  {
    name: 'CHILDREN_256',
    hex: F.CHILDREN_256,
    node: node(
      'list',
      {},
      Array.from({ length: 256 }, () => node('user')),
    ),
  },
  {
    name: 'MANY_ATTRS',
    hex: F.MANY_ATTRS,
    node: node(
      'a',
      Object.fromEntries(
        Array.from({ length: 130 }, (_, i) => [`k${i}`, String(i)]),
      ),
    ),
  },
]

describe('BinaryCodec fixtures from Baileys', () => {
  for (const fixture of fixtures) {
    it(`encode matches ${fixture.name}`, () => {
      assert.strictEqual(Hex.encode(encode(fixture.node)), fixture.hex)
    })

    it(`decodeUncompressed reads ${fixture.name}`, () => {
      const result = decodeUncompressed(fromHex(fixture.hex))
      assert.deepStrictEqual(unwrap(result), fixture.decoded ?? fixture.node)
    })

    it.effect(`decode reads ${fixture.name}`, () =>
      Effect.gen(function* () {
        const result = yield* decode(fromHex(fixture.hex))
        assert.deepStrictEqual(result, fixture.decoded ?? fixture.node)
      }),
    )
  }

  it('every frame starts with the uncompressed flag byte', () => {
    for (const fixture of fixtures) {
      assert.strictEqual(fixture.hex.slice(0, 2), '00', fixture.name)
    }
  })

  it('reads JID forms the encoder never produces', () => {
    const attr = (hex: string) => unwrap(decodeUncompressed(fromHex(hex)))
    assert.deepStrictEqual(
      attr(F.FB_JID),
      node('message', { to: 'abc:258@msgr' }),
    )
    assert.deepStrictEqual(
      attr(F.INTEROP_JID),
      node('message', { to: '42-user1:7@interop.example' }),
    )
    assert.deepStrictEqual(
      attr(F.INTEROP_JID_DEFAULT_SERVER),
      node('message', { to: '42-user1:7@interop' }),
    )
  })
})

describe('BinaryCodec.encode', () => {
  it('starts with the uncompressed flag byte', () => {
    assert.strictEqual(encode(node('iq'))[0], 0x00)
  })

  it('skips attributes whose value is undefined', () => {
    const withUndefined = node('iq', {
      type: 'get',
      to: undefined,
      id: undefined,
    })
    assert.deepStrictEqual(
      encode(withUndefined),
      encode(node('iq', { type: 'get' })),
    )
  })

  it('does not mistake attribute text for Object.prototype members', () => {
    for (const text of [
      'constructor',
      'toString',
      '__proto__',
      'hasOwnProperty',
    ]) {
      const decoded = unwrap(decodeUncompressed(encode(node('a', { k: text }))))
      assert.deepStrictEqual(decoded.attrs, { k: text })
    }
  })

  it('keeps an attribute called __proto__', () => {
    const attrs = Object.fromEntries([['__proto__', '1']])
    const decoded = unwrap(decodeUncompressed(encode(node('a', attrs))))
    assert.deepStrictEqual(Object.keys(decoded.attrs), ['__proto__'])
  })

  it('writes strings that only look like JIDs as plain text', () => {
    for (const text of ['a:b@c', '1:999@s.whatsapp.net', 'user@', '1_x@lid']) {
      const decoded = unwrap(decodeUncompressed(encode(node('a', { k: text }))))
      assert.deepStrictEqual(decoded.attrs, { k: text })
    }
  })

  it('writes a 1 MiB payload with a BINARY_32 header', () => {
    const payload = pattern(1 << 20, 7)
    const frame = encode(node('a', {}, payload))
    assert.strictEqual(
      Hex.encode(frame.subarray(0, 11)),
      '00f802fc0161fe00100000',
    )
    const decoded = unwrap(decodeUncompressed(frame))
    assert.isTrue(decoded.content instanceof Uint8Array)
    assert.isTrue(
      decoded.content instanceof Uint8Array &&
        sameBytes(decoded.content, payload),
    )
  })

  it('throws a RangeError for nodes the format cannot hold', () => {
    assert.throws(() => encode(node('')), RangeError)
    assert.throws(
      () =>
        encode(
          node(
            'a',
            {},
            Array.from({ length: 65536 }, () => node('b')),
          ),
        ),
      RangeError,
    )
  })

  it('accepts the largest list', () => {
    const frame = encode(
      node(
        'a',
        {},
        Array.from({ length: 65535 }, () => node('b')),
      ),
    )
    const decoded = unwrap(decodeUncompressed(frame))
    assert.strictEqual(
      Array.isArray(decoded.content) ? decoded.content.length : -1,
      65535,
    )
  })
})

describe('BinaryCodec.decodeUncompressed', () => {
  it('rejects a compressed frame', () => {
    assert.include(reasonOf(Uint8Array.from([0x02, 0x78, 0x9c])), 'compressed')
  })

  it('ignores bytes after the node', () => {
    const frame = fromHex(`${F.IQ_PING}deadbeef`)
    assert.deepStrictEqual(
      unwrap(decodeUncompressed(frame)),
      unwrap(decodeUncompressed(fromHex(F.IQ_PING))),
    )
  })

  it('returns plain Uint8Arrays that do not share the input buffer', () => {
    const frame = fromHex(F.BYTE_CONTENT)
    const decoded = unwrap(decodeUncompressed(frame))
    const content = decoded.content
    assert.isTrue(content instanceof Uint8Array)
    if (content instanceof Uint8Array) {
      frame.fill(0)
      assert.deepStrictEqual(content, Uint8Array.from([0, 1, 2, 3, 0xff]))
    }
  })

  it('reports a truncated frame at every cut point', () => {
    for (const fixture of fixtures) {
      const bytes = fromHex(fixture.hex)
      for (let length = 0; length < bytes.length; length++) {
        assert.isTrue(
          Result.isFailure(decodeUncompressed(bytes.subarray(0, length))),
          `${fixture.name} cut at ${length}`,
        )
      }
    }
  })

  const malformed: ReadonlyArray<readonly [string, string, string]> = [
    ['an empty frame', '', 'empty frame'],
    ['only the flag byte', '00', 'end of stream'],
    ['a list of size 0', '000019', 'invalid node'],
    ['an empty tag', '00f80100', 'invalid node'],
    ['a list tag used as a string', '00f801f8', 'invalid string'],
    ['an unassigned string tag', '00f801f0', 'invalid string'],
    ['a string tag used as a list size', '0019', 'invalid tag for list size'],
    ['a JID pair without a server', '00f803190cfa0e00', 'invalid jid pair'],
    ['a nibble that is not a digit', '00f803190cff01c0', 'invalid packed byte'],
    ['a blob longer than the frame', '00f80219feffffffff', 'end of stream'],
    ['a LIST_16 that promises too much', '00f90100', 'end of stream'],
  ]

  for (const [name, hex, reason] of malformed) {
    it(`rejects ${name}`, () => {
      assert.include(reasonOf(fromHex(hex)), reason)
    })
  }

  it('reads nested nodes up to a sane depth and then stops', () => {
    const nest = (levels: number) =>
      Uint8Array.from([
        0x00,
        ...Array.from({ length: levels }, () => [
          0xf8, 0x02, 0x19, 0xf8, 0x01,
        ]).flat(),
        0xf8,
        0x01,
        0x19,
      ])
    assert.isTrue(Result.isSuccess(decodeUncompressed(nest(100))))
    assert.include(reasonOf(nest(5000)), 'nested too deeply')
  })

  it('never throws on arbitrary bytes', () => {
    let seed = 42
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed
    }
    for (let i = 0; i < 2000; i++) {
      const frame = Uint8Array.from(
        { length: 1 + (next() % 64) },
        () => next() % 256,
      )
      frame[0] = 0
      decodeUncompressed(frame)
    }
  })
})

describe('BinaryCodec.decode', () => {
  it.effect('inflates a zlib-compressed frame', () =>
    Effect.gen(function* () {
      for (const fixture of fixtures) {
        const body = fromHex(fixture.hex).subarray(1)
        const compressed = yield* deflate(body)
        const frame = Uint8Array.from([0x02, ...compressed])
        const result = yield* decode(frame)
        assert.deepStrictEqual(result, fixture.decoded ?? fixture.node)
      }
    }),
  )

  it.effect('reads an uncompressed frame without inflating', () =>
    Effect.gen(function* () {
      const result = yield* decode(fromHex(F.IQ_PING))
      assert.strictEqual(result.tag, 'iq')
    }),
  )

  it.effect('fails with BinaryDecodeError on corrupt zlib data', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        decode(Uint8Array.from([0x02, 1, 2, 3, 4])),
      )
      assert.instanceOf(error, BinaryDecodeError)
      assert.include(error.reason, 'inflate failed')
    }),
  )

  it.effect('fails when the inflated bytes are not a node', () =>
    Effect.gen(function* () {
      const compressed = yield* deflate(Uint8Array.from([0xf8]))
      const error = yield* Effect.flip(
        decode(Uint8Array.from([0x02, ...compressed])),
      )
      assert.include(error.reason, 'end of stream')
    }),
  )

  it.effect('fails on an empty input', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(decode(new Uint8Array()))
      assert.strictEqual(error._tag, 'BinaryDecodeError')
    }),
  )
})

describe('BinaryCodec round trip', () => {
  const pool = {
    tokens: ['get', 'set', 'result', 'available', 'read-self'],
    digits: ['0', '15551234567', '1700000000.5-1', '12-34'],
    hex: ['3EB0C767D0FF3F4E5C0A', 'ABCDEF1', 'F'],
    jids: [
      '123@s.whatsapp.net',
      '123:7@s.whatsapp.net',
      '123:7@lid',
      '123:9@hosted',
      '123:9@hosted.lid',
      '120363-12@g.us',
      '@g.us',
      'status@broadcast',
    ],
    text: ['hello world', 'Zoë ☃', '', 'abcdef', 'a:b@c', 'x'.repeat(300)],
  }
  const describeNode = (n: BinaryNode) => JSON.stringify(n).slice(0, 200)
  const packable = [...pool.tokens, ...pool.digits, ...pool.hex, ...pool.jids]

  it('survives random nodes', () => {
    let seed = 2024
    const next = (bound: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor((seed / 2 ** 32) * bound)
    }
    const pick = (items: ReadonlyArray<string>): string =>
      items[next(items.length)] ?? ''
    const build = (depth: number): BinaryNode => {
      const attrs = Object.fromEntries(
        Array.from({ length: next(4) }, (_, i) => [
          pick([...pool.tokens, `k${i}`]),
          pick([...packable, ...pool.text]),
        ]),
      )
      const tag = pick(['iq', 'message', 'user', 'custom-tag'])
      const kind = next(depth > 2 ? 3 : 4)
      if (kind === 0) return node(tag, attrs)
      if (kind === 1) return node(tag, attrs, pick(packable))
      if (kind === 2) return node(tag, attrs, pattern(next(600), 1 + next(9)))
      return node(
        tag,
        attrs,
        Array.from({ length: next(5) }, () => build(depth + 1)),
      )
    }
    for (let i = 0; i < 300; i++) {
      const original = build(0)
      const decoded = unwrap(decodeUncompressed(encode(original)))
      assert.deepStrictEqual(decoded, original, describeNode(original))
    }
  })

  it('knows every token', () => {
    for (const token of [
      ...SINGLE_BYTE_TOKENS.slice(1),
      ...DOUBLE_BYTE_TOKENS.flat(),
    ]) {
      const decoded = unwrap(
        decodeUncompressed(encode(node('a', { k: token }))),
      )
      assert.strictEqual(decoded.attrs.k, token)
    }
  })

  it('token tables line up with the lookup map', () => {
    assert.strictEqual(SINGLE_BYTE_TOKENS.length, 236)
    assert.deepStrictEqual(
      DOUBLE_BYTE_TOKENS.map(dict => dict.length),
      [256, 256, 256, 256],
    )
    assert.deepStrictEqual(TOKEN_MAP.get('iq'), { index: 25 })
    assert.deepStrictEqual(TOKEN_MAP.get('body'), { dict: 1, index: 117 })
    assert.strictEqual(TOKEN_MAP.size, 236 + 4 * 256)
    assert.isUndefined(TOKEN_MAP.get('constructor'))
  })
})
