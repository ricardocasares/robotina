import { Effect, Result } from 'effect'
import { TestClock } from 'effect/testing'

import { assert, describe, it } from '@effect/vitest'

import { Curve, concat, hmacSha256 } from './Crypto'
import * as SignalSession from './SignalSession'
import { SessionRecord } from './SignalSession'
import type { PreKeyBundle, SignalError } from './SignalSession'
import type { KeyPair } from './Types'
import { PreKeyWhisperMessage, WhisperMessage } from './proto/Signal'
import { layerTestCrypto } from './testing/TestCrypto'

// ---------------------------------------------------------------------------
// Fixtures: two parties that talk through nothing but byte arrays

interface Party {
  readonly identity: KeyPair
  readonly registrationId: number
  readonly signedPreKey: {
    readonly keyId: number
    readonly keyPair: KeyPair
    readonly signature: Uint8Array
  }
  readonly preKey: { readonly keyId: number; readonly keyPair: KeyPair }
}

const makeParty = Effect.fnUntraced(function* (registrationId: number) {
  const identity = yield* Curve.generateKeyPair()
  const signed = yield* Curve.generateKeyPair()
  const preKey = yield* Curve.generateKeyPair()
  return {
    identity,
    registrationId,
    signedPreKey: {
      keyId: 10 + registrationId,
      keyPair: signed,
      signature: yield* Curve.sign(
        identity.privateKey,
        SignalSession.prefixKey(signed.publicKey),
      ),
    },
    preKey: { keyId: 20 + registrationId, keyPair: preKey },
  } satisfies Party
})

const bundleOf = (
  party: Party,
  options: { readonly preKey?: boolean } = {},
): PreKeyBundle => ({
  registrationId: party.registrationId,
  identityKey: party.identity.publicKey,
  signedPreKey: {
    keyId: party.signedPreKey.keyId,
    publicKey: party.signedPreKey.keyPair.publicKey,
    signature: party.signedPreKey.signature,
  },
  ...(options.preKey === false
    ? {}
    : {
        preKey: {
          keyId: party.preKey.keyId,
          publicKey: party.preKey.keyPair.publicKey,
        },
      }),
})

interface Sent {
  readonly type: 'pkmsg' | 'msg'
  readonly ciphertext: Uint8Array
}

const utf8 = new TextEncoder()
const text = (value: string): Uint8Array => utf8.encode(value)
const show = (value: Uint8Array): string => new TextDecoder().decode(value)

/** One side of a conversation: its keys and its session record. */
class Endpoint {
  record: SessionRecord = SessionRecord.empty
  /** One-time pre-keys that decryption consumed. */
  readonly consumedPreKeys: Array<number> = []

  constructor(readonly party: Party) {}

  connect(remote: PreKeyBundle) {
    return SignalSession.initOutgoing(
      this.record,
      remote,
      this.party.identity,
    ).pipe(
      Effect.map(record => {
        this.record = record
      }),
    )
  }

  /** Encrypts and updates the record. */
  send(message: string): Effect.Effect<Sent, SignalError> {
    return Effect.fromResult(
      SignalSession.encrypt(
        this.record,
        text(message),
        this.party.identity,
        this.party.registrationId,
      ),
    ).pipe(
      Effect.map(result => {
        this.record = result.record
        return { type: result.type, ciphertext: result.ciphertext }
      }),
    )
  }

  /** Decrypts, updating the record (and the consumed pre-keys) only on success. */
  receive(sent: Sent): Effect.Effect<string, SignalError> {
    return this.decrypt(sent.type, sent.ciphertext)
  }

  decrypt(
    type: 'pkmsg' | 'msg',
    ciphertext: Uint8Array,
  ): Effect.Effect<string, SignalError, never> {
    const self = this
    return Effect.gen(function* () {
      if (type === 'msg') {
        const result = yield* SignalSession.decryptWhisper(
          self.record,
          ciphertext,
          self.party.identity,
        )
        self.record = result.record
        return show(result.plaintext)
      }
      const message = yield* Effect.fromResult(
        SignalSession.decodePreKeyWhisper(ciphertext),
      )
      const result = yield* SignalSession.decryptPreKeyWhisper(
        self.record,
        message,
        self.party.identity,
        self.party.signedPreKey.keyPair,
        message.preKeyId === self.party.preKey.keyId
          ? self.party.preKey.keyPair
          : undefined,
      )
      self.record = result.record
      if (result.preKeyId !== undefined) {
        self.consumedPreKeys.push(result.preKeyId)
      }
      return show(result.plaintext)
    }).pipe(Effect.provide(layerTestCrypto))
  }

  get openSession() {
    return Object.values(this.record.sessions).find(
      session => session.indexInfo.closed === -1,
    )
  }
}

const makePair = Effect.gen(function* () {
  const alice = new Endpoint(yield* makeParty(1111))
  const bob = new Endpoint(yield* makeParty(2222))
  return { alice, bob }
})

/** An established conversation: Alice's pkmsg delivered, Bob's answer delivered. */
const makeConversation = Effect.gen(function* () {
  const { alice, bob } = yield* makePair
  yield* alice.connect(bundleOf(bob.party))
  yield* bob.receive(yield* alice.send('hello'))
  yield* alice.receive(yield* bob.send('hi'))
  return { alice, bob }
})

const reasonOf = <A, R>(effect: Effect.Effect<A, SignalError, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map(error => error.reason),
  )

const flipByte = (bytes: Uint8Array, index: number): Uint8Array => {
  const copy = Uint8Array.from(bytes)
  const at = index < 0 ? copy.length + index : index
  copy[at] = copy[at]! ^ 0x01
  return copy
}

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

/** A `pkmsg` whose embedded `WhisperMessage` has a corrupted MAC. */
const withBadInnerMac = (sent: Sent): Sent => {
  const outer = PreKeyWhisperMessage.decode(sent.ciphertext.subarray(1)).pipe(
    Result.getOrThrow,
  )
  return {
    type: 'pkmsg',
    ciphertext: concat(
      Uint8Array.of(0x33),
      PreKeyWhisperMessage.encode({
        ...outer,
        message: flipByte(outer.message!, -1),
      }),
    ),
  }
}

/** The `WhisperMessage` inside a `msg` or `pkmsg`. */
const whisperOf = (sent: Sent) => {
  const outer =
    sent.type === 'msg'
      ? sent.ciphertext
      : PreKeyWhisperMessage.decode(sent.ciphertext.subarray(1)).pipe(
          Result.getOrThrow,
        ).message!
  return WhisperMessage.decode(outer.subarray(1, -8)).pipe(Result.getOrThrow)
}

// ---------------------------------------------------------------------------

describe('deriveSecrets', () => {
  it('is HKDF-SHA256 split into 32-byte chunks', () => {
    const ikm = Uint8Array.from({ length: 40 }, (_, i) => i)
    const salt = Uint8Array.from({ length: 32 }, (_, i) => 255 - i)
    const info = 'WhisperRatchet'
    const infoBytes = text(info)

    // RFC 5869: T(i) = HMAC(PRK, T(i-1) || info || i), PRK = HMAC(salt, ikm)
    const prk = hmacSha256(salt, ikm)
    const t1 = hmacSha256(prk, concat(infoBytes, Uint8Array.of(1)))
    const t2 = hmacSha256(prk, concat(t1, infoBytes, Uint8Array.of(2)))
    const t3 = hmacSha256(prk, concat(t2, infoBytes, Uint8Array.of(3)))

    const [a, b, c] = SignalSession.deriveSecrets(ikm, salt, info, 3)
    assert.strictEqual(hex(a), hex(t1))
    assert.strictEqual(hex(b), hex(t2))
    assert.strictEqual(hex(c), hex(t3))
    assert.deepStrictEqual(SignalSession.deriveSecrets(ikm, salt, info, 1), [a])
    assert.deepStrictEqual(SignalSession.deriveSecrets(ikm, salt, info, 2), [
      a,
      b,
    ])
  })
})

describe('SignalSession', () => {
  it.effect(
    'a bundle starts a session: pkmsg until the other side answers',
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* makePair
        yield* alice.connect(bundleOf(bob.party))

        const first = yield* alice.send('hello bob')
        assert.strictEqual(first.type, 'pkmsg')
        assert.strictEqual(yield* bob.receive(first), 'hello bob')
        assert.deepStrictEqual(bob.consumedPreKeys, [bob.party.preKey.keyId])

        const second = yield* alice.send('still here')
        assert.strictEqual(second.type, 'pkmsg')
        assert.strictEqual(yield* bob.receive(second), 'still here')
        // The second pkmsg found the session the first one created.
        assert.deepStrictEqual(bob.consumedPreKeys, [bob.party.preKey.keyId])

        const reply = yield* bob.send('hello alice')
        assert.strictEqual(reply.type, 'msg')
        assert.strictEqual(yield* alice.receive(reply), 'hello alice')
        assert.isUndefined(alice.openSession?.pendingPreKey)

        const third = yield* alice.send('thanks')
        assert.strictEqual(third.type, 'msg')
        assert.strictEqual(yield* bob.receive(third), 'thanks')
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('writes the documented wire format', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      yield* alice.connect(bundleOf(bob.party))
      const first = yield* alice.send('format')

      assert.strictEqual(first.ciphertext[0], 0x33)
      const outer = PreKeyWhisperMessage.decode(
        first.ciphertext.subarray(1),
      ).pipe(Result.getOrThrow)
      assert.strictEqual(outer.registrationId, alice.party.registrationId)
      assert.strictEqual(outer.signedPreKeyId, bob.party.signedPreKey.keyId)
      assert.strictEqual(outer.preKeyId, bob.party.preKey.keyId)
      assert.strictEqual(
        hex(outer.identityKey!),
        hex(SignalSession.prefixKey(alice.party.identity.publicKey)),
      )
      assert.strictEqual(outer.baseKey!.length, 33)
      assert.strictEqual(outer.baseKey![0], 0x05)
      assert.strictEqual(
        hex(outer.baseKey!.subarray(1)),
        hex(alice.openSession!.indexInfo.baseKey),
      )

      // 0x33 || protobuf || 8-byte MAC
      const inner = outer.message!
      assert.strictEqual(inner[0], 0x33)
      const whisper = whisperOf(first)
      assert.strictEqual(whisper.ephemeralKey!.length, 33)
      assert.strictEqual(whisper.ephemeralKey![0], 0x05)
      assert.strictEqual(whisper.counter, 0)
      assert.strictEqual(whisper.previousCounter, 0)
      assert.isAbove(inner.length, 1 + 8 + whisper.ciphertext!.length)

      // Sessions record the remote's registration id and wire-form identity.
      assert.strictEqual(
        alice.openSession!.registrationId,
        bob.party.registrationId,
      )
      assert.strictEqual(
        hex(alice.openSession!.indexInfo.remoteIdentityKey),
        hex(SignalSession.prefixKey(bob.party.identity.publicKey)),
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('10 alternating messages ratchet on every turn', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      yield* alice.connect(bundleOf(bob.party))

      let previousKey = ''
      for (let index = 0; index < 10; index++) {
        const [from, to] = index % 2 === 0 ? [alice, bob] : [bob, alice]
        const sent = yield* from.send(`message ${index}`)
        assert.strictEqual(sent.type, index === 0 ? 'pkmsg' : 'msg')
        assert.strictEqual(yield* to.receive(sent), `message ${index}`)

        const key = hex(whisperOf(sent).ephemeralKey!)
        assert.notStrictEqual(key, previousKey)
        previousKey = key
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'counts messages per chain and reports the previous chain length',
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* makeConversation
        const burst = [
          yield* alice.send('a0'),
          yield* alice.send('a1'),
          yield* alice.send('a2'),
        ]
        assert.deepStrictEqual(
          burst.map(sent => whisperOf(sent).counter),
          [0, 1, 2],
        )
        for (const sent of burst) yield* bob.receive(sent)

        yield* alice.receive(yield* bob.send('b0'))
        const next = whisperOf(yield* alice.send('a3'))
        assert.strictEqual(next.counter, 0)
        // The last message of the previous sending chain had counter 2.
        assert.strictEqual(next.previousCounter, 2)
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('decrypts out of order within a chain', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      yield* alice.connect(bundleOf(bob.party))
      const sent = [
        yield* alice.send('m0'),
        yield* alice.send('m1'),
        yield* alice.send('m2'),
      ]
      // The third pkmsg arrives first and creates the session.
      assert.strictEqual(yield* bob.receive(sent[2]!), 'm2')
      assert.strictEqual(yield* bob.receive(sent[0]!), 'm0')
      assert.strictEqual(yield* bob.receive(sent[1]!), 'm1')
      assert.deepStrictEqual(bob.consumedPreKeys, [bob.party.preKey.keyId])

      yield* alice.receive(yield* bob.send('answer'))
      const replies = [
        yield* bob.send('r0'),
        yield* bob.send('r1'),
        yield* bob.send('r2'),
      ]
      for (const index of [1, 2, 0]) {
        assert.strictEqual(yield* alice.receive(replies[index]!), `r${index}`)
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'decrypts late messages of the previous chain after a ratchet step',
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* makeConversation
        const old = [
          yield* alice.send('a0'),
          yield* alice.send('a1'),
          yield* alice.send('a2'),
        ]
        // Bob only gets the first one and answers, which makes Alice step.
        yield* bob.receive(old[0]!)
        yield* alice.receive(yield* bob.send('b0'))
        const fresh = yield* alice.send('a3')
        assert.strictEqual(whisperOf(fresh).previousCounter, 2)

        // The new chain overtakes the old one; Bob keeps the keys it skipped.
        assert.strictEqual(yield* bob.receive(fresh), 'a3')
        assert.strictEqual(yield* bob.receive(old[2]!), 'a2')
        assert.strictEqual(yield* bob.receive(old[1]!), 'a1')
        assert.strictEqual(
          yield* reasonOf(bob.receive(old[1]!)),
          'DuplicateMessage',
        )
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('rejects a repeated message and leaves the record alone', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makeConversation
      const sent = yield* bob.send('once')
      assert.strictEqual(yield* alice.receive(sent), 'once')

      const before = alice.record
      assert.strictEqual(
        yield* reasonOf(alice.receive(sent)),
        'DuplicateMessage',
      )
      assert.deepStrictEqual(alice.record, before)
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'rejects a repeated pkmsg without a second pre-key consumption',
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* makePair
        yield* alice.connect(bundleOf(bob.party))
        const sent = yield* alice.send('first')
        yield* bob.receive(sent)
        assert.strictEqual(
          yield* reasonOf(bob.receive(sent)),
          'DuplicateMessage',
        )
        assert.deepStrictEqual(bob.consumedPreKeys, [bob.party.preKey.keyId])
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'rejects a tampered MAC or body, and the real message still works',
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* makeConversation
        const sent = yield* bob.send('authentic')
        const before = alice.record

        const badMac = { ...sent, ciphertext: flipByte(sent.ciphertext, -1) }
        assert.strictEqual(yield* reasonOf(alice.receive(badMac)), 'InvalidMac')
        // The last protobuf byte is part of the ciphertext field.
        const badBody = { ...sent, ciphertext: flipByte(sent.ciphertext, -9) }
        assert.strictEqual(
          yield* reasonOf(alice.receive(badBody)),
          'InvalidMac',
        )
        assert.deepStrictEqual(alice.record, before)

        assert.strictEqual(yield* alice.receive(sent), 'authentic')
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('does not create a session from a pkmsg with a bad MAC', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      yield* alice.connect(bundleOf(bob.party))
      const sent = yield* alice.send('guarded')
      const bad = withBadInnerMac(sent)

      assert.strictEqual(yield* reasonOf(bob.receive(bad)), 'InvalidMac')
      assert.deepStrictEqual(bob.record, SessionRecord.empty)
      assert.deepStrictEqual(bob.consumedPreKeys, [])

      assert.strictEqual(yield* bob.receive(sent), 'guarded')
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('rejects unsupported version bytes', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makeConversation
      const msg = yield* bob.send('versioned')
      assert.strictEqual(
        yield* reasonOf(
          alice.decrypt(
            'msg',
            Uint8Array.from(msg.ciphertext).fill(0x22, 0, 1),
          ),
        ),
        'Version',
      )

      const fresh = yield* makePair
      yield* fresh.alice.connect(bundleOf(fresh.bob.party))
      const pkmsg = yield* fresh.alice.send('versioned')
      assert.strictEqual(
        yield* reasonOf(
          fresh.bob.decrypt(
            'pkmsg',
            Uint8Array.from(pkmsg.ciphertext).fill(0x44, 0, 1),
          ),
        ),
        'Version',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('rejects malformed messages', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makeConversation
      for (const bytes of [
        new Uint8Array(0),
        Uint8Array.of(0x33),
        Uint8Array.of(0x33, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10),
      ]) {
        assert.strictEqual(
          yield* reasonOf(alice.decrypt('msg', bytes)),
          'InvalidMessage',
        )
        assert.strictEqual(
          yield* reasonOf(bob.decrypt('pkmsg', bytes)),
          'InvalidMessage',
        )
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('has nothing to work with before a session exists', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makeConversation
      const stranger = new Endpoint(yield* makeParty(3333))
      const sent = yield* alice.send('for bob')

      assert.strictEqual(
        yield* reasonOf(stranger.decrypt('msg', sent.ciphertext)),
        'NoSession',
      )
      const result = SignalSession.encrypt(
        SessionRecord.empty,
        text('x'),
        stranger.party.identity,
        stranger.party.registrationId,
      )
      assert.isTrue(Result.isFailure(result))
      assert.strictEqual(
        Result.isFailure(result) ? result.failure.reason : '',
        'NoSession',
      )
      assert.strictEqual(yield* bob.receive(sent), 'for bob')
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('works with a bundle that has no one-time pre-key', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      yield* alice.connect(bundleOf(bob.party, { preKey: false }))
      assert.isUndefined(alice.openSession!.pendingPreKey!.preKeyId)

      const sent = yield* alice.send('three agreements')
      const outer = PreKeyWhisperMessage.decode(
        sent.ciphertext.subarray(1),
      ).pipe(Result.getOrThrow)
      assert.isUndefined(outer.preKeyId)
      assert.strictEqual(yield* bob.receive(sent), 'three agreements')
      assert.deepStrictEqual(bob.consumedPreKeys, [])

      assert.strictEqual(
        yield* alice.receive(yield* bob.send('got it')),
        'got it',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('accepts bundle keys in their 0x05-prefixed form', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      const bundle = bundleOf(bob.party)
      yield* alice.connect({
        ...bundle,
        identityKey: SignalSession.prefixKey(bundle.identityKey),
        signedPreKey: {
          ...bundle.signedPreKey,
          publicKey: SignalSession.prefixKey(bundle.signedPreKey.publicKey),
        },
        preKey: {
          keyId: bundle.preKey!.keyId,
          publicKey: SignalSession.prefixKey(bundle.preKey!.publicKey),
        },
      })
      assert.strictEqual(
        yield* bob.receive(yield* alice.send('prefixed')),
        'prefixed',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('rejects bad bundles', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      const bundle = bundleOf(bob.party)

      const forged = {
        ...bundle,
        signedPreKey: {
          ...bundle.signedPreKey,
          signature: flipByte(bundle.signedPreKey.signature, 5),
        },
      }
      assert.strictEqual(
        yield* reasonOf(alice.connect(forged)),
        'InvalidSignature',
      )
      // Signed by somebody else's identity key.
      const other = yield* makeParty(4444)
      assert.strictEqual(
        yield* reasonOf(
          alice.connect({ ...bundle, identityKey: other.identity.publicKey }),
        ),
        'InvalidSignature',
      )
      assert.strictEqual(
        yield* reasonOf(
          alice.connect({ ...bundle, identityKey: new Uint8Array(31) }),
        ),
        'InvalidPreKey',
      )
      assert.deepStrictEqual(alice.record, SessionRecord.empty)
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'refuses a pkmsg that names a one-time pre-key we do not have',
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* makePair
        yield* alice.connect(bundleOf(bob.party))
        const sent = yield* alice.send('which key?')
        const message = yield* Effect.fromResult(
          SignalSession.decodePreKeyWhisper(sent.ciphertext),
        )
        assert.strictEqual(
          yield* reasonOf(
            SignalSession.decryptPreKeyWhisper(
              bob.record,
              message,
              bob.party.identity,
              bob.party.signedPreKey.keyPair,
            ),
          ),
          'InvalidPreKey',
        )
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'a new bundle closes the open session; its late messages still decrypt',
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* makeConversation
        const late = yield* alice.send('sent on the old session')

        yield* TestClock.adjust(1000)
        yield* alice.connect(bundleOf(bob.party, { preKey: false }))
        const sessions = Object.values(alice.record.sessions)
        assert.strictEqual(sessions.length, 2)
        assert.strictEqual(
          sessions.filter(session => session.indexInfo.closed === -1).length,
          1,
        )
        assert.strictEqual(
          sessions.find(session => session.indexInfo.closed !== -1)!.indexInfo
            .closed,
          1000,
        )

        // Bob sees the new session first; the old session's message follows.
        const opener = yield* alice.send('on the new session')
        assert.strictEqual(opener.type, 'pkmsg')
        assert.strictEqual(yield* bob.receive(opener), 'on the new session')
        assert.strictEqual(yield* bob.receive(late), 'sent on the old session')

        // And the other way round: Bob answers on the new session, then a
        // message he sent on the old one arrives at Alice.
        const answer = yield* bob.send('on the new session too')
        assert.strictEqual(
          yield* alice.receive(answer),
          'on the new session too',
        )
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('falls back to a closed session for messages sent on it', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makeConversation
      const old = yield* bob.send('bob on the old session')

      yield* alice.connect(bundleOf(bob.party))
      assert.strictEqual(yield* alice.receive(old), 'bob on the old session')
      // Receiving on the closed session did not reopen it.
      assert.strictEqual(
        Object.values(alice.record.sessions).filter(
          session => session.indexInfo.closed === -1,
        ).length,
        1,
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('records when a session was created, last used and closed', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      yield* TestClock.adjust(100)
      yield* alice.connect(bundleOf(bob.party))
      const session = alice.openSession!
      assert.strictEqual(session.indexInfo.created, 100)
      assert.strictEqual(session.indexInfo.used, 100)

      yield* TestClock.adjust(50)
      yield* bob.receive(yield* alice.send('later'))
      yield* alice.receive(yield* bob.send('answer'))
      assert.strictEqual(alice.openSession!.indexInfo.created, 100)
      assert.strictEqual(alice.openSession!.indexInfo.used, 150)
      assert.strictEqual(bob.openSession!.indexInfo.created, 150)
      assert.strictEqual(bob.openSession!.indexInfo.baseKeyType, 'theirs')
      assert.strictEqual(alice.openSession!.indexInfo.baseKeyType, 'ours')
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('keeps at most 40 closed sessions besides the open one', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      const baseKeys: Array<string> = []
      for (let index = 0; index < 45; index++) {
        yield* TestClock.adjust(10)
        yield* alice.connect(bundleOf(bob.party))
        baseKeys.push(hex(alice.openSession!.indexInfo.baseKey))
      }

      const sessions = Object.values(alice.record.sessions)
      assert.strictEqual(sessions.length, 41)
      assert.strictEqual(
        sessions.filter(session => session.indexInfo.closed === -1).length,
        1,
      )
      const kept = sessions.map(session => hex(session.indexInfo.baseKey))
      // The oldest closed sessions are the ones that went.
      assert.deepStrictEqual(kept, baseKeys.slice(4))
      assert.strictEqual(
        hex(alice.openSession!.indexInfo.baseKey),
        baseKeys[44],
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('accepts messages up to 2000 ahead and rejects further ones', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      yield* alice.connect(bundleOf(bob.party))
      const sent: Array<Sent> = []
      for (let index = 0; index <= 2000; index++) {
        sent.push(yield* alice.send(`m${index}`))
      }

      assert.strictEqual(whisperOf(sent[2000]!).counter, 2000)
      assert.strictEqual(
        yield* reasonOf(bob.receive(sent[2000]!)),
        'InvalidMessage',
      )
      assert.deepStrictEqual(bob.record, SessionRecord.empty)

      assert.strictEqual(yield* bob.receive(sent[1999]!), 'm1999')
      // Everything skipped on the way is still there, and now 2000 is next.
      assert.strictEqual(yield* bob.receive(sent[2000]!), 'm2000')
      assert.strictEqual(yield* bob.receive(sent[0]!), 'm0')
      assert.strictEqual(yield* bob.receive(sent[1000]!), 'm1000')
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('round-trips a record through its stored bytes', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makeConversation
      // Leave skipped keys, a closed chain, a closed session and a pending pkmsg behind.
      const sent = [yield* alice.send('a0'), yield* alice.send('a1')]
      yield* bob.receive(sent[1]!)
      yield* alice.connect(bundleOf(bob.party))
      yield* alice.send('pending')

      for (const endpoint of [alice, bob]) {
        const bytes = SessionRecord.encode(endpoint.record)
        const decoded = SessionRecord.decode(bytes)
        assert.isTrue(Result.isSuccess(decoded))
        assert.deepStrictEqual(
          Result.isSuccess(decoded) ? decoded.success : undefined,
          endpoint.record,
        )
      }

      // The restored records keep working.
      alice.record = Result.getOrThrow(
        SessionRecord.decode(SessionRecord.encode(alice.record)),
      )
      bob.record = Result.getOrThrow(
        SessionRecord.decode(SessionRecord.encode(bob.record)),
      )
      assert.strictEqual(yield* bob.receive(sent[0]!), 'a0')
      assert.strictEqual(
        yield* bob.receive(yield* alice.send('restored')),
        'restored',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it('refuses stored bytes that are not a record', () => {
    for (const bytes of [
      new Uint8Array(0),
      text('not json'),
      text('{"sessions":[]}'),
      text('{"sessions":{"a":{}}}'),
    ]) {
      const decoded = SessionRecord.decode(bytes)
      assert.isTrue(Result.isFailure(decoded))
      assert.strictEqual(
        Result.isFailure(decoded) ? decoded.failure.reason : '',
        'Store',
      )
    }
    assert.isTrue(
      Result.isSuccess(SessionRecord.decode(text('{"sessions":{}}'))),
    )
  })

  it.effect('knows whether a record has an open session', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* makePair
      assert.isFalse(SignalSession.hasOpenSession(alice.record))

      yield* alice.connect(bundleOf(bob.party))
      assert.isTrue(SignalSession.hasOpenSession(alice.record))
      // The responder has one as soon as it has decrypted a pkmsg.
      assert.isFalse(SignalSession.hasOpenSession(bob.record))
      yield* bob.receive(yield* alice.send('open'))
      assert.isTrue(SignalSession.hasOpenSession(bob.record))
    }).pipe(Effect.provide(layerTestCrypto)),
  )
})
