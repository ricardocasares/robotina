import { Crypto, Effect, Layer } from 'effect'

import { sha1 } from '@noble/hashes/legacy.js'
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js'

/**
 * A `Crypto.Crypto` layer for tests that need real randomness without a
 * platform package. Production code gets its `Crypto` from the platform
 * (`NodeCrypto.layer`, ...); this one needs nothing but WebCrypto's
 * `getRandomValues` (Node, Bun, browsers) and `@noble/hashes`.
 *
 * @module
 */

const digestOf = (
  algorithm: Crypto.DigestAlgorithm,
  data: Uint8Array,
): Uint8Array => {
  switch (algorithm) {
    case 'SHA-1':
      return sha1(data)
    case 'SHA-256':
      return sha256(data)
    case 'SHA-384':
      return sha384(data)
    case 'SHA-512':
      return sha512(data)
  }
}

const digest: Parameters<typeof Crypto.make>[0]['digest'] = (algorithm, data) =>
  Effect.sync(() => digestOf(algorithm, data))

/** `getRandomValues` refuses requests above 64 KiB. */
const MAX_RANDOM_REQUEST = 65_536

const secureRandomBytes = (size: number): Uint8Array => {
  const bytes = new Uint8Array(size)
  for (let offset = 0; offset < size; offset += MAX_RANDOM_REQUEST) {
    globalThis.crypto.getRandomValues(
      bytes.subarray(offset, Math.min(offset + MAX_RANDOM_REQUEST, size)),
    )
  }
  return bytes
}

/** Cryptographically secure randomness from WebCrypto, SHA digests from noble. */
export const layerTestCrypto: Layer.Layer<Crypto.Crypto> = Layer.succeed(
  Crypto.Crypto,
  Crypto.make({ randomBytes: secureRandomBytes, digest }),
)
