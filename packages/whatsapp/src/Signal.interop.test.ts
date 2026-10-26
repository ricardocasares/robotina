import { Context, Effect, Layer } from 'effect'
import libsignal from 'libsignal'
import type {
  SessionRecord as LibsignalSession,
  SignalStorage,
} from 'libsignal'

import { afterAll, assert, beforeAll, describe, it, vi } from '@effect/vitest'

import { AuthCreds } from './AuthCreds'
import { AuthStore } from './AuthStore'
import { Curve } from './Crypto'
import { SignalRepository } from './SignalRepository'
import type { PreKeyBundle } from './SignalSession'
import { layerTestCrypto } from './testing/TestCrypto'

/**
 * Differential tests against `libsignal`, the library Baileys uses to talk to
 * WhatsApp: our repository must start sessions that libsignal accepts and
 * accept the sessions libsignal starts, across several ratchet steps in both
 * directions. libsignal keys are Node `Buffer`s with 33-byte public keys.
 */

// libsignal only accepts Node Buffers; the package itself never uses them, and
// it carries no Node typings, so this reads Node's `Buffer` off `globalThis`
// through the slice of its API the test needs.
interface NodeBufferConstructor {
  from(
    data: Uint8Array | ReadonlyArray<number> | string,
    encoding?: string,
  ): Uint8Array
  of(...items: Array<number>): Uint8Array
  concat(list: ReadonlyArray<Uint8Array>): Uint8Array
}
const NodeBuffer = (
  globalThis as unknown as { readonly Buffer: NodeBufferConstructor }
).Buffer

interface LibsignalKeyPair {
  readonly privKey: Uint8Array
  readonly pubKey: Uint8Array
}

/** libsignal's `keyhelper`, which its `.d.ts` does not declare. */
interface KeyHelper {
  generateIdentityKeyPair(): LibsignalKeyPair
  generateRegistrationId(): number
  generateSignedPreKey(
    identity: LibsignalKeyPair,
    keyId: number,
  ): { keyId: number; keyPair: LibsignalKeyPair; signature: Uint8Array }
  generatePreKey(keyId: number): { keyId: number; keyPair: LibsignalKeyPair }
}

// libsignal's typings omit `keyhelper`, so the assertion cannot be avoided.
const keyhelper = Reflect.get(libsignal, 'keyhelper') as KeyHelper

/** libsignal's `SignalStorage` over maps. */
class MemoryStorage implements SignalStorage {
  readonly sessions = new Map<string, LibsignalSession>()
  readonly preKeys = new Map<number, LibsignalKeyPair>()

  constructor(
    readonly identity: LibsignalKeyPair,
    readonly registrationId: number,
    readonly signedPreKey: LibsignalKeyPair,
  ) {}

  async loadSession(id: string) {
    return this.sessions.get(id)
  }
  async storeSession(id: string, session: LibsignalSession) {
    this.sessions.set(id, session)
  }
  isTrustedIdentity() {
    return true
  }
  async loadPreKey(id: number | string) {
    return this.preKeys.get(Number(id))
  }
  removePreKey(id: number) {
    this.preKeys.delete(id)
  }
  loadSignedPreKey() {
    return this.signedPreKey
  }
  getOurRegistrationId() {
    return this.registrationId
  }
  getOurIdentity() {
    return this.identity
  }
}

/** `SessionBuilder` as the runtime treats it: the one-time pre-key is optional. */
interface BuilderWithoutPreKey {
  initOutgoing(bundle: {
    registrationId: number
    identityKey: Uint8Array
    signedPreKey: {
      keyId: number
      publicKey: Uint8Array
      signature: Uint8Array
    }
  }): Promise<void>
}

const SIGNED_PRE_KEY_ID = 3
const PRE_KEY_ID = 7

/** A libsignal device: storage plus the bundle it publishes. */
const makeLibsignalDevice = () => {
  const identity = keyhelper.generateIdentityKeyPair()
  const signed = keyhelper.generateSignedPreKey(identity, SIGNED_PRE_KEY_ID)
  const preKey = keyhelper.generatePreKey(PRE_KEY_ID)
  const storage = new MemoryStorage(
    identity,
    keyhelper.generateRegistrationId(),
    signed.keyPair,
  )
  storage.preKeys.set(preKey.keyId, preKey.keyPair)
  const bundle = {
    registrationId: storage.registrationId,
    identityKey: Uint8Array.from(identity.pubKey),
    signedPreKey: {
      keyId: signed.keyId,
      publicKey: Uint8Array.from(signed.keyPair.pubKey),
      signature: Uint8Array.from(signed.signature),
    },
    preKey: {
      keyId: preKey.keyId,
      publicKey: Uint8Array.from(preKey.keyPair.pubKey),
    },
  } satisfies PreKeyBundle
  return { storage, bundle }
}

/** One of our devices: a repository over an in-memory store with fresh credentials. */
const makeOurDevice = Effect.gen(function* () {
  const context = yield* Layer.build(
    Layer.provideMerge(SignalRepository.layer, AuthStore.layerMemory),
  )
  const store = Context.get(context, AuthStore)
  const repo = Context.get(context, SignalRepository)
  const creds = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
  yield* store.saveCreds(creds)
  return { store, repo, creds }
})

const utf8 = new TextEncoder()
const text = (value: string): Uint8Array => utf8.encode(value)
const show = (value: Uint8Array): string => new TextDecoder().decode(value)

/** libsignal returns ciphertexts as binary strings. */
const fromBinary = (body: string): Uint8Array =>
  Uint8Array.from(NodeBuffer.from(body, 'binary'))

const withPrefix = (publicKey: Uint8Array): Uint8Array =>
  NodeBuffer.concat([NodeBuffer.of(5), publicKey])

const libsignalEncrypt = (cipher: libsignal.SessionCipher, message: string) =>
  Effect.promise(() => cipher.encrypt(NodeBuffer.from(message))).pipe(
    Effect.map(({ type, body }) => ({ type, ciphertext: fromBinary(body) })),
  )

const libsignalDecrypt = (
  cipher: libsignal.SessionCipher,
  type: 'pkmsg' | 'msg',
  ciphertext: Uint8Array,
) =>
  Effect.promise(() =>
    type === 'pkmsg'
      ? cipher.decryptPreKeyWhisperMessage(NodeBuffer.from(ciphertext))
      : cipher.decryptWhisperMessage(NodeBuffer.from(ciphertext)),
  ).pipe(Effect.map(plaintext => show(plaintext)))

const ALICE_JID = '15551230001@s.whatsapp.net'
const BOB_JID = '15551230002:3@s.whatsapp.net'

// libsignal logs every session it opens or closes.
beforeAll(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterAll(() => {
  vi.restoreAllMocks()
})

describe('Signal vs libsignal', () => {
  it.effect('libsignal is Bob: our pkmsg opens his session, he answers', () =>
    Effect.gen(function* () {
      const alice = yield* makeOurDevice
      const bob = makeLibsignalDevice()
      const bobCipher = new libsignal.SessionCipher(
        bob.storage,
        new libsignal.ProtocolAddress('15551230001', 0),
      )

      yield* alice.repo.injectE2ESession(BOB_JID, bob.bundle)
      assert.isTrue(yield* alice.repo.hasSession(BOB_JID))

      const first = yield* alice.repo.encryptMessage(BOB_JID, text('hello bob'))
      assert.strictEqual(first.type, 'pkmsg')
      assert.strictEqual(
        yield* libsignalDecrypt(bobCipher, 'pkmsg', first.ciphertext),
        'hello bob',
      )

      const reply = yield* libsignalEncrypt(bobCipher, 'hello alice')
      assert.strictEqual(reply.type, 1)
      const received = yield* alice.repo.decryptMessage(
        BOB_JID,
        'msg',
        reply.ciphertext,
      )
      assert.strictEqual(show(received), 'hello alice')

      // Now that he answered, we send plain messages.
      const second = yield* alice.repo.encryptMessage(BOB_JID, text('again'))
      assert.strictEqual(second.type, 'msg')
      assert.strictEqual(
        yield* libsignalDecrypt(bobCipher, 'msg', second.ciphertext),
        'again',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('libsignal is Bob: ratchets in both directions', () =>
    Effect.gen(function* () {
      const alice = yield* makeOurDevice
      const bob = makeLibsignalDevice()
      const bobCipher = new libsignal.SessionCipher(
        bob.storage,
        new libsignal.ProtocolAddress('15551230001', 0),
      )
      yield* alice.repo.injectE2ESession(BOB_JID, bob.bundle)

      for (let round = 0; round < 6; round++) {
        // A burst from us (a pkmsg only in the first round), then a burst back.
        for (const index of [0, 1, 2]) {
          const message = `alice ${round}.${index}`
          const sent = yield* alice.repo.encryptMessage(BOB_JID, text(message))
          assert.strictEqual(sent.type, round === 0 ? 'pkmsg' : 'msg')
          assert.strictEqual(
            yield* libsignalDecrypt(bobCipher, sent.type, sent.ciphertext),
            message,
          )
        }
        for (const index of [0, 1]) {
          const message = `bob ${round}.${index}`
          const sent = yield* libsignalEncrypt(bobCipher, message)
          assert.strictEqual(sent.type, 1)
          const received = yield* alice.repo.decryptMessage(
            BOB_JID,
            'msg',
            sent.ciphertext,
          )
          assert.strictEqual(show(received), message)
        }
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'libsignal is Bob: delivery out of order across a ratchet step',
    () =>
      Effect.gen(function* () {
        const alice = yield* makeOurDevice
        const bob = makeLibsignalDevice()
        const bobCipher = new libsignal.SessionCipher(
          bob.storage,
          new libsignal.ProtocolAddress('15551230001', 0),
        )
        yield* alice.repo.injectE2ESession(BOB_JID, bob.bundle)
        const first = yield* alice.repo.encryptMessage(BOB_JID, text('a0'))
        yield* libsignalDecrypt(bobCipher, 'pkmsg', first.ciphertext)

        // He sends three, we receive the last first and then the others.
        const sent = [
          yield* libsignalEncrypt(bobCipher, 'b0'),
          yield* libsignalEncrypt(bobCipher, 'b1'),
          yield* libsignalEncrypt(bobCipher, 'b2'),
        ]
        for (const index of [2, 0, 1]) {
          const received = yield* alice.repo.decryptMessage(
            BOB_JID,
            'msg',
            sent[index]!.ciphertext,
          )
          assert.strictEqual(show(received), `b${index}`)
        }
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('libsignal is Alice: her pkmsg opens our session, we answer', () =>
    Effect.gen(function* () {
      const bob = yield* makeOurDevice
      const alice = makeLibsignalDevice()
      const preKey = yield* Curve.generateKeyPair()
      yield* bob.store.setKeys({ 'pre-key': { [String(PRE_KEY_ID)]: preKey } })

      const bobAddress = new libsignal.ProtocolAddress('15551230002', 3)
      yield* Effect.promise(() =>
        new libsignal.SessionBuilder(alice.storage, bobAddress).initOutgoing({
          registrationId: bob.creds.registrationId,
          identityKey: withPrefix(bob.creds.signedIdentityKey.publicKey),
          signedPreKey: {
            keyId: bob.creds.signedPreKey.keyId,
            publicKey: withPrefix(bob.creds.signedPreKey.keyPair.publicKey),
            signature: bob.creds.signedPreKey.signature,
          },
          preKey: {
            keyId: PRE_KEY_ID,
            publicKey: withPrefix(preKey.publicKey),
          },
        }),
      )
      const aliceCipher = new libsignal.SessionCipher(alice.storage, bobAddress)

      const first = yield* libsignalEncrypt(aliceCipher, 'hello bob')
      assert.strictEqual(first.type, 3)
      const received = yield* bob.repo.decryptMessage(
        ALICE_JID,
        'pkmsg',
        first.ciphertext,
      )
      assert.strictEqual(show(received), 'hello bob')
      // The one-time pre-key was consumed.
      assert.deepStrictEqual(
        yield* bob.store.getKeys('pre-key', [String(PRE_KEY_ID)]),
        {},
      )

      const reply = yield* bob.repo.encryptMessage(ALICE_JID, text('hi alice'))
      assert.strictEqual(reply.type, 'msg')
      assert.strictEqual(
        yield* libsignalDecrypt(aliceCipher, 'msg', reply.ciphertext),
        'hi alice',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('libsignal is Alice: ratchets in both directions', () =>
    Effect.gen(function* () {
      const bob = yield* makeOurDevice
      const alice = makeLibsignalDevice()
      const preKey = yield* Curve.generateKeyPair()
      yield* bob.store.setKeys({ 'pre-key': { [String(PRE_KEY_ID)]: preKey } })
      const bobAddress = new libsignal.ProtocolAddress('15551230002', 3)
      yield* Effect.promise(() =>
        new libsignal.SessionBuilder(alice.storage, bobAddress).initOutgoing({
          registrationId: bob.creds.registrationId,
          identityKey: withPrefix(bob.creds.signedIdentityKey.publicKey),
          signedPreKey: {
            keyId: bob.creds.signedPreKey.keyId,
            publicKey: withPrefix(bob.creds.signedPreKey.keyPair.publicKey),
            signature: bob.creds.signedPreKey.signature,
          },
          preKey: {
            keyId: PRE_KEY_ID,
            publicKey: withPrefix(preKey.publicKey),
          },
        }),
      )
      const aliceCipher = new libsignal.SessionCipher(alice.storage, bobAddress)

      for (let round = 0; round < 6; round++) {
        for (const index of [0, 1]) {
          const message = `alice ${round}.${index}`
          const sent = yield* libsignalEncrypt(aliceCipher, message)
          // She keeps sending pkmsgs until she hears back.
          assert.strictEqual(sent.type, round === 0 ? 3 : 1)
          const received = yield* bob.repo.decryptMessage(
            ALICE_JID,
            sent.type === 3 ? 'pkmsg' : 'msg',
            sent.ciphertext,
          )
          assert.strictEqual(show(received), message)
        }
        for (const index of [0, 1, 2]) {
          const message = `bob ${round}.${index}`
          const sent = yield* bob.repo.encryptMessage(ALICE_JID, text(message))
          assert.strictEqual(sent.type, 'msg')
          assert.strictEqual(
            yield* libsignalDecrypt(aliceCipher, 'msg', sent.ciphertext),
            message,
          )
        }
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('libsignal is Alice: a bundle without a one-time pre-key', () =>
    Effect.gen(function* () {
      const bob = yield* makeOurDevice
      const alice = makeLibsignalDevice()
      const bobAddress = new libsignal.ProtocolAddress('15551230002', 3)
      // libsignal's typings insist on a pre-key; its runtime accepts none.
      const builder = new libsignal.SessionBuilder(alice.storage, bobAddress)
      const withoutPreKey = builder as unknown as BuilderWithoutPreKey
      yield* Effect.promise(() =>
        withoutPreKey.initOutgoing({
          registrationId: bob.creds.registrationId,
          identityKey: withPrefix(bob.creds.signedIdentityKey.publicKey),
          signedPreKey: {
            keyId: bob.creds.signedPreKey.keyId,
            publicKey: withPrefix(bob.creds.signedPreKey.keyPair.publicKey),
            signature: bob.creds.signedPreKey.signature,
          },
        }),
      )
      const aliceCipher = new libsignal.SessionCipher(alice.storage, bobAddress)
      const first = yield* libsignalEncrypt(aliceCipher, 'no pre-key')
      const received = yield* bob.repo.decryptMessage(
        ALICE_JID,
        'pkmsg',
        first.ciphertext,
      )
      assert.strictEqual(show(received), 'no pre-key')
    }).pipe(Effect.provide(layerTestCrypto)),
  )
})
