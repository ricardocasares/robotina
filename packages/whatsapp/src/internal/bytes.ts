/**
 * Big-endian integer helpers shared by the stanza builders (`Login`,
 * `PreKeys`) and the simulated server.
 *
 * @module
 */

/**
 * The low `length` bytes of `value` as a big-endian byte string: registration
 * ids are 4 bytes wide, pre-key ids 3.
 */
export const encodeBigEndian = (value: number, length = 4): Uint8Array => {
  const out = new Uint8Array(length)
  let rest = value
  for (let i = length - 1; i >= 0; i--) {
    out[i] = rest & 0xff
    rest >>>= 8
  }
  return out
}

/** Reads `bytes` as an unsigned big-endian integer (up to 6 bytes are exact). */
export const decodeBigEndian = (bytes: Uint8Array): number =>
  bytes.reduce((acc, byte) => acc * 256 + byte, 0)
