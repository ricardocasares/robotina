/**
 * LT-hash ("lattice hash"): a homomorphic hash over a set of values, which
 * app-state sync uses to authenticate a whole collection without hashing it
 * from scratch after every change. The hash is 64 little-endian `uint16`
 * words (128 bytes). Adding a value expands it with HKDF to 128 bytes and
 * adds the words with wrap-around; removing it subtracts them. The order of
 * additions and removals does not matter, so a collection's hash can be kept
 * current one mutation at a time and still equal the hash of its final
 * contents.
 *
 * Wire facts: the HKDF info is `"WhatsApp Patch Integrity"` with no salt (the
 * `LTHashAntiTampering` of WhatsApp Web, which Baileys reproduces); the empty
 * hash is all zeros.
 *
 * @module
 */
import { hkdf } from './Crypto'

/** The hash length in bytes: 64 `uint16` words. */
export const LENGTH = 128

const INFO = 'WhatsApp Patch Integrity'

/** The hash of no values. */
export const empty = (): Uint8Array => new Uint8Array(LENGTH)

const words = (bytes: Uint8Array): Uint16Array => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Uint16Array.from({ length: LENGTH / 2 }, (_, i) =>
    view.getUint16(i * 2, true),
  )
}

const bytesOf = (result: Uint16Array): Uint8Array => {
  const bytes = new Uint8Array(LENGTH)
  const view = new DataView(bytes.buffer)
  result.forEach((word, i) => view.setUint16(i * 2, word, true))
  return bytes
}

const expand = (value: Uint8Array): Uint16Array =>
  words(hkdf(value, LENGTH, { info: INFO }))

/**
 * `hash` with `removed` taken out and `added` put in, as a new array. A hash
 * of the wrong length is a programming error.
 */
export const subtractThenAdd = (
  hash: Uint8Array,
  removed: ReadonlyArray<Uint8Array>,
  added: ReadonlyArray<Uint8Array>,
): Uint8Array => {
  if (hash.length !== LENGTH) {
    throw new Error(`LtHash: expected ${LENGTH} bytes, got ${hash.length}`)
  }
  const result = words(hash)
  for (const value of removed) {
    const expanded = expand(value)
    for (let i = 0; i < result.length; i++) {
      result[i] = (result[i]! - expanded[i]!) & 0xffff
    }
  }
  for (const value of added) {
    const expanded = expand(value)
    for (let i = 0; i < result.length; i++) {
      result[i] = (result[i]! + expanded[i]!) & 0xffff
    }
  }
  return bytesOf(result)
}
