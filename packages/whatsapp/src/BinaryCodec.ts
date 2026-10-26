/**
 * WABinary wire codec: `BinaryNode` to bytes and back.
 *
 * Every frame starts with a flag byte (`0x00` plain, bit `0x02` zlib). The
 * node follows as a list `[size, tag, k1, v1, ..., content?]` where strings
 * are single-byte tokens, dictionary tokens, packed digits/hex, JIDs or raw
 * UTF-8, and content is a list of child nodes or a blob.
 */
import { Effect, Option, Result, Schema } from 'effect'

import type { BinaryNode } from './BinaryNode'
import * as Jid from './Jid'
import {
  DOUBLE_BYTE_TOKENS,
  SINGLE_BYTE_TOKENS,
  TAGS,
  TOKEN_MAP,
} from './internal/binaryTokens'
import type { TokenRef } from './internal/binaryTokens'

export class BinaryDecodeError extends Schema.TaggedError<BinaryDecodeError>()(
  'BinaryDecodeError',
  { reason: Schema.String },
) {}

const FLAG_COMPRESSED = 0x02

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

interface Writer {
  buf: Uint8Array
  len: number
}

const textEncoder = new TextEncoder()
const NIBBLE_STRING = /^[0-9.-]+$/
const HEX_STRING = /^[0-9A-F]+$/
const MAX_LIST = 0xffff

const unrepresentable = (what: string): never => {
  throw new RangeError(`cannot encode node: ${what}`)
}

const reserve = (w: Writer, extra: number): void => {
  const needed = w.len + extra
  if (needed <= w.buf.length) return
  const grown = new Uint8Array(Math.max(needed, w.buf.length * 2))
  grown.set(w.buf.subarray(0, w.len))
  w.buf = grown
}

const putByte = (w: Writer, value: number): void => {
  reserve(w, 1)
  w.buf[w.len] = value & 0xff
  w.len += 1
}

const putBytes = (w: Writer, bytes: Uint8Array): void => {
  reserve(w, bytes.length)
  w.buf.set(bytes, w.len)
  w.len += bytes.length
}

const putUInt32 = (w: Writer, value: number): void => {
  putByte(w, value >>> 24)
  putByte(w, value >>> 16)
  putByte(w, value >>> 8)
  putByte(w, value)
}

const putByteLength = (w: Writer, length: number): void => {
  if (length >= 2 ** 32) return unrepresentable(`${length} bytes is too large`)
  if (length >= 1 << 20) {
    putByte(w, TAGS.BINARY_32)
    putUInt32(w, length)
  } else if (length >= 256) {
    putByte(w, TAGS.BINARY_20)
    putByte(w, (length >>> 16) & 0x0f)
    putByte(w, length >>> 8)
    putByte(w, length)
  } else {
    putByte(w, TAGS.BINARY_8)
    putByte(w, length)
  }
}

const putListStart = (w: Writer, size: number): void => {
  if (size === 0) {
    putByte(w, TAGS.LIST_EMPTY)
  } else if (size < 256) {
    putByte(w, TAGS.LIST_8)
    putByte(w, size)
  } else if (size <= MAX_LIST) {
    putByte(w, TAGS.LIST_16)
    putByte(w, size >>> 8)
    putByte(w, size)
  } else {
    unrepresentable(`a list of ${size} items does not fit in LIST_16`)
  }
}

const putRawString = (w: Writer, str: string): void => {
  const bytes = textEncoder.encode(str)
  putByteLength(w, bytes.length)
  putBytes(w, bytes)
}

const putToken = (w: Writer, token: TokenRef): void => {
  if (token.dict !== undefined) putByte(w, TAGS.DICTIONARY_0 + token.dict)
  putByte(w, token.index)
}

// '0'-'9' are 0-9, '-' is 10, '.' is 11 and padding is 15.
const nibbleValue = (code: number): number => {
  if (code === 0x2d) return 10
  if (code === 0x2e) return 11
  return code - 0x30
}

// '0'-'9' are 0-9 and 'A'-'F' are 10-15 (lowercase never gets packed).
const hexValue = (code: number): number =>
  code >= 0x41 ? code - 0x41 + 10 : code - 0x30

const PADDING = 15

const putPacked = (
  w: Writer,
  tag: number,
  str: string,
  valueOf: (code: number) => number,
): void => {
  putByte(w, tag)
  putByte(w, Math.ceil(str.length / 2) | (str.length % 2 === 1 ? 0x80 : 0))
  for (let i = 0; i < str.length; i += 2) {
    const high = valueOf(str.charCodeAt(i))
    const low = i + 1 < str.length ? valueOf(str.charCodeAt(i + 1)) : PADDING
    putByte(w, (high << 4) | low)
  }
}

// An AD_JID carries domain type and device in one byte each.
const fitsAdJid = (jid: Jid.LooseJid): boolean =>
  jid.device === undefined || (jid.device <= 0xff && jid.domainType <= 0xff)

const putJid = (w: Writer, jid: Jid.LooseJid): void => {
  if (jid.device !== undefined) {
    putByte(w, TAGS.AD_JID)
    putByte(w, jid.domainType)
    putByte(w, jid.device)
    putString(w, jid.user)
    return
  }
  putByte(w, TAGS.JID_PAIR)
  if (jid.user.length > 0) putString(w, jid.user)
  else putByte(w, TAGS.LIST_EMPTY)
  putString(w, jid.server)
}

const isPackable = (str: string, pattern: RegExp): boolean =>
  str.length <= TAGS.PACKED_MAX && pattern.test(str)

// Tries the most compact representation first: token, packed digits, packed
// hex, JID, and finally raw UTF-8.
function putString(w: Writer, str: string): void {
  const token = str === '' ? undefined : TOKEN_MAP.get(str)
  if (token !== undefined) return putToken(w, token)
  if (isPackable(str, NIBBLE_STRING))
    return putPacked(w, TAGS.NIBBLE_8, str, nibbleValue)
  if (isPackable(str, HEX_STRING))
    return putPacked(w, TAGS.HEX_8, str, hexValue)
  const jid = Option.filter(Jid.decodeLoose(str), fitsAdJid)
  if (Option.isSome(jid)) return putJid(w, jid.value)
  return putRawString(w, str)
}

const putContent = (
  w: Writer,
  content: NonNullable<BinaryNode['content']>,
): void => {
  if (typeof content === 'string') {
    putString(w, content)
  } else if (content instanceof Uint8Array) {
    putByteLength(w, content.length)
    putBytes(w, content)
  } else {
    putListStart(w, content.length)
    for (const child of content) putNode(w, child)
  }
}

function putNode(w: Writer, node: BinaryNode): void {
  if (node.tag === '') unrepresentable('the tag is empty')
  const attrs = Object.entries(node.attrs).filter(
    ([, value]) => typeof value === 'string',
  )
  const { content } = node
  putListStart(w, 2 * attrs.length + 1 + (content === undefined ? 0 : 1))
  putString(w, node.tag)
  for (const [key, value] of attrs) {
    putString(w, key)
    putString(w, value)
  }
  if (content !== undefined) putContent(w, content)
}

/**
 * Serialises a node with a leading `0x00` (uncompressed) flag byte, exactly
 * like Baileys' `encodeBinaryNode`. Attributes whose value is `undefined`
 * are skipped.
 *
 * Throws a `RangeError` only for nodes the format cannot represent: an
 * empty tag, a list of more than 65535 items, or a blob of 4 GiB or more.
 */
export const encode = (node: BinaryNode): Uint8Array => {
  const w: Writer = { buf: new Uint8Array(256), len: 1 }
  putNode(w, node)
  return w.buf.slice(0, w.len)
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

type Decoded<A> = Result.Result<A, BinaryDecodeError>

interface Cursor {
  readonly bytes: Uint8Array
  pos: number
  depth: number
}

// Real stanzas nest a handful of levels; this only stops a hostile frame from
// overflowing the stack.
const MAX_DEPTH = 128
const HEX_DIGITS = '0123456789ABCDEF'

// `ignoreBOM` keeps a leading U+FEFF in the text, like Buffer#toString.
const textDecoder = new TextDecoder('utf-8', { ignoreBOM: true })

const fail = (reason: string): Decoded<never> =>
  Result.fail(new BinaryDecodeError({ reason }))

const take = (c: Cursor, length: number): Decoded<Uint8Array> => {
  if (c.pos + length > c.bytes.length) return fail('end of stream')
  const slice = c.bytes.subarray(c.pos, c.pos + length)
  c.pos += length
  return Result.succeed(slice)
}

const readByte = (c: Cursor): Decoded<number> => {
  const value = c.bytes[c.pos]
  if (value === undefined) return fail('end of stream')
  c.pos += 1
  return Result.succeed(value)
}

const readUInt = (c: Cursor, byteLength: number): Decoded<number> =>
  Result.map(take(c, byteLength), bytes =>
    bytes.reduce((value, byte) => value * 256 + byte, 0),
  )

const readInt20 = (c: Cursor): Decoded<number> =>
  Result.map(
    take(c, 3),
    ([a = 0, b = 0, d = 0]) => ((a & 0x0f) << 16) | (b << 8) | d,
  )

const readUtf8 = (c: Cursor, length: number): Decoded<string> =>
  Result.map(take(c, length), bytes => textDecoder.decode(bytes))

// The length that follows BINARY_8, BINARY_20 and BINARY_32.
const readBlobLength = (c: Cursor, tag: number): Decoded<number> => {
  switch (tag) {
    case TAGS.BINARY_8:
      return readByte(c)
    case TAGS.BINARY_20:
      return readInt20(c)
    default:
      return readUInt(c, 4)
  }
}

const unpackNibble = (value: number): string | undefined => {
  if (value < 10) return String(value)
  if (value === 10) return '-'
  if (value === 11) return '.'
  return value === PADDING ? '\0' : undefined
}

const unpackHex = (value: number): string | undefined => HEX_DIGITS[value]

const readPacked = (c: Cursor, tag: number): Decoded<string> =>
  Result.gen(function* () {
    const header = yield* readByte(c)
    const packed = yield* take(c, header & 0x7f)
    const unpack = tag === TAGS.HEX_8 ? unpackHex : unpackNibble
    let value = ''
    for (const byte of packed) {
      const high = unpack(byte >> 4)
      const low = unpack(byte & 0x0f)
      if (high === undefined || low === undefined)
        return yield* fail(`invalid packed byte: ${byte}`)
      value += high + low
    }
    // The high bit of the header says the last nibble is padding.
    return header >= 0x80 ? value.slice(0, -1) : value
  })

const readDoubleToken = (c: Cursor, dict: number): Decoded<string> =>
  Result.flatMap(readByte(c), index => {
    const token = DOUBLE_BYTE_TOKENS[dict]?.[index]
    return token === undefined
      ? fail(`invalid double token (${dict}, ${index})`)
      : Result.succeed(token)
  })

const readNextString = (c: Cursor): Decoded<string> =>
  Result.flatMap(readByte(c), tag => readString(c, tag))

const readJidPair = (c: Cursor): Decoded<string> =>
  Result.gen(function* () {
    const user = yield* readNextString(c)
    const server = yield* readNextString(c)
    if (server === '')
      return yield* fail(`invalid jid pair: ${user}, ${server}`)
    return `${user}@${server}`
  })

const adServer = (domainType: number): Jid.Server => {
  switch (domainType) {
    case Jid.DomainType.Lid:
      return 'lid'
    case Jid.DomainType.Hosted:
      return 'hosted'
    case Jid.DomainType.HostedLid:
      return 'hosted.lid'
    default:
      return 's.whatsapp.net'
  }
}

const readAdJid = (c: Cursor): Decoded<string> =>
  Result.gen(function* () {
    const domainType = yield* readByte(c)
    const device = yield* readByte(c)
    const user = yield* readNextString(c)
    return Jid.encode(user, adServer(domainType), device)
  })

const readFbJid = (c: Cursor): Decoded<string> =>
  Result.gen(function* () {
    const user = yield* readNextString(c)
    const device = yield* readUInt(c, 2)
    const server = yield* readNextString(c)
    return `${user}:${device}@${server}`
  })

// The trailing server string is optional; when it cannot be read the cursor
// goes back and the server defaults to `interop`.
const readInteropServer = (c: Cursor): string => {
  const start = c.pos
  const server = readNextString(c)
  if (Result.isSuccess(server)) return server.success
  c.pos = start
  return 'interop'
}

const readInteropJid = (c: Cursor): Decoded<string> =>
  Result.gen(function* () {
    const user = yield* readNextString(c)
    const device = yield* readUInt(c, 2)
    const integrator = yield* readUInt(c, 2)
    return `${integrator}-${user}:${device}@${readInteropServer(c)}`
  })

function readString(c: Cursor, tag: number): Decoded<string> {
  if (tag >= 1 && tag < SINGLE_BYTE_TOKENS.length)
    return Result.succeed(SINGLE_BYTE_TOKENS[tag] ?? '')
  switch (tag) {
    case TAGS.DICTIONARY_0:
    case TAGS.DICTIONARY_1:
    case TAGS.DICTIONARY_2:
    case TAGS.DICTIONARY_3:
      return readDoubleToken(c, tag - TAGS.DICTIONARY_0)
    case TAGS.LIST_EMPTY:
      return Result.succeed('')
    case TAGS.BINARY_8:
    case TAGS.BINARY_20:
    case TAGS.BINARY_32:
      return Result.flatMap(readBlobLength(c, tag), n => readUtf8(c, n))
    case TAGS.JID_PAIR:
      return readJidPair(c)
    case TAGS.FB_JID:
      return readFbJid(c)
    case TAGS.INTEROP_JID:
      return readInteropJid(c)
    case TAGS.AD_JID:
      return readAdJid(c)
    case TAGS.HEX_8:
    case TAGS.NIBBLE_8:
      return readPacked(c, tag)
    default:
      return fail(`invalid string with tag: ${tag}`)
  }
}

const isListTag = (tag: number): boolean =>
  tag === TAGS.LIST_EMPTY || tag === TAGS.LIST_8 || tag === TAGS.LIST_16

const readListSize = (c: Cursor, tag: number): Decoded<number> => {
  switch (tag) {
    case TAGS.LIST_EMPTY:
      return Result.succeed(0)
    case TAGS.LIST_8:
      return readByte(c)
    case TAGS.LIST_16:
      return readUInt(c, 2)
    default:
      return fail(`invalid tag for list size: ${tag}`)
  }
}

const readChildren = (c: Cursor, size: number): Decoded<Array<BinaryNode>> => {
  if (c.depth >= MAX_DEPTH) return fail('nodes are nested too deeply')
  c.depth += 1
  const items: Array<BinaryNode> = []
  for (let i = 0; i < size; i++) {
    const item = readNode(c)
    if (Result.isFailure(item)) return Result.fail(item.failure)
    items.push(item.success)
  }
  c.depth -= 1
  return Result.succeed(items)
}

const readContent = (c: Cursor): Decoded<NonNullable<BinaryNode['content']>> =>
  Result.gen(function* () {
    const tag = yield* readByte(c)
    if (isListTag(tag)) {
      const size = yield* readListSize(c, tag)
      return yield* readChildren(c, size)
    }
    switch (tag) {
      case TAGS.BINARY_8:
      case TAGS.BINARY_20:
      case TAGS.BINARY_32: {
        const length = yield* readBlobLength(c, tag)
        const blob = yield* take(c, length)
        // Copy into a plain Uint8Array so the node does not keep the whole
        // frame alive (and is not a Buffer view when the input was one).
        return new Uint8Array(blob)
      }
      default:
        return yield* readString(c, tag)
    }
  })

const readNode = (c: Cursor): Decoded<BinaryNode> =>
  Result.gen(function* () {
    const size = yield* Result.flatMap(readByte(c), tag => readListSize(c, tag))
    const tag = yield* readNextString(c)
    if (size === 0 || tag === '') return yield* fail('invalid node')
    const entries: Array<[string, string]> = []
    const attrCount = (size - 1) >> 1
    for (let i = 0; i < attrCount; i++) {
      const key = yield* readNextString(c)
      const value = yield* readNextString(c)
      entries.push([key, value])
    }
    const attrs = Object.fromEntries(entries)
    if (size % 2 === 1) return { tag, attrs }
    return { tag, attrs, content: yield* readContent(c) }
  })

const decodeFrom = (bytes: Uint8Array, pos: number): Decoded<BinaryNode> =>
  readNode({ bytes, pos, depth: 0 })

/**
 * Decodes a frame whose first byte is the flag byte. Frames flagged as
 * compressed are rejected: use {@link decode} for those. Bytes after the
 * node are ignored.
 */
export const decodeUncompressed = (bytes: Uint8Array): Decoded<BinaryNode> => {
  const flag = bytes[0]
  if (flag === undefined) return fail('empty frame')
  if ((flag & FLAG_COMPRESSED) !== 0)
    return fail('frame is zlib-compressed, use decode')
  return decodeFrom(bytes, 1)
}

const inflate = (
  data: Uint8Array,
): Effect.Effect<Uint8Array, BinaryDecodeError> =>
  Effect.tryPromise({
    try: async () => {
      const stream = new Blob([data.slice()])
        .stream()
        .pipeThrough(new DecompressionStream('deflate'))
      return new Uint8Array(await new Response(stream).arrayBuffer())
    },
    catch: cause =>
      new BinaryDecodeError({ reason: `inflate failed: ${String(cause)}` }),
  })

/**
 * Decodes a frame, inflating it first when the flag byte says it is
 * zlib-compressed (`DecompressionStream('deflate')` reads the zlib format).
 */
export const decode = (
  bytes: Uint8Array,
): Effect.Effect<BinaryNode, BinaryDecodeError> => {
  const flag = bytes[0]
  if (flag === undefined || (flag & FLAG_COMPRESSED) === 0)
    return Effect.fromResult(decodeUncompressed(bytes))
  return inflate(bytes.subarray(1)).pipe(
    Effect.flatMap(inflated => Effect.fromResult(decodeFrom(inflated, 0))),
  )
}
