import * as Protobuf from '../Protobuf'

/**
 * The login/registration payload sent inside the Noise handshake, and the
 * device description embedded in it, from `WAProto.proto`. Nested messages and
 * enums are exported flat (`UserAgent`, `Platform`). `UserAgent.AppVersion` and
 * `DeviceProps.AppVersion` are identical on the wire, so both share `AppVersion`.
 */

export const AccountType = {
  DEFAULT: 0,
  GUEST: 1,
} as const
export type AccountType = (typeof AccountType)[keyof typeof AccountType]

export const ConnectReason = {
  PUSH: 0,
  USER_ACTIVATED: 1,
  SCHEDULED: 2,
  ERROR_RECONNECT: 3,
  NETWORK_SWITCH: 4,
  PING_RECONNECT: 5,
  UNKNOWN: 6,
} as const
export type ConnectReason = (typeof ConnectReason)[keyof typeof ConnectReason]

export const ConnectType = {
  CELLULAR_UNKNOWN: 0,
  WIFI_UNKNOWN: 1,
  CELLULAR_EDGE: 100,
  CELLULAR_IDEN: 101,
  CELLULAR_UMTS: 102,
  CELLULAR_EVDO: 103,
  CELLULAR_GPRS: 104,
  CELLULAR_HSDPA: 105,
  CELLULAR_HSUPA: 106,
  CELLULAR_HSPA: 107,
  CELLULAR_CDMA: 108,
  CELLULAR_1XRTT: 109,
  CELLULAR_EHRPD: 110,
  CELLULAR_LTE: 111,
  CELLULAR_HSPAP: 112,
} as const
export type ConnectType = (typeof ConnectType)[keyof typeof ConnectType]

export const DNSResolutionMethod = {
  SYSTEM: 0,
  GOOGLE: 1,
  HARDCODED: 2,
  OVERRIDE: 3,
  FALLBACK: 4,
  MNS: 5,
} as const
export type DNSResolutionMethod =
  (typeof DNSResolutionMethod)[keyof typeof DNSResolutionMethod]

export const IOSAppExtension = {
  SHARE_EXTENSION: 0,
  SERVICE_EXTENSION: 1,
  INTENTS_EXTENSION: 2,
} as const
export type IOSAppExtension =
  (typeof IOSAppExtension)[keyof typeof IOSAppExtension]

export const Product = {
  WHATSAPP: 0,
  MESSENGER: 1,
  INTEROP: 2,
  INTEROP_MSGR: 3,
  WHATSAPP_LID: 4,
} as const
export type Product = (typeof Product)[keyof typeof Product]

export const TrafficAnonymization = {
  OFF: 0,
  STANDARD: 1,
} as const
export type TrafficAnonymization =
  (typeof TrafficAnonymization)[keyof typeof TrafficAnonymization]

export const DeviceType = {
  PHONE: 0,
  TABLET: 1,
  DESKTOP: 2,
  WEARABLE: 3,
  VR: 4,
} as const
export type DeviceType = (typeof DeviceType)[keyof typeof DeviceType]

export const Platform = {
  ANDROID: 0,
  IOS: 1,
  WINDOWS_PHONE: 2,
  BLACKBERRY: 3,
  BLACKBERRYX: 4,
  S40: 5,
  S60: 6,
  PYTHON_CLIENT: 7,
  TIZEN: 8,
  ENTERPRISE: 9,
  SMB_ANDROID: 10,
  KAIOS: 11,
  SMB_IOS: 12,
  WINDOWS: 13,
  WEB: 14,
  PORTAL: 15,
  GREEN_ANDROID: 16,
  GREEN_IPHONE: 17,
  BLUE_ANDROID: 18,
  BLUE_IPHONE: 19,
  FBLITE_ANDROID: 20,
  MLITE_ANDROID: 21,
  IGLITE_ANDROID: 22,
  PAGE: 23,
  MACOS: 24,
  OCULUS_MSG: 25,
  OCULUS_CALL: 26,
  MILAN: 27,
  CAPI: 28,
  WEAROS: 29,
  ARDEVICE: 30,
  VRDEVICE: 31,
  BLUE_WEB: 32,
  IPAD: 33,
  TEST: 34,
  SMART_GLASSES: 35,
  BLUE_VR: 36,
  AR_WRIST: 37,
} as const
export type Platform = (typeof Platform)[keyof typeof Platform]

export const ReleaseChannel = {
  RELEASE: 0,
  BETA: 1,
  ALPHA: 2,
  DEBUG: 3,
} as const
export type ReleaseChannel =
  (typeof ReleaseChannel)[keyof typeof ReleaseChannel]

export const WebSubPlatform = {
  WEB_BROWSER: 0,
  APP_STORE: 1,
  WIN_STORE: 2,
  DARWIN: 3,
  WIN32: 4,
  WIN_HYBRID: 5,
} as const
export type WebSubPlatform =
  (typeof WebSubPlatform)[keyof typeof WebSubPlatform]

export const PlatformType = {
  UNKNOWN: 0,
  CHROME: 1,
  FIREFOX: 2,
  IE: 3,
  OPERA: 4,
  SAFARI: 5,
  EDGE: 6,
  DESKTOP: 7,
  IPAD: 8,
  ANDROID_TABLET: 9,
  OHANA: 10,
  ALOHA: 11,
  CATALINA: 12,
  TCL_TV: 13,
  IOS_PHONE: 14,
  IOS_CATALYST: 15,
  ANDROID_PHONE: 16,
  ANDROID_AMBIGUOUS: 17,
  WEAR_OS: 18,
  AR_WRIST: 19,
  AR_DEVICE: 20,
  UWP: 21,
  VR: 22,
  CLOUD_API: 23,
  SMARTGLASSES: 24,
} as const
export type PlatformType = (typeof PlatformType)[keyof typeof PlatformType]

export const AppVersion = Protobuf.message('AppVersion', {
  primary: Protobuf.uint32(1),
  secondary: Protobuf.uint32(2),
  tertiary: Protobuf.uint32(3),
  quaternary: Protobuf.uint32(4),
  quinary: Protobuf.uint32(5),
})
export type AppVersion = Protobuf.Type<typeof AppVersion>

export const UserAgent = Protobuf.message('ClientPayload.UserAgent', {
  platform: Protobuf.enum_(1, Platform),
  appVersion: Protobuf.message_(2, AppVersion),
  mcc: Protobuf.string(3),
  mnc: Protobuf.string(4),
  osVersion: Protobuf.string(5),
  manufacturer: Protobuf.string(6),
  device: Protobuf.string(7),
  osBuildNumber: Protobuf.string(8),
  phoneId: Protobuf.string(9),
  releaseChannel: Protobuf.enum_(10, ReleaseChannel),
  localeLanguageIso6391: Protobuf.string(11),
  localeCountryIso31661Alpha2: Protobuf.string(12),
  deviceBoard: Protobuf.string(13),
  deviceExpId: Protobuf.string(14),
  deviceType: Protobuf.enum_(15, DeviceType),
  deviceModelType: Protobuf.string(16),
})
export type UserAgent = Protobuf.Type<typeof UserAgent>

export const WebdPayload = Protobuf.message(
  'ClientPayload.WebInfo.WebdPayload',
  {
    usesParticipantInKey: Protobuf.bool(1),
    supportsStarredMessages: Protobuf.bool(2),
    supportsDocumentMessages: Protobuf.bool(3),
    supportsUrlMessages: Protobuf.bool(4),
    supportsMediaRetry: Protobuf.bool(5),
    supportsE2EImage: Protobuf.bool(6),
    supportsE2EVideo: Protobuf.bool(7),
    supportsE2EAudio: Protobuf.bool(8),
    supportsE2EDocument: Protobuf.bool(9),
    documentTypes: Protobuf.string(10),
    features: Protobuf.bytes(11),
  },
)
export type WebdPayload = Protobuf.Type<typeof WebdPayload>

export const WebInfo = Protobuf.message('ClientPayload.WebInfo', {
  refToken: Protobuf.string(1),
  version: Protobuf.string(2),
  webdPayload: Protobuf.message_(3, WebdPayload),
  webSubPlatform: Protobuf.enum_(4, WebSubPlatform),
})
export type WebInfo = Protobuf.Type<typeof WebInfo>

/** `eRegid` is the 4-byte big-endian registration id, `eKeytype` is `[5]`, and so on. */
export const DevicePairingRegistrationData = Protobuf.message(
  'ClientPayload.DevicePairingRegistrationData',
  {
    eRegid: Protobuf.bytes(1),
    eKeytype: Protobuf.bytes(2),
    eIdent: Protobuf.bytes(3),
    eSkeyId: Protobuf.bytes(4),
    eSkeyVal: Protobuf.bytes(5),
    eSkeySig: Protobuf.bytes(6),
    buildHash: Protobuf.bytes(7),
    deviceProps: Protobuf.bytes(8),
  },
)
export type DevicePairingRegistrationData = Protobuf.Type<
  typeof DevicePairingRegistrationData
>

export const DNSSource = Protobuf.message('ClientPayload.DNSSource', {
  dnsMethod: Protobuf.enum_(15, DNSResolutionMethod),
  appCached: Protobuf.bool(16),
})
export type DNSSource = Protobuf.Type<typeof DNSSource>

export const InteropData = Protobuf.message('ClientPayload.InteropData', {
  accountId: Protobuf.uint64(1),
  token: Protobuf.bytes(2),
  enableReadReceipts: Protobuf.bool(3),
})
export type InteropData = Protobuf.Type<typeof InteropData>

export const ClientPayload = Protobuf.message('ClientPayload', {
  username: Protobuf.uint64(1),
  passive: Protobuf.bool(3),
  userAgent: Protobuf.message_(5, UserAgent),
  webInfo: Protobuf.message_(6, WebInfo),
  pushName: Protobuf.string(7),
  sessionId: Protobuf.sfixed32(9),
  shortConnect: Protobuf.bool(10),
  connectType: Protobuf.enum_(12, ConnectType),
  connectReason: Protobuf.enum_(13, ConnectReason),
  shards: Protobuf.repeated(Protobuf.int32(14)),
  dnsSource: Protobuf.message_(15, DNSSource),
  connectAttemptCount: Protobuf.uint32(16),
  device: Protobuf.uint32(18),
  devicePairingData: Protobuf.message_(19, DevicePairingRegistrationData),
  product: Protobuf.enum_(20, Product),
  fbCat: Protobuf.bytes(21),
  fbUserAgent: Protobuf.bytes(22),
  oc: Protobuf.bool(23),
  lc: Protobuf.int32(24),
  iosAppExtension: Protobuf.enum_(30, IOSAppExtension),
  fbAppId: Protobuf.uint64(31),
  fbDeviceId: Protobuf.bytes(32),
  pull: Protobuf.bool(33),
  paddingBytes: Protobuf.bytes(34),
  yearClass: Protobuf.int32(36),
  memClass: Protobuf.int32(37),
  interopData: Protobuf.message_(38, InteropData),
  trafficAnonymization: Protobuf.enum_(40, TrafficAnonymization),
  lidDbMigrated: Protobuf.bool(41),
  accountType: Protobuf.enum_(42, AccountType),
  connectionSequenceInfo: Protobuf.sfixed32(43),
  paaLink: Protobuf.bool(44),
  preacksCount: Protobuf.int32(45),
  processingQueueSize: Protobuf.int32(46),
})
export type ClientPayload = Protobuf.Type<typeof ClientPayload>

export const HistorySyncConfig = Protobuf.message(
  'DeviceProps.HistorySyncConfig',
  {
    fullSyncDaysLimit: Protobuf.uint32(1),
    fullSyncSizeMbLimit: Protobuf.uint32(2),
    storageQuotaMb: Protobuf.uint32(3),
    inlineInitialPayloadInE2EeMsg: Protobuf.bool(4),
    recentSyncDaysLimit: Protobuf.uint32(5),
    supportCallLogHistory: Protobuf.bool(6),
    supportBotUserAgentChatHistory: Protobuf.bool(7),
    supportCagReactionsAndPolls: Protobuf.bool(8),
    supportBizHostedMsg: Protobuf.bool(9),
    supportRecentSyncChunkMessageCountTuning: Protobuf.bool(10),
    supportHostedGroupMsg: Protobuf.bool(11),
    supportFbidBotChatHistory: Protobuf.bool(12),
    supportAddOnHistorySyncMigration: Protobuf.bool(13),
    supportMessageAssociation: Protobuf.bool(14),
    supportGroupHistory: Protobuf.bool(15),
    onDemandReady: Protobuf.bool(16),
    supportGuestChat: Protobuf.bool(17),
    completeOnDemandReady: Protobuf.bool(18),
    thumbnailSyncDaysLimit: Protobuf.uint32(19),
  },
)
export type HistorySyncConfig = Protobuf.Type<typeof HistorySyncConfig>

export const DeviceProps = Protobuf.message('DeviceProps', {
  os: Protobuf.string(1),
  version: Protobuf.message_(2, AppVersion),
  platformType: Protobuf.enum_(3, PlatformType),
  requireFullSync: Protobuf.bool(4),
  historySyncConfig: Protobuf.message_(5, HistorySyncConfig),
})
export type DeviceProps = Protobuf.Type<typeof DeviceProps>
