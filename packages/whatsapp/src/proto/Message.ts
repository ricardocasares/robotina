import * as Protobuf from '../Protobuf'
import { ADVEncryptionType } from './Adv'

/**
 * The end-to-end message envelope (`Message`) and the pieces of it this client
 * reads and writes, from `WAProto.proto`. Only the fields the library uses are
 * defined; the others are skipped on decode.
 *
 * Nested messages and enums are exported flat (`ExtendedTextMessage`, not
 * `Message.ExtendedTextMessage`). Where a flat name would clash with another
 * module, the parent is prefixed: `MessageSenderKeyDistributionMessage` (the
 * `Message.SenderKeyDistributionMessage` wrapper, as opposed to the Signal body
 * in `Signal.ts`), `ProtocolMessageType`, `VideoAttribution`
 * (`VideoMessage.Attribution`), `MediaRetryResultType`
 * (`MediaRetryNotification.ResultType`), `WebMessageInfoStatus` and
 * `WebMessageInfoStubType`.
 *
 * `Message` is recursive (`deviceSentMessage`, `ephemeralMessage`, quoted
 * messages, ...). TypeScript cannot infer a constant from its own initializer,
 * so the `Message` interface is derived from `messageFields` and the constant
 * is annotated with it; the back-references use `Protobuf.lazy<Message>`.
 */

export const FontType = {
  SYSTEM: 0,
  SYSTEM_TEXT: 1,
  FB_SCRIPT: 2,
  SYSTEM_BOLD: 6,
  MORNINGBREEZE_REGULAR: 7,
  CALISTOGA_REGULAR: 8,
  EXO2_EXTRABOLD: 9,
  COURIERPRIME_BOLD: 10,
} as const
export type FontType = (typeof FontType)[keyof typeof FontType]

export const PreviewType = {
  NONE: 0,
  VIDEO: 1,
  PLACEHOLDER: 4,
  IMAGE: 5,
  PAYMENT_LINKS: 6,
  PROFILE: 7,
} as const
export type PreviewType = (typeof PreviewType)[keyof typeof PreviewType]

export const ProtocolMessageType = {
  REVOKE: 0,
  EPHEMERAL_SETTING: 3,
  EPHEMERAL_SYNC_RESPONSE: 4,
  HISTORY_SYNC_NOTIFICATION: 5,
  APP_STATE_SYNC_KEY_SHARE: 6,
  APP_STATE_SYNC_KEY_REQUEST: 7,
  MSG_FANOUT_BACKFILL_REQUEST: 8,
  INITIAL_SECURITY_NOTIFICATION_SETTING_SYNC: 9,
  APP_STATE_FATAL_EXCEPTION_NOTIFICATION: 10,
  SHARE_PHONE_NUMBER: 11,
  MESSAGE_EDIT: 14,
  PEER_DATA_OPERATION_REQUEST_MESSAGE: 16,
  PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE: 17,
  REQUEST_WELCOME_MESSAGE: 18,
  BOT_FEEDBACK_MESSAGE: 19,
  MEDIA_NOTIFY_MESSAGE: 20,
  CLOUD_API_THREAD_CONTROL_NOTIFICATION: 21,
  LID_MIGRATION_MAPPING_SYNC: 22,
  REMINDER_MESSAGE: 23,
  BOT_MEMU_ONBOARDING_MESSAGE: 24,
  STATUS_MENTION_MESSAGE: 25,
  STOP_GENERATION_MESSAGE: 26,
  LIMIT_SHARING: 27,
  AI_PSI_METADATA: 28,
  AI_QUERY_FANOUT: 29,
  GROUP_MEMBER_LABEL_CHANGE: 30,
} as const
export type ProtocolMessageType =
  (typeof ProtocolMessageType)[keyof typeof ProtocolMessageType]

/**
 * `Message.HistorySyncType`: what a history-sync chunk carries. The enum of
 * the same name nested in `HistorySync` is the subset `INITIAL_BOOTSTRAP` to
 * `ON_DEMAND`; both are decoded with this one.
 */
export const HistorySyncType = {
  INITIAL_BOOTSTRAP: 0,
  INITIAL_STATUS_V3: 1,
  FULL: 2,
  RECENT: 3,
  PUSH_NAME: 4,
  NON_BLOCKING_DATA: 5,
  ON_DEMAND: 6,
  NO_HISTORY: 7,
  MESSAGE_ACCESS_STATUS: 8,
} as const
export type HistorySyncType =
  (typeof HistorySyncType)[keyof typeof HistorySyncType]

/**
 * `Message.PeerDataOperationRequestType`: what a peer data operation asks the
 * primary phone to do, and which kind of request a response answers. A
 * companion sends `HISTORY_SYNC_ON_DEMAND` to fetch older messages of a chat
 * and `PLACEHOLDER_MESSAGE_RESEND` to recover a message it could not decrypt.
 */
export const PeerDataOperationRequestType = {
  UPLOAD_STICKER: 0,
  SEND_RECENT_STICKER_BOOTSTRAP: 1,
  GENERATE_LINK_PREVIEW: 2,
  HISTORY_SYNC_ON_DEMAND: 3,
  PLACEHOLDER_MESSAGE_RESEND: 4,
  WAFFLE_LINKING_NONCE_FETCH: 5,
  FULL_HISTORY_SYNC_ON_DEMAND: 6,
  COMPANION_META_NONCE_FETCH: 7,
  COMPANION_SYNCD_SNAPSHOT_FATAL_RECOVERY: 8,
  COMPANION_CANONICAL_USER_NONCE_FETCH: 9,
  HISTORY_SYNC_CHUNK_RETRY: 10,
  GALAXY_FLOW_ACTION: 11,
} as const
export type PeerDataOperationRequestType =
  (typeof PeerDataOperationRequestType)[keyof typeof PeerDataOperationRequestType]

/**
 * `MediaRetryNotification.ResultType`: how the phone answered a request to
 * upload expired media again. Only `SUCCESS` carries a usable `directPath`.
 */
export const MediaRetryResultType = {
  GENERAL_ERROR: 0,
  SUCCESS: 1,
  NOT_FOUND: 2,
  DECRYPTION_ERROR: 3,
} as const
export type MediaRetryResultType =
  (typeof MediaRetryResultType)[keyof typeof MediaRetryResultType]

/** `Message.VideoMessage.Attribution`: the GIF provider a looping video came from. */
export const VideoAttribution = {
  NONE: 0,
  GIPHY: 1,
  TENOR: 2,
  KLIPY: 3,
} as const
export type VideoAttribution =
  (typeof VideoAttribution)[keyof typeof VideoAttribution]

/**
 * `MessageAssociation.AssociationType`: how a message relates to the one it
 * names as its parent. `HD_IMAGE_DUAL_UPLOAD` and `HD_VIDEO_DUAL_UPLOAD` are
 * the HD copy a phone sends right after a photo or video; `MEDIA_ALBUM` is
 * one item of an album.
 */
export const MessageAssociationType = {
  UNKNOWN: 0,
  MEDIA_ALBUM: 1,
  BOT_PLUGIN: 2,
  EVENT_COVER_IMAGE: 3,
  STATUS_POLL: 4,
  HD_VIDEO_DUAL_UPLOAD: 5,
  STATUS_EXTERNAL_RESHARE: 6,
  MEDIA_POLL: 7,
  STATUS_ADD_YOURS: 8,
  STATUS_NOTIFICATION: 9,
  HD_IMAGE_DUAL_UPLOAD: 10,
  STICKER_ANNOTATION: 11,
  MOTION_PHOTO: 12,
  STATUS_LINK_ACTION: 13,
  VIEW_ALL_REPLIES: 14,
  STATUS_ADD_YOURS_AI_IMAGINE: 15,
  STATUS_QUESTION: 16,
  STATUS_ADD_YOURS_DIWALI: 17,
  STATUS_REACTION: 18,
  HEVC_VIDEO_DUAL_UPLOAD: 19,
} as const
export type MessageAssociationType =
  (typeof MessageAssociationType)[keyof typeof MessageAssociationType]

export const WebMessageInfoStatus = {
  ERROR: 0,
  PENDING: 1,
  SERVER_ACK: 2,
  DELIVERY_ACK: 3,
  READ: 4,
  PLAYED: 5,
} as const
export type WebMessageInfoStatus =
  (typeof WebMessageInfoStatus)[keyof typeof WebMessageInfoStatus]

export const WebMessageInfoStubType = {
  UNKNOWN: 0,
  REVOKE: 1,
  CIPHERTEXT: 2,
  FUTUREPROOF: 3,
  NON_VERIFIED_TRANSITION: 4,
  UNVERIFIED_TRANSITION: 5,
  VERIFIED_TRANSITION: 6,
  VERIFIED_LOW_UNKNOWN: 7,
  VERIFIED_HIGH: 8,
  VERIFIED_INITIAL_UNKNOWN: 9,
  VERIFIED_INITIAL_LOW: 10,
  VERIFIED_INITIAL_HIGH: 11,
  VERIFIED_TRANSITION_ANY_TO_NONE: 12,
  VERIFIED_TRANSITION_ANY_TO_HIGH: 13,
  VERIFIED_TRANSITION_HIGH_TO_LOW: 14,
  VERIFIED_TRANSITION_HIGH_TO_UNKNOWN: 15,
  VERIFIED_TRANSITION_UNKNOWN_TO_LOW: 16,
  VERIFIED_TRANSITION_LOW_TO_UNKNOWN: 17,
  VERIFIED_TRANSITION_NONE_TO_LOW: 18,
  VERIFIED_TRANSITION_NONE_TO_UNKNOWN: 19,
  GROUP_CREATE: 20,
  GROUP_CHANGE_SUBJECT: 21,
  GROUP_CHANGE_ICON: 22,
  GROUP_CHANGE_INVITE_LINK: 23,
  GROUP_CHANGE_DESCRIPTION: 24,
  GROUP_CHANGE_RESTRICT: 25,
  GROUP_CHANGE_ANNOUNCE: 26,
  GROUP_PARTICIPANT_ADD: 27,
  GROUP_PARTICIPANT_REMOVE: 28,
  GROUP_PARTICIPANT_PROMOTE: 29,
  GROUP_PARTICIPANT_DEMOTE: 30,
  GROUP_PARTICIPANT_INVITE: 31,
  GROUP_PARTICIPANT_LEAVE: 32,
  GROUP_PARTICIPANT_CHANGE_NUMBER: 33,
  BROADCAST_CREATE: 34,
  BROADCAST_ADD: 35,
  BROADCAST_REMOVE: 36,
  GENERIC_NOTIFICATION: 37,
  E2E_IDENTITY_CHANGED: 38,
  E2E_ENCRYPTED: 39,
  CALL_MISSED_VOICE: 40,
  CALL_MISSED_VIDEO: 41,
  INDIVIDUAL_CHANGE_NUMBER: 42,
  GROUP_DELETE: 43,
  GROUP_ANNOUNCE_MODE_MESSAGE_BOUNCE: 44,
  CALL_MISSED_GROUP_VOICE: 45,
  CALL_MISSED_GROUP_VIDEO: 46,
} as const
export type WebMessageInfoStubType =
  (typeof WebMessageInfoStubType)[keyof typeof WebMessageInfoStubType]

export const MessageKey = Protobuf.message('MessageKey', {
  remoteJid: Protobuf.string(1),
  fromMe: Protobuf.bool(2),
  id: Protobuf.string(3),
  participant: Protobuf.string(4),
})
export type MessageKey = Protobuf.Type<typeof MessageKey>

export const DeviceListMetadata = Protobuf.message('DeviceListMetadata', {
  senderKeyHash: Protobuf.bytes(1),
  senderTimestamp: Protobuf.uint64(2),
  senderKeyIndexes: Protobuf.repeated(Protobuf.uint32(3)),
  senderAccountType: Protobuf.enum_(4, ADVEncryptionType),
  receiverAccountType: Protobuf.enum_(5, ADVEncryptionType),
  recipientKeyHash: Protobuf.bytes(8),
  recipientTimestamp: Protobuf.uint64(9),
  recipientKeyIndexes: Protobuf.repeated(Protobuf.uint32(10)),
})
export type DeviceListMetadata = Protobuf.Type<typeof DeviceListMetadata>

/** `MessageAssociation`: the message another one belongs to, and how. */
export const MessageAssociation = Protobuf.message('MessageAssociation', {
  associationType: Protobuf.enum_(1, MessageAssociationType),
  parentMessageKey: Protobuf.message_(2, MessageKey),
  messageIndex: Protobuf.int32(3),
})
export type MessageAssociation = Protobuf.Type<typeof MessageAssociation>

export const MessageContextInfo = Protobuf.message('MessageContextInfo', {
  deviceListMetadata: Protobuf.message_(1, DeviceListMetadata),
  deviceListMetadataVersion: Protobuf.int32(2),
  messageSecret: Protobuf.bytes(3),
  paddingBytes: Protobuf.bytes(4),
  messageAssociation: Protobuf.message_(10, MessageAssociation),
})
export type MessageContextInfo = Protobuf.Type<typeof MessageContextInfo>

/** The `Message.SenderKeyDistributionMessage` wrapper around a Signal `SenderKeyDistributionMessage`. */
export const MessageSenderKeyDistributionMessage = Protobuf.message(
  'Message.SenderKeyDistributionMessage',
  {
    groupId: Protobuf.string(1),
    axolotlSenderKeyDistributionMessage: Protobuf.bytes(2),
  },
)
export type MessageSenderKeyDistributionMessage = Protobuf.Type<
  typeof MessageSenderKeyDistributionMessage
>

export const ContextInfo = Protobuf.message('ContextInfo', {
  stanzaId: Protobuf.string(1),
  participant: Protobuf.string(2),
  quotedMessage: Protobuf.lazy<Message>(3, () => Message),
  remoteJid: Protobuf.string(4),
  mentionedJid: Protobuf.repeated(Protobuf.string(15)),
  conversionSource: Protobuf.string(18),
  conversionData: Protobuf.bytes(19),
  conversionDelaySeconds: Protobuf.uint32(20),
  forwardingScore: Protobuf.uint32(21),
  isForwarded: Protobuf.bool(22),
  expiration: Protobuf.uint32(25),
  ephemeralSettingTimestamp: Protobuf.int64(26),
  ephemeralSharedSecret: Protobuf.bytes(27),
})
export type ContextInfo = Protobuf.Type<typeof ContextInfo>

export const ExtendedTextMessage = Protobuf.message(
  'Message.ExtendedTextMessage',
  {
    text: Protobuf.string(1),
    matchedText: Protobuf.string(2),
    description: Protobuf.string(5),
    title: Protobuf.string(6),
    textArgb: Protobuf.fixed32(7),
    backgroundArgb: Protobuf.fixed32(8),
    font: Protobuf.enum_(9, FontType),
    previewType: Protobuf.enum_(10, PreviewType),
    jpegThumbnail: Protobuf.bytes(16),
    contextInfo: Protobuf.message_(17, ContextInfo),
    doNotPlayInline: Protobuf.bool(18),
  },
)
export type ExtendedTextMessage = Protobuf.Type<typeof ExtendedTextMessage>

/** `Message.FutureProofMessage`: a wrapper whose `message` older clients ignore. */
export const FutureProofMessage = Protobuf.message(
  'Message.FutureProofMessage',
  {
    message: Protobuf.lazy<Message>(1, () => Message),
  },
)
export type FutureProofMessage = Protobuf.Type<typeof FutureProofMessage>

/**
 * `Message.ImageMessage`: an image. The bytes live encrypted on the media CDN:
 * `url`/`directPath` locate the blob, `mediaKey` derives its keys, and
 * `fileSha256`/`fileEncSha256` are the hashes of the plaintext and of the
 * ciphertext with its MAC. `jpegThumbnail` is the inline preview.
 */
export const ImageMessage = Protobuf.message('Message.ImageMessage', {
  url: Protobuf.string(1),
  mimetype: Protobuf.string(2),
  caption: Protobuf.string(3),
  fileSha256: Protobuf.bytes(4),
  fileLength: Protobuf.uint64(5),
  height: Protobuf.uint32(6),
  width: Protobuf.uint32(7),
  mediaKey: Protobuf.bytes(8),
  fileEncSha256: Protobuf.bytes(9),
  directPath: Protobuf.string(11),
  mediaKeyTimestamp: Protobuf.int64(12),
  jpegThumbnail: Protobuf.bytes(16),
  contextInfo: Protobuf.message_(17, ContextInfo),
  viewOnce: Protobuf.bool(25),
  thumbnailDirectPath: Protobuf.string(26),
  thumbnailSha256: Protobuf.bytes(27),
  thumbnailEncSha256: Protobuf.bytes(28),
  staticUrl: Protobuf.string(29),
})
export type ImageMessage = Protobuf.Type<typeof ImageMessage>

/**
 * `Message.VideoMessage`: a video, a GIF (`gifPlayback`) or, as
 * `Message.ptvMessage`, a push-to-video note. Referenced and verified like
 * `ImageMessage`; `seconds` is the duration.
 */
export const VideoMessage = Protobuf.message('Message.VideoMessage', {
  url: Protobuf.string(1),
  mimetype: Protobuf.string(2),
  fileSha256: Protobuf.bytes(3),
  fileLength: Protobuf.uint64(4),
  seconds: Protobuf.uint32(5),
  mediaKey: Protobuf.bytes(6),
  caption: Protobuf.string(7),
  gifPlayback: Protobuf.bool(8),
  height: Protobuf.uint32(9),
  width: Protobuf.uint32(10),
  fileEncSha256: Protobuf.bytes(11),
  directPath: Protobuf.string(13),
  mediaKeyTimestamp: Protobuf.int64(14),
  jpegThumbnail: Protobuf.bytes(16),
  contextInfo: Protobuf.message_(17, ContextInfo),
  streamingSidecar: Protobuf.bytes(18),
  gifAttribution: Protobuf.enum_(19, VideoAttribution),
  viewOnce: Protobuf.bool(20),
  thumbnailDirectPath: Protobuf.string(21),
  thumbnailSha256: Protobuf.bytes(22),
  thumbnailEncSha256: Protobuf.bytes(23),
  staticUrl: Protobuf.string(24),
})
export type VideoMessage = Protobuf.Type<typeof VideoMessage>

/**
 * `Message.AudioMessage`: audio, or a voice note when `ptt` is set (then
 * `waveform` holds the 64 amplitude samples the UI draws). Referenced and
 * verified like `ImageMessage`.
 */
export const AudioMessage = Protobuf.message('Message.AudioMessage', {
  url: Protobuf.string(1),
  mimetype: Protobuf.string(2),
  fileSha256: Protobuf.bytes(3),
  fileLength: Protobuf.uint64(4),
  seconds: Protobuf.uint32(5),
  ptt: Protobuf.bool(6),
  mediaKey: Protobuf.bytes(7),
  fileEncSha256: Protobuf.bytes(8),
  directPath: Protobuf.string(9),
  mediaKeyTimestamp: Protobuf.int64(10),
  contextInfo: Protobuf.message_(17, ContextInfo),
  streamingSidecar: Protobuf.bytes(18),
  waveform: Protobuf.bytes(19),
  backgroundArgb: Protobuf.fixed32(20),
  viewOnce: Protobuf.bool(21),
})
export type AudioMessage = Protobuf.Type<typeof AudioMessage>

/**
 * `Message.DocumentMessage`: a file attachment. Referenced and verified like
 * `ImageMessage`; `fileName` is what the recipient saves it as and
 * `jpegThumbnail` the preview of its first page. A document with a caption
 * travels inside `Message.documentWithCaptionMessage`.
 */
export const DocumentMessage = Protobuf.message('Message.DocumentMessage', {
  url: Protobuf.string(1),
  mimetype: Protobuf.string(2),
  title: Protobuf.string(3),
  fileSha256: Protobuf.bytes(4),
  fileLength: Protobuf.uint64(5),
  pageCount: Protobuf.uint32(6),
  mediaKey: Protobuf.bytes(7),
  fileName: Protobuf.string(8),
  fileEncSha256: Protobuf.bytes(9),
  directPath: Protobuf.string(10),
  mediaKeyTimestamp: Protobuf.int64(11),
  contactVcard: Protobuf.bool(12),
  thumbnailDirectPath: Protobuf.string(13),
  thumbnailSha256: Protobuf.bytes(14),
  thumbnailEncSha256: Protobuf.bytes(15),
  jpegThumbnail: Protobuf.bytes(16),
  contextInfo: Protobuf.message_(17, ContextInfo),
  thumbnailHeight: Protobuf.uint32(18),
  thumbnailWidth: Protobuf.uint32(19),
  caption: Protobuf.string(20),
})
export type DocumentMessage = Protobuf.Type<typeof DocumentMessage>

/**
 * `Message.StickerMessage`: a WebP sticker, animated when `isAnimated`. Note
 * the field order differs from the other media messages (`fileSha256`,
 * `fileEncSha256` and `mediaKey` come before `mimetype`), and the preview is
 * a `pngThumbnail`.
 */
export const StickerMessage = Protobuf.message('Message.StickerMessage', {
  url: Protobuf.string(1),
  fileSha256: Protobuf.bytes(2),
  fileEncSha256: Protobuf.bytes(3),
  mediaKey: Protobuf.bytes(4),
  mimetype: Protobuf.string(5),
  height: Protobuf.uint32(6),
  width: Protobuf.uint32(7),
  directPath: Protobuf.string(8),
  fileLength: Protobuf.uint64(9),
  mediaKeyTimestamp: Protobuf.int64(10),
  firstFrameLength: Protobuf.uint32(11),
  firstFrameSidecar: Protobuf.bytes(12),
  isAnimated: Protobuf.bool(13),
  pngThumbnail: Protobuf.bytes(16),
  contextInfo: Protobuf.message_(17, ContextInfo),
  stickerSentTs: Protobuf.int64(18),
  isAvatar: Protobuf.bool(19),
  isAiSticker: Protobuf.bool(20),
  isLottie: Protobuf.bool(21),
})
export type StickerMessage = Protobuf.Type<typeof StickerMessage>

/**
 * `Message.HistorySyncNotification`: announces one history-sync chunk. The
 * chunk is either inline (`initialHistBootstrapInlinePayload`, a
 * zlib-compressed `HistorySync`) or an encrypted blob on the media CDN
 * (`directPath` + `mediaKey`, verified with `fileSha256`/`fileEncSha256`).
 * `peerDataRequestSessionId` ties an `ON_DEMAND` chunk to the request that
 * asked for it.
 */
export const HistorySyncNotification = Protobuf.message(
  'Message.HistorySyncNotification',
  {
    fileSha256: Protobuf.bytes(1),
    fileLength: Protobuf.uint64(2),
    mediaKey: Protobuf.bytes(3),
    fileEncSha256: Protobuf.bytes(4),
    directPath: Protobuf.string(5),
    syncType: Protobuf.enum_(6, HistorySyncType),
    chunkOrder: Protobuf.uint32(7),
    originalMessageId: Protobuf.string(8),
    progress: Protobuf.uint32(9),
    oldestMsgInChunkTimestampSec: Protobuf.int64(10),
    initialHistBootstrapInlinePayload: Protobuf.bytes(11),
    peerDataRequestSessionId: Protobuf.string(12),
  },
)
export type HistorySyncNotification = Protobuf.Type<
  typeof HistorySyncNotification
>

/**
 * `PeerDataOperationRequestMessage.HistorySyncOnDemandRequest`: asks the
 * phone for `onDemandMsgCount` messages older than the given one in `chatJid`.
 */
export const HistorySyncOnDemandRequest = Protobuf.message(
  'Message.PeerDataOperationRequestMessage.HistorySyncOnDemandRequest',
  {
    chatJid: Protobuf.string(1),
    oldestMsgId: Protobuf.string(2),
    oldestMsgFromMe: Protobuf.bool(3),
    onDemandMsgCount: Protobuf.int32(4),
    oldestMsgTimestampMs: Protobuf.int64(5),
    accountLid: Protobuf.string(6),
  },
)
export type HistorySyncOnDemandRequest = Protobuf.Type<
  typeof HistorySyncOnDemandRequest
>

/**
 * `PeerDataOperationRequestMessage.PlaceholderMessageResendRequest`: asks the
 * phone to send again the message with this key, which could not be decrypted.
 */
export const PlaceholderMessageResendRequest = Protobuf.message(
  'Message.PeerDataOperationRequestMessage.PlaceholderMessageResendRequest',
  {
    messageKey: Protobuf.message_(1, MessageKey),
  },
)
export type PlaceholderMessageResendRequest = Protobuf.Type<
  typeof PlaceholderMessageResendRequest
>

/**
 * `Message.PeerDataOperationRequestMessage`: a request a companion sends to
 * its own primary phone as a peer message, carried by a `ProtocolMessage` of
 * type `PEER_DATA_OPERATION_REQUEST_MESSAGE`. The request type selects which
 * of the payload fields is set.
 */
export const PeerDataOperationRequestMessage = Protobuf.message(
  'Message.PeerDataOperationRequestMessage',
  {
    peerDataOperationRequestType: Protobuf.enum_(
      1,
      PeerDataOperationRequestType,
    ),
    historySyncOnDemandRequest: Protobuf.message_(
      4,
      HistorySyncOnDemandRequest,
    ),
    placeholderMessageResendRequest: Protobuf.repeated(
      Protobuf.message_(5, PlaceholderMessageResendRequest),
    ),
  },
)
export type PeerDataOperationRequestMessage = Protobuf.Type<
  typeof PeerDataOperationRequestMessage
>

/**
 * `PeerDataOperationResult.PlaceholderMessageResendResponse`: the resent
 * message, as an encoded `WebMessageInfo` (decode it with `WebMessageInfo`).
 */
export const PlaceholderMessageResendResponse = Protobuf.message(
  'Message.PeerDataOperationRequestResponseMessage.PeerDataOperationResult.PlaceholderMessageResendResponse',
  {
    webMessageInfoBytes: Protobuf.bytes(1),
  },
)
export type PlaceholderMessageResendResponse = Protobuf.Type<
  typeof PlaceholderMessageResendResponse
>

/**
 * `PeerDataOperationRequestResponseMessage.PeerDataOperationResult`: the
 * outcome of one operation of a request; which field is set depends on the
 * request type.
 */
export const PeerDataOperationResult = Protobuf.message(
  'Message.PeerDataOperationRequestResponseMessage.PeerDataOperationResult',
  {
    mediaUploadResult: Protobuf.enum_(1, MediaRetryResultType),
    stickerMessage: Protobuf.message_(2, StickerMessage),
    placeholderMessageResendResponse: Protobuf.message_(
      4,
      PlaceholderMessageResendResponse,
    ),
  },
)
export type PeerDataOperationResult = Protobuf.Type<
  typeof PeerDataOperationResult
>

/**
 * `Message.PeerDataOperationRequestResponseMessage`: the phone's answer to a
 * `PeerDataOperationRequestMessage`, carried by a `ProtocolMessage` of type
 * `PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE`. `stanzaId` is the id of the
 * request message it answers.
 */
export const PeerDataOperationRequestResponseMessage = Protobuf.message(
  'Message.PeerDataOperationRequestResponseMessage',
  {
    peerDataOperationRequestType: Protobuf.enum_(
      1,
      PeerDataOperationRequestType,
    ),
    stanzaId: Protobuf.string(2),
    peerDataOperationResult: Protobuf.repeated(
      Protobuf.message_(3, PeerDataOperationResult),
    ),
  },
)
export type PeerDataOperationRequestResponseMessage = Protobuf.Type<
  typeof PeerDataOperationRequestResponseMessage
>

/** `Message.AppStateSyncKeyId`: the id of an app-state key (a few bytes). */
export const AppStateSyncKeyId = Protobuf.message('Message.AppStateSyncKeyId', {
  keyId: Protobuf.bytes(1),
})
export type AppStateSyncKeyId = Protobuf.Type<typeof AppStateSyncKeyId>

export const AppStateSyncKeyFingerprint = Protobuf.message(
  'Message.AppStateSyncKeyFingerprint',
  {
    rawId: Protobuf.uint32(1),
    currentIndex: Protobuf.uint32(2),
    deviceIndexes: Protobuf.repeated(Protobuf.uint32(3)),
  },
)
export type AppStateSyncKeyFingerprint = Protobuf.Type<
  typeof AppStateSyncKeyFingerprint
>

/** `Message.AppStateSyncKeyData`: the 32-byte key and when it was made (ms). */
export const AppStateSyncKeyData = Protobuf.message(
  'Message.AppStateSyncKeyData',
  {
    keyData: Protobuf.bytes(1),
    fingerprint: Protobuf.message_(2, AppStateSyncKeyFingerprint),
    timestamp: Protobuf.int64(3),
  },
)
export type AppStateSyncKeyData = Protobuf.Type<typeof AppStateSyncKeyData>

export const AppStateSyncKey = Protobuf.message('Message.AppStateSyncKey', {
  keyId: Protobuf.message_(1, AppStateSyncKeyId),
  keyData: Protobuf.message_(2, AppStateSyncKeyData),
})
export type AppStateSyncKey = Protobuf.Type<typeof AppStateSyncKey>

/** `Message.AppStateSyncKeyShare`: the phone hands a companion its app-state keys. */
export const AppStateSyncKeyShare = Protobuf.message(
  'Message.AppStateSyncKeyShare',
  {
    keys: Protobuf.repeated(Protobuf.message_(1, AppStateSyncKey)),
  },
)
export type AppStateSyncKeyShare = Protobuf.Type<typeof AppStateSyncKeyShare>

/** `Message.AppStateSyncKeyRequest`: a companion asks the phone for keys it lacks. */
export const AppStateSyncKeyRequest = Protobuf.message(
  'Message.AppStateSyncKeyRequest',
  {
    keyIds: Protobuf.repeated(Protobuf.message_(1, AppStateSyncKeyId)),
  },
)
export type AppStateSyncKeyRequest = Protobuf.Type<
  typeof AppStateSyncKeyRequest
>

/** `Message.AppStateFatalExceptionNotification`: a device gave up on collections. */
export const AppStateFatalExceptionNotification = Protobuf.message(
  'Message.AppStateFatalExceptionNotification',
  {
    collectionNames: Protobuf.repeated(Protobuf.string(1)),
    timestamp: Protobuf.int64(2),
  },
)
export type AppStateFatalExceptionNotification = Protobuf.Type<
  typeof AppStateFatalExceptionNotification
>

export const ProtocolMessage = Protobuf.message('Message.ProtocolMessage', {
  key: Protobuf.message_(1, MessageKey),
  type: Protobuf.enum_(2, ProtocolMessageType),
  ephemeralExpiration: Protobuf.uint32(4),
  ephemeralSettingTimestamp: Protobuf.int64(5),
  historySyncNotification: Protobuf.message_(6, HistorySyncNotification),
  appStateSyncKeyShare: Protobuf.message_(7, AppStateSyncKeyShare),
  appStateSyncKeyRequest: Protobuf.message_(8, AppStateSyncKeyRequest),
  appStateFatalExceptionNotification: Protobuf.message_(
    10,
    AppStateFatalExceptionNotification,
  ),
  editedMessage: Protobuf.lazy<Message>(14, () => Message),
  timestampMs: Protobuf.int64(15),
  peerDataOperationRequestMessage: Protobuf.message_(
    16,
    PeerDataOperationRequestMessage,
  ),
  peerDataOperationRequestResponseMessage: Protobuf.message_(
    17,
    PeerDataOperationRequestResponseMessage,
  ),
})
export type ProtocolMessage = Protobuf.Type<typeof ProtocolMessage>

export const DeviceSentMessage = Protobuf.message('Message.DeviceSentMessage', {
  destinationJid: Protobuf.string(1),
  message: Protobuf.lazy<Message>(2, () => Message),
  phash: Protobuf.string(3),
})
export type DeviceSentMessage = Protobuf.Type<typeof DeviceSentMessage>

export const ReactionMessage = Protobuf.message('Message.ReactionMessage', {
  key: Protobuf.message_(1, MessageKey),
  text: Protobuf.string(2),
  groupingKey: Protobuf.string(3),
  senderTimestampMs: Protobuf.int64(4),
})
export type ReactionMessage = Protobuf.Type<typeof ReactionMessage>

const messageFields = {
  conversation: Protobuf.string(1),
  senderKeyDistributionMessage: Protobuf.message_(
    2,
    MessageSenderKeyDistributionMessage,
  ),
  imageMessage: Protobuf.message_(3, ImageMessage),
  extendedTextMessage: Protobuf.message_(6, ExtendedTextMessage),
  documentMessage: Protobuf.message_(7, DocumentMessage),
  audioMessage: Protobuf.message_(8, AudioMessage),
  videoMessage: Protobuf.message_(9, VideoMessage),
  protocolMessage: Protobuf.message_(12, ProtocolMessage),
  stickerMessage: Protobuf.message_(26, StickerMessage),
  deviceSentMessage: Protobuf.message_(31, DeviceSentMessage),
  messageContextInfo: Protobuf.message_(35, MessageContextInfo),
  viewOnceMessage: Protobuf.message_(37, FutureProofMessage),
  ephemeralMessage: Protobuf.message_(40, FutureProofMessage),
  reactionMessage: Protobuf.message_(46, ReactionMessage),
  documentWithCaptionMessage: Protobuf.message_(53, FutureProofMessage),
  viewOnceMessageV2: Protobuf.message_(55, FutureProofMessage),
  editedMessage: Protobuf.message_(58, FutureProofMessage),
  viewOnceMessageV2Extension: Protobuf.message_(59, FutureProofMessage),
  ptvMessage: Protobuf.message_(66, VideoMessage),
  associatedChildMessage: Protobuf.message_(91, FutureProofMessage),
}

export interface Message extends Protobuf.FieldsType<typeof messageFields> {}
export const Message: Protobuf.Message<Message> = Protobuf.message(
  'Message',
  messageFields,
)

/**
 * `UserReceipt`: when one user, or one device of theirs, received, read and
 * played a message. Group and broadcast messages carry one per recipient.
 * Timestamps are unix seconds.
 */
export const UserReceipt = Protobuf.message('UserReceipt', {
  userJid: Protobuf.string(1),
  receiptTimestamp: Protobuf.int64(2),
  readTimestamp: Protobuf.int64(3),
  playedTimestamp: Protobuf.int64(4),
  pendingDeviceJid: Protobuf.repeated(Protobuf.string(5)),
  deliveredDeviceJid: Protobuf.repeated(Protobuf.string(6)),
})
export type UserReceipt = Protobuf.Type<typeof UserReceipt>

export const WebMessageInfo = Protobuf.message('WebMessageInfo', {
  key: Protobuf.message_(1, MessageKey),
  message: Protobuf.message_(2, Message),
  messageTimestamp: Protobuf.uint64(3),
  status: Protobuf.enum_(4, WebMessageInfoStatus),
  participant: Protobuf.string(5),
  messageC2STimestamp: Protobuf.uint64(6),
  pushName: Protobuf.string(19),
  messageStubType: Protobuf.enum_(24, WebMessageInfoStubType),
  messageStubParameters: Protobuf.repeated(Protobuf.string(26)),
  verifiedBizName: Protobuf.string(37),
  userReceipt: Protobuf.repeated(Protobuf.message_(40, UserReceipt)),
})
export type WebMessageInfo = Protobuf.Type<typeof WebMessageInfo>

/**
 * `MediaRetryNotification`: the phone's answer to a media re-upload request.
 * It travels AES-GCM encrypted in the `<encrypt>` child of a
 * `<notification type="mediaretry">`; on `SUCCESS`, `directPath` is where the
 * media now lives. `stanzaId` is the id of the message the media belongs to.
 */
export const MediaRetryNotification = Protobuf.message(
  'MediaRetryNotification',
  {
    stanzaId: Protobuf.string(1),
    directPath: Protobuf.string(2),
    result: Protobuf.enum_(3, MediaRetryResultType),
    messageSecret: Protobuf.bytes(4),
  },
)
export type MediaRetryNotification = Protobuf.Type<
  typeof MediaRetryNotification
>

/**
 * `ServerErrorReceipt`: the plaintext of a media re-upload request, encrypted
 * in the `<encrypt>` child of a `<receipt type="server-error">`. `stanzaId` is
 * the id of the message whose media failed to download.
 */
export const ServerErrorReceipt = Protobuf.message('ServerErrorReceipt', {
  stanzaId: Protobuf.string(1),
})
export type ServerErrorReceipt = Protobuf.Type<typeof ServerErrorReceipt>
