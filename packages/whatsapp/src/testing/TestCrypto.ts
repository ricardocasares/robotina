import type { Layer } from 'effect'
import { SecureRandom } from 'effect/crypto'

/**
 * A `SecureRandom.SecureRandom` layer for tests that need real randomness
 * without a platform package. Production code gets its `SecureRandom` from
 * the platform (`NodeCrypto.layer`, ...); this one needs nothing but
 * WebCrypto's `getRandomValues` (Node, Bun, browsers).
 *
 * @module
 */

/** Cryptographically secure randomness from WebCrypto. */
export const layerTestCrypto: Layer.Layer<SecureRandom.SecureRandom> =
  SecureRandom.layerWebCrypto
