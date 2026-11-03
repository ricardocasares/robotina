import { Result } from 'effect'
import { Hex } from 'effect/encoding'

import { assert, describe, it } from '@effect/vitest'

import type { AuthCreds } from './AuthCreds'
import { defaultConfig } from './Config'
import type { WhatsAppConfigService } from './Config'
import { loginPayload, registrationPayload } from './Login'
import {
  ClientPayload,
  ConnectReason,
  ConnectType,
  DeviceProps,
  Platform,
  PlatformType,
  ReleaseChannel,
  WebSubPlatform,
} from './proto/ClientPayload'

const filled = (length: number, value: number): Uint8Array =>
  new Uint8Array(length).fill(value)

/** Fixed credentials, so every expectation below is a literal. */
const creds: AuthCreds = {
  noiseKey: { publicKey: filled(32, 1), privateKey: filled(32, 2) },
  pairingEphemeralKeyPair: {
    publicKey: filled(32, 3),
    privateKey: filled(32, 4),
  },
  signedIdentityKey: { publicKey: filled(32, 5), privateKey: filled(32, 6) },
  signedPreKey: {
    keyId: 0x010203,
    keyPair: { publicKey: filled(32, 7), privateKey: filled(32, 8) },
    signature: filled(64, 9),
  },
  registrationId: 12_345,
  advSecretKey: filled(32, 10),
  nextPreKeyId: 1,
  firstUnuploadedPreKeyId: 1,
  signalIdentities: [],
  registered: false,
  processedHistoryMessages: [],
  accountSyncCounter: 0,
}

const withConfig = (patch: Partial<WhatsAppConfigService>) => ({
  ...defaultConfig,
  ...patch,
})

const decodePayload = (bytes: Uint8Array): ClientPayload => {
  const decoded = ClientPayload.decode(bytes)
  if (Result.isFailure(decoded)) return assert.fail(decoded.failure.message)
  return decoded.success
}

const decodeDeviceProps = (bytes: Uint8Array | undefined): DeviceProps => {
  if (bytes === undefined) return assert.fail('deviceProps is missing')
  const decoded = DeviceProps.decode(bytes)
  if (Result.isFailure(decoded)) return assert.fail(decoded.failure.message)
  return decoded.success
}

const hex = (bytes: Uint8Array | undefined): string | undefined =>
  bytes === undefined ? undefined : Hex.encode(bytes)

describe('registrationPayload', () => {
  const payload = decodePayload(registrationPayload(creds, defaultConfig))

  it('is a non-passive, non-pulling activation over wifi', () => {
    assert.strictEqual(payload.passive, false)
    assert.strictEqual(payload.pull, false)
    assert.strictEqual(payload.connectType, ConnectType.WIFI_UNKNOWN)
    assert.strictEqual(payload.connectReason, ConnectReason.USER_ACTIVATED)
  })

  it('does not name an account', () => {
    assert.isUndefined(payload.username)
    assert.isUndefined(payload.device)
    assert.isUndefined(payload.lidDbMigrated)
  })

  it('describes the web user agent from the configuration', () => {
    assert.deepStrictEqual(payload.userAgent, {
      platform: Platform.WEB,
      appVersion: { primary: 2, secondary: 3000, tertiary: 1052855845 },
      mcc: '000',
      mnc: '000',
      osVersion: '0.1',
      device: 'Desktop',
      osBuildNumber: '0.1',
      releaseChannel: ReleaseChannel.RELEASE,
      localeLanguageIso6391: 'en',
      localeCountryIso31661Alpha2: 'US',
    })
    assert.deepStrictEqual(payload.webInfo, {
      webSubPlatform: WebSubPlatform.WEB_BROWSER,
    })
  })

  it('carries the Signal registration data', () => {
    const pairing = payload.devicePairingData
    assert.isDefined(pairing)
    // 12345 = 0x00003039 (u32 BE), key id 0x010203 (u24 BE), key type 0x05.
    assert.strictEqual(hex(pairing?.eRegid), '00003039')
    assert.strictEqual(hex(pairing?.eKeytype), '05')
    assert.strictEqual(hex(pairing?.eIdent), '05'.repeat(32))
    assert.strictEqual(hex(pairing?.eSkeyId), '010203')
    assert.strictEqual(hex(pairing?.eSkeyVal), '07'.repeat(32))
    assert.strictEqual(hex(pairing?.eSkeySig), '09'.repeat(64))
  })

  it('hashes the dotted WhatsApp Web version with MD5', () => {
    // md5("2.3000.1052855845"), computed independently with hashlib.
    assert.strictEqual(
      hex(payload.devicePairingData?.buildHash),
      '8194d4d2458c7ae4dcac47db64601509',
    )
    const other = decodePayload(
      registrationPayload(creds, withConfig({ version: [2, 3000, 1] })),
    )
    assert.strictEqual(
      hex(other.devicePairingData?.buildHash),
      '236487c02d95b982c2cdc3c6e961e0e3',
    )
  })

  it('announces the companion device and its history sync wishes', () => {
    const props = decodeDeviceProps(payload.devicePairingData?.deviceProps)
    assert.strictEqual(props.os, 'Mac OS')
    assert.strictEqual(props.platformType, PlatformType.CHROME)
    assert.isFalse(props.requireFullSync)
    assert.deepStrictEqual(props.version, {
      primary: 10,
      secondary: 15,
      tertiary: 7,
    })
    assert.deepStrictEqual(props.historySyncConfig, {
      storageQuotaMb: 10240,
      inlineInitialPayloadInE2EeMsg: true,
      supportCallLogHistory: false,
      supportBotUserAgentChatHistory: true,
      supportCagReactionsAndPolls: true,
      supportBizHostedMsg: true,
      supportRecentSyncChunkMessageCountTuning: true,
      supportHostedGroupMsg: true,
      supportFbidBotChatHistory: true,
      supportMessageAssociation: true,
      supportGroupHistory: false,
    })
  })

  it('is deterministic', () => {
    assert.deepStrictEqual(
      registrationPayload(creds, defaultConfig),
      registrationPayload(creds, defaultConfig),
    )
  })

  describe('follows the configuration', () => {
    const propsFor = (patch: Partial<WhatsAppConfigService>) =>
      decodeDeviceProps(
        decodePayload(registrationPayload(creds, withConfig(patch)))
          .devicePairingData?.deviceProps,
      )

    it.each([
      ['Chrome', PlatformType.CHROME],
      ['Firefox', PlatformType.FIREFOX],
      ['Safari', PlatformType.SAFARI],
      ['Edge', PlatformType.EDGE],
      ['Opera', PlatformType.OPERA],
      ['Desktop', PlatformType.DESKTOP],
      ['Konqueror', PlatformType.CHROME],
    ] as const)('maps the browser %s to platform type %i', (browser, type) => {
      assert.strictEqual(
        propsFor({ browser: ['Linux', browser, '1'] }).platformType,
        type,
      )
    })

    it('copies the OS and full-sync preference into DeviceProps', () => {
      const props = propsFor({
        browser: ['Ubuntu', 'Chrome', '22.04'],
        syncFullHistory: true,
      })
      assert.strictEqual(props.os, 'Ubuntu')
      assert.isTrue(props.requireFullSync)
    })

    it('uses the configured version and country', () => {
      const custom = decodePayload(
        registrationPayload(
          creds,
          withConfig({ version: [3, 4, 5], countryCode: 'BR' }),
        ),
      )
      assert.deepStrictEqual(custom.userAgent?.appVersion, {
        primary: 3,
        secondary: 4,
        tertiary: 5,
      })
      assert.strictEqual(custom.userAgent?.localeCountryIso31661Alpha2, 'BR')
    })

    const subPlatform = (patch: Partial<WhatsAppConfigService>) =>
      decodePayload(registrationPayload(creds, withConfig(patch))).webInfo
        ?.webSubPlatform

    it('reports a desktop OS only when syncing the full history', () => {
      assert.strictEqual(
        subPlatform({
          browser: ['Mac OS', 'Desktop', '14'],
          syncFullHistory: true,
        }),
        WebSubPlatform.DARWIN,
      )
      assert.strictEqual(
        subPlatform({
          browser: ['Windows', 'Desktop', '10'],
          syncFullHistory: true,
        }),
        WebSubPlatform.WIN32,
      )
      assert.strictEqual(
        subPlatform({
          browser: ['Mac OS', 'Desktop', '14'],
          syncFullHistory: false,
        }),
        WebSubPlatform.WEB_BROWSER,
      )
      assert.strictEqual(
        subPlatform({
          browser: ['Mac OS', 'Chrome', '14'],
          syncFullHistory: true,
        }),
        WebSubPlatform.WEB_BROWSER,
      )
      assert.strictEqual(
        subPlatform({
          browser: ['Linux', 'Desktop', '6'],
          syncFullHistory: true,
        }),
        WebSubPlatform.WEB_BROWSER,
      )
    })
  })
})

describe('loginPayload', () => {
  const me = { id: '15551234567:7@s.whatsapp.net' }
  const payload = decodePayload(loginPayload(me, defaultConfig))

  it('is a passive pull that names the account and device', () => {
    assert.strictEqual(payload.passive, true)
    assert.strictEqual(payload.pull, true)
    assert.strictEqual(payload.username, 15551234567n)
    assert.strictEqual(payload.device, 7)
    assert.strictEqual(payload.lidDbMigrated, false)
    assert.strictEqual(payload.connectType, ConnectType.WIFI_UNKNOWN)
    assert.strictEqual(payload.connectReason, ConnectReason.USER_ACTIVATED)
  })

  it('carries no registration data', () => {
    assert.isUndefined(payload.devicePairingData)
  })

  it('shares the user agent and web info with the registration payload', () => {
    const registration = decodePayload(
      registrationPayload(creds, defaultConfig),
    )
    assert.deepStrictEqual(payload.userAgent, registration.userAgent)
    assert.deepStrictEqual(payload.webInfo, registration.webInfo)
  })

  it('leaves the device out for a JID without a device suffix', () => {
    const bare = decodePayload(
      loginPayload({ id: '15551234567@s.whatsapp.net' }, defaultConfig),
    )
    assert.strictEqual(bare.username, 15551234567n)
    assert.isUndefined(bare.device)
  })

  it('keeps phone numbers beyond 2^53 exact', () => {
    const big = decodePayload(
      loginPayload({ id: '9007199254740993:2@s.whatsapp.net' }, defaultConfig),
    )
    assert.strictEqual(big.username, 9007199254740993n)
  })

  it('leaves the username out when the id is not a numeric JID', () => {
    for (const id of ['not-a-jid', 'abc:1@s.whatsapp.net']) {
      assert.isUndefined(
        decodePayload(loginPayload({ id }, defaultConfig)).username,
        id,
      )
    }
  })
})
