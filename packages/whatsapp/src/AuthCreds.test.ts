import { Crypto, Effect, Layer, Ref, Schema } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import { AuthCreds, MessageKey } from './AuthCreds'
import type { KeyPair } from './Types'

/** A `Crypto` whose "random" bytes come from `fill`. */
const fakeCrypto = (fill: (size: number) => Uint8Array) =>
  Layer.succeed(
    Crypto.Crypto,
    Crypto.make({
      randomBytes: fill,
      digest: (_algorithm, data) => Effect.succeed(data),
    }),
  )

const constantCrypto = (value: number) =>
  fakeCrypto(size => new Uint8Array(size).fill(value))

/** Key pairs numbered 1, 2, ...; `sign` records what it was asked to sign. */
const makeFakeCurve = Effect.gen(function* () {
  const generated = yield* Ref.make(0)
  const signed = yield* Ref.make<
    ReadonlyArray<{ privateKey: Uint8Array; message: Uint8Array }>
  >([])

  const generateKeyPair = Ref.updateAndGet(generated, n => n + 1).pipe(
    Effect.map((n): KeyPair => ({
      publicKey: new Uint8Array(32).fill(n),
      privateKey: new Uint8Array(32).fill(100 + n),
    })),
  )
  const sign = (privateKey: Uint8Array, message: Uint8Array) =>
    Ref.update(signed, calls => [...calls, { privateKey, message }]).pipe(
      Effect.as(new Uint8Array(64).fill(0xab)),
    )

  return { generateKeyPair, sign, signed }
})

describe('AuthCreds.init', () => {
  it.effect('builds fresh credentials with the documented defaults', () =>
    Effect.gen(function* () {
      const curve = yield* makeFakeCurve
      const creds = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)

      assert.strictEqual(creds.nextPreKeyId, 1)
      assert.strictEqual(creds.firstUnuploadedPreKeyId, 1)
      assert.isFalse(creds.registered)
      assert.deepStrictEqual(creds.signalIdentities, [])
      assert.deepStrictEqual(creds.processedHistoryMessages, [])
      assert.strictEqual(creds.accountSyncCounter, 0)
      for (const optional of [
        'me',
        'account',
        'platform',
        'routingInfo',
        'pairingCode',
        'lastAccountSyncTimestamp',
        'myAppStateKeyId',
      ]) {
        assert.notProperty(creds, optional)
      }
    }).pipe(Effect.provide(constantCrypto(7))),
  )

  it.effect('generates a separate key pair for each purpose', () =>
    Effect.gen(function* () {
      const curve = yield* makeFakeCurve
      const creds = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)

      assert.deepStrictEqual(
        creds.noiseKey.publicKey,
        new Uint8Array(32).fill(1),
      )
      assert.deepStrictEqual(
        creds.pairingEphemeralKeyPair.publicKey,
        new Uint8Array(32).fill(2),
      )
      assert.deepStrictEqual(
        creds.signedIdentityKey.publicKey,
        new Uint8Array(32).fill(3),
      )
      assert.deepStrictEqual(
        creds.signedPreKey.keyPair.publicKey,
        new Uint8Array(32).fill(4),
      )
    }).pipe(Effect.provide(constantCrypto(7))),
  )

  it.effect('signs the pre-key with the identity key, prefixed with 0x05', () =>
    Effect.gen(function* () {
      const curve = yield* makeFakeCurve
      const creds = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)

      const calls = yield* Ref.get(curve.signed)
      assert.strictEqual(calls.length, 1)
      assert.deepStrictEqual(
        calls[0]?.privateKey,
        creds.signedIdentityKey.privateKey,
      )
      const expected = new Uint8Array(33)
      expected[0] = 0x05
      expected.set(creds.signedPreKey.keyPair.publicKey, 1)
      assert.deepStrictEqual(calls[0]?.message, expected)

      assert.strictEqual(creds.signedPreKey.keyId, 1)
      assert.deepStrictEqual(
        creds.signedPreKey.signature,
        new Uint8Array(64).fill(0xab),
      )
    }).pipe(Effect.provide(constantCrypto(7))),
  )

  it.effect('takes the ADV secret from 32 random bytes', () =>
    Effect.gen(function* () {
      const curve = yield* makeFakeCurve
      const creds = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)
      assert.deepStrictEqual(creds.advSecretKey, new Uint8Array(32).fill(7))
    }).pipe(Effect.provide(constantCrypto(7))),
  )

  it.effect('masks the registration id to 14 bits', () =>
    Effect.gen(function* () {
      const curve = yield* makeFakeCurve
      const crypto = yield* Crypto.Crypto
      // all-ones randomness gives the largest uint16
      assert.strictEqual(yield* crypto.randomIntBetween(0, 0xffff), 0xffff)
      const creds = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)
      assert.strictEqual(creds.registrationId, 0x3fff)
    }).pipe(Effect.provide(constantCrypto(0xff))),
  )

  it.effect('uses zero when the randomness is zero', () =>
    Effect.gen(function* () {
      const curve = yield* makeFakeCurve
      const creds = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)
      assert.strictEqual(creds.registrationId, 0)
      assert.deepStrictEqual(creds.advSecretKey, new Uint8Array(32))
    }).pipe(Effect.provide(constantCrypto(0))),
  )

  it.effect('keeps the registration id in range for any randomness', () =>
    Effect.gen(function* () {
      const curve = yield* makeFakeCurve
      const seen = new Set<number>()
      for (let i = 0; i < 200; i++) {
        const creds = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)
        assert.isAtLeast(creds.registrationId, 0)
        assert.isAtMost(creds.registrationId, 0x3fff)
        assert.isTrue(Number.isInteger(creds.registrationId))
        seen.add(creds.registrationId)
      }
      assert.isAbove(seen.size, 100)
    }).pipe(
      Effect.provide(
        // a small linear congruential generator, reproducible across runs
        Layer.unwrap(
          Effect.sync(() => {
            let state = 12345
            return fakeCrypto(size =>
              Uint8Array.from({ length: size }, () => {
                state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
                return (state >>> 16) & 0xff
              }),
            )
          }),
        ),
      ),
    ),
  )

  it.effect('gives each call new secrets', () =>
    Effect.gen(function* () {
      const curve = yield* makeFakeCurve
      const first = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)
      const second = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)
      assert.notDeepEqual(first.noiseKey, second.noiseKey)
      assert.notDeepEqual(first.advSecretKey, second.advSecretKey)
    }).pipe(
      Effect.provide(
        Layer.unwrap(
          Effect.sync(() => {
            let next = 0
            return fakeCrypto(size => new Uint8Array(size).fill(next++))
          }),
        ),
      ),
    ),
  )

  it.effect('produces creds that survive a JSON round trip', () =>
    Effect.gen(function* () {
      const curve = yield* makeFakeCurve
      const creds = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)
      const codec = Schema.fromJsonString(AuthCreds)
      const json = yield* Schema.encodeEffect(codec)(creds)
      const back = yield* Schema.decodeEffect(codec)(json)
      assert.deepStrictEqual(back, creds)
      assert.instanceOf(back.advSecretKey, Uint8Array)

      // bytes are base64 on the encoded side
      const raw = JSON.parse(json)
      assert.strictEqual(
        raw.advSecretKey,
        'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=',
      )
    }).pipe(Effect.provide(constantCrypto(7))),
  )
})

describe('AuthCreds', () => {
  const codec = Schema.fromJsonString(AuthCreds)

  const roundTrip = Effect.gen(function* () {
    const curve = yield* makeFakeCurve
    const fresh = yield* AuthCreds.init(curve.generateKeyPair, curve.sign)
    return fresh
  }).pipe(Effect.provide(constantCrypto(9)))

  it.effect('round-trips every optional field', () =>
    Effect.gen(function* () {
      const fresh = yield* roundTrip
      const creds: AuthCreds = {
        ...fresh,
        me: { id: '1:2@s.whatsapp.net', lid: '3:2@lid', name: 'Ann' },
        account: {
          details: Uint8Array.of(1, 2, 3),
          accountSignatureKey: Uint8Array.of(4),
          accountSignature: Uint8Array.of(5),
          deviceSignature: Uint8Array.of(6),
        },
        signalIdentities: [
          {
            identifier: { name: '3@lid', deviceId: 0 },
            identifierKey: Uint8Array.of(5, 6, 7),
          },
        ],
        platform: 'android',
        routingInfo: Uint8Array.of(8, 9),
        pairingCode: 'ABCD1234',
        registered: true,
        processedHistoryMessages: [
          {
            key: {
              remoteJid: 'a@g.us',
              fromMe: true,
              id: 'X',
              participant: 'p',
            },
            messageTimestamp: 1_700_000_000,
          },
        ],
        accountSyncCounter: 3,
        lastAccountSyncTimestamp: 1_700_000_001,
        myAppStateKeyId: 'AAAB',
      }
      const json = yield* Schema.encodeEffect(codec)(creds)
      assert.deepStrictEqual(yield* Schema.decodeEffect(codec)(json), creds)
    }),
  )

  it.effect('rejects a non-integer registration id', () =>
    Effect.gen(function* () {
      const fresh = yield* roundTrip
      const json = yield* Schema.encodeEffect(codec)(fresh)
      const broken = JSON.stringify({
        ...JSON.parse(json),
        registrationId: 1.5,
      })
      const error = yield* Effect.flip(Schema.decodeEffect(codec)(broken))
      assert.isTrue(Schema.isSchemaError(error))
    }),
  )

  it.effect('rejects creds with a missing required field', () =>
    Effect.gen(function* () {
      const fresh = yield* roundTrip
      const json = yield* Schema.encodeEffect(codec)(fresh)
      const { noiseKey: _noiseKey, ...rest } = JSON.parse(json)
      const error = yield* Effect.flip(
        Schema.decodeEffect(codec)(JSON.stringify(rest)),
      )
      assert.isTrue(Schema.isSchemaError(error))
    }),
  )
})

describe('MessageKey', () => {
  const codec = Schema.fromJsonString(MessageKey)

  it.effect('keeps the participant optional', () =>
    Effect.gen(function* () {
      const direct = { remoteJid: 'a@s.whatsapp.net', fromMe: true, id: 'ID' }
      const group = {
        remoteJid: 'g@g.us',
        fromMe: false,
        id: 'ID',
        participant: 'p@lid',
      }
      for (const key of [direct, group]) {
        const json = yield* Schema.encodeEffect(codec)(key)
        assert.deepStrictEqual(yield* Schema.decodeEffect(codec)(json), key)
      }
      const decoded = yield* Schema.decodeEffect(codec)(JSON.stringify(direct))
      assert.notProperty(decoded, 'participant')
    }),
  )
})
