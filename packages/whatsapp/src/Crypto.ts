import { Effect, Result, Schema } from 'effect'
import { SecureRandom } from 'effect/crypto'

import { cbc, ctr, gcm } from '@noble/ciphers/aes.js'
import { invert, mod } from '@noble/curves/abstract/modular.js'
/**
 * Cryptographic primitives for the WhatsApp protocol: hashes, MACs, KDFs, AES
 * modes and Curve25519 (key agreement plus XEdDSA signatures).
 *
 * Everything is a plain synchronous function over `Uint8Array` built on the
 * `@noble/*` packages, so it runs unchanged in the browser, Node and Bun. The
 * only side effect is randomness, which comes from Effect's `SecureRandom.SecureRandom`
 * service; the functions that need it (`randomBytes`, `Curve.generateKeyPair`,
 * `Curve.sign`) return Effects requiring that service and never fail.
 *
 * Failure model:
 * - Operations that process untrusted input (`aesGcmDecrypt`, `aesCbcDecrypt`,
 *   `Curve.trySharedSecret`) return a `Result` with a {@link CryptoError}, and
 *   `Curve.verify` returns `false`. None of them throw.
 * - Wrong key, IV or private-key sizes are programmer errors and throw, like
 *   the underlying noble functions do.
 *
 * @module
 */
import { ed25519, x25519 } from '@noble/curves/ed25519.js'
import { bytesToNumberLE, numberToBytesLE } from '@noble/curves/utils.js'
import { hkdf as nobleHkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { md5 as nobleMd5 } from '@noble/hashes/legacy.js'
import { pbkdf2 } from '@noble/hashes/pbkdf2.js'
import {
  sha256 as nobleSha256,
  sha512 as nobleSha512,
} from '@noble/hashes/sha2.js'

import type { KeyPair } from './Types'

/** A cryptographic operation on untrusted input failed (bad tag, bad padding). */
export class CryptoError extends Schema.TaggedError<CryptoError>()(
  'CryptoError',
  { reason: Schema.String },
) {}

const utf8 = new TextEncoder()

const failure = (what: string, error: unknown): CryptoError =>
  new CryptoError({
    reason: error instanceof Error ? `${what}: ${error.message}` : what,
  })

// ---------------------------------------------------------------------------
// Byte helpers
// ---------------------------------------------------------------------------

/** Concatenates byte arrays into a new `Uint8Array`. */
export const concat = (...arrays: ReadonlyArray<Uint8Array>): Uint8Array => {
  let length = 0
  for (const array of arrays) length += array.length
  const out = new Uint8Array(length)
  let offset = 0
  for (const array of arrays) {
    out.set(array, offset)
    offset += array.length
  }
  return out
}

/**
 * Constant-time equality for byte arrays (use it to compare MACs and
 * signatures). Only the lengths, which are never secret, short-circuit.
 */
export const equals = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!
  return diff === 0
}

// ---------------------------------------------------------------------------
// Hashes, MACs, KDFs
// ---------------------------------------------------------------------------

export const sha256 = (data: Uint8Array): Uint8Array => nobleSha256(data)

export const sha512 = (data: Uint8Array): Uint8Array => nobleSha512(data)

/** MD5 is broken; it only exists because the protocol still uses it. */
export const md5 = (data: Uint8Array): Uint8Array => nobleMd5(data)

export const hmacSha256 = (key: Uint8Array, data: Uint8Array): Uint8Array =>
  hmac(nobleSha256, key, data)

export const hmacSha512 = (key: Uint8Array, data: Uint8Array): Uint8Array =>
  hmac(nobleSha512, key, data)

/**
 * HKDF-SHA256 (RFC 5869) producing `length` bytes. An omitted `salt` is the
 * empty salt of the RFC, which HMAC treats as `HashLen` zero bytes; callers
 * should pass the salt their protocol step specifies. A string `info` is
 * UTF-8 encoded.
 */
export const hkdf = (
  ikm: Uint8Array,
  length: number,
  options: { salt?: Uint8Array; info?: Uint8Array | string } = {},
): Uint8Array => {
  const { salt, info } = options
  return nobleHkdf(
    nobleSha256,
    ikm,
    salt,
    typeof info === 'string' ? utf8.encode(info) : info,
    length,
  )
}

/** PBKDF2 with HMAC-SHA256 (RFC 8018), producing `length` bytes. */
export const pbkdf2Sha256 = (
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  length: number,
): Uint8Array =>
  pbkdf2(nobleSha256, password, salt, { c: iterations, dkLen: length })

// ---------------------------------------------------------------------------
// AES
// ---------------------------------------------------------------------------

/** AES-GCM encryption; the result is `ciphertext || 16-byte tag`. */
export const aesGcmEncrypt = (
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Uint8Array => gcm(key, iv, aad).encrypt(plaintext)

/** AES-GCM decryption of `ciphertext || tag`; fails when the tag is wrong. */
export const aesGcmDecrypt = (
  key: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  aad: Uint8Array,
): Result.Result<Uint8Array, CryptoError> =>
  Result.try({
    try: () => gcm(key, iv, aad).decrypt(ciphertext),
    catch: error => failure('AES-GCM decryption failed', error),
  })

/** AES-CBC encryption with PKCS#7 padding. */
export const aesCbcEncrypt = (
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array,
): Uint8Array => cbc(key, iv).encrypt(plaintext)

/** AES-CBC decryption; fails on a bad length or invalid PKCS#7 padding. */
export const aesCbcDecrypt = (
  key: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Result.Result<Uint8Array, CryptoError> =>
  Result.try({
    try: () => cbc(key, iv).decrypt(ciphertext),
    catch: error => failure('AES-CBC decryption failed', error),
  })

/**
 * AES-CTR keystream XOR. `iv` is the full 16-byte initial counter block,
 * incremented as a 128-bit big-endian integer (OpenSSL's `aes-*-ctr`).
 * Encryption and decryption are the same operation.
 */
export const aesCtr = (
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
): Uint8Array => ctr(key, iv).encrypt(data)

// ---------------------------------------------------------------------------
// Randomness
// ---------------------------------------------------------------------------

/** `n` secure random bytes from the `SecureRandom.SecureRandom` service. */
export const randomBytes = (
  n: number,
): Effect.Effect<Uint8Array, never, SecureRandom.SecureRandom> =>
  SecureRandom.SecureRandom.use(crypto => crypto.randomBytes(n))

// ---------------------------------------------------------------------------
// Curve25519
// ---------------------------------------------------------------------------

const KEY_LENGTH = 32
const SIGNATURE_LENGTH = 64

/** Signal's key-bundle type byte, prefixed to 33-byte public keys. */
const SIGNAL_KEY_TYPE = 0x05

/** Order of the Ed25519 base point subgroup, `L`. */
const GROUP_ORDER = ed25519.Point.CURVE().n

/** Order of the field Curve25519 and Ed25519 are defined over, `p`. */
const FIELD_PRIME = ed25519.Point.CURVE().p

/**
 * Domain separator of the XEdDSA nonce hash (`hash_1` in the XEdDSA
 * specification): `0xFE` followed by 31 `0xFF` bytes. It keeps the nonce hash
 * input distinct from any Ed25519 hash input.
 */
const NONCE_PREFIX = Uint8Array.from({ length: 32 }, (_, i) =>
  i === 0 ? 0xfe : 0xff,
)

/**
 * Clamps a 32-byte scalar the way X25519 expects (clear the low 3 bits, clear
 * bit 255, set bit 254), on a copy.
 */
const clamp = (scalar: Uint8Array): Uint8Array => {
  if (scalar.length !== KEY_LENGTH) {
    throw new RangeError(
      `Curve25519 private key must be ${KEY_LENGTH} bytes, got ${scalar.length}`,
    )
  }
  const out = Uint8Array.from(scalar)
  out[0] = out[0]! & 248
  out[31] = (out[31]! & 127) | 64
  return out
}

/** Accepts 32-byte keys and the 33-byte `0x05`-prefixed Signal form. */
const rawPublicKey = (publicKey: Uint8Array): Uint8Array =>
  publicKey.length === KEY_LENGTH + 1 && publicKey[0] === SIGNAL_KEY_TYPE
    ? publicKey.subarray(1)
    : publicKey

/**
 * XEdDSA signing as libsignal and WhatsApp do it, which is `curve25519-js`'s
 * `sign` with the optional random argument:
 *
 *   a = clamp(privateKey);  A = a·B
 *   r = SHA-512(0xFE || 0xFF*31 || a || message || Z) mod L;  R = r·B
 *   h = SHA-512(R || A || message) mod L;  s = (r + h·a) mod L
 *   signature = R || s, with the sign bit of A stored in the top bit of s.
 *
 * Unlike the XEdDSA paper, `a` is not negated when `A` has its sign bit set;
 * the bit travels in the signature instead, so verification can rebuild `A`
 * from the Montgomery public key alone.
 */
const xeddsaSign = (
  privateKey: Uint8Array,
  message: Uint8Array,
  random: Uint8Array,
): Uint8Array => {
  const a = clamp(privateKey)
  // `a` is a multiple of 8 in [2^254, 2^255), so it is never 0 mod L, and
  // reducing it first keeps it inside the range `Point.multiply` accepts.
  const scalar = mod(bytesToNumberLE(a), GROUP_ORDER)
  const publicPoint = ed25519.Point.BASE.multiply(scalar).toBytes()
  const signBit = publicPoint[31]! & 0x80

  const r = mod(
    bytesToNumberLE(sha512(concat(NONCE_PREFIX, a, message, random))),
    GROUP_ORDER,
  )
  const commitment = ed25519.Point.BASE.multiply(r).toBytes()
  const h = mod(
    bytesToNumberLE(sha512(concat(commitment, publicPoint, message))),
    GROUP_ORDER,
  )
  const s = mod(r + h * scalar, GROUP_ORDER)

  const signature = concat(commitment, numberToBytesLE(s, KEY_LENGTH))
  signature[63] = signature[63]! | signBit
  return signature
}

/**
 * Turns the Montgomery `u` coordinate of a Curve25519 public key into the
 * 32-byte Edwards encoding of the same point, with the sign bit supplied by
 * the caller: `y = (u - 1) / (u + 1) mod p`.
 */
const edwardsFromMontgomery = (
  u: Uint8Array,
  signBit: number,
): Uint8Array | undefined => {
  // RFC 7748: the top bit of a u-coordinate is ignored, and values that are
  // not reduced modulo p are accepted.
  const x = mod(bytesToNumberLE(clearTopBit(u)), FIELD_PRIME)
  const denominator = mod(x + 1n, FIELD_PRIME)
  if (denominator === 0n) return undefined
  const y = mod((x - 1n) * invert(denominator, FIELD_PRIME), FIELD_PRIME)
  const encoded = numberToBytesLE(y, KEY_LENGTH)
  encoded[31] = encoded[31]! | signBit
  return encoded
}

const clearTopBit = (bytes: Uint8Array): Uint8Array => {
  const out = Uint8Array.from(bytes)
  out[out.length - 1] = out[out.length - 1]! & 0x7f
  return out
}

const xeddsaVerify = (
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean => {
  const u = rawPublicKey(publicKey)
  if (u.length !== KEY_LENGTH || signature.length !== SIGNATURE_LENGTH) {
    return false
  }
  const edwardsKey = edwardsFromMontgomery(u, signature[63]! & 0x80)
  if (edwardsKey === undefined) return false
  const plain = Uint8Array.from(signature)
  plain[63] = plain[63]! & 0x7f
  return ed25519.verify(plain, message, edwardsKey, { zip215: false })
}

/** The 32-byte X25519 public key (no `0x05` prefix) for a private key. */
const publicKeyFromPrivate = (privateKey: Uint8Array): Uint8Array =>
  x25519.getPublicKey(privateKey)

/** A fresh clamped key pair from 32 secure random bytes. */
const generateKeyPair = Effect.fnUntraced(function* () {
  const seed = yield* randomBytes(KEY_LENGTH)
  const privateKey = clamp(seed)
  return {
    publicKey: publicKeyFromPrivate(privateKey),
    privateKey,
  } satisfies KeyPair
})

/**
 * X25519 shared secret (32 bytes). Throws on wrong-sized keys and on invalid
 * or low-order public keys; use {@link trySharedSecret} when the public key
 * comes from the network.
 */
const sharedSecret = (
  privateKey: Uint8Array,
  publicKey: Uint8Array,
): Uint8Array => x25519.getSharedSecret(privateKey, rawPublicKey(publicKey))

/** {@link sharedSecret} for untrusted public keys, as a `Result`. */
const trySharedSecret = (
  privateKey: Uint8Array,
  publicKey: Uint8Array,
): Result.Result<Uint8Array, CryptoError> =>
  Result.try({
    try: () => sharedSecret(privateKey, publicKey),
    catch: error => failure('X25519 key agreement failed', error),
  })

/**
 * XEdDSA signature (64 bytes) of `message` with a Curve25519 private key, using
 * 64 fresh random bytes for nonce hardening.
 */
const sign = Effect.fnUntraced(function* (
  privateKey: Uint8Array,
  message: Uint8Array,
) {
  const random = yield* randomBytes(64)
  return xeddsaSign(privateKey, message, random)
})

/**
 * Verifies an XEdDSA signature against a Curve25519 public key given as 32
 * bytes or as the 33-byte `0x05`-prefixed Signal form. Never throws; anything
 * malformed is simply invalid.
 */
const verify = (
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean => {
  try {
    return xeddsaVerify(publicKey, message, signature)
  } catch {
    return false
  }
}

/**
 * Curve25519 for Signal and the Noise handshake: X25519 key agreement and
 * XEdDSA signatures over the same key pairs. Public keys are 32 bytes;
 * private keys are stored clamped.
 */
export const Curve = Object.freeze({
  generateKeyPair,
  publicKeyFromPrivate,
  sharedSecret,
  trySharedSecret,
  sign,
  verify,
})
