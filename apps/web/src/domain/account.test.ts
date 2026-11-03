import { Option, Result } from 'effect'
import { describe, expect, test } from 'vitest'

import { Proto } from '@robotina/whatsapp'
import type { Account, AuthCreds } from '@robotina/whatsapp'

import { fromCreds, platformLabel } from './account'
import { fromInput } from './phoneNumber'

const bytes = (length: number, value: number) =>
  new Uint8Array(length).fill(value)

const keyPair = { publicKey: bytes(32, 1), privateKey: bytes(32, 2) }

/** Credentials with fixed key material, not yet linked to an account. */
const credsWith = (overrides: Partial<AuthCreds> = {}): AuthCreds => ({
  noiseKey: keyPair,
  pairingEphemeralKeyPair: keyPair,
  signedIdentityKey: keyPair,
  signedPreKey: { keyId: 1, keyPair, signature: bytes(64, 3) },
  registrationId: 1234,
  advSecretKey: bytes(32, 4),
  nextPreKeyId: 1,
  firstUnuploadedPreKeyId: 1,
  signalIdentities: [],
  registered: true,
  processedHistoryMessages: [],
  accountSyncCounter: 0,
  ...overrides,
})

const accountOf = (details: Uint8Array): Account => ({
  details,
  accountSignatureKey: bytes(32, 5),
  accountSignature: bytes(64, 6),
  deviceSignature: bytes(64, 7),
})

const identityBytes = (
  fields: Parameters<typeof Proto.ADVDeviceIdentity.encode>[0],
): Uint8Array => Proto.ADVDeviceIdentity.encode(fields)

const ME_ID = '5491112345678:12@s.whatsapp.net'

const linked = (overrides: Partial<AuthCreds> = {}): AuthCreds =>
  credsWith({ me: { id: ME_ID }, ...overrides })

const detailsOf = (creds: AuthCreds) => Option.getOrThrow(fromCreds(creds))

describe('fromCreds', () => {
  test('is None without an account in `me`', () => {
    expect(fromCreds(credsWith())).toStrictEqual(Option.none())
    expect(
      fromCreds(
        credsWith({
          platform: 'android',
          account: accountOf(identityBytes({ keyIndex: 1 })),
        }),
      ),
    ).toStrictEqual(Option.none())
  })

  test('keeps the device JID as stored', () => {
    expect(detailsOf(linked()).meId).toBe(ME_ID)
  })

  test('reads the number and the device number from a device JID', () => {
    const details = detailsOf(linked())

    expect(details.maybePhoneNumber).toStrictEqual(fromInput('5491112345678'))
    expect(details.maybeDevice).toStrictEqual(Option.some(12))
  })

  test('has no device number for a JID without a device', () => {
    const details = detailsOf(
      credsWith({ me: { id: '5491112345678@s.whatsapp.net' } }),
    )

    expect(details.maybePhoneNumber).toStrictEqual(fromInput('5491112345678'))
    expect(details.maybeDevice).toStrictEqual(Option.none())
  })

  test('treats device 0 as no device', () => {
    const details = detailsOf(
      credsWith({ me: { id: '5491112345678:0@s.whatsapp.net' } }),
    )

    expect(details.maybePhoneNumber).toStrictEqual(fromInput('5491112345678'))
    expect(details.maybeDevice).toStrictEqual(Option.none())
  })

  test('has no number when the JID is not a phone-number JID', () => {
    const details = detailsOf(
      credsWith({ me: { id: '123456789012345:7@lid' } }),
    )

    expect(details.meId).toBe('123456789012345:7@lid')
    expect(details.maybePhoneNumber).toStrictEqual(Option.none())
    expect(details.maybeDevice).toStrictEqual(Option.some(7))
  })

  test('survives a JID it cannot split', () => {
    const details = detailsOf(credsWith({ me: { id: 'not a jid' } }))

    expect(details.meId).toBe('not a jid')
    expect(details.maybePhoneNumber).toStrictEqual(Option.none())
    expect(details.maybeDevice).toStrictEqual(Option.none())
    expect(details.maybeLid).toStrictEqual(Option.none())
  })

  test('strips the device from the LID', () => {
    const details = detailsOf(
      credsWith({
        me: { id: ME_ID, lid: '123456789012345:12@lid' },
      }),
    )

    expect(details.maybeLid).toStrictEqual(Option.some('123456789012345@lid'))
  })

  test('keeps a LID that has no device as it is', () => {
    const details = detailsOf(
      credsWith({ me: { id: ME_ID, lid: '123456789012345@lid' } }),
    )

    expect(details.maybeLid).toStrictEqual(Option.some('123456789012345@lid'))
  })

  test('has no LID when the credentials name none or an empty one', () => {
    expect(detailsOf(linked()).maybeLid).toStrictEqual(Option.none())
    expect(
      detailsOf(credsWith({ me: { id: ME_ID, lid: '' } })).maybeLid,
    ).toStrictEqual(Option.none())
  })

  test('reads the name and the platform, leaving empty ones out', () => {
    const named = detailsOf(
      credsWith({ me: { id: ME_ID, name: 'Ana' }, platform: 'smba' }),
    )
    expect(named.maybeName).toStrictEqual(Option.some('Ana'))
    expect(named.maybePlatform).toStrictEqual(Option.some('smba'))

    const bare = detailsOf(linked())
    expect(bare.maybeName).toStrictEqual(Option.none())
    expect(bare.maybePlatform).toStrictEqual(Option.none())

    const empty = detailsOf(
      credsWith({ me: { id: ME_ID, name: '' }, platform: '' }),
    )
    expect(empty.maybeName).toStrictEqual(Option.none())
    expect(empty.maybePlatform).toStrictEqual(Option.none())
  })

  test('reads when and how the phone signed this device', () => {
    const details = detailsOf(
      linked({
        account: accountOf(
          identityBytes({
            rawId: 77,
            timestamp: 1_700_000_000n,
            keyIndex: 3,
            accountType: Proto.ADVEncryptionType.E2EE,
          }),
        ),
      }),
    )

    expect(details.maybeLinkedAt).toStrictEqual(Option.some(1_700_000_000))
    expect(details.maybeKeyIndex).toStrictEqual(Option.some(3))
    expect(details.isHosted).toBe(false)
  })

  test('keeps key index 0, which is a real index', () => {
    const details = detailsOf(
      linked({
        account: accountOf(
          identityBytes({ timestamp: 1_700_000_000n, keyIndex: 0 }),
        ),
      }),
    )

    expect(details.maybeKeyIndex).toStrictEqual(Option.some(0))
  })

  test('marks a hosted account', () => {
    const details = detailsOf(
      linked({
        account: accountOf(
          identityBytes({
            timestamp: 1_700_000_000n,
            keyIndex: 1,
            accountType: Proto.ADVEncryptionType.HOSTED,
          }),
        ),
      }),
    )

    expect(details.isHosted).toBe(true)
    expect(details.maybeLinkedAt).toStrictEqual(Option.some(1_700_000_000))
  })

  test('leaves what the identity does not carry as None', () => {
    const details = detailsOf(
      linked({ account: accountOf(identityBytes({ keyIndex: 5 })) }),
    )

    expect(details.maybeLinkedAt).toStrictEqual(Option.none())
    expect(details.maybeKeyIndex).toStrictEqual(Option.some(5))
    expect(details.isHosted).toBe(false)
  })

  test('has no linked time or key index without an account', () => {
    const details = detailsOf(linked())

    expect(details.maybeLinkedAt).toStrictEqual(Option.none())
    expect(details.maybeKeyIndex).toStrictEqual(Option.none())
    expect(details.isHosted).toBe(false)
  })

  test('does not throw on an account that does not decode', () => {
    // a length-delimited field whose length runs past the end
    const garbage = Uint8Array.of(0x0a, 0xff, 0xff, 0xff, 0xff, 0x0f)
    expect(Result.isFailure(Proto.ADVDeviceIdentity.decode(garbage))).toBe(true)

    const details = detailsOf(
      linked({ platform: 'android', account: accountOf(garbage) }),
    )

    expect(details.maybeLinkedAt).toStrictEqual(Option.none())
    expect(details.maybeKeyIndex).toStrictEqual(Option.none())
    expect(details.isHosted).toBe(false)
    // the rest still comes from the credentials
    expect(details.meId).toBe(ME_ID)
    expect(details.maybePlatform).toStrictEqual(Option.some('android'))
  })

  test('reads the protocol facts from the credentials', () => {
    const details = detailsOf(
      linked({
        registrationId: 4321,
        myAppStateKeyId: 'AAAAAHkq',
        processedHistoryMessages: [
          {
            key: { remoteJid: 'a@s.whatsapp.net', fromMe: false, id: '1' },
            messageTimestamp: 10,
          },
          {
            key: { remoteJid: 'b@s.whatsapp.net', fromMe: false, id: '2' },
            messageTimestamp: 20,
          },
          {
            key: { remoteJid: 'c@s.whatsapp.net', fromMe: true, id: '3' },
            messageTimestamp: 30,
          },
        ],
      }),
    )

    expect(details.registrationId).toBe(4321)
    expect(details.hasAppStateKeys).toBe(true)
    expect(details.processedHistoryChunks).toBe(3)
  })

  test('has no app-state keys or processed chunks on fresh credentials', () => {
    const details = detailsOf(linked())

    expect(details.registrationId).toBe(1234)
    expect(details.hasAppStateKeys).toBe(false)
    expect(details.processedHistoryChunks).toBe(0)
  })
})

describe('platformLabel', () => {
  test.each([
    ['android', 'Android'],
    ['iphone', 'iPhone'],
    ['ios', 'iPhone'],
    ['smba', 'WhatsApp Business on Android'],
    ['smbi', 'WhatsApp Business on iPhone'],
    ['web', 'WhatsApp Web'],
    ['desktop', 'Desktop'],
    ['windows', 'Desktop'],
    ['macos', 'Desktop'],
  ])('names %s as %s', (platform, label) => {
    expect(platformLabel(platform)).toBe(label)
  })

  test('ignores the case of the platform', () => {
    expect(platformLabel('Android')).toBe('Android')
    expect(platformLabel('IPHONE')).toBe('iPhone')
    expect(platformLabel('SMBA')).toBe('WhatsApp Business on Android')
    expect(platformLabel('MacOS')).toBe('Desktop')
  })

  test('capitalises the first letter of a platform it does not know', () => {
    expect(platformLabel('blackberry')).toBe('Blackberry')
    expect(platformLabel('Kaios')).toBe('Kaios')
    expect(platformLabel('')).toBe('')
  })
})
