import { Result, Schema } from 'effect'

/**
 * A minimal protobuf wire codec and a declarative message DSL.
 *
 * ```ts
 * const UserAgent = Protobuf.message('UserAgent', {
 *   platform: Protobuf.enum_(1, Platform),
 *   appVersion: Protobuf.message_(2, AppVersion),
 *   mcc: Protobuf.string(3),
 * })
 * type UserAgent = Protobuf.Type<typeof UserAgent>
 *
 * UserAgent.encode({ mcc: '000' })          // Uint8Array
 * UserAgent.decode(bytes)                    // Result<UserAgent, ProtobufDecodeError>
 * ```
 *
 * Semantics, chosen to match `protobufjs` loading the proto3 `.proto` files:
 *
 * - Encoding writes fields in ascending field-number order and skips fields
 *   whose value is `undefined`. Zero values that are present are written.
 * - Repeated numeric, bool and enum fields are packed; repeated strings, bytes
 *   and messages are one element per tag. Decoding accepts both packings.
 * - Decoding omits absent fields from the result (they are never `undefined`
 *   keys), so repeated fields are absent rather than `[]` when empty.
 * - Unknown field numbers, and known fields whose wire type does not match,
 *   are skipped. Enum values the definition does not list are dropped like
 *   unknown fields, which keeps the decoded numeric union sound.
 * - A singular field that appears more than once keeps its last value.
 * - Strings are decoded leniently (invalid UTF-8 becomes U+FFFD) and a
 *   leading U+FEFF is preserved.
 * - 64-bit integers are `bigint`; every other number kind is a `number`.
 */

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class ProtobufDecodeError extends Schema.TaggedError<ProtobufDecodeError>()(
  'ProtobufDecodeError',
  { message: Schema.String, reason: Schema.String },
) {}

// The wire layer throws `ProtobufDecodeError` from deep inside the (purely
// synchronous) read loop, and `Message.decode` catches it at the boundary and
// returns it as a `Result`. Nothing escapes this module as an exception.
const fault = (reason: string): ProtobufDecodeError =>
  new ProtobufDecodeError({ message: reason, reason })

const mismatch = (expected: string, value: unknown): never => {
  throw new TypeError(`expected ${expected}, got ${typeof value}`)
}

const absurd = (value: never): never => {
  throw new Error(`unreachable: ${String(value)}`)
}

// ---------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------

const VARINT = 0
const I64 = 1
const LEN = 2
const I32 = 5

const textEncoder = new TextEncoder()
// `ignoreBOM: true` keeps a leading U+FEFF in the output instead of stripping it.
const textDecoder = new TextDecoder('utf-8', { ignoreBOM: true })

/** Appends protobuf primitives to a growable buffer. */
export class Writer {
  private buf = new Uint8Array(64)
  private view = new DataView(this.buf.buffer)
  private length = 0

  private reserve(extra: number): void {
    const needed = this.length + extra
    if (needed <= this.buf.length) return
    const next = new Uint8Array(Math.max(needed, this.buf.length * 2))
    next.set(this.buf.subarray(0, this.length))
    this.buf = next
    this.view = new DataView(next.buffer)
  }

  byte(value: number): void {
    this.reserve(1)
    this.view.setUint8(this.length++, value)
  }

  /** Unsigned LEB128 of the low 32 bits of `value`. */
  varint32(value: number): void {
    let rest = value >>> 0
    while (rest > 0x7f) {
      this.byte((rest & 0x7f) | 0x80)
      rest >>>= 7
    }
    this.byte(rest)
  }

  /** Unsigned LEB128 of `value` modulo 2^64, so a negative value takes 10 bytes. */
  varint64(value: bigint): void {
    let rest = BigInt.asUintN(64, value)
    while (rest > 0x7fn) {
      this.byte(Number(rest & 0x7fn) | 0x80)
      rest >>= 7n
    }
    this.byte(Number(rest))
  }

  /** Little-endian, for `fixed32` and `sfixed32` alike (two's complement wraps). */
  fixed32(value: number): void {
    this.reserve(4)
    this.view.setUint32(this.length, value, true)
    this.length += 4
  }

  fixed64(value: bigint): void {
    this.reserve(8)
    this.view.setBigUint64(this.length, value, true)
    this.length += 8
  }

  float(value: number): void {
    this.reserve(4)
    this.view.setFloat32(this.length, value, true)
    this.length += 4
  }

  double(value: number): void {
    this.reserve(8)
    this.view.setFloat64(this.length, value, true)
    this.length += 8
  }

  raw(bytes: Uint8Array): void {
    this.reserve(bytes.length)
    this.buf.set(bytes, this.length)
    this.length += bytes.length
  }

  lengthDelimited(bytes: Uint8Array): void {
    this.varint32(bytes.length)
    this.raw(bytes)
  }

  tag(fieldNumber: number, wireType: number): void {
    this.varint32(fieldNumber * 8 + wireType)
  }

  /** A copy of everything written so far. */
  finish(): Uint8Array {
    return this.buf.slice(0, this.length)
  }
}

/**
 * Reads protobuf primitives from a buffer. Every method throws a
 * `ProtobufDecodeError` on truncated or malformed input.
 */
export class Reader {
  private readonly view: DataView
  private position = 0

  constructor(private readonly buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  }

  get done(): boolean {
    return this.position >= this.buf.length
  }

  get offset(): number {
    return this.position
  }

  private need(count: number): void {
    if (count > this.buf.length - this.position) {
      throw fault(`unexpected end of input at offset ${this.position}`)
    }
  }

  byte(): number {
    this.need(1)
    return this.view.getUint8(this.position++)
  }

  /** The low 32 bits of the next varint, unsigned. Accepts up to 10 bytes. */
  varint32(): number {
    let result = 0
    for (let shift = 0; shift < 70; shift += 7) {
      const byte = this.byte()
      // Shifts of 32 and above would wrap in JavaScript, so drop those bits.
      if (shift < 32) result |= (byte & 0x7f) << shift
      if ((byte & 0x80) === 0) return result >>> 0
    }
    throw fault(`varint longer than 10 bytes at offset ${this.position}`)
  }

  /** The next varint as an unsigned 64-bit value. */
  varint64(): bigint {
    let result = 0n
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = this.byte()
      result |= BigInt(byte & 0x7f) << shift
      if ((byte & 0x80) === 0) return BigInt.asUintN(64, result)
    }
    throw fault(`varint longer than 10 bytes at offset ${this.position}`)
  }

  /** Unsigned; use `| 0` for `sfixed32`. */
  fixed32(): number {
    this.need(4)
    const value = this.view.getUint32(this.position, true)
    this.position += 4
    return value
  }

  fixed64(): bigint {
    this.need(8)
    const value = this.view.getBigUint64(this.position, true)
    this.position += 8
    return value
  }

  float(): number {
    this.need(4)
    const value = this.view.getFloat32(this.position, true)
    this.position += 4
    return value
  }

  double(): number {
    this.need(8)
    const value = this.view.getFloat64(this.position, true)
    this.position += 8
    return value
  }

  /** A view into the underlying buffer, not a copy. */
  lengthDelimited(): Uint8Array {
    const length = this.varint32()
    this.need(length)
    const start = this.position
    this.position += length
    return this.buf.subarray(start, this.position)
  }

  /** Skips one value of the given wire type. */
  skip(wireType: number): void {
    switch (wireType) {
      case VARINT:
        this.varint32()
        return
      case I64:
        this.need(8)
        this.position += 8
        return
      case LEN:
        this.lengthDelimited()
        return
      case I32:
        this.need(4)
        this.position += 4
        return
      default:
        throw fault(
          `unsupported wire type ${wireType} at offset ${this.position}`,
        )
    }
  }
}

// ---------------------------------------------------------------------------
// DSL types
// ---------------------------------------------------------------------------

/** The TypeScript type of each scalar kind. */
export interface ScalarTypes {
  readonly bool: boolean
  readonly uint32: number
  readonly int32: number
  readonly sint32: number
  readonly uint64: bigint
  readonly int64: bigint
  readonly fixed32: number
  readonly sfixed32: number
  readonly fixed64: bigint
  readonly float: number
  readonly double: number
  readonly string: string
  readonly bytes: Uint8Array
}

export type ScalarKind = keyof ScalarTypes

/** A `const` record of enum names to numbers, e.g. `{ ANDROID: 0, WEB: 14 } as const`. */
export type EnumObject = Readonly<Record<string, number>>

export interface ScalarField<K extends ScalarKind = ScalarKind> {
  readonly kind: K
  readonly number: number
}

export interface EnumField<E extends EnumObject = EnumObject> {
  readonly kind: 'enum'
  readonly number: number
  readonly values: E
  readonly known: ReadonlySet<number>
}

export interface MessageField<T = unknown> {
  readonly kind: 'message'
  readonly number: number
  readonly message: () => Message<T>
}

export interface RepeatedField<I extends SingleField = SingleField> {
  readonly kind: 'repeated'
  readonly number: number
  readonly item: I
}

export type SingleField = ScalarField | EnumField | MessageField
export type Field = SingleField | RepeatedField
export type Fields = Readonly<Record<string, Field>>

/** The TypeScript type of a field definition. */
export type Value<F> =
  F extends RepeatedField<infer I>
    ? ReadonlyArray<Value<I>>
    : F extends MessageField<infer T>
      ? T
      : F extends EnumField<infer E>
        ? E[keyof E]
        : F extends ScalarField<infer K>
          ? ScalarTypes[K]
          : never

/** An object with every field optional and absent fields omitted. */
export type FieldsType<F extends Fields> = {
  readonly [K in keyof F]?: Value<F[K]>
}

/**
 * A message definition. The members are method signatures on purpose: method
 * parameters are checked bivariantly, so a `Message<UserAgent>` can sit in a
 * `MessageField<unknown>` inside a heterogeneous `Fields` record.
 */
export interface Message<T, F extends Fields = Fields> {
  readonly name: string
  readonly fields: F
  encode(value: T): Uint8Array
  decode(bytes: Uint8Array): Result.Result<T, ProtobufDecodeError>
}

/** The value type of a message definition, i.e. `Protobuf.Type<typeof UserAgent>`. */
export type Type<M> = M extends Message<infer T, Fields> ? T : never

// ---------------------------------------------------------------------------
// Field constructors
// ---------------------------------------------------------------------------

const scalar =
  <K extends ScalarKind>(kind: K) =>
  (number: number): ScalarField<K> => ({ kind, number })

export const bool = scalar('bool')
export const uint32 = scalar('uint32')
export const int32 = scalar('int32')
export const sint32 = scalar('sint32')
export const uint64 = scalar('uint64')
export const int64 = scalar('int64')
export const fixed32 = scalar('fixed32')
export const sfixed32 = scalar('sfixed32')
export const fixed64 = scalar('fixed64')
export const float = scalar('float')
export const double = scalar('double')
export const string = scalar('string')
export const bytes = scalar('bytes')

/** An enum field. Its value type is the union of the numbers in `values`. */
export const enum_ = <E extends EnumObject>(
  number: number,
  values: E,
): EnumField<E> => ({
  kind: 'enum',
  number,
  values,
  known: new Set(Object.values(values)),
})

/** A nested message field. */
export const message_ = <T>(
  number: number,
  message: Message<T>,
): MessageField<T> => ({
  kind: 'message',
  number,
  message: () => message,
})

/**
 * A nested message resolved on first use, for recursive definitions. The
 * message type has to be named explicitly (`lazy<Message>(2, () => Message)`),
 * because TypeScript cannot infer a constant from its own initializer.
 */
export const lazy = <T>(
  number: number,
  message: () => Message<T>,
): MessageField<T> => ({
  kind: 'message',
  number,
  message,
})

/** A repeated field of any single-valued kind. */
export const repeated = <I extends SingleField>(item: I): RepeatedField<I> => ({
  kind: 'repeated',
  number: item.number,
  item,
})

export { enum_ as enum }

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

const WIRE_TYPES: Readonly<Record<SingleField['kind'], number>> = {
  bool: VARINT,
  uint32: VARINT,
  int32: VARINT,
  sint32: VARINT,
  uint64: VARINT,
  int64: VARINT,
  enum: VARINT,
  fixed64: I64,
  double: I64,
  fixed32: I32,
  sfixed32: I32,
  float: I32,
  string: LEN,
  bytes: LEN,
  message: LEN,
}

const isPackable = (field: SingleField): boolean =>
  field.kind !== 'string' && field.kind !== 'bytes' && field.kind !== 'message'

// Encoding takes values as `unknown` because a `Fields` record is
// heterogeneous; these guards turn a wrongly typed value into a clear
// `TypeError` instead of silently writing garbage.
const asBoolean = (value: unknown): boolean =>
  typeof value === 'boolean' ? value : mismatch('boolean', value)
const asNumber = (value: unknown): number =>
  typeof value === 'number' ? value : mismatch('number', value)
const asBigint = (value: unknown): bigint =>
  typeof value === 'bigint' ? value : mismatch('bigint', value)
const asString = (value: unknown): string =>
  typeof value === 'string' ? value : mismatch('string', value)
const asBytes = (value: unknown): Uint8Array =>
  value instanceof Uint8Array ? value : mismatch('Uint8Array', value)
const asObject = (value: unknown): object =>
  typeof value === 'object' && value !== null
    ? value
    : mismatch('object', value)
const asList = (value: unknown): ReadonlyArray<unknown> =>
  Array.isArray(value) ? value : mismatch('array', value)

/** int32 and enums: negative values sign-extend to a 10-byte varint. */
const writeInt32 = (writer: Writer, value: number): void => {
  const int = value | 0
  if (int < 0) writer.varint64(BigInt(int))
  else writer.varint32(int)
}

/** Writes one value without its tag. */
const encodeValue = (
  writer: Writer,
  field: SingleField,
  value: unknown,
): void => {
  switch (field.kind) {
    case 'bool':
      return writer.varint32(asBoolean(value) ? 1 : 0)
    case 'uint32':
      return writer.varint32(asNumber(value))
    case 'int32':
    case 'enum':
      return writeInt32(writer, asNumber(value))
    case 'sint32': {
      const int = asNumber(value) | 0
      return writer.varint32((int << 1) ^ (int >> 31))
    }
    case 'uint64':
    case 'int64':
      return writer.varint64(asBigint(value))
    case 'fixed32':
    case 'sfixed32':
      return writer.fixed32(asNumber(value))
    case 'fixed64':
      return writer.fixed64(asBigint(value))
    case 'float':
      return writer.float(asNumber(value))
    case 'double':
      return writer.double(asNumber(value))
    case 'string':
      return writer.lengthDelimited(textEncoder.encode(asString(value)))
    case 'bytes':
      return writer.lengthDelimited(asBytes(value))
    case 'message':
      return writer.lengthDelimited(field.message().encode(value))
    default:
      return absurd(field)
  }
}

/** Writes a field with its tag, expanding a repeated field into its elements. */
const encodeField = (writer: Writer, field: Field, value: unknown): void => {
  if (field.kind !== 'repeated') {
    writer.tag(field.number, WIRE_TYPES[field.kind])
    return encodeValue(writer, field, value)
  }
  const items = asList(value)
  if (items.length === 0) return
  if (!isPackable(field.item)) {
    for (const item of items) encodeField(writer, field.item, item)
    return
  }
  const packed = new Writer()
  for (const item of items) encodeValue(packed, field.item, item)
  writer.tag(field.number, LEN)
  writer.lengthDelimited(packed.finish())
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

/** Reads one value, or `undefined` for an enum number the definition does not list. */
const decodeValue = (reader: Reader, field: SingleField): unknown => {
  switch (field.kind) {
    case 'bool':
      return reader.varint64() !== 0n
    case 'uint32':
      return reader.varint32()
    case 'int32':
      return reader.varint32() | 0
    case 'sint32': {
      const zigzag = reader.varint32()
      return (zigzag >>> 1) ^ -(zigzag & 1)
    }
    case 'uint64':
      return reader.varint64()
    case 'int64':
      return BigInt.asIntN(64, reader.varint64())
    case 'fixed32':
      return reader.fixed32()
    case 'sfixed32':
      return reader.fixed32() | 0
    case 'fixed64':
      return reader.fixed64()
    case 'float':
      return reader.float()
    case 'double':
      return reader.double()
    case 'string':
      return textDecoder.decode(reader.lengthDelimited())
    case 'bytes':
      // Copy into a plain Uint8Array: `slice` on a Node `Buffer` would alias.
      return new Uint8Array(reader.lengthDelimited())
    case 'enum': {
      const number = reader.varint32() | 0
      return field.known.has(number) ? number : undefined
    }
    case 'message': {
      const nested = field.message()
      const result = nested.decode(reader.lengthDelimited())
      if (Result.isFailure(result)) {
        throw fault(`${nested.name}: ${result.failure.reason}`)
      }
      return result.success
    }
    default:
      return absurd(field)
  }
}

/**
 * Reads the field that follows a tag and returns the values to store: none
 * for a skipped field, one for a singular field, any number for a repeated one.
 */
const decodeField = (
  reader: Reader,
  wireType: number,
  field: Field,
): ReadonlyArray<unknown> => {
  if (field.kind === 'repeated') {
    if (wireType !== LEN || !isPackable(field.item)) {
      return decodeField(reader, wireType, field.item)
    }
    const packed = new Reader(reader.lengthDelimited())
    const values: Array<unknown> = []
    while (!packed.done) {
      const value = decodeValue(packed, field.item)
      if (value !== undefined) values.push(value)
    }
    return values
  }
  if (wireType !== WIRE_TYPES[field.kind]) {
    reader.skip(wireType)
    return []
  }
  const value = decodeValue(reader, field)
  return value === undefined ? [] : [value]
}

interface Entry {
  readonly key: string
  readonly field: Field
}

const encodeBody = (
  entries: ReadonlyArray<Entry>,
  value: object,
  writer: Writer,
): void => {
  for (const { key, field } of entries) {
    const fieldValue: unknown = Reflect.get(value, key)
    if (fieldValue !== undefined && fieldValue !== null)
      encodeField(writer, field, fieldValue)
  }
}

const decodeBody = (
  byNumber: ReadonlyMap<number, Entry>,
  reader: Reader,
): Record<string, unknown> => {
  const result: Record<string, unknown> = {}
  const lists = new Map<string, Array<unknown>>()
  while (!reader.done) {
    const tag = reader.varint32()
    const wireType = tag & 7
    const fieldNumber = tag >>> 3
    if (fieldNumber === 0)
      throw fault(`invalid field number 0 at offset ${reader.offset}`)
    const entry = byNumber.get(fieldNumber)
    if (entry === undefined) {
      reader.skip(wireType)
      continue
    }
    const values = decodeField(reader, wireType, entry.field)
    if (entry.field.kind !== 'repeated') {
      if (values.length > 0) result[entry.key] = values[0]
      continue
    }
    let list = lists.get(entry.key)
    if (list === undefined) {
      list = []
      lists.set(entry.key, list)
    }
    for (const value of values) list.push(value)
  }
  for (const [key, list] of lists) {
    if (list.length > 0) result[key] = list
  }
  return result
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

// Recursive definitions can nest as deep as the input allows; cap the depth so
// a hostile payload cannot overflow the stack. `decode` is synchronous, so a
// module-level counter is safe.
const MAX_DEPTH = 100
const MAX_FIELD_NUMBER = 2 ** 29 - 1
let depth = 0

/** Defines a message from its fields. */
export const message = <F extends Fields>(
  name: string,
  fields: F,
): Message<FieldsType<F>, F> => {
  const entries: Array<Entry> = Object.entries(fields).map(([key, field]) => ({
    key,
    field,
  }))
  entries.sort((a, b) => a.field.number - b.field.number)
  const byNumber = new Map<number, Entry>()
  for (const entry of entries) {
    const { number } = entry.field
    if (!Number.isInteger(number) || number < 1 || number > MAX_FIELD_NUMBER) {
      throw new RangeError(
        `${name}.${entry.key}: invalid field number ${number}`,
      )
    }
    if (byNumber.has(number)) {
      throw new RangeError(
        `${name}.${entry.key}: field number ${number} is used twice`,
      )
    }
    byNumber.set(number, entry)
  }

  return {
    name,
    fields,
    encode: value => {
      const writer = new Writer()
      encodeBody(entries, asObject(value), writer)
      return writer.finish()
    },
    decode: bytes => {
      if (depth >= MAX_DEPTH) {
        const reason = 'maximum nesting depth exceeded'
        return Result.fail(
          new ProtobufDecodeError({
            message: `Cannot decode ${name}: ${reason}`,
            reason,
          }),
        )
      }
      depth++
      try {
        // The record is built dynamically from `fields`, so TypeScript cannot
        // see that it has the shape `FieldsType<F>`; `decodeValue` guarantees it.
        return Result.succeed(
          decodeBody(byNumber, new Reader(bytes)) as FieldsType<F>,
        )
      } catch (error) {
        if (!(error instanceof ProtobufDecodeError)) throw error
        return Result.fail(
          new ProtobufDecodeError({
            message: `Cannot decode ${name}: ${error.reason}`,
            reason: error.reason,
          }),
        )
      } finally {
        depth--
      }
    },
  }
}
