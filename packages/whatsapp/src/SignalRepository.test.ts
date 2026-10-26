import { Context, Effect, Layer, Logger, Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import { AuthCreds } from './AuthCreds'
import { AuthStore } from './AuthStore'
import { Curve, concat } from './Crypto'
import { SenderKeyRecord } from './SenderKey'
import {
  SignalRepository,
  senderKeyName,
  signalAddress,
} from './SignalRepository'
import type { SignalError } from './SignalRepository'
import { SessionRecord, prefixKey } from './SignalSession'
import type { PreKeyBundle } from './SignalSession'
import {
  PreKeyWhisperMessage,
  SenderKeyDistributionMessage,
  WhisperMessage,
} from './proto/Signal'
import { layerTestCrypto } from './testing/TestCrypto'

// ---------------------------------------------------------------------------
// Fixtures: devices with their own store, credentials and repository

const utf8 = new TextEncoder()
const text = (value: string): Uint8Array => utf8.encode(value)
const show = (value: Uint8Array): string => new TextDecoder().decode(value)
const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

/** A device with fresh credentials, an empty store and its own repository. */
const makeDevice = Effect.fnUntraced(function* (user: string, device = 0) {
  const context = yield* Layer.build(
    Layer.provideMerge(SignalRepository.layer, AuthStore.layerMemory),
  )
  const store = Context.get(context, AuthStore)
  const repo = Context.get(context, SignalRepository)
  const creds = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
  yield* store.saveCreds(creds)
  const jid =
    device === 0 ? `${user}@s.whatsapp.net` : `${user}:${device}@s.whatsapp.net`
  return { user, jid, store, repo, creds }
})
type Device = Effect.Success<ReturnType<typeof makeDevice>>

/** What the server would hand out for `device`, with a one-time pre-key kept in its store. */
const publishBundle = Effect.fnUntraced(function* (
  device: Device,
  preKeyId: number | undefined = 5,
) {
  const { creds } = device
  const preKey = yield* Curve.generateKeyPair()
  if (preKeyId !== undefined) {
    yield* device.store.setKeys({ 'pre-key': { [String(preKeyId)]: preKey } })
  }
  return {
    registrationId: creds.registrationId,
    identityKey: creds.signedIdentityKey.publicKey,
    signedPreKey: {
      keyId: creds.signedPreKey.keyId,
      publicKey: creds.signedPreKey.keyPair.publicKey,
      signature: creds.signedPreKey.signature,
    },
    ...(preKeyId === undefined
      ? {}
      : { preKey: { keyId: preKeyId, publicKey: preKey.publicKey } }),
  } satisfies PreKeyBundle
})

/** Alice has Bob's bundle and has sent him a pkmsg; Bob has answered. */
const converse = Effect.gen(function* () {
  const alice = yield* makeDevice('15551230001')
  const bob = yield* makeDevice('15551230002')
  yield* alice.repo.injectE2ESession(bob.jid, yield* publishBundle(bob))
  const first = yield* alice.repo.encryptMessage(bob.jid, text('hello'))
  yield* bob.repo.decryptMessage(alice.jid, first.type, first.ciphertext)
  const reply = yield* bob.repo.encryptMessage(alice.jid, text('hi'))
  yield* alice.repo.decryptMessage(bob.jid, reply.type, reply.ciphertext)
  return { alice, bob }
})

const reasonOf = <A, R>(effect: Effect.Effect<A, SignalError, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map(error => error.reason),
  )

const storedSessions = (device: Device, key: string) =>
  device.store.getKeys('session', [key]).pipe(
    Effect.map(found => {
      const bytes = found[key]
      return bytes === undefined
        ? undefined
        : Result.getOrThrow(SessionRecord.decode(bytes))
    }),
  )

/** The message counter inside a `pkmsg` or `msg`. */
const counterOf = (sent: {
  readonly type: 'pkmsg' | 'msg'
  readonly ciphertext: Uint8Array
}): number => {
  const whisper =
    sent.type === 'msg'
      ? sent.ciphertext
      : Result.getOrThrow(
          PreKeyWhisperMessage.decode(sent.ciphertext.subarray(1)),
        ).message!
  return Result.getOrThrow(WhisperMessage.decode(whisper.subarray(1, -8)))
    .counter!
}

const distributionIteration = (distribution: Uint8Array): number =>
  Result.getOrThrow(
    SenderKeyDistributionMessage.decode(distribution.subarray(1)),
  ).iteration!

/** Captures log output so a test can look for what was logged. */
const captureLogs = () => {
  const entries: Array<{ readonly level: string; readonly message: string }> =
    []
  const logger = Logger.make<unknown, void>(({ logLevel, message }) => {
    entries.push({
      level: logLevel,
      message: Array.isArray(message)
        ? message.map(String).join(' ')
        : String(message),
    })
  })
  return { entries, layer: Logger.layer([logger]) }
}

// ---------------------------------------------------------------------------

describe('signalAddress', () => {
  const key = (jid: string) => {
    const address = signalAddress(jid)
    return Result.isSuccess(address)
      ? [address.success.name, address.success.device, address.success.key]
      : address.failure.reason
  }

  it('maps JIDs to Baileys-compatible Signal addresses', () => {
    assert.deepStrictEqual(key('15551234567@s.whatsapp.net'), [
      '15551234567',
      0,
      '15551234567.0',
    ])
    assert.deepStrictEqual(key('15551234567:5@s.whatsapp.net'), [
      '15551234567',
      5,
      '15551234567.5',
    ])
    assert.deepStrictEqual(key('15551234567:2@c.us'), [
      '15551234567',
      2,
      '15551234567.2',
    ])
    // LIDs, hosted accounts and hosted LIDs carry their domain type.
    assert.deepStrictEqual(key('99887766@lid'), [
      '99887766_1',
      0,
      '99887766_1.0',
    ])
    assert.deepStrictEqual(key('99887766:3@lid'), [
      '99887766_1',
      3,
      '99887766_1.3',
    ])
    assert.deepStrictEqual(key('15551234567:99@hosted'), [
      '15551234567_128',
      99,
      '15551234567_128.99',
    ])
    assert.deepStrictEqual(key('99887766:99@hosted.lid'), [
      '99887766_129',
      99,
      '99887766_129.99',
    ])
  })

  it('rejects what is not a usable device JID', () => {
    for (const jid of [
      'nope',
      '',
      '@s.whatsapp.net',
      '15551234567:99@s.whatsapp.net',
      '15551234567@unknown.server',
    ]) {
      assert.strictEqual(key(jid), 'InvalidMessage')
    }
  })

  it('names sender keys group::user::device', () => {
    assert.deepStrictEqual(
      senderKeyName('120363@g.us', '15551234567:5@s.whatsapp.net'),
      Result.succeed('120363@g.us::15551234567::5'),
    )
    assert.deepStrictEqual(
      senderKeyName('120363@g.us', '99887766@lid'),
      Result.succeed('120363@g.us::99887766_1::0'),
    )
    assert.isTrue(Result.isFailure(senderKeyName('120363@g.us', 'nope')))
  })
})

describe('SignalRepository: 1:1', () => {
  it.effect('starts a session from a bundle and converses both ways', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001')
      const bob = yield* makeDevice('15551230002', 3)
      assert.isFalse(yield* alice.repo.hasSession(bob.jid))

      yield* alice.repo.injectE2ESession(bob.jid, yield* publishBundle(bob))
      assert.isTrue(yield* alice.repo.hasSession(bob.jid))
      // Stored under `${user}.${device}`, as JSON bytes.
      assert.strictEqual(
        Object.keys((yield* storedSessions(alice, '15551230002.3'))!.sessions)
          .length,
        1,
      )

      const first = yield* alice.repo.encryptMessage(bob.jid, text('hello bob'))
      assert.strictEqual(first.type, 'pkmsg')
      assert.isFalse(yield* bob.repo.hasSession(alice.jid))
      const received = yield* bob.repo.decryptMessage(
        alice.jid,
        first.type,
        first.ciphertext,
      )
      assert.strictEqual(show(received), 'hello bob')
      assert.isTrue(yield* bob.repo.hasSession(alice.jid))

      // The one-time pre-key is gone; the sender's identity is trusted.
      assert.deepStrictEqual(yield* bob.store.getKeys('pre-key', ['5']), {})
      assert.deepStrictEqual(
        yield* bob.store.getKeys('identity-key', ['15551230001.0']),
        {
          '15551230001.0': prefixKey(alice.creds.signedIdentityKey.publicKey),
        },
      )

      const reply = yield* bob.repo.encryptMessage(alice.jid, text('hi alice'))
      assert.strictEqual(reply.type, 'msg')
      assert.strictEqual(
        show(
          yield* alice.repo.decryptMessage(
            bob.jid,
            reply.type,
            reply.ciphertext,
          ),
        ),
        'hi alice',
      )

      for (let round = 0; round < 3; round++) {
        const out = yield* alice.repo.encryptMessage(bob.jid, text(`a${round}`))
        assert.strictEqual(out.type, 'msg')
        assert.strictEqual(
          show(
            yield* bob.repo.decryptMessage(alice.jid, out.type, out.ciphertext),
          ),
          `a${round}`,
        )
        const back = yield* bob.repo.encryptMessage(
          alice.jid,
          text(`b${round}`),
        )
        assert.strictEqual(
          show(
            yield* alice.repo.decryptMessage(
              bob.jid,
              back.type,
              back.ciphertext,
            ),
          ),
          `b${round}`,
        )
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('keeps sending pkmsgs until the other side answers', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001')
      const bob = yield* makeDevice('15551230002')
      yield* alice.repo.injectE2ESession(bob.jid, yield* publishBundle(bob))
      const sent = [
        yield* alice.repo.encryptMessage(bob.jid, text('one')),
        yield* alice.repo.encryptMessage(bob.jid, text('two')),
      ]
      assert.deepStrictEqual(
        sent.map(message => message.type),
        ['pkmsg', 'pkmsg'],
      )
      for (const message of sent) {
        yield* bob.repo.decryptMessage(
          alice.jid,
          message.type,
          message.ciphertext,
        )
      }
      // The second pkmsg reused the session; there is one session record entry.
      assert.strictEqual(
        Object.keys((yield* storedSessions(bob, '15551230001.0'))!.sessions)
          .length,
        1,
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('works with a bundle that has no one-time pre-key', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001')
      const bob = yield* makeDevice('15551230002')
      yield* alice.repo.injectE2ESession(
        bob.jid,
        yield* publishBundle(bob, undefined),
      )
      const sent = yield* alice.repo.encryptMessage(bob.jid, text('no pre-key'))
      assert.strictEqual(
        show(
          yield* bob.repo.decryptMessage(alice.jid, sent.type, sent.ciphertext),
        ),
        'no pre-key',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('refuses a pkmsg for a one-time pre-key it no longer has', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001')
      const bob = yield* makeDevice('15551230002')
      yield* alice.repo.injectE2ESession(bob.jid, yield* publishBundle(bob))
      yield* bob.store.setKeys({ 'pre-key': { '5': null } })
      const sent = yield* alice.repo.encryptMessage(bob.jid, text('too late'))

      assert.strictEqual(
        yield* reasonOf(
          bob.repo.decryptMessage(alice.jid, sent.type, sent.ciphertext),
        ),
        'InvalidPreKey',
      )
      assert.isFalse(yield* bob.repo.hasSession(alice.jid))
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('fails cleanly without a session, a JID or credentials', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001')
      const bob = yield* makeDevice('15551230002')
      // A ciphertext from some other conversation.
      const elsewhere = yield* converse
      const sent = yield* elsewhere.alice.repo.encryptMessage(
        elsewhere.bob.jid,
        text('x'),
      )

      assert.strictEqual(
        yield* reasonOf(alice.repo.encryptMessage(bob.jid, text('x'))),
        'NoSession',
      )
      assert.strictEqual(
        yield* reasonOf(
          alice.repo.decryptMessage(bob.jid, 'msg', sent.ciphertext),
        ),
        'NoSession',
      )
      assert.strictEqual(
        yield* reasonOf(alice.repo.encryptMessage('nope', text('x'))),
        'InvalidMessage',
      )
      assert.strictEqual(
        yield* reasonOf(alice.repo.hasSession('nope')),
        'InvalidMessage',
      )

      // A store without credentials cannot do anything with a session.
      const bare = yield* Layer.build(
        Layer.provideMerge(SignalRepository.layer, AuthStore.layerMemory),
      )
      assert.strictEqual(
        yield* reasonOf(
          Context.get(bare, SignalRepository).injectE2ESession(
            bob.jid,
            yield* publishBundle(bob),
          ),
        ),
        'Store',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('rejects duplicates, tampering and bad versions', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* converse
      const sent = yield* bob.repo.encryptMessage(alice.jid, text('once'))

      const flipped = Uint8Array.from(sent.ciphertext)
      flipped[flipped.length - 1] = flipped[flipped.length - 1]! ^ 1
      assert.strictEqual(
        yield* reasonOf(alice.repo.decryptMessage(bob.jid, 'msg', flipped)),
        'InvalidMac',
      )
      const versioned = Uint8Array.from(sent.ciphertext)
      versioned[0] = 0x22
      assert.strictEqual(
        yield* reasonOf(alice.repo.decryptMessage(bob.jid, 'msg', versioned)),
        'Version',
      )

      // None of that burned the message key.
      assert.strictEqual(
        show(yield* alice.repo.decryptMessage(bob.jid, 'msg', sent.ciphertext)),
        'once',
      )
      assert.strictEqual(
        yield* reasonOf(
          alice.repo.decryptMessage(bob.jid, 'msg', sent.ciphertext),
        ),
        'DuplicateMessage',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'keeps working with messages sent before a session was replaced',
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* converse
        const late = yield* bob.repo.encryptMessage(alice.jid, text('late'))
        // Alice starts over from a fresh bundle of Bob's.
        yield* alice.repo.injectE2ESession(
          bob.jid,
          yield* publishBundle(bob, 6),
        )

        assert.strictEqual(
          show(
            yield* alice.repo.decryptMessage(bob.jid, 'msg', late.ciphertext),
          ),
          'late',
        )
        const fresh = yield* alice.repo.encryptMessage(bob.jid, text('fresh'))
        assert.strictEqual(fresh.type, 'pkmsg')
        assert.strictEqual(
          show(
            yield* bob.repo.decryptMessage(
              alice.jid,
              fresh.type,
              fresh.ciphertext,
            ),
          ),
          'fresh',
        )
        assert.deepStrictEqual(yield* bob.store.getKeys('pre-key', ['6']), {})
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('detects a changed identity, resets the sessions and logs it', () =>
    Effect.gen(function* () {
      const logs = captureLogs()
      const { alice, bob } = yield* converse.pipe(Effect.provide(logs.layer))
      // First contact is trusted silently.
      assert.isFalse(
        logs.entries.some(entry => entry.message.includes('changed')),
      )

      // Alice reinstalls: same JID, new keys.
      const reinstalled = yield* makeDevice(alice.user)
      yield* reinstalled.repo.injectE2ESession(
        bob.jid,
        yield* publishBundle(bob, 8),
      )
      const sent = yield* reinstalled.repo.encryptMessage(
        bob.jid,
        text('new phone'),
      )

      const received = yield* bob.repo
        .decryptMessage(reinstalled.jid, sent.type, sent.ciphertext)
        .pipe(Effect.provide(logs.layer))
      assert.strictEqual(show(received), 'new phone')

      const identity = yield* bob.store.getKeys('identity-key', [
        '15551230001.0',
      ])
      assert.strictEqual(
        hex(identity['15551230001.0']!),
        hex(prefixKey(reinstalled.creds.signedIdentityKey.publicKey)),
      )
      // The sessions of the old identity are gone.
      assert.strictEqual(
        Object.keys((yield* storedSessions(bob, '15551230001.0'))!.sessions)
          .length,
        1,
      )
      const changes = logs.entries.filter(entry =>
        entry.message.includes('changed'),
      )
      assert.strictEqual(changes.length, 1)
      assert.strictEqual(changes[0]!.level, 'Info')

      // And the conversation carries on with the new identity.
      const reply = yield* bob.repo.encryptMessage(
        reinstalled.jid,
        text('welcome back'),
      )
      assert.strictEqual(
        show(
          yield* reinstalled.repo.decryptMessage(
            bob.jid,
            reply.type,
            reply.ciphertext,
          ),
        ),
        'welcome back',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('detects a changed identity in a fresh bundle', () =>
    Effect.gen(function* () {
      const logs = captureLogs()
      const { alice, bob } = yield* converse
      const reinstalled = yield* makeDevice(bob.user)

      yield* alice.repo
        .injectE2ESession(bob.jid, yield* publishBundle(reinstalled, 9))
        .pipe(Effect.provide(logs.layer))
      assert.strictEqual(
        logs.entries.filter(entry => entry.message.includes('changed')).length,
        1,
      )
      const identity = yield* alice.store.getKeys('identity-key', [
        '15551230002.0',
      ])
      assert.strictEqual(
        hex(identity['15551230002.0']!),
        hex(prefixKey(reinstalled.creds.signedIdentityKey.publicKey)),
      )
      assert.strictEqual(
        Object.keys((yield* storedSessions(alice, '15551230002.0'))!.sessions)
          .length,
        1,
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'does not trust or reset anything when the pkmsg fails to decrypt',
    () =>
      Effect.gen(function* () {
        const { alice, bob } = yield* converse
        const impostor = yield* makeDevice(alice.user)
        yield* impostor.repo.injectE2ESession(
          bob.jid,
          yield* publishBundle(bob, 11),
        )
        const sent = yield* impostor.repo.encryptMessage(
          bob.jid,
          text('forged'),
        )

        // Corrupt the MAC of the embedded message.
        const outer = Result.getOrThrow(
          PreKeyWhisperMessage.decode(sent.ciphertext.subarray(1)),
        )
        const inner = Uint8Array.from(outer.message!)
        inner[inner.length - 1] = inner[inner.length - 1]! ^ 1
        const forged = concat(
          Uint8Array.of(0x33),
          PreKeyWhisperMessage.encode({ ...outer, message: inner }),
        )
        const before = yield* bob.store.getKeys('session', ['15551230001.0'])

        assert.strictEqual(
          yield* reasonOf(
            bob.repo.decryptMessage(impostor.jid, 'pkmsg', forged),
          ),
          'InvalidMac',
        )
        assert.deepStrictEqual(
          yield* bob.store.getKeys('session', ['15551230001.0']),
          before,
        )
        assert.strictEqual(
          hex(
            (yield* bob.store.getKeys('identity-key', ['15551230001.0']))[
              '15551230001.0'
            ]!,
          ),
          hex(prefixKey(alice.creds.signedIdentityKey.publicKey)),
        )
        assert.strictEqual(
          Object.keys(yield* bob.store.getKeys('pre-key', ['11'])).length,
          1,
        )

        const real = yield* alice.repo.encryptMessage(bob.jid, text('still me'))
        assert.strictEqual(
          show(
            yield* bob.repo.decryptMessage(
              alice.jid,
              real.type,
              real.ciphertext,
            ),
          ),
          'still me',
        )
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('deletes sessions and recovers from corrupt records', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* converse
      const other = yield* makeDevice('15551230003')
      yield* alice.repo.injectE2ESession(other.jid, yield* publishBundle(other))

      // An invalid JID in the list stops everything before anything is deleted.
      assert.strictEqual(
        yield* reasonOf(alice.repo.deleteSessions([bob.jid, 'nope'])),
        'InvalidMessage',
      )
      assert.isTrue(yield* alice.repo.hasSession(bob.jid))

      yield* alice.repo.deleteSessions([
        bob.jid,
        other.jid,
        '15551230009@s.whatsapp.net',
      ])
      assert.isFalse(yield* alice.repo.hasSession(bob.jid))
      assert.isFalse(yield* alice.repo.hasSession(other.jid))
      assert.strictEqual(
        yield* reasonOf(alice.repo.encryptMessage(bob.jid, text('x'))),
        'NoSession',
      )
      yield* alice.repo.deleteSessions([])

      // A record that cannot be read counts as no session, and a bundle replaces it.
      yield* alice.store.setKeys({
        session: { '15551230002.0': text('{ garbage') },
      })
      assert.isFalse(yield* alice.repo.hasSession(bob.jid))
      yield* alice.repo.injectE2ESession(bob.jid, yield* publishBundle(bob, 12))
      assert.isTrue(yield* alice.repo.hasSession(bob.jid))
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'serialises 20 concurrent encryptions into 20 distinct counters',
    () =>
      Effect.gen(function* () {
        const alice = yield* makeDevice('15551230001')
        const bob = yield* makeDevice('15551230002')
        yield* alice.repo.injectE2ESession(bob.jid, yield* publishBundle(bob))

        const sent = yield* Effect.forEach(
          Array.from({ length: 20 }, (_, index) => index),
          index => alice.repo.encryptMessage(bob.jid, text(`m${index}`)),
          { concurrency: 'unbounded' },
        )
        assert.deepStrictEqual(
          sent.map(counterOf).sort((a, b) => a - b),
          Array.from({ length: 20 }, (_, index) => index),
        )

        // Bob receives them concurrently, too, in whatever order they finish.
        const received = yield* Effect.forEach(
          [...sent].reverse(),
          message =>
            bob.repo.decryptMessage(
              alice.jid,
              message.type,
              message.ciphertext,
            ),
          { concurrency: 'unbounded' },
        )
        assert.deepStrictEqual(
          received.map(show).sort(),
          Array.from({ length: 20 }, (_, index) => `m${index}`).sort(),
        )
        assert.deepStrictEqual(yield* bob.store.getKeys('pre-key', ['5']), {})
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('serialises sending and receiving for one peer', () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* converse
      const incoming = yield* Effect.forEach(
        Array.from({ length: 10 }, (_, index) => index),
        index => bob.repo.encryptMessage(alice.jid, text(`b${index}`)),
      )
      const [outgoing, received] = yield* Effect.all(
        [
          Effect.forEach(
            Array.from({ length: 10 }, (_, index) => index),
            index => alice.repo.encryptMessage(bob.jid, text(`a${index}`)),
            { concurrency: 'unbounded' },
          ),
          Effect.forEach(
            incoming,
            message =>
              alice.repo.decryptMessage(
                bob.jid,
                message.type,
                message.ciphertext,
              ),
            { concurrency: 'unbounded' },
          ),
        ],
        { concurrency: 'unbounded' },
      )
      assert.strictEqual(new Set(outgoing.map(counterOf)).size, 10)
      assert.strictEqual(received.length, 10)
      for (const message of outgoing) {
        yield* bob.repo.decryptMessage(
          alice.jid,
          message.type,
          message.ciphertext,
        )
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )
})

describe('SignalRepository: groups', () => {
  const GROUP = '120363000000000001@g.us'

  it.effect('distributes a sender key and exchanges group messages', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001')
      const bob = yield* makeDevice('15551230002', 2)

      const first = yield* alice.repo.encryptGroupMessage(
        GROUP,
        alice.jid,
        text('hello group'),
      )
      assert.strictEqual(
        yield* reasonOf(
          bob.repo.decryptGroupMessage(GROUP, alice.jid, first.ciphertext),
        ),
        'NoSession',
      )
      yield* bob.repo.processSenderKeyDistributionMessage(
        GROUP,
        alice.jid,
        first.senderKeyDistributionMessage,
      )
      assert.strictEqual(
        show(
          yield* bob.repo.decryptGroupMessage(
            GROUP,
            alice.jid,
            first.ciphertext,
          ),
        ),
        'hello group',
      )

      // Later messages need no new distribution.
      for (const index of [1, 2, 3]) {
        const next = yield* alice.repo.encryptGroupMessage(
          GROUP,
          alice.jid,
          text(`more ${index}`),
        )
        assert.strictEqual(
          show(
            yield* bob.repo.decryptGroupMessage(
              GROUP,
              alice.jid,
              next.ciphertext,
            ),
          ),
          `more ${index}`,
        )
      }

      // And Bob has a sender key of his own.
      const back = yield* bob.repo.encryptGroupMessage(
        GROUP,
        bob.jid,
        text('hi'),
      )
      yield* alice.repo.processSenderKeyDistributionMessage(
        GROUP,
        bob.jid,
        back.senderKeyDistributionMessage,
      )
      assert.strictEqual(
        show(
          yield* alice.repo.decryptGroupMessage(
            GROUP,
            bob.jid,
            back.ciphertext,
          ),
        ),
        'hi',
      )

      // The records sit where Baileys keeps them.
      const stored = yield* alice.store.getKeys('sender-key', [
        `${GROUP}::15551230001::0`,
        `${GROUP}::15551230002::2`,
      ])
      assert.deepStrictEqual(Object.keys(stored).sort(), [
        `${GROUP}::15551230001::0`,
        `${GROUP}::15551230002::2`,
      ])
      for (const bytes of Object.values(stored)) {
        assert.isTrue(Result.isSuccess(SenderKeyRecord.decode(bytes)))
      }
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('keeps authors, devices and groups apart', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001')
      const bob = yield* makeDevice('15551230002')
      const sent = yield* alice.repo.encryptGroupMessage(
        GROUP,
        alice.jid,
        text('x'),
      )
      yield* bob.repo.processSenderKeyDistributionMessage(
        GROUP,
        alice.jid,
        sent.senderKeyDistributionMessage,
      )

      for (const [group, author] of [
        [GROUP, '15551230001:1@s.whatsapp.net'],
        [GROUP, '15551230003@s.whatsapp.net'],
        ['120363000000000002@g.us', alice.jid],
      ] as const) {
        assert.strictEqual(
          yield* reasonOf(
            bob.repo.decryptGroupMessage(group, author, sent.ciphertext),
          ),
          'NoSession',
        )
      }
      assert.strictEqual(
        yield* reasonOf(
          bob.repo.decryptGroupMessage('x', 'nope', sent.ciphertext),
        ),
        'InvalidMessage',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('rejects replays and garbage', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001')
      const bob = yield* makeDevice('15551230002')
      const sent = yield* alice.repo.encryptGroupMessage(
        GROUP,
        alice.jid,
        text('x'),
      )
      yield* bob.repo.processSenderKeyDistributionMessage(
        GROUP,
        alice.jid,
        sent.senderKeyDistributionMessage,
      )
      yield* bob.repo.decryptGroupMessage(GROUP, alice.jid, sent.ciphertext)
      assert.strictEqual(
        yield* reasonOf(
          bob.repo.decryptGroupMessage(GROUP, alice.jid, sent.ciphertext),
        ),
        'DuplicateMessage',
      )
      assert.strictEqual(
        yield* reasonOf(
          bob.repo.processSenderKeyDistributionMessage(
            GROUP,
            alice.jid,
            Uint8Array.of(0x22, 1, 2),
          ),
        ),
        'Version',
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'serialises concurrent group encryptions into distinct iterations',
    () =>
      Effect.gen(function* () {
        const alice = yield* makeDevice('15551230001')
        const bob = yield* makeDevice('15551230002')
        const sent = yield* Effect.forEach(
          Array.from({ length: 10 }, (_, index) => index),
          index =>
            alice.repo.encryptGroupMessage(GROUP, alice.jid, text(`g${index}`)),
          { concurrency: 'unbounded' },
        )
        // Each call hands out the chain as it was before its own message, so
        // the distributions are all different and the earliest covers them all.
        const distributions = sent.map(message => ({
          bytes: message.senderKeyDistributionMessage,
          iteration: distributionIteration(
            message.senderKeyDistributionMessage,
          ),
        }))
        assert.strictEqual(
          new Set(distributions.map(d => d.iteration)).size,
          10,
        )
        const earliest = distributions.reduce((best, next) =>
          next.iteration < best.iteration ? next : best,
        )
        yield* bob.repo.processSenderKeyDistributionMessage(
          GROUP,
          alice.jid,
          earliest.bytes,
        )
        const received = yield* Effect.forEach(
          sent,
          message =>
            bob.repo.decryptGroupMessage(GROUP, alice.jid, message.ciphertext),
          { concurrency: 'unbounded' },
        )
        assert.deepStrictEqual(
          received.map(show).sort(),
          Array.from({ length: 10 }, (_, index) => `g${index}`).sort(),
        )
      }).pipe(Effect.provide(layerTestCrypto)),
  )
})
