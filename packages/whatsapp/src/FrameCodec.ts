/**
 * WhatsApp wraps every WebSocket message in a 3-byte big-endian length prefix,
 * and the very first message of a connection additionally starts with an intro
 * header that announces the protocol and token-dictionary version. Incoming
 * WebSocket messages may contain several frames or a partial one, so decoding
 * is a stateful accumulation.
 */

/** `WA` followed by the protocol major and the token dictionary version. */
export const NOISE_HEADER: Uint8Array = new Uint8Array([87, 65, 6, 3])

const MAX_FRAME_LENGTH = 0xff_ff_ff

export interface FrameEncoder {
  /** Frames `payload`, prefixing the intro header on the first call only. */
  readonly encode: (payload: Uint8Array) => Uint8Array
}

export interface FrameDecoder {
  /** Feeds raw bytes and returns every frame that is now complete. */
  readonly feed: (bytes: Uint8Array) => ReadonlyArray<Uint8Array>
  /** Number of bytes buffered waiting for the rest of a frame. */
  readonly pending: () => number
}

/**
 * Builds the intro header. With routing info (the `ED` edge-routing blob the
 * server handed out on a previous connection) it is
 * `ED 00 01 ‖ len(u24) ‖ routingInfo ‖ WA 06 03`, otherwise just `WA 06 03`.
 */
export const introHeader = (routingInfo?: Uint8Array): Uint8Array => {
  if (routingInfo === undefined) return NOISE_HEADER
  const header = new Uint8Array(7 + routingInfo.length + NOISE_HEADER.length)
  header.set([0x45, 0x44, 0, 1], 0)
  writeUint24(header, 4, routingInfo.length)
  header.set(routingInfo, 7)
  header.set(NOISE_HEADER, 7 + routingInfo.length)
  return header
}

/**
 * Client encoders send the intro header once; a server (or a test standing in
 * for one) passes `introHeader: false` and sends bare frames only.
 */
export const makeEncoder = (options?: {
  readonly routingInfo?: Uint8Array | undefined
  readonly introHeader?: boolean | undefined
}): FrameEncoder => {
  let intro: Uint8Array | undefined =
    options?.introHeader === false
      ? undefined
      : introHeader(options?.routingInfo)
  return {
    encode: payload => {
      if (payload.length > MAX_FRAME_LENGTH) {
        throw new RangeError(`frame too large: ${payload.length} bytes`)
      }
      const introLength = intro?.length ?? 0
      const frame = new Uint8Array(introLength + 3 + payload.length)
      if (intro !== undefined) {
        frame.set(intro, 0)
        intro = undefined
      }
      writeUint24(frame, introLength, payload.length)
      frame.set(payload, introLength + 3)
      return frame
    },
  }
}

export const makeDecoder = (): FrameDecoder => {
  let buffer: Uint8Array = new Uint8Array(0)
  return {
    feed: bytes => {
      buffer = buffer.length === 0 ? bytes : concat(buffer, bytes)
      const frames: Array<Uint8Array> = []
      while (buffer.length >= 3) {
        const length = readUint24(buffer, 0)
        if (buffer.length < 3 + length) break
        frames.push(buffer.slice(3, 3 + length))
        buffer = buffer.subarray(3 + length)
      }
      return frames
    },
    pending: () => buffer.length,
  }
}

/** Strips a leading intro header, if present, from the server's view of the first frame. */
export const stripIntroHeader = (
  bytes: Uint8Array,
): {
  readonly routingInfo: Uint8Array | undefined
  readonly rest: Uint8Array
} => {
  if (startsWith(bytes, NOISE_HEADER)) {
    return { routingInfo: undefined, rest: bytes.subarray(NOISE_HEADER.length) }
  }
  if (bytes.length >= 7 && bytes[0] === 0x45 && bytes[1] === 0x44) {
    const length = readUint24(bytes, 4)
    const routingInfo = bytes.slice(7, 7 + length)
    const rest = bytes.subarray(7 + length + NOISE_HEADER.length)
    return { routingInfo, rest }
  }
  return { routingInfo: undefined, rest: bytes }
}

const writeUint24 = (target: Uint8Array, offset: number, value: number) => {
  target[offset] = (value >>> 16) & 0xff
  target[offset + 1] = (value >>> 8) & 0xff
  target[offset + 2] = value & 0xff
}

const readUint24 = (source: Uint8Array, offset: number): number =>
  ((source[offset] ?? 0) << 16) |
  ((source[offset + 1] ?? 0) << 8) |
  (source[offset + 2] ?? 0)

const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const out = new Uint8Array(a.length + b.length)
  out.set(a, 0)
  out.set(b, a.length)
  return out
}

const startsWith = (bytes: Uint8Array, prefix: Uint8Array): boolean =>
  bytes.length >= prefix.length &&
  prefix.every((value, index) => bytes[index] === value)
