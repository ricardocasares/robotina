import { Context, Crypto, Effect, Layer, Result } from 'effect'
import { Base64, Hex } from 'effect/encoding'

import { assert, describe, it, layer } from '@effect/vitest'

import { AuthCreds } from './AuthCreds'
import * as BinaryCodec from './BinaryCodec'
import { node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { defaultConfig } from './Config'
import type { WhatsAppConfigService } from './Config'
import {
  Curve,
  aesCtr,
  concat,
  equals,
  hmacSha256,
  pbkdf2Sha256,
} from './Crypto'
import {
  PairingError,
  companionPlatformId,
  configureSuccessfulPairing,
  pairingCodeRequest,
  qrData,
  unwrapEphemeralKey,
} from './Pairing'
import {
  ADVDeviceIdentity,
  ADVEncryptionType,
  ADVSignedDeviceIdentity,
  ADVSignedDeviceIdentityHMAC,
} from './proto/Adv'
import { layerTestCrypto } from './testing/TestCrypto'

const utf8 = new TextEncoder()
const filled = (length: number, value: number): Uint8Array =>
  new Uint8Array(length).fill(value)
const hex = (bytes: Uint8Array): string => Hex.encode(bytes)

/** Fixed credentials, for the tests whose expectations are literals. */
const fixedCreds: AuthCreds = {
  noiseKey: { publicKey: filled(32, 1), privateKey: filled(32, 2) },
  pairingEphemeralKeyPair: {
    publicKey: filled(32, 3),
    privateKey: filled(32, 4),
  },
  signedIdentityKey: { publicKey: filled(32, 5), privateKey: filled(32, 6) },
  signedPreKey: {
    keyId: 1,
    keyPair: { publicKey: filled(32, 7), privateKey: filled(32, 8) },
    signature: filled(64, 9),
  },
  registrationId: 1,
  advSecretKey: filled(32, 10),
  nextPreKeyId: 1,
  firstUnuploadedPreKeyId: 1,
  signalIdentities: [],
  registered: false,
  processedHistoryMessages: [],
  accountSyncCounter: 0,
}

const withBrowser = (
  browser: WhatsAppConfigService['browser'],
): WhatsAppConfigService => ({ ...defaultConfig, browser })

// ---------------------------------------------------------------------------
// QR code
// ---------------------------------------------------------------------------

describe('companionPlatformId', () => {
  it.each([
    [['Mac OS', 'Chrome', '14'], '1'],
    [['Windows', 'Edge', '10'], '2'],
    [['Linux', 'Firefox', '120'], '3'],
    [['Windows', 'IE', '11'], '4'],
    [['Linux', 'Opera', '90'], '5'],
    [['Mac OS', 'Safari', '17'], '6'],
    [['Mac OS', 'Desktop', '14'], '7'],
    [['Linux', 'Desktop', '6'], '7'],
    [['Windows', 'Desktop', '10'], '8'],
    [['Linux', 'Konqueror', '1'], '9'],
    [['Linux', 'chrome', '1'], '9'],
  ] as const)('%j is %s', (browser, expected) => {
    assert.strictEqual(companionPlatformId(browser), expected)
  })
})

describe('qrData', () => {
  it('joins the ref, the three keys and the platform id', () => {
    const qr = qrData('2@abcDEF', fixedCreds, defaultConfig)
    assert.strictEqual(
      qr,
      [
        'https://wa.me/settings/linked_devices#2@abcDEF',
        // base64 of 32 bytes of 0x01, 0x05 and 0x0a (python's base64.b64encode)
        'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
        'BQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU=',
        'CgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgo=',
        '1',
      ].join(','),
    )
  })

  it('uses the noise key, the identity key and the ADV secret, in that order', () => {
    const qr = qrData(
      'ref',
      fixedCreds,
      withBrowser(['Windows', 'Desktop', '10']),
    )
    const [ref, noise, identity, adv, platform] = qr
      .replace('https://wa.me/settings/linked_devices#', '')
      .split(',')
    assert.strictEqual(ref, 'ref')
    assert.strictEqual(noise, Base64.encode(fixedCreds.noiseKey.publicKey))
    assert.strictEqual(
      identity,
      Base64.encode(fixedCreds.signedIdentityKey.publicKey),
    )
    assert.strictEqual(adv, Base64.encode(fixedCreds.advSecretKey))
    assert.strictEqual(platform, '8')
  })
})

// ---------------------------------------------------------------------------
// Pair success
// ---------------------------------------------------------------------------

const JID = '15551234567:12@s.whatsapp.net'
const LID = '246813579@lid'

interface PhoneOptions {
  readonly accountType?: ADVEncryptionType
  readonly deviceType?: ADVEncryptionType
  readonly keyIndex?: number
  readonly lid?: string | null
  readonly business?: string
  /** The key the HMAC is computed with; defaults to the client's secret. */
  readonly hmacKey?: Uint8Array
  /** What the account key signs; defaults to the client's identity key. */
  readonly signedIdentity?: Uint8Array
  /** Overrides the HMAC prefix the phone applies. */
  readonly hmacPrefix?: Uint8Array
  /** Overrides the prefix the account signature is made with. */
  readonly signaturePrefix?: Uint8Array
}

const ACCOUNT_PREFIX = Uint8Array.of(0x06, 0x00)
const HOSTED_PREFIX = Uint8Array.of(0x06, 0x05)
const DEVICE_PREFIX = Uint8Array.of(0x06, 0x01)

/** Plays the phone: a `<pair-success>` for `creds`, signed the way WhatsApp does. */
const phoneSays = Effect.fnUntraced(function* (
  creds: AuthCreds,
  options: PhoneOptions = {},
) {
  const phone = yield* Curve.generateKeyPair()
  const details = ADVDeviceIdentity.encode({
    rawId: 1,
    timestamp: 1_700_000_000n,
    keyIndex: options.keyIndex ?? 3,
    ...(options.deviceType === undefined
      ? {}
      : { deviceType: options.deviceType }),
  })
  const accountPrefix =
    options.signaturePrefix ??
    (options.deviceType === ADVEncryptionType.HOSTED
      ? HOSTED_PREFIX
      : ACCOUNT_PREFIX)
  const accountSignature = yield* Curve.sign(
    phone.privateKey,
    concat(
      accountPrefix,
      details,
      options.signedIdentity ?? creds.signedIdentityKey.publicKey,
    ),
  )
  const signed = ADVSignedDeviceIdentity.encode({
    details,
    accountSignatureKey: phone.publicKey,
    accountSignature,
  })
  const hmacPrefix =
    options.hmacPrefix ??
    (options.accountType === ADVEncryptionType.HOSTED
      ? HOSTED_PREFIX
      : new Uint8Array(0))
  const hmac = hmacSha256(
    options.hmacKey ?? creds.advSecretKey,
    concat(hmacPrefix, signed),
  )
  const identity = ADVSignedDeviceIdentityHMAC.encode({
    details: signed,
    hmac,
    ...(options.accountType === undefined
      ? {}
      : { accountType: options.accountType }),
  })
  const lid = options.lid === undefined ? LID : (options.lid ?? undefined)
  return {
    phone,
    details,
    accountSignature,
    stanza: pairSuccess(identity, lid, options.business),
  }
})

const pairSuccess = (
  identity: Uint8Array,
  lid: string | undefined,
  business: string | undefined,
): BinaryNode =>
  node('iq', { from: 's.whatsapp.net', type: 'set', id: 'abc-1' }, [
    node('pair-success', {}, [
      node('device-identity', {}, identity),
      ...(business === undefined ? [] : [node('biz', { name: business })]),
      node('device', { jid: JID, ...(lid === undefined ? {} : { lid }) }),
      node('platform', { name: 'smba' }),
    ]),
  ])

/** What the stanza looks like after a trip over the wire. */
const overTheWire = (stanza: BinaryNode) =>
  BinaryCodec.decode(BinaryCodec.encode(stanza))

/** The credentials without the fields pairing is allowed to change. */
const untouched = ({
  me: _me,
  account: _account,
  signalIdentities: _signalIdentities,
  platform: _platform,
  registered: _registered,
  ...rest
}: AuthCreds) => rest

const failureOf = <A, R>(effect: Effect.Effect<A, PairingError, R>) =>
  Effect.flip(effect)

layer(layerTestCrypto)('configureSuccessfulPairing', it => {
  const freshCreds = AuthCreds.init(Curve.generateKeyPair(), Curve.sign)

  it.effect('accepts the phone and returns the paired credentials', () =>
    Effect.gen(function* () {
      const creds = yield* freshCreds
      const existing = {
        identifier: { name: 'earlier@lid', deviceId: 0 },
        identifierKey: filled(33, 5),
      }
      const before: AuthCreds = { ...creds, signalIdentities: [existing] }
      const said = yield* phoneSays(before, { business: 'Corner Shop' })
      const stanza = yield* overTheWire(said.stanza)

      const result = yield* configureSuccessfulPairing(stanza, before)

      assert.deepStrictEqual(result.creds.me, {
        id: JID,
        lid: LID,
        name: 'Corner Shop',
      })
      assert.deepStrictEqual(result.me, result.creds.me)
      assert.strictEqual(result.creds.platform, 'smba')
      assert.isTrue(result.creds.registered)

      // Everything else is carried over untouched.
      assert.deepStrictEqual(untouched(result.creds), untouched(before))
    }),
  )

  it.effect(
    'stores the account the phone vouches for, with our signature',
    () =>
      Effect.gen(function* () {
        const creds = yield* freshCreds
        const said = yield* phoneSays(creds)

        const { creds: paired } = yield* configureSuccessfulPairing(
          said.stanza,
          creds,
        )

        const account = paired.account
        assert.isDefined(account)
        assert.isTrue(
          equals(account?.details ?? new Uint8Array(0), said.details),
        )
        assert.isTrue(
          equals(
            account?.accountSignatureKey ?? new Uint8Array(0),
            said.phone.publicKey,
          ),
        )
        assert.isTrue(
          equals(
            account?.accountSignature ?? new Uint8Array(0),
            said.accountSignature,
          ),
        )
        // 0x06 0x01 || details || our identity || account signature key
        assert.isTrue(
          Curve.verify(
            creds.signedIdentityKey.publicKey,
            concat(
              DEVICE_PREFIX,
              said.details,
              creds.signedIdentityKey.publicKey,
              said.phone.publicKey,
            ),
            account?.deviceSignature ?? new Uint8Array(0),
          ),
        )
      }),
  )

  it.effect('adds the account key as a Signal identity for the LID', () =>
    Effect.gen(function* () {
      const creds = yield* freshCreds
      const said = yield* phoneSays(creds)

      const { creds: paired } = yield* configureSuccessfulPairing(
        said.stanza,
        creds,
      )

      assert.strictEqual(paired.signalIdentities.length, 1)
      const identity = paired.signalIdentities[0]
      assert.deepStrictEqual(identity?.identifier, { name: LID, deviceId: 0 })
      assert.isTrue(
        equals(
          identity?.identifierKey ?? new Uint8Array(0),
          concat(Uint8Array.of(0x05), said.phone.publicKey),
        ),
      )
    }),
  )

  it.effect('keeps earlier identities in front of the new one', () =>
    Effect.gen(function* () {
      const base = yield* freshCreds
      const earlier = {
        identifier: { name: 'earlier@lid', deviceId: 1 },
        identifierKey: filled(33, 9),
      }
      const creds: AuthCreds = { ...base, signalIdentities: [earlier] }
      const said = yield* phoneSays(creds)

      const { creds: paired } = yield* configureSuccessfulPairing(
        said.stanza,
        creds,
      )

      assert.deepStrictEqual(
        paired.signalIdentities.map(i => i.identifier.name),
        ['earlier@lid', LID],
      )
    }),
  )

  it.effect('replies with the device signature and no account key', () =>
    Effect.gen(function* () {
      const creds = yield* freshCreds
      const said = yield* phoneSays(creds, { keyIndex: 5 })

      const { reply, creds: paired } = yield* configureSuccessfulPairing(
        said.stanza,
        creds,
      )

      assert.strictEqual(reply.tag, 'iq')
      assert.deepStrictEqual(reply.attrs, {
        to: 's.whatsapp.net',
        type: 'result',
        id: 'abc-1',
      })
      const sign = (reply.content as ReadonlyArray<BinaryNode>)[0]
      assert.strictEqual(sign?.tag, 'pair-device-sign')
      const identityNode = (sign?.content as ReadonlyArray<BinaryNode>)[0]
      assert.strictEqual(identityNode?.tag, 'device-identity')
      assert.deepStrictEqual(identityNode?.attrs, { 'key-index': '5' })

      const decoded = ADVSignedDeviceIdentity.decode(
        identityNode?.content as Uint8Array,
      )
      assert.isTrue(Result.isSuccess(decoded))
      if (Result.isSuccess(decoded)) {
        assert.isUndefined(decoded.success.accountSignatureKey)
        assert.isTrue(
          equals(decoded.success.details ?? new Uint8Array(0), said.details),
        )
        assert.isTrue(
          equals(
            decoded.success.accountSignature ?? new Uint8Array(0),
            said.accountSignature,
          ),
        )
        assert.isTrue(
          equals(
            decoded.success.deviceSignature ?? new Uint8Array(0),
            paired.account?.deviceSignature ?? new Uint8Array(1),
          ),
        )
      }
    }),
  )

  it.effect('uses key index 0 when the phone sends none', () =>
    Effect.gen(function* () {
      const creds = yield* freshCreds
      // Proto3 leaves a zero key index off the wire.
      const said = yield* phoneSays(creds, { keyIndex: 0 })

      const { reply } = yield* configureSuccessfulPairing(said.stanza, creds)

      const sign = (reply.content as ReadonlyArray<BinaryNode>)[0]
      const identityNode = (sign?.content as ReadonlyArray<BinaryNode>)[0]
      assert.strictEqual(identityNode?.attrs['key-index'], '0')
    }),
  )

  it.effect('works without a LID or a business name', () =>
    Effect.gen(function* () {
      const creds = yield* freshCreds
      const said = yield* phoneSays(creds, { lid: null })

      const { creds: paired } = yield* configureSuccessfulPairing(
        said.stanza,
        creds,
      )

      assert.deepStrictEqual(paired.me, { id: JID })
      assert.deepStrictEqual(paired.signalIdentities, [])
    }),
  )

  it.effect('handles hosted accounts with their own signature prefixes', () =>
    Effect.gen(function* () {
      const creds = yield* freshCreds
      const said = yield* phoneSays(creds, {
        accountType: ADVEncryptionType.HOSTED,
        deviceType: ADVEncryptionType.HOSTED,
      })

      const { creds: paired } = yield* configureSuccessfulPairing(
        said.stanza,
        creds,
      )

      assert.isTrue(paired.registered)
      // The device signature prefix does not change for hosted devices.
      assert.isTrue(
        Curve.verify(
          creds.signedIdentityKey.publicKey,
          concat(
            DEVICE_PREFIX,
            said.details,
            creds.signedIdentityKey.publicKey,
            said.phone.publicKey,
          ),
          paired.account?.deviceSignature ?? new Uint8Array(0),
        ),
      )
    }),
  )

  describe('rejects', () => {
    const rejectedWith = (
      reason: PairingError['reason'],
      options: PhoneOptions,
    ) =>
      Effect.gen(function* () {
        const creds = yield* freshCreds
        const said = yield* phoneSays(creds, options)
        const error = yield* failureOf(
          configureSuccessfulPairing(said.stanza, creds),
        )
        assert.instanceOf(error, PairingError)
        assert.strictEqual(error.reason, reason)
      })

    it.effect('an HMAC made with another ADV secret', () =>
      rejectedWith('InvalidHmac', { hmacKey: filled(32, 99) }),
    )

    it.effect('a hosted account whose HMAC lacks the hosted prefix', () =>
      rejectedWith('InvalidHmac', {
        accountType: ADVEncryptionType.HOSTED,
        hmacPrefix: new Uint8Array(0),
      }),
    )

    it.effect('an HMAC with the hosted prefix on a normal account', () =>
      rejectedWith('InvalidHmac', { hmacPrefix: HOSTED_PREFIX }),
    )

    it.effect('an account signature over somebody else’s identity key', () =>
      rejectedWith('InvalidAccountSignature', {
        signedIdentity: filled(32, 77),
      }),
    )

    it.effect('a hosted device whose signature used the normal prefix', () =>
      rejectedWith('InvalidAccountSignature', {
        // the details announce a hosted device, the signature does not
        deviceType: ADVEncryptionType.HOSTED,
        signaturePrefix: ACCOUNT_PREFIX,
      }),
    )

    it.effect('a normal device whose signature used the hosted prefix', () =>
      rejectedWith('InvalidAccountSignature', {
        signaturePrefix: HOSTED_PREFIX,
      }),
    )

    it.effect('a tampered HMAC byte', () =>
      Effect.gen(function* () {
        const creds = yield* freshCreds
        const said = yield* phoneSays(creds)
        const wire = yield* overTheWire(said.stanza)
        const identity = (wire.content as ReadonlyArray<BinaryNode>)[0]
          ?.content as ReadonlyArray<BinaryNode>
        const bytes = Uint8Array.from(identity[0]?.content as Uint8Array)
        // Flip a bit in the last byte, which belongs to the HMAC field.
        bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0x01
        const tampered = pairSuccess(bytes, LID, undefined)

        const error = yield* failureOf(
          configureSuccessfulPairing(tampered, creds),
        )
        assert.strictEqual(error.reason, 'InvalidHmac')
      }),
    )
  })

  describe('reports missing parts', () => {
    const reasonFor = (stanza: BinaryNode) =>
      Effect.gen(function* () {
        const creds = yield* freshCreds
        const error = yield* failureOf(
          configureSuccessfulPairing(stanza, creds),
        )
        return error.reason
      })

    it.effect('no pair-success child', () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* reasonFor(
            node('iq', { id: 'x', type: 'set' }, [node('other')]),
          ),
          'MissingNode',
        )
      }),
    )

    it.effect('no device-identity', () =>
      Effect.gen(function* () {
        const stanza = node('iq', { id: 'x' }, [
          node('pair-success', {}, [node('device', { jid: JID, lid: LID })]),
        ])
        assert.strictEqual(yield* reasonFor(stanza), 'MissingNode')
      }),
    )

    it.effect('no device', () =>
      Effect.gen(function* () {
        const stanza = node('iq', { id: 'x' }, [
          node('pair-success', {}, [
            node('device-identity', {}, Uint8Array.of(1)),
          ]),
        ])
        assert.strictEqual(yield* reasonFor(stanza), 'MissingNode')
      }),
    )

    it.effect('no device jid', () =>
      Effect.gen(function* () {
        const stanza = node('iq', { id: 'x' }, [
          node('pair-success', {}, [
            node('device-identity', {}, Uint8Array.of(1)),
            node('device', { lid: LID }),
          ]),
        ])
        assert.strictEqual(yield* reasonFor(stanza), 'MissingNode')
      }),
    )

    it.effect('no iq id to answer', () =>
      Effect.gen(function* () {
        const creds = yield* freshCreds
        const said = yield* phoneSays(creds)
        const { id: _id, ...attrs } = said.stanza.attrs
        const stanza = { ...said.stanza, attrs }
        assert.strictEqual(yield* reasonFor(stanza), 'MissingNode')
      }),
    )

    it.effect('device-identity holding text instead of bytes', () =>
      Effect.gen(function* () {
        const stanza = node('iq', { id: 'x' }, [
          node('pair-success', {}, [
            node('device-identity', {}, 'text'),
            node('device', { jid: JID, lid: LID }),
          ]),
        ])
        assert.strictEqual(yield* reasonFor(stanza), 'MissingNode')
      }),
    )
  })

  describe('reports malformed protobufs', () => {
    it.effect('an HMAC wrapper that is cut short', () =>
      Effect.gen(function* () {
        const creds = yield* freshCreds
        // field 1, length 5, but only one byte follows
        const stanza = pairSuccess(
          Uint8Array.of(0x0a, 0x05, 0x01),
          LID,
          undefined,
        )
        const error = yield* failureOf(
          configureSuccessfulPairing(stanza, creds),
        )
        assert.strictEqual(error.reason, 'Decode')
      }),
    )

    it.effect('a wrapper without details or hmac', () =>
      Effect.gen(function* () {
        const creds = yield* freshCreds
        const stanza = pairSuccess(
          ADVSignedDeviceIdentityHMAC.encode({}),
          LID,
          undefined,
        )
        const error = yield* failureOf(
          configureSuccessfulPairing(stanza, creds),
        )
        assert.strictEqual(error.reason, 'Decode')
      }),
    )

    it.effect('an authentic wrapper around an undecodable identity', () =>
      Effect.gen(function* () {
        const creds = yield* freshCreds
        const garbage = Uint8Array.of(0x0a, 0x7f, 0x01)
        const hmac = hmacSha256(creds.advSecretKey, garbage)
        const stanza = pairSuccess(
          ADVSignedDeviceIdentityHMAC.encode({ details: garbage, hmac }),
          LID,
          undefined,
        )
        const error = yield* failureOf(
          configureSuccessfulPairing(stanza, creds),
        )
        assert.strictEqual(error.reason, 'Decode')
      }),
    )

    it.effect('an identity without an account signature', () =>
      Effect.gen(function* () {
        const creds = yield* freshCreds
        const incomplete = ADVSignedDeviceIdentity.encode({
          details: ADVDeviceIdentity.encode({ rawId: 1 }),
        })
        const hmac = hmacSha256(creds.advSecretKey, incomplete)
        const stanza = pairSuccess(
          ADVSignedDeviceIdentityHMAC.encode({ details: incomplete, hmac }),
          LID,
          undefined,
        )
        const error = yield* failureOf(
          configureSuccessfulPairing(stanza, creds),
        )
        assert.strictEqual(error.reason, 'Decode')
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// Pairing code
// ---------------------------------------------------------------------------

/** Randomness that depends only on the request size, for literal expectations. */
const patternedCrypto = Layer.succeed(
  Crypto.Crypto,
  Crypto.make({
    randomBytes: size =>
      Uint8Array.from({ length: size }, (_, i) => (i * 37 + size) & 0xff),
    digest: (_algorithm, data) => Effect.succeed(data),
  }),
)

const CODE_ALPHABET = /^[1-9A-HJ-NP-TV-Z]{8}$/

/** The wrapped ephemeral key inside a `companion_hello` stanza. */
const wrappedKeyOf = (stanza: BinaryNode): Uint8Array => {
  const reg = (stanza.content as ReadonlyArray<BinaryNode>)[0]
  const wrapped = (reg?.content as ReadonlyArray<BinaryNode>)[0]
  return wrapped?.content as Uint8Array
}

describe('pairingCodeRequest', () => {
  describe('with predictable randomness', () => {
    // The code bytes, salt and iv are 5, 32 and 16 bytes of (i * 37 + size) & 0xff.
    // Expected values were computed independently in Python (hashlib.pbkdf2_hmac
    // with 131072 iterations and `cryptography`'s AES-CTR).
    const request = pairingCodeRequest(
      '+1 (555) 123-4567',
      fixedCreds,
      defaultConfig,
      { id: 'tag-1' },
    ).pipe(Effect.provide(patternedCrypto))

    it.effect('encodes five random bytes as eight Crockford characters', () =>
      Effect.gen(function* () {
        const { code } = yield* request
        assert.strictEqual(code, '1MN5YX5S')
      }),
    )

    it.effect('wraps our ephemeral key as salt || iv || AES-CTR', () =>
      Effect.gen(function* () {
        const { node: stanza } = yield* request
        assert.strictEqual(
          hex(wrappedKeyOf(stanza)),
          '20456a8fb4d9fe23486d92b7dc01264b7095badf04294e7398bde2072c51769b' +
            '10355a7fa4c9ee13385d82a7ccf1163b5ecb8862bc1e495f1f14f9b69e45f13b' +
            '93619a2eb8cab3b93659f1b5c466998b',
        )
      }),
    )
  })

  describe('with real randomness', () => {
    /** One request shared by the tests that only inspect it: the KDF is slow. */
    class Requested extends Context.Service<
      Requested,
      Effect.Success<ReturnType<typeof pairingCodeRequest>>
    >()('test/Pairing/Requested') {
      static readonly layer = Layer.effect(
        Requested,
        pairingCodeRequest('15551234567', fixedCreds, defaultConfig),
      ).pipe(Layer.provide(layerTestCrypto))
    }

    layer(Requested.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
      'request',
      it => {
        it.effect('returns an eight character code', () =>
          Effect.gen(function* () {
            const { code } = yield* Requested
            assert.match(code, CODE_ALPHABET)
          }),
        )

        it.effect('picks a different code each time', () =>
          Effect.gen(function* () {
            const first = yield* Requested
            const again = yield* pairingCodeRequest(
              '15551234567',
              fixedCreds,
              defaultConfig,
            )
            assert.notStrictEqual(again.code, first.code)
          }),
        )

        it.effect('remembers the code and the number in the credentials', () =>
          Effect.gen(function* () {
            const { code, creds } = yield* Requested
            assert.strictEqual(creds.pairingCode, code)
            assert.deepStrictEqual(creds.me, {
              id: '15551234567@s.whatsapp.net',
              name: '~',
            })
            // The rest is unchanged.
            assert.deepStrictEqual(
              { ...creds, pairingCode: undefined, me: undefined },
              { ...fixedCreds, pairingCode: undefined, me: undefined },
            )
          }),
        )

        it.effect('builds the companion_hello stanza', () =>
          Effect.gen(function* () {
            const { node: stanza, creds } = yield* Requested
            assert.strictEqual(stanza.tag, 'iq')
            assert.deepStrictEqual(stanza.attrs, {
              to: 's.whatsapp.net',
              type: 'set',
              xmlns: 'md',
            })

            const content = stanza.content as ReadonlyArray<BinaryNode>
            assert.strictEqual(content.length, 1)
            const reg = content[0]
            assert.strictEqual(reg?.tag, 'link_code_companion_reg')
            assert.deepStrictEqual(reg?.attrs, {
              jid: creds.me?.id,
              stage: 'companion_hello',
              should_show_push_notification: 'true',
            })

            const parts = reg?.content as ReadonlyArray<BinaryNode>
            assert.deepStrictEqual(
              parts.map(part => part.tag),
              [
                'link_code_pairing_wrapped_companion_ephemeral_pub',
                'companion_server_auth_key_pub',
                'companion_platform_id',
                'companion_platform_display',
                'link_code_pairing_nonce',
              ],
            )
            assert.isTrue(
              equals(
                parts[1]?.content as Uint8Array,
                fixedCreds.noiseKey.publicKey,
              ),
            )
            assert.strictEqual(parts[2]?.content, '1')
            assert.strictEqual(parts[3]?.content, 'Chrome (Mac OS)')
            assert.strictEqual(parts[4]?.content, '0')
          }),
        )

        it.effect('lets the phone unwrap the key with the typed code', () =>
          Effect.gen(function* () {
            const { code, node: stanza } = yield* Requested
            const wrapped = wrappedKeyOf(stanza)
            assert.strictEqual(wrapped.length, 32 + 16 + 32)

            // The phone's side, from the primitives.
            const salt = wrapped.slice(0, 32)
            const iv = wrapped.slice(32, 48)
            const key = pbkdf2Sha256(utf8.encode(code), salt, 2 << 16, 32)
            const ephemeral = aesCtr(key, iv, wrapped.slice(48))
            assert.isTrue(
              equals(ephemeral, fixedCreds.pairingEphemeralKeyPair.publicKey),
            )
            assert.isTrue(
              equals(
                unwrapEphemeralKey(code, wrapped),
                fixedCreds.pairingEphemeralKeyPair.publicKey,
              ),
            )
            // A wrong code yields garbage, not the key.
            assert.isFalse(
              equals(
                unwrapEphemeralKey('AAAAAAAA', wrapped),
                fixedCreds.pairingEphemeralKeyPair.publicKey,
              ),
            )
          }),
        )

        it.effect('derives the wrapping key like WebCrypto PBKDF2 does', () =>
          Effect.gen(function* () {
            const { code, node: stanza } = yield* Requested
            const salt = wrappedKeyOf(stanza).slice(0, 32)

            const viaSubtle = yield* Effect.promise(async () => {
              const material = await globalThis.crypto.subtle.importKey(
                'raw',
                utf8.encode(code),
                'PBKDF2',
                false,
                ['deriveBits'],
              )
              const bits = await globalThis.crypto.subtle.deriveBits(
                { name: 'PBKDF2', salt, iterations: 2 << 16, hash: 'SHA-256' },
                material,
                256,
              )
              return new Uint8Array(bits)
            })
            assert.strictEqual(
              hex(viaSubtle),
              hex(pbkdf2Sha256(utf8.encode(code), salt, 2 << 16, 32)),
            )
          }),
        )

        it.effect('strips formatting from the phone number', () =>
          Effect.gen(function* () {
            const { creds } = yield* pairingCodeRequest(
              '+55 (11) 91234-5678',
              fixedCreds,
              defaultConfig,
            )
            assert.strictEqual(creds.me?.id, '5511912345678@s.whatsapp.net')
          }),
        )

        it.effect('accepts an explicit stanza id', () =>
          Effect.gen(function* () {
            const { node: stanza } = yield* pairingCodeRequest(
              '15551234567',
              fixedCreds,
              defaultConfig,
              { id: 'my-id' },
            )
            assert.strictEqual(stanza.attrs.id, 'my-id')
          }),
        )

        it.effect('describes the configured browser', () =>
          Effect.gen(function* () {
            const { node: stanza } = yield* pairingCodeRequest(
              '15551234567',
              fixedCreds,
              withBrowser(['Windows', 'Desktop', '10']),
            )
            const reg = (stanza.content as ReadonlyArray<BinaryNode>)[0]
            const parts = reg?.content as ReadonlyArray<BinaryNode>
            assert.strictEqual(parts[2]?.content, '8')
            assert.strictEqual(parts[3]?.content, 'Desktop (Windows)')
          }),
        )
      },
    )
  })
})
