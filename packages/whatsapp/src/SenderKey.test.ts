import { Effect, Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import { Curve, aesCbcDecrypt, hkdf, hmacSha256 } from './Crypto'
import * as SenderKey from './SenderKey'
import { SenderKeyRecord } from './SenderKey'
import type { SignalError } from './SignalSession'
import { SenderKeyDistributionMessage, SenderKeyMessage } from './proto/Signal'
import { layerTestCrypto } from './testing/TestCrypto'

const utf8 = new TextEncoder()
const text = (value: string): Uint8Array => utf8.encode(value)
const show = (value: Uint8Array): string => new TextDecoder().decode(value)
const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

const flipByte = (bytes: Uint8Array, index: number): Uint8Array => {
  const copy = Uint8Array.from(bytes)
  const at = index < 0 ? copy.length + index : index
  copy[at] = copy[at]! ^ 0x01
  return copy
}

const reasonOf = <A, R>(effect: Effect.Effect<A, SignalError, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map(error => error.reason),
  )

const unwrap = <A>(result: Result.Result<A, SignalError>) =>
  Effect.fromResult(result)

/** The group member who owns a sender key: creates it and encrypts. */
const makeSender = Effect.gen(function* () {
  const created = yield* SenderKey.createDistribution(SenderKeyRecord.empty)
  return { record: created.record, distribution: created.message }
})

/** What a receiver does with a distribution message, as a plain record. */
const receiverOf = (distribution: Uint8Array) =>
  unwrap(SenderKey.processDistribution(SenderKeyRecord.empty, distribution))

/** Encrypts `count` messages (`m0`, `m1`, ...) and returns the sender afterwards. */
const encryptMany = Effect.fnUntraced(function* (
  record: SenderKeyRecord,
  count: number,
) {
  const ciphertexts: Array<Uint8Array> = []
  let current = record
  for (let index = 0; index < count; index++) {
    const encrypted = yield* SenderKey.encrypt(current, text(`m${index}`))
    ciphertexts.push(encrypted.ciphertext)
    current = encrypted.record
  }
  return { record: current, ciphertexts }
})

const decryptOne = Effect.fnUntraced(function* (
  record: SenderKeyRecord,
  ciphertext: Uint8Array,
) {
  const decrypted = yield* unwrap(SenderKey.decrypt(record, ciphertext))
  return { record: decrypted.record, plaintext: show(decrypted.plaintext) }
})

const iterationOf = (ciphertext: Uint8Array): number | undefined =>
  Result.getOrThrow(SenderKeyMessage.decode(ciphertext.subarray(1, -64)))
    .iteration

describe('SenderKey', () => {
  it.effect('creates a sender key and its distribution message', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const [state] = sender.record.states
      assert.strictEqual(sender.record.states.length, 1)
      assert.isAtLeast(state!.senderKeyId, 0)
      assert.isBelow(state!.senderKeyId, 2 ** 31)
      assert.strictEqual(state!.senderChainKey.iteration, 0)
      assert.strictEqual(state!.senderChainKey.seed.length, 32)
      assert.strictEqual(state!.senderSigningKey.public.length, 32)
      assert.strictEqual(
        hex(Curve.publicKeyFromPrivate(state!.senderSigningKey.private!)),
        hex(state!.senderSigningKey.public),
      )

      // 0x33 || protobuf{id, iteration, chainKey, signingKey = 0x05 || public}
      assert.strictEqual(sender.distribution[0], 0x33)
      const message = Result.getOrThrow(
        SenderKeyDistributionMessage.decode(sender.distribution.subarray(1)),
      )
      assert.strictEqual(message.id, state!.senderKeyId)
      assert.strictEqual(message.iteration, 0)
      assert.strictEqual(
        hex(message.chainKey!),
        hex(state!.senderChainKey.seed),
      )
      assert.strictEqual(message.signingKey!.length, 33)
      assert.strictEqual(message.signingKey![0], 0x05)
      assert.strictEqual(
        hex(message.signingKey!.subarray(1)),
        hex(state!.senderSigningKey.public),
      )

      // A record that already has a sender key keeps it.
      const again = yield* SenderKey.createDistribution(sender.record)
      assert.deepStrictEqual(again.record, sender.record)
      assert.strictEqual(hex(again.message), hex(sender.distribution))
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('gives every sender key a different id and chain', () =>
    Effect.gen(function* () {
      const first = yield* makeSender
      const second = yield* makeSender
      assert.notStrictEqual(
        first.record.states[0]!.senderKeyId,
        second.record.states[0]!.senderKeyId,
      )
      assert.notStrictEqual(
        hex(first.record.states[0]!.senderChainKey.seed),
        hex(second.record.states[0]!.senderChainKey.seed),
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('round-trips messages between two records', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      let receiver = yield* receiverOf(sender.distribution)
      const sent = yield* encryptMany(sender.record, 5)

      for (const [index, ciphertext] of sent.ciphertexts.entries()) {
        const decrypted = yield* decryptOne(receiver, ciphertext)
        receiver = decrypted.record
        assert.strictEqual(decrypted.plaintext, `m${index}`)
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('writes version, protobuf and an XEdDSA signature over both', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const state = sender.record.states[0]!
      const { ciphertexts } = yield* encryptMany(sender.record, 1)
      const bytes = ciphertexts[0]!

      assert.strictEqual(bytes[0], 0x33)
      const signed = bytes.subarray(0, -64)
      const signature = bytes.subarray(-64)
      assert.isTrue(
        Curve.verify(state.senderSigningKey.public, signed, signature),
      )
      const message = Result.getOrThrow(
        SenderKeyMessage.decode(signed.subarray(1)),
      )
      assert.strictEqual(message.id, state.senderKeyId)
      assert.strictEqual(message.iteration, 0)

      // Message key: HMAC(chainKey, 0x01), then HKDF "WhisperGroup" into an
      // IV (the first 16 bytes) and an AES-256 key (the next 32).
      const messageKey = hmacSha256(
        state.senderChainKey.seed,
        Uint8Array.of(0x01),
      )
      const okm = hkdf(messageKey, 64, {
        salt: new Uint8Array(32),
        info: 'WhisperGroup',
      })
      const plaintext = aesCbcDecrypt(
        okm.subarray(16, 48),
        okm.subarray(0, 16),
        message.ciphertext!,
      )
      assert.strictEqual(show(Result.getOrThrow(plaintext)), 'm0')
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'uses iteration 0 first and iteration + 1 afterwards, like Baileys',
    () =>
      Effect.gen(function* () {
        const sender = yield* makeSender
        const sent = yield* encryptMany(sender.record, 4)
        assert.deepStrictEqual(sent.ciphertexts.map(iterationOf), [0, 2, 4, 6])

        // A distribution made after two messages carries the chain as it is then.
        const afterTwo = yield* encryptMany(sender.record, 2)
        const later = yield* SenderKey.createDistribution(afterTwo.record)
        const message = Result.getOrThrow(
          SenderKeyDistributionMessage.decode(later.message.subarray(1)),
        )
        assert.strictEqual(message.iteration, 3)
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('decrypts skipped and out-of-order iterations once each', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      let receiver = yield* receiverOf(sender.distribution)
      const sent = yield* encryptMany(sender.record, 5)

      for (const index of [4, 0, 2, 1, 3]) {
        const decrypted = yield* decryptOne(receiver, sent.ciphertexts[index]!)
        receiver = decrypted.record
        assert.strictEqual(decrypted.plaintext, `m${index}`)
      }
      // Every key has been used.
      for (const ciphertext of sent.ciphertexts) {
        const before = receiver
        assert.strictEqual(
          yield* reasonOf(unwrap(SenderKey.decrypt(receiver, ciphertext))),
          'DuplicateMessage',
        )
        assert.deepStrictEqual(receiver, before)
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('skips ahead over messages that never arrived', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const receiver = yield* receiverOf(sender.distribution)
      const sent = yield* encryptMany(sender.record, 30)
      const decrypted = yield* decryptOne(receiver, sent.ciphertexts[29]!)
      assert.strictEqual(decrypted.plaintext, 'm29')
      // The earlier ones can still be read, from the remembered keys.
      const earlier = yield* decryptOne(decrypted.record, sent.ciphertexts[7]!)
      assert.strictEqual(earlier.plaintext, 'm7')
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('a late joiner can read from the distribution on, not before', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const early = yield* encryptMany(sender.record, 2)
      const distribution = yield* SenderKey.createDistribution(early.record)
      const receiver = yield* receiverOf(distribution.message)
      const rest = yield* encryptMany(early.record, 2)

      const decrypted = yield* decryptOne(receiver, rest.ciphertexts[1]!)
      assert.strictEqual(decrypted.plaintext, 'm1')
      // Iterations before the distribution's cannot be derived any more.
      const before = yield* encryptMany(sender.record, 1)
      assert.strictEqual(
        yield* reasonOf(
          unwrap(SenderKey.decrypt(decrypted.record, before.ciphertexts[0]!)),
        ),
        'DuplicateMessage',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('rejects bad signatures', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const receiver = yield* receiverOf(sender.distribution)
      const { ciphertexts } = yield* encryptMany(sender.record, 1)
      const bytes = ciphertexts[0]!

      for (const tampered of [
        flipByte(bytes, -1),
        flipByte(bytes, -64),
        // The ciphertext field is the last thing before the signature.
        flipByte(bytes, -65),
      ]) {
        assert.strictEqual(
          yield* reasonOf(unwrap(SenderKey.decrypt(receiver, tampered))),
          'InvalidSignature',
        )
      }

      // The right id, signed with somebody else's key.
      const impostor = yield* Curve.generateKeyPair()
      const state = sender.record.states[0]!
      const forged = yield* SenderKey.encrypt(
        {
          states: [
            {
              ...state,
              senderSigningKey: {
                public: impostor.publicKey,
                private: impostor.privateKey,
              },
            },
          ],
        },
        text('forged'),
      )
      assert.strictEqual(
        yield* reasonOf(unwrap(SenderKey.decrypt(receiver, forged.ciphertext))),
        'InvalidSignature',
      )
      assert.strictEqual((yield* decryptOne(receiver, bytes)).plaintext, 'm0')
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('rejects messages from an unknown sender key or version', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const stranger = yield* makeSender
      const receiver = yield* receiverOf(sender.distribution)
      const { ciphertexts } = yield* encryptMany(stranger.record, 1)

      assert.strictEqual(
        yield* reasonOf(unwrap(SenderKey.decrypt(receiver, ciphertexts[0]!))),
        'NoSession',
      )
      assert.strictEqual(
        yield* reasonOf(
          unwrap(SenderKey.decrypt(SenderKeyRecord.empty, ciphertexts[0]!)),
        ),
        'NoSession',
      )

      const own = yield* encryptMany(sender.record, 1)
      const wrongVersion = Uint8Array.from(own.ciphertexts[0]!)
      wrongVersion[0] = 0x22
      assert.strictEqual(
        yield* reasonOf(unwrap(SenderKey.decrypt(receiver, wrongVersion))),
        'Version',
      )
      assert.strictEqual(
        yield* reasonOf(
          unwrap(
            SenderKey.processDistribution(receiver, Uint8Array.of(0x22, 1)),
          ),
        ),
        'Version',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('rejects malformed messages', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const receiver = yield* receiverOf(sender.distribution)
      for (const bytes of [
        new Uint8Array(0),
        Uint8Array.of(0x33),
        new Uint8Array(40).fill(0x33),
        new Uint8Array(80).fill(0x33),
      ]) {
        assert.strictEqual(
          yield* reasonOf(unwrap(SenderKey.decrypt(receiver, bytes))),
          'InvalidMessage',
        )
        assert.strictEqual(
          yield* reasonOf(
            unwrap(SenderKey.processDistribution(receiver, bytes)),
          ),
          'InvalidMessage',
        )
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('refuses to skip more than 2000 iterations', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const receiver = yield* receiverOf(sender.distribution)
      const state = sender.record.states[0]!
      // The sender is far along; the receiver learned the chain at iteration 0.
      const farAhead = yield* SenderKey.encrypt(
        {
          states: [
            {
              ...state,
              senderChainKey: { ...state.senderChainKey, iteration: 3000 },
            },
          ],
        },
        text('too far'),
      )
      assert.strictEqual(
        yield* reasonOf(
          unwrap(SenderKey.decrypt(receiver, farAhead.ciphertext)),
        ),
        'InvalidMessage',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('keeps five states and forgets the oldest', () =>
    Effect.gen(function* () {
      const senders = []
      for (let index = 0; index < 6; index++) senders.push(yield* makeSender)

      let receiver = SenderKeyRecord.empty
      for (const sender of senders) {
        receiver = yield* unwrap(
          SenderKey.processDistribution(receiver, sender.distribution),
        )
      }
      assert.strictEqual(receiver.states.length, 5)
      assert.deepStrictEqual(
        receiver.states.map(state => state.senderKeyId),
        senders.slice(1).map(sender => sender.record.states[0]!.senderKeyId),
      )

      const oldest = yield* encryptMany(senders[0]!.record, 1)
      assert.strictEqual(
        yield* reasonOf(
          unwrap(SenderKey.decrypt(receiver, oldest.ciphertexts[0]!)),
        ),
        'NoSession',
      )
      const newest = yield* encryptMany(senders[5]!.record, 1)
      assert.strictEqual(
        (yield* decryptOne(receiver, newest.ciphertexts[0]!)).plaintext,
        'm0',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('ignores a distribution for a sender key it already has', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const receiver = yield* receiverOf(sender.distribution)
      const sent = yield* encryptMany(sender.record, 3)
      const progressed = yield* decryptOne(receiver, sent.ciphertexts[2]!)

      // The same distribution again, and a newer one for the same key.
      const newer = yield* SenderKey.createDistribution(sent.record)
      for (const bytes of [sender.distribution, newer.message]) {
        const again = yield* unwrap(
          SenderKey.processDistribution(progressed.record, bytes),
        )
        assert.deepStrictEqual(again, progressed.record)
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('tells several sender keys of one member apart', () =>
    Effect.gen(function* () {
      const first = yield* makeSender
      const second = yield* makeSender
      let receiver = yield* receiverOf(first.distribution)
      receiver = yield* unwrap(
        SenderKey.processDistribution(receiver, second.distribution),
      )

      const a = yield* encryptMany(first.record, 1)
      const b = yield* encryptMany(second.record, 1)
      receiver = (yield* decryptOne(receiver, b.ciphertexts[0]!)).record
      assert.strictEqual(
        (yield* decryptOne(receiver, a.ciphertexts[0]!)).plaintext,
        'm0',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('cannot encrypt without a sender key of its own', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const receiver = yield* receiverOf(sender.distribution)
      assert.strictEqual(
        yield* reasonOf(SenderKey.encrypt(SenderKeyRecord.empty, text('x'))),
        'NoSession',
      )
      // A record built from somebody else's distribution holds no signing key.
      assert.strictEqual(
        yield* reasonOf(SenderKey.encrypt(receiver, text('x'))),
        'NoSession',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('round-trips records through their stored bytes', () =>
    Effect.gen(function* () {
      const sender = yield* makeSender
      const receiver = yield* receiverOf(sender.distribution)
      const sent = yield* encryptMany(sender.record, 6)
      // Leaves remembered keys in the receiver's state.
      const progressed = yield* decryptOne(receiver, sent.ciphertexts[5]!)
      assert.isAbove(progressed.record.states[0]!.senderMessageKeys.length, 0)

      for (const record of [sent.record, progressed.record]) {
        const decoded = SenderKeyRecord.decode(SenderKeyRecord.encode(record))
        assert.isTrue(Result.isSuccess(decoded))
        assert.deepStrictEqual(Result.getOrThrow(decoded), record)
      }

      const restored = Result.getOrThrow(
        SenderKeyRecord.decode(SenderKeyRecord.encode(progressed.record)),
      )
      assert.strictEqual(
        (yield* decryptOne(restored, sent.ciphertexts[3]!)).plaintext,
        'm3',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it('refuses stored bytes that are not a record', () => {
    for (const bytes of [
      new Uint8Array(0),
      text('nope'),
      text('{"states":{}}'),
      text('{"states":[{"senderKeyId":"x"}]}'),
    ]) {
      const decoded = SenderKeyRecord.decode(bytes)
      assert.isTrue(Result.isFailure(decoded))
      assert.strictEqual(
        Result.isFailure(decoded) ? decoded.failure.reason : '',
        'Store',
      )
    }
    assert.isTrue(
      Result.isSuccess(SenderKeyRecord.decode(text('{"states":[]}'))),
    )
  })
})
