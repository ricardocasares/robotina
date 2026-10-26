import * as curve25519 from 'curve25519-js'
import { Crypto, Effect, Layer } from 'effect'

import * as NodeCrypto from '@effect/platform-node/NodeCrypto'
import { assert, describe, it } from '@effect/vitest'
import { bytesToHex } from '@noble/hashes/utils.js'

import { Curve, concat, randomBytes } from './Crypto'

/**
 * Differential tests against `curve25519-js`, the implementation Baileys uses
 * to talk to WhatsApp. Both directions of XEdDSA and the key agreement must
 * agree over random keys and messages.
 */

const hex = (value: Uint8Array): string => bytesToHex(value)

const ITERATIONS = 30

/** A pseudo-random message length that covers empty and multi-block inputs. */
const messageLength = (seed: number): number =>
  [0, 1, 31, 32, 33, 64, 127, 300][seed % 8]!

const flip = (value: Uint8Array, index: number, mask = 1): Uint8Array => {
  const out = Uint8Array.from(value)
  out[index] = out[index]! ^ mask
  return out
}

describe('Curve vs curve25519-js', () => {
  it.effect('generates keys that curve25519-js derives identically', () =>
    Effect.gen(function* () {
      for (let i = 0; i < ITERATIONS; i++) {
        const pair = yield* Curve.generateKeyPair()
        const theirs = curve25519.generateKeyPair(pair.privateKey)
        assert.strictEqual(hex(theirs.public), hex(pair.publicKey))
        // Their keygen clamps; ours already did.
        assert.strictEqual(hex(theirs.private), hex(pair.privateKey))
      }
    }).pipe(Effect.provide(NodeCrypto.layer)),
  )

  it.effect('derives the same public key from arbitrary, unclamped seeds', () =>
    Effect.gen(function* () {
      for (let i = 0; i < ITERATIONS; i++) {
        const seed = yield* randomBytes(32)
        assert.strictEqual(
          hex(Curve.publicKeyFromPrivate(seed)),
          hex(curve25519.generateKeyPair(seed).public),
        )
      }
    }).pipe(Effect.provide(NodeCrypto.layer)),
  )

  it.effect('agrees on shared secrets', () =>
    Effect.gen(function* () {
      for (let i = 0; i < ITERATIONS; i++) {
        const a = yield* Curve.generateKeyPair()
        const b = yield* Curve.generateKeyPair()
        const ours = Curve.sharedSecret(a.privateKey, b.publicKey)
        assert.strictEqual(
          hex(ours),
          hex(curve25519.sharedKey(a.privateKey, b.publicKey)),
        )
        assert.strictEqual(
          hex(ours),
          hex(Curve.sharedSecret(b.privateKey, a.publicKey)),
        )
      }
    }).pipe(Effect.provide(NodeCrypto.layer)),
  )

  it.effect('curve25519-js verifies signatures made by Curve.sign', () =>
    Effect.gen(function* () {
      for (let i = 0; i < ITERATIONS; i++) {
        const pair = yield* Curve.generateKeyPair()
        const message = yield* randomBytes(messageLength(i))
        const signature = yield* Curve.sign(pair.privateKey, message)

        assert.strictEqual(signature.length, 64)
        assert.isTrue(curve25519.verify(pair.publicKey, message, signature))
        assert.isTrue(Curve.verify(pair.publicKey, message, signature))

        // They must reject what we reject.
        assert.isFalse(
          curve25519.verify(
            pair.publicKey,
            concat(message, Uint8Array.of(1)),
            signature,
          ),
        )
        assert.isFalse(
          curve25519.verify(pair.publicKey, message, flip(signature, i % 64)),
        )
      }
    }).pipe(Effect.provide(NodeCrypto.layer)),
  )

  it.effect('Curve.verify accepts signatures made by curve25519-js', () =>
    Effect.gen(function* () {
      for (let i = 0; i < ITERATIONS; i++) {
        const seed = yield* randomBytes(32)
        const publicKey = curve25519.generateKeyPair(seed).public
        const message = yield* randomBytes(messageLength(i))
        const random = yield* randomBytes(64)

        const randomized = curve25519.sign(seed, message, random)
        const deterministic = curve25519.sign(seed, message, undefined)

        assert.isTrue(Curve.verify(publicKey, message, randomized))
        assert.isTrue(Curve.verify(publicKey, message, deterministic))
        assert.isFalse(
          Curve.verify(
            publicKey,
            concat(message, Uint8Array.of(1)),
            randomized,
          ),
        )
        assert.isFalse(
          Curve.verify(publicKey, message, flip(randomized, i % 64)),
        )
        assert.isFalse(
          Curve.verify(publicKey, message, flip(deterministic, 63, 0x80)),
        )
      }
    }).pipe(Effect.provide(NodeCrypto.layer)),
  )

  it.effect(
    'reproduces curve25519-js signatures from the same random bytes',
    () =>
      Effect.gen(function* () {
        for (let i = 0; i < ITERATIONS; i++) {
          const seed = yield* randomBytes(32)
          const message = yield* randomBytes(messageLength(i))
          const random = yield* randomBytes(64)

          const replay = Layer.succeed(
            Crypto.Crypto,
            Crypto.make({
              randomBytes: () => Uint8Array.from(random),
              digest: () => Effect.die('unused'),
            }),
          )
          const ours = yield* Curve.sign(seed, message).pipe(
            Effect.provide(replay),
          )
          assert.strictEqual(
            hex(ours),
            hex(curve25519.sign(seed, message, random)),
          )
        }
      }).pipe(Effect.provide(NodeCrypto.layer)),
  )
})
