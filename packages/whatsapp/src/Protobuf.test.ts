import { Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import * as Protobuf from './Protobuf'

const hex = (bytes: Uint8Array): string => bytesToHex(bytes)
const fromHex = (text: string): Uint8Array =>
  hexToBytes(text.replaceAll(' ', ''))

/** Decodes `text` (hex), failing the test on a decode error. */
const decodeHex = <T>(message: Protobuf.Message<T>, text: string): T =>
  Result.getOrThrow(message.decode(fromHex(text)))

/** The error a decode fails with; the test fails if the decode succeeds. */
const decodeError = <T>(
  message: Protobuf.Message<T>,
  text: string,
): Protobuf.ProtobufDecodeError =>
  Result.getOrThrow(Result.flip(message.decode(fromHex(text))))

const Color = { RED: 0, GREEN: 1, BLUE: 2 } as const

const Inner = Protobuf.message('Inner', {
  n: Protobuf.uint32(1),
  s: Protobuf.string(2),
})

const Probe = Protobuf.message('Probe', {
  id: Protobuf.uint32(1),
  name: Protobuf.string(2),
  tags: Protobuf.repeated(Protobuf.string(3)),
  scores: Protobuf.repeated(Protobuf.sint32(4)),
  inner: Protobuf.message_(5, Inner),
  inners: Protobuf.repeated(Protobuf.message_(6, Inner)),
  color: Protobuf.enum_(7, Color),
  colors: Protobuf.repeated(Protobuf.enum_(8, Color)),
})

const treeFields = {
  label: Protobuf.string(1),
  child: Protobuf.lazy<Tree>(2, () => Tree),
}
interface Tree extends Protobuf.FieldsType<typeof treeFields> {}
const Tree: Protobuf.Message<Tree> = Protobuf.message('Tree', treeFields)

describe('Writer and Reader', () => {
  const varints32: ReadonlyArray<readonly [number, string]> = [
    [0, '00'],
    [1, '01'],
    [127, '7f'],
    [128, '80 01'],
    [300, 'ac 02'],
    [16383, 'ff 7f'],
    [16384, '80 80 01'],
    [2 ** 31, '80 80 80 80 08'],
    [2 ** 32 - 1, 'ff ff ff ff 0f'],
  ]

  it('writes and reads 32-bit varints', () => {
    for (const [value, text] of varints32) {
      const writer = new Protobuf.Writer()
      writer.varint32(value)
      assert.strictEqual(hex(writer.finish()), text.replaceAll(' ', ''))
      const reader = new Protobuf.Reader(fromHex(text))
      assert.strictEqual(reader.varint32(), value)
      assert.strictEqual(reader.done, true)
    }
  })

  const varints64: ReadonlyArray<readonly [bigint, string]> = [
    [0n, '00'],
    [127n, '7f'],
    [128n, '80 01'],
    [2n ** 32n - 1n, 'ff ff ff ff 0f'],
    [2n ** 32n, '80 80 80 80 10'],
    [2n ** 53n, '80 80 80 80 80 80 80 10'],
    [2n ** 53n + 1n, '81 80 80 80 80 80 80 10'],
    [2n ** 63n, '80 80 80 80 80 80 80 80 80 01'],
    [2n ** 64n - 1n, 'ff ff ff ff ff ff ff ff ff 01'],
  ]

  it('writes and reads 64-bit varints without losing precision', () => {
    for (const [value, text] of varints64) {
      const writer = new Protobuf.Writer()
      writer.varint64(value)
      assert.strictEqual(hex(writer.finish()), text.replaceAll(' ', ''))
      assert.strictEqual(new Protobuf.Reader(fromHex(text)).varint64(), value)
    }
  })

  it('wraps 64-bit values modulo 2^64', () => {
    const writer = new Protobuf.Writer()
    writer.varint64(-1n)
    assert.strictEqual(hex(writer.finish()), 'ffffffffffffffffff01')
  })

  it('reads the low 32 bits of a 10-byte varint', () => {
    const reader = new Protobuf.Reader(fromHex('ff ff ff ff ff ff ff ff ff 01'))
    assert.strictEqual(reader.varint32(), 2 ** 32 - 1)
  })

  it('rejects varints that are truncated or longer than 10 bytes', () => {
    for (const text of ['80', '80 80 80', 'ff ff ff ff ff ff ff ff ff ff 01']) {
      const reader = new Protobuf.Reader(fromHex(text))
      assert.throws(() => reader.varint32())
      assert.throws(() => new Protobuf.Reader(fromHex(text)).varint64())
    }
  })

  it('writes little-endian fixed-width values', () => {
    const writer = new Protobuf.Writer()
    writer.fixed32(0x01020304)
    writer.fixed64(0x0102030405060708n)
    writer.float(1.5)
    writer.double(-2.5)
    assert.strictEqual(
      hex(writer.finish()),
      '04030201' + '0807060504030201' + '0000c03f' + '00000000000004c0',
    )
  })

  it('reads fixed-width values and rejects truncated ones', () => {
    const reader = new Protobuf.Reader(
      fromHex('04030201 0807060504030201 0000c03f 00000000000004c0'),
    )
    assert.strictEqual(reader.fixed32(), 0x01020304)
    assert.strictEqual(reader.fixed64(), 0x0102030405060708n)
    assert.strictEqual(reader.float(), 1.5)
    assert.strictEqual(reader.double(), -2.5)
    assert.strictEqual(reader.done, true)
    assert.throws(() => reader.fixed32())
    assert.throws(() => new Protobuf.Reader(fromHex('01 02 03')).fixed32())
    assert.throws(() =>
      new Protobuf.Reader(fromHex('01 02 03 04 05 06 07')).fixed64(),
    )
  })

  it('grows its buffer as needed', () => {
    const writer = new Protobuf.Writer()
    const payload = Uint8Array.from({ length: 100_000 }, (_, i) => i & 0xff)
    writer.lengthDelimited(payload)
    const reader = new Protobuf.Reader(writer.finish())
    assert.deepStrictEqual(reader.lengthDelimited(), payload)
  })
})

describe('scalar kinds', () => {
  const check = <F extends Protobuf.SingleField>(
    name: string,
    field: F,
    cases: ReadonlyArray<readonly [Protobuf.Value<F>, string]>,
  ) =>
    it(name, () => {
      const message = Protobuf.message('Scalar', { v: field })
      for (const [value, text] of cases) {
        assert.strictEqual(
          hex(message.encode({ v: value })),
          text,
          `encode ${String(value)}`,
        )
        assert.deepStrictEqual(
          decodeHex(message, text),
          { v: value },
          `decode ${text}`,
        )
      }
    })

  // Every expectation below was checked against protobufjs.
  check('uint32', Protobuf.uint32(1), [
    [0, '0800'],
    [1, '0801'],
    [127, '087f'],
    [128, '088001'],
    [300, '08ac02'],
    [16384, '08808001'],
    [2 ** 31, '088080808008'],
    [2 ** 32 - 1, '08ffffffff0f'],
  ])
  check('int32 (negative values take 10 bytes)', Protobuf.int32(1), [
    [0, '0800'],
    [1, '0801'],
    [-1, '08ffffffffffffffffff01'],
    [2 ** 31 - 1, '08ffffffff07'],
    [-(2 ** 31), '0880808080f8ffffffff01'],
  ])
  check('sint32 (zigzag)', Protobuf.sint32(1), [
    [0, '0800'],
    [-1, '0801'],
    [1, '0802'],
    [-2, '0803'],
    [2 ** 31 - 1, '08feffffff0f'],
    [-(2 ** 31), '08ffffffff0f'],
  ])
  check('uint64', Protobuf.uint64(1), [
    [0n, '0800'],
    [127n, '087f'],
    [128n, '088001'],
    [2n ** 32n - 1n, '08ffffffff0f'],
    [2n ** 32n, '088080808010'],
    [2n ** 53n, '088080808080808010'],
    [2n ** 53n + 1n, '088180808080808010'],
    [2n ** 63n, '0880808080808080808001'],
    [2n ** 64n - 1n, '08ffffffffffffffffff01'],
  ])
  check('int64', Protobuf.int64(1), [
    [0n, '0800'],
    [-1n, '08ffffffffffffffffff01'],
    [-(2n ** 53n) - 1n, '08ffffffffffffffefff01'],
    [-(2n ** 63n), '0880808080808080808001'],
    [2n ** 63n - 1n, '08ffffffffffffffff7f'],
  ])
  check('fixed32', Protobuf.fixed32(1), [
    [0, '0d00000000'],
    [1, '0d01000000'],
    [0x01020304, '0d04030201'],
    [2 ** 32 - 1, '0dffffffff'],
  ])
  check('sfixed32', Protobuf.sfixed32(1), [
    [0, '0d00000000'],
    [-1, '0dffffffff'],
    [-(2 ** 31), '0d00000080'],
    [2 ** 31 - 1, '0dffffff7f'],
  ])
  check('fixed64', Protobuf.fixed64(1), [
    [0n, '090000000000000000'],
    [0x0102030405060708n, '090807060504030201'],
    [2n ** 64n - 1n, '09ffffffffffffffff'],
  ])
  check('float', Protobuf.float(1), [
    [0, '0d00000000'],
    [1.5, '0d0000c03f'],
    [-2.25, '0d000010c0'],
    [3.4028234663852886e38, '0dffff7f7f'],
    [Infinity, '0d0000807f'],
  ])
  check('double', Protobuf.double(1), [
    [0, '090000000000000000'],
    [Math.PI, '09182d4454fb210940'],
    [-1e-300, '0959f3f8c21f6ea581'],
    [Number.MAX_VALUE, '09ffffffffffffef7f'],
    [-Infinity, '09000000000000f0ff'],
  ])
  check('bool', Protobuf.bool(1), [
    [true, '0801'],
    [false, '0800'],
  ])
  check('string', Protobuf.string(1), [
    ['', '0a00'],
    ['hello', '0a0568656c6c6f'],
    ['héllo wörld', '0a0d68c3a96c6c6f2077c3b6726c64'],
    ['日本語', '0a09e697a5e69cace8aa9e'],
    ['😀', '0a04f09f9880'],
    ['﻿bom', '0a06efbbbf626f6d'], // the BOM survives
  ])
  check('bytes', Protobuf.bytes(1), [
    [new Uint8Array(), '0a00'],
    [Uint8Array.of(0, 1, 255), '0a030001ff'],
  ])

  it('decodes invalid UTF-8 leniently', () => {
    const message = Protobuf.message('Text', { s: Protobuf.string(1) })
    assert.deepStrictEqual(decodeHex(message, '0a03 61 ff 62'), { s: 'a�b' })
  })

  it('decodes from a view into a larger buffer', () => {
    const message = Protobuf.message('Window', {
      s: Protobuf.string(1),
      f: Protobuf.fixed32(2),
      d: Protobuf.double(3),
      n: Protobuf.message_(4, Inner),
    })
    const value = { s: 'abc', f: 0x01020304, d: Math.PI, n: { n: 7, s: 'x' } }
    const encoded = message.encode(value)
    const padded = new Uint8Array(encoded.length + 11).fill(0xee)
    padded.set(encoded, 5)
    const view = padded.subarray(5, 5 + encoded.length)
    assert.deepStrictEqual(Result.getOrThrow(message.decode(view)), value)
  })

  it('copies decoded bytes out of the input buffer', () => {
    const message = Protobuf.message('Blob', { b: Protobuf.bytes(1) })
    const input = fromHex('0a03010203')
    const decoded = Result.getOrThrow(message.decode(input))
    input.fill(0)
    assert.deepStrictEqual(decoded.b, Uint8Array.of(1, 2, 3))
  })
})

describe('Message', () => {
  it('writes fields in ascending field-number order', () => {
    const Reversed = Protobuf.message('Reversed', {
      b: Protobuf.string(2),
      a: Protobuf.uint32(1),
    })
    assert.strictEqual(hex(Reversed.encode({ b: 'x', a: 1 })), '0801120178')
  })

  it('omits undefined fields but writes present zero values', () => {
    assert.strictEqual(hex(Probe.encode({})), '')
    assert.strictEqual(
      hex(Probe.encode({ id: 0, name: '' })),
      '0800 1200'.replaceAll(' ', ''),
    )
    assert.deepStrictEqual(decodeHex(Probe, '0800 1200'), { id: 0, name: '' })
  })

  it('omits absent fields from the decoded object', () => {
    const decoded = decodeHex(Probe, '0807')
    assert.deepStrictEqual(Object.keys(decoded), ['id'])
  })

  it('encodes nested and repeated messages', () => {
    const value = {
      inner: { n: 1, s: 'a' },
      inners: [{ n: 2 }, { s: 'b' }],
    }
    const text = '2a 05 08 01 12 01 61' + ' 32 02 08 02' + ' 32 03 12 01 62'
    assert.strictEqual(hex(Probe.encode(value)), text.replaceAll(' ', ''))
    assert.deepStrictEqual(decodeHex(Probe, text), value)
  })

  it('packs repeated numeric fields and writes other repeated fields one per tag', () => {
    const value = {
      tags: ['a', 'b'],
      scores: [1, -1, 2],
      colors: [Color.GREEN, Color.BLUE],
    }
    const text = '1a 01 61 1a 01 62' + ' 22 03 02 01 04' + ' 42 02 01 02'
    assert.strictEqual(hex(Probe.encode(value)), text.replaceAll(' ', ''))
    assert.deepStrictEqual(decodeHex(Probe, text), value)
  })

  it('writes nothing for an empty repeated field', () => {
    assert.strictEqual(
      hex(Probe.encode({ tags: [], scores: [], inners: [] })),
      '',
    )
  })

  it('accepts unpacked and mixed encodings of packed fields', () => {
    assert.deepStrictEqual(decodeHex(Probe, '20 02 20 01 20 04'), {
      scores: [1, -1, 2],
    })
    assert.deepStrictEqual(decodeHex(Probe, '22 02 02 01 20 04 22 01 06'), {
      scores: [1, -1, 2, 3],
    })
    assert.deepStrictEqual(decodeHex(Probe, '42 00'), {})
  })

  it('keeps the last value of a singular field', () => {
    assert.deepStrictEqual(decodeHex(Probe, '0801 0802 1201 61 1201 62'), {
      id: 2,
      name: 'b',
    })
  })

  it('skips unknown fields of every wire type', () => {
    const unknowns =
      '78 05' + // field 15, varint
      ' 81 01 0102030405060708' + // field 16, fixed64
      ' 8a 01 02 aabb' + // field 17, length-delimited
      ' 95 01 01020304' // field 18, fixed32
    assert.deepStrictEqual(
      decodeHex(Probe, `${unknowns} 08 07 ${unknowns} 12 01 61 ${unknowns}`),
      {
        id: 7,
        name: 'a',
      },
    )
  })

  it('skips known fields that arrive with the wrong wire type', () => {
    // id (varint) sent length-delimited, then a valid name
    assert.deepStrictEqual(decodeHex(Probe, '0a 02 aabb 12 03 616263'), {
      name: 'abc',
    })
  })

  it('drops enum numbers the definition does not list', () => {
    assert.deepStrictEqual(decodeHex(Probe, '38 01'), { color: Color.GREEN })
    assert.deepStrictEqual(decodeHex(Probe, '38 05'), {})
    assert.deepStrictEqual(decodeHex(Probe, '42 03 01 09 02'), {
      colors: [Color.GREEN, Color.BLUE],
    })
  })

  it('rejects duplicate and out-of-range field numbers at definition time', () => {
    assert.throws(
      () =>
        Protobuf.message('Twice', {
          a: Protobuf.uint32(1),
          b: Protobuf.string(1),
        }),
      RangeError,
      'used twice',
    )
    assert.throws(
      () => Protobuf.message('Zero', { a: Protobuf.uint32(0) }),
      RangeError,
    )
    assert.throws(
      () => Protobuf.message('Huge', { a: Protobuf.uint32(2 ** 29) }),
      RangeError,
    )
    assert.throws(
      () => Protobuf.message('Half', { a: Protobuf.uint32(1.5) }),
      RangeError,
    )
    Protobuf.message('Max', { a: Protobuf.uint32(2 ** 29 - 1) })
  })

  it('exposes its name and fields', () => {
    assert.strictEqual(Probe.name, 'Probe')
    assert.deepStrictEqual(Object.keys(Probe.fields), [
      'id',
      'name',
      'tags',
      'scores',
      'inner',
      'inners',
      'color',
      'colors',
    ])
  })

  it('aliases enum_ as enum', () => {
    assert.strictEqual(Protobuf.enum, Protobuf.enum_)
  })

  it('treats null like undefined when encoding', () => {
    const lenient: unknown = { id: null, name: 'x' }
    assert.strictEqual(
      hex(Reflect.apply(Probe.encode, undefined, [lenient])),
      '120178',
    )
  })

  it('rejects wrongly typed values when encoding', () => {
    const Big = Protobuf.message('Big', { v: Protobuf.uint64(1) })
    // @ts-expect-error id is a number
    assert.throws(() => Probe.encode({ id: '5' }), TypeError)
    // @ts-expect-error uint64 takes a bigint
    assert.throws(() => Big.encode({ v: 5 }), TypeError)
    // @ts-expect-error tags is an array
    assert.throws(() => Probe.encode({ tags: 'a' }), TypeError)
    // @ts-expect-error inner is an object
    assert.throws(() => Probe.encode({ inner: 5 }), TypeError)
    // @ts-expect-error tags holds strings
    assert.throws(() => Probe.encode({ tags: [1] }), TypeError)
  })

  it('has precise value types', () => {
    // @ts-expect-error 3 is not in Color
    const _badEnum: Protobuf.Type<typeof Probe> = { color: 3 }
    // @ts-expect-error unknown field
    const _badField: Protobuf.Type<typeof Probe> = { nope: 1 }
    // @ts-expect-error repeated fields are arrays
    const _badRepeated: Protobuf.Type<typeof Probe> = { tags: 'a' }
    const ok: Protobuf.Type<typeof Probe> = { color: Color.BLUE, tags: [] }
    assert.deepStrictEqual(ok, { color: 2, tags: [] })
  })
})

describe('decode failures', () => {
  const failures: ReadonlyArray<readonly [string, string, string]> = [
    [
      'a length past the end of the input',
      '12 05 616263',
      'unexpected end of input',
    ],
    ['a tag without a value', '08', 'unexpected end of input'],
    ['a truncated tag', '80', 'unexpected end of input'],
    ['a truncated unknown fixed32', '95 01 0102', 'unexpected end of input'],
    [
      'a truncated unknown fixed64',
      '81 01 01020304',
      'unexpected end of input',
    ],
    [
      'a truncated skipped length-delimited field',
      '8a 01 05 aa',
      'unexpected end of input',
    ],
    [
      'a varint longer than 10 bytes',
      '08 ffffffffffffffffffff01',
      'varint longer than 10 bytes',
    ],
    ['field number 0', '00 01', 'invalid field number 0'],
    ['a group', '0b', 'unsupported wire type 3'],
    ['an end-group tag', '0c', 'unsupported wire type 4'],
    ['wire type 6', '0e', 'unsupported wire type 6'],
    ['a truncated packed element', '22 02 02 ff', 'unexpected end of input'],
  ]

  for (const [name, text, reason] of failures) {
    it(`fails on ${name}`, () => {
      const error = decodeError(Probe, text)
      assert.strictEqual(error._tag, 'ProtobufDecodeError')
      assert.strictEqual(error.reason.includes(reason), true, error.reason)
      assert.strictEqual(error.message, `Cannot decode Probe: ${error.reason}`)
    })
  }

  it('names the nested messages on the way to the failure', () => {
    // inner (field 5) holds a length-delimited field that runs off its end
    const error = decodeError(Probe, '2a 03 12 05 61')
    assert.strictEqual(
      error.reason.startsWith('Inner: unexpected end of input'),
      true,
      error.reason,
    )
    assert.strictEqual(
      error.message.startsWith('Cannot decode Probe: Inner: '),
      true,
    )
  })

  it('returns a Result and never throws on garbage', () => {
    let seed = 12345
    const next = () => (seed = (seed * 48271) % 2147483647)
    for (let i = 0; i < 500; i++) {
      const garbage = Uint8Array.from(
        { length: 1 + (next() % 40) },
        () => next() & 0xff,
      )
      const result = Probe.decode(garbage)
      assert.strictEqual(
        Result.isSuccess(result) || Result.isFailure(result),
        true,
      )
    }
  })

  it('decodes an empty buffer as an empty message', () => {
    assert.deepStrictEqual(
      Result.getOrThrow(Probe.decode(new Uint8Array())),
      {},
    )
  })
})

describe('recursion', () => {
  /** A chain of `depth` nested `Tree`s, each labelled with its level. */
  const chain = (depth: number): Tree => {
    let tree: Tree = { label: '0' }
    for (let level = 1; level < depth; level++)
      tree = { label: String(level), child: tree }
    return tree
  }

  it('round-trips a lazy self-reference', () => {
    const tree = chain(5)
    assert.deepStrictEqual(
      Result.getOrThrow(Tree.decode(Tree.encode(tree))),
      tree,
    )
  })

  it('rejects input nested deeper than the limit without overflowing the stack', () => {
    const deep = Tree.encode(chain(500))
    const result = Tree.decode(deep)
    assert.strictEqual(Result.isFailure(result), true)
    if (Result.isFailure(result)) {
      assert.strictEqual(
        result.failure.reason.includes('maximum nesting depth exceeded'),
        true,
      )
    }
  })

  it('recovers after a depth failure', () => {
    Tree.decode(Tree.encode(chain(500)))
    const tree = chain(50)
    assert.deepStrictEqual(
      Result.getOrThrow(Tree.decode(Tree.encode(tree))),
      tree,
    )
  })
})
