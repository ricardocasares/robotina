// Shared schemas and configuration
export { Bytes, KeyPair, SignedKeyPair } from './Types'
export {
  WA_ROOT_PUBLIC_KEY,
  WhatsAppConfig,
  defaultConfig,
  withConfig,
} from './Config'
export type {
  BrowserDescription,
  Version,
  WhatsAppConfigService,
} from './Config'

// Wire protocol building blocks, exported as namespaces (`Jid.decode`,
// `BinaryNode.child`, `BinaryCodec.encode`, ...)
export * as BinaryCodec from './BinaryCodec'
export * as BinaryNode from './BinaryNode'
export * as Crypto from './Crypto'
export * as FrameCodec from './FrameCodec'
export * as Jid from './Jid'
export * as Noise from './Noise'
export * as Proto from './proto'
export * as Protobuf from './Protobuf'
export * as SenderKey from './SenderKey'
export * as SignalSession from './SignalSession'

// Credentials, storage and the Signal repository
export { Account, AuthCreds, Me, MessageKey, SignalIdentity } from './AuthCreds'
export { AuthStore, AuthStoreError, KeyKind, LtHashState } from './AuthStore'
export type { KeyData, KeyValue } from './AuthStore'
export {
  MessageMatch,
  MessageStore,
  MessageStoreError,
  MessageStoreSummary,
  StoredMessage,
} from './MessageStore'
export {
  SignalError,
  SignalRepository,
  senderKeyName,
  signalAddress,
} from './SignalRepository'
export type { PreKeyBundle, SignalAddress } from './SignalRepository'

// Events and connection state
export {
  ConnectionState,
  DisconnectReason,
  WhatsAppEvent,
  isLoggedOutCode,
} from './Events'

// The live connection and the pieces of the login flow
export {
  Connection,
  ConnectionError,
  IqError,
  webSocketUrl,
} from './Connection'
export type { ConnectionService, Disconnect, QueryOptions } from './Connection'
export * as Login from './Login'
export * as Pairing from './Pairing'
export * as PreKeys from './PreKeys'
export * as WebVersion from './WebVersion'

// Messaging
export * as Groups from './Groups'
export * as Messages from './Messages'
export { SendError, WhatsAppClient } from './WhatsAppClient'
export type {
  DownloadMediaOptions,
  RequestHistoryOptions,
  SendMediaOptions,
  SendMessageOptions,
  SendTextOptions,
  WhatsAppClientService,
} from './WhatsAppClient'

// App-state sync: the collections every device of the account shares, the
// changes they carry (`AppState.Action`) and the changes a consumer makes
// (`AppState.ChatModification`, for `WhatsAppClient.modifyChat`).
export * as AppState from './AppState'
export * as LtHash from './LtHash'

// Media (upload, download, re-upload requests) and history sync. The CDN
// client needs an `HttpClient.HttpClient`, for example `FetchHttpClient.layer`.
export {
  DEFAULT_MIMETYPES,
  Media,
  MediaError,
  mediaContent,
  mediaMessage,
  mediaTypeAttr,
  mediaTypeOf,
} from './Media'
export type {
  MediaContent,
  MediaInput,
  MediaKind,
  MediaReference,
  MediaService,
  MediaSubMessage,
  MediaTypeAttr,
  Uploaded,
} from './Media'
export * as HistorySync from './HistorySync'
export * as MediaCrypto from './MediaCrypto'
