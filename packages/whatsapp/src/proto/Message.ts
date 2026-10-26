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
 * in `Signal.ts`), `ProtocolMessageType`, `WebMessageInfoStatus` and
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

export const MessageContextInfo = Protobuf.message('MessageContextInfo', {
  deviceListMetadata: Protobuf.message_(1, DeviceListMetadata),
  deviceListMetadataVersion: Protobuf.int32(2),
  messageSecret: Protobuf.bytes(3),
  paddingBytes: Protobuf.bytes(4),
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

export const ProtocolMessage = Protobuf.message('Message.ProtocolMessage', {
  key: Protobuf.message_(1, MessageKey),
  type: Protobuf.enum_(2, ProtocolMessageType),
  ephemeralExpiration: Protobuf.uint32(4),
  ephemeralSettingTimestamp: Protobuf.int64(5),
  editedMessage: Protobuf.lazy<Message>(14, () => Message),
  timestampMs: Protobuf.int64(15),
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
  extendedTextMessage: Protobuf.message_(6, ExtendedTextMessage),
  protocolMessage: Protobuf.message_(12, ProtocolMessage),
  deviceSentMessage: Protobuf.message_(31, DeviceSentMessage),
  messageContextInfo: Protobuf.message_(35, MessageContextInfo),
  viewOnceMessage: Protobuf.message_(37, FutureProofMessage),
  ephemeralMessage: Protobuf.message_(40, FutureProofMessage),
  reactionMessage: Protobuf.message_(46, ReactionMessage),
  documentWithCaptionMessage: Protobuf.message_(53, FutureProofMessage),
  viewOnceMessageV2: Protobuf.message_(55, FutureProofMessage),
  editedMessage: Protobuf.message_(58, FutureProofMessage),
  viewOnceMessageV2Extension: Protobuf.message_(59, FutureProofMessage),
}

export interface Message extends Protobuf.FieldsType<typeof messageFields> {}
export const Message: Protobuf.Message<Message> = Protobuf.message(
  'Message',
  messageFields,
)

export const WebMessageInfo = Protobuf.message('WebMessageInfo', {
  key: Protobuf.message_(1, MessageKey),
  message: Protobuf.message_(2, Message),
  messageTimestamp: Protobuf.uint64(3),
  status: Protobuf.enum_(4, WebMessageInfoStatus),
  participant: Protobuf.string(5),
  pushName: Protobuf.string(19),
  messageStubType: Protobuf.enum_(24, WebMessageInfoStubType),
  messageStubParameters: Protobuf.repeated(Protobuf.string(26)),
})
export type WebMessageInfo = Protobuf.Type<typeof WebMessageInfo>
