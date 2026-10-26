import { Option } from 'effect'

import type { AuthCreds } from './AuthCreds'
import type { WhatsAppConfigService } from './Config'
import { md5 } from './Crypto'
import * as Jid from './Jid'
import { encodeBigEndian } from './internal/bytes'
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
import type { UserAgent, WebInfo } from './proto/ClientPayload'

/**
 * The `ClientPayload` a companion sends inside `ClientFinish`, as encoded
 * bytes ready for `NoiseInitiator.processServerHello`. Two flavours exist:
 *
 * - {@link registrationPayload} for a device that is not paired yet; it
 *   carries the Signal registration data the phone needs to link it.
 * - {@link loginPayload} for a paired device; it only names the account.
 *
 * Both are pure: the same credentials and configuration always give the same
 * bytes.
 *
 * @module
 */

const utf8 = new TextEncoder()

/** `DeviceProps.version`: the companion protocol version, not WhatsApp Web's. */
const COMPANION_VERSION = { primary: 10, secondary: 15, tertiary: 7 } as const

/** Signal's key-bundle type byte, sent as `eKeytype`. */
const KEY_BUNDLE_TYPE = Uint8Array.of(0x05)

const userAgent = (config: WhatsAppConfigService): UserAgent => ({
  platform: Platform.WEB,
  appVersion: {
    primary: config.version[0],
    secondary: config.version[1],
    tertiary: config.version[2],
  },
  mcc: '000',
  mnc: '000',
  osVersion: '0.1',
  device: 'Desktop',
  osBuildNumber: '0.1',
  releaseChannel: ReleaseChannel.RELEASE,
  localeLanguageIso6391: 'en',
  localeCountryIso31661Alpha2: config.countryCode,
})

/** Desktop apps announce their OS when they ask for the full history. */
const desktopSubPlatforms: Readonly<Record<string, WebSubPlatform>> = {
  'Mac OS': WebSubPlatform.DARWIN,
  Windows: WebSubPlatform.WIN32,
}

const webSubPlatform = ({
  browser,
  syncFullHistory,
}: WhatsAppConfigService): WebSubPlatform => {
  const [os, name] = browser
  const desktop = syncFullHistory && name === 'Desktop'
  return (
    (desktop ? desktopSubPlatforms[os] : undefined) ??
    WebSubPlatform.WEB_BROWSER
  )
}

const webInfo = (config: WhatsAppConfigService): WebInfo => ({
  webSubPlatform: webSubPlatform(config),
})

const basePayload = (config: WhatsAppConfigService): ClientPayload => ({
  connectType: ConnectType.WIFI_UNKNOWN,
  connectReason: ConnectReason.USER_ACTIVATED,
  userAgent: userAgent(config),
  webInfo: webInfo(config),
})

const isPlatformTypeName = (name: string): name is keyof typeof PlatformType =>
  Object.hasOwn(PlatformType, name)

/** `DeviceProps.PlatformType` for a browser name; unknown browsers read as Chrome. */
const platformType = (browser: string): PlatformType => {
  const name = browser.toUpperCase()
  return isPlatformTypeName(name) && PlatformType[name] !== PlatformType.UNKNOWN
    ? PlatformType[name]
    : PlatformType.CHROME
}

/** The history-sync capabilities Baileys announces, which the phone honours. */
const historySyncConfig = {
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
} as const

const deviceProps = (config: WhatsAppConfigService): Uint8Array =>
  DeviceProps.encode({
    os: config.browser[0],
    platformType: platformType(config.browser[1]),
    requireFullSync: config.syncFullHistory,
    historySyncConfig,
    version: COMPANION_VERSION,
  })

/**
 * MD5 of the dotted WhatsApp Web version (`2.3000.1043857760`), which the
 * server compares against the versions it still serves.
 */
const buildHash = (config: WhatsAppConfigService): Uint8Array =>
  md5(utf8.encode(config.version.join('.')))

/**
 * The payload of a device that is not linked yet (`passive: false`). Its
 * `devicePairingData` hands the phone the registration id, the identity key and
 * the signed pre-key it needs to add this device to the account.
 */
export const registrationPayload = (
  creds: AuthCreds,
  config: WhatsAppConfigService,
): Uint8Array =>
  ClientPayload.encode({
    ...basePayload(config),
    passive: false,
    pull: false,
    devicePairingData: {
      eRegid: encodeBigEndian(creds.registrationId, 4),
      eKeytype: KEY_BUNDLE_TYPE,
      eIdent: creds.signedIdentityKey.publicKey,
      eSkeyId: encodeBigEndian(creds.signedPreKey.keyId, 3),
      eSkeyVal: creds.signedPreKey.keyPair.publicKey,
      eSkeySig: creds.signedPreKey.signature,
      buildHash: buildHash(config),
      deviceProps: deviceProps(config),
    },
  })

const DIGITS = /^\d+$/

/**
 * The payload of a linked device (`passive: true, pull: true`), naming the
 * account by the phone number and device index in `me.id`
 * (`15551234567:7@s.whatsapp.net`). An id that is not a JID with a numeric
 * user leaves `username` out, which the server rejects; `Connection` checks
 * the id before it gets here.
 */
export const loginPayload = (
  me: Pick<NonNullable<AuthCreds['me']>, 'id'>,
  config: WhatsAppConfigService,
): Uint8Array => {
  const jid = Jid.decode(me.id)
  const user = Option.filter(
    Option.map(jid, ({ user }) => user),
    value => DIGITS.test(value),
  )
  const device = Option.flatMap(jid, ({ device }) =>
    Option.fromUndefinedOr(device),
  )
  return ClientPayload.encode({
    ...basePayload(config),
    passive: true,
    pull: true,
    ...(Option.isSome(user) ? { username: BigInt(user.value) } : {}),
    ...(Option.isSome(device) ? { device: device.value } : {}),
    lidDbMigrated: false,
  })
}
