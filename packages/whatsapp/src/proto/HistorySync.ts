import * as Protobuf from '../Protobuf'
import { HistorySyncType, WebMessageInfo } from './Message'

/**
 * The history-sync blob the primary phone sends a freshly linked device, from
 * `WAProto.proto`. A blob is a zlib-compressed `HistorySync` message: the phone
 * uploads it as `md-msg-hist` media (or, for the first chunk, inlines it in the
 * notification's `initialHistBootstrapInlinePayload`) and announces it in a
 * `HistorySyncNotification`. The receiver downloads and decrypts the media,
 * inflates it and decodes a `HistorySync`; see `downloadHistory` in Baileys'
 * `src/Utils/history.ts`. One blob is one chunk of a sequence ordered by
 * `HistorySync.chunkOrder`, and `syncType` says what the chunk carries
 * (conversations with their messages, push names, status posts, ...).
 *
 * Only the fields the library uses are defined; the others (wallpaper,
 * disappearing mode, call logs, stickers, ...) are skipped on decode.
 *
 * Nested messages and enums are exported flat (`Conversation`,
 * `EndOfHistoryTransferType`, `LeaveReason`). The top-level `GroupParticipant`
 * message of `WAProto.proto` is exported as `HistoryGroupParticipant`, with its
 * `Rank` enum as `GroupParticipantRank`, so neither clashes with the group
 * metadata types in `Groups.ts`.
 */

/** `HistorySyncMsg`: one message of a conversation, with its position in the chat. */
export const HistorySyncMsg = Protobuf.message('HistorySyncMsg', {
  message: Protobuf.message_(1, WebMessageInfo),
  msgOrderId: Protobuf.uint64(2),
})
export type HistorySyncMsg = Protobuf.Type<typeof HistorySyncMsg>

/** `GroupParticipant.Rank`: a member's role in a group. */
export const GroupParticipantRank = {
  REGULAR: 0,
  ADMIN: 1,
  SUPERADMIN: 2,
} as const
export type GroupParticipantRank =
  (typeof GroupParticipantRank)[keyof typeof GroupParticipantRank]

/**
 * `GroupParticipant`: a member of a group conversation, as the phone lists
 * them in `Conversation.participant`.
 */
export const HistoryGroupParticipant = Protobuf.message('GroupParticipant', {
  userJid: Protobuf.string(1),
  rank: Protobuf.enum_(2, GroupParticipantRank),
})
export type HistoryGroupParticipant = Protobuf.Type<
  typeof HistoryGroupParticipant
>

/**
 * `Conversation.EndOfHistoryTransferType`: whether the phone still holds older
 * messages for a conversation after this chunk.
 */
export const EndOfHistoryTransferType = {
  COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY: 0,
  COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY: 1,
  COMPLETE_ON_DEMAND_SYNC_BUT_MORE_MSG_REMAIN_ON_PRIMARY: 2,
} as const
export type EndOfHistoryTransferType =
  (typeof EndOfHistoryTransferType)[keyof typeof EndOfHistoryTransferType]

/**
 * `Conversation`: a chat's state on the phone (name, unread count, pin and mute
 * settings, participants of a group) together with the messages of this chunk.
 * `id` is the chat JID; `pnJid` and `lidJid` carry the other half of a
 * phone-number/LID identity pair, and `tcToken` is the trusted-contact token
 * for the chat.
 */
export const Conversation = Protobuf.message('Conversation', {
  id: Protobuf.string(1),
  messages: Protobuf.repeated(Protobuf.message_(2, HistorySyncMsg)),
  newJid: Protobuf.string(3),
  oldJid: Protobuf.string(4),
  lastMsgTimestamp: Protobuf.uint64(5),
  unreadCount: Protobuf.uint32(6),
  readOnly: Protobuf.bool(7),
  endOfHistoryTransfer: Protobuf.bool(8),
  ephemeralExpiration: Protobuf.uint32(9),
  ephemeralSettingTimestamp: Protobuf.int64(10),
  endOfHistoryTransferType: Protobuf.enum_(11, EndOfHistoryTransferType),
  conversationTimestamp: Protobuf.uint64(12),
  name: Protobuf.string(13),
  pHash: Protobuf.string(14),
  notSpam: Protobuf.bool(15),
  archived: Protobuf.bool(16),
  unreadMentionCount: Protobuf.uint32(18),
  markedAsUnread: Protobuf.bool(19),
  participant: Protobuf.repeated(
    Protobuf.message_(20, HistoryGroupParticipant),
  ),
  tcToken: Protobuf.bytes(21),
  tcTokenTimestamp: Protobuf.uint64(22),
  pinned: Protobuf.uint32(24),
  muteEndTime: Protobuf.uint64(25),
  tcTokenSenderTimestamp: Protobuf.uint64(28),
  createdAt: Protobuf.uint64(31),
  createdBy: Protobuf.string(32),
  description: Protobuf.string(33),
  displayName: Protobuf.string(38),
  pnJid: Protobuf.string(39),
  lidJid: Protobuf.string(42),
  username: Protobuf.string(43),
  accountLid: Protobuf.string(49),
})
export type Conversation = Protobuf.Type<typeof Conversation>

/** `Pushname`: the display name a contact chose for itself (their "notify" name). */
export const Pushname = Protobuf.message('Pushname', {
  id: Protobuf.string(1),
  pushname: Protobuf.string(2),
})
export type Pushname = Protobuf.Type<typeof Pushname>

/** `PastParticipant.LeaveReason`: how a member stopped being in a group. */
export const LeaveReason = {
  LEFT: 0,
  REMOVED: 1,
} as const
export type LeaveReason = (typeof LeaveReason)[keyof typeof LeaveReason]

/** `PastParticipant`: a former member of a group, when and why they left. */
export const PastParticipant = Protobuf.message('PastParticipant', {
  userJid: Protobuf.string(1),
  leaveReason: Protobuf.enum_(2, LeaveReason),
  leaveTs: Protobuf.uint64(3),
})
export type PastParticipant = Protobuf.Type<typeof PastParticipant>

/** `PastParticipants`: the former members of one group. */
export const PastParticipants = Protobuf.message('PastParticipants', {
  groupJid: Protobuf.string(1),
  pastParticipants: Protobuf.repeated(Protobuf.message_(2, PastParticipant)),
})
export type PastParticipants = Protobuf.Type<typeof PastParticipants>

/** `PhoneNumberToLIDMapping`: a phone-number JID and the LID of the same account. */
export const PhoneNumberToLIDMapping = Protobuf.message(
  'PhoneNumberToLIDMapping',
  {
    pnJid: Protobuf.string(1),
    lidJid: Protobuf.string(2),
  },
)
export type PhoneNumberToLIDMapping = Protobuf.Type<
  typeof PhoneNumberToLIDMapping
>

/**
 * `HistorySync`: one chunk of history. `syncType` says what it carries:
 * `conversations` for the bootstrap, recent and full syncs, `statusV3Messages`
 * for the status feed, `pushnames` for `PUSH_NAME`. `chunkOrder` and `progress`
 * (a percentage) place the chunk in the sequence.
 *
 * `syncType` has implicit presence in the `.proto` (no `optional`), so the
 * phone leaves it off the wire for `INITIAL_BOOTSTRAP` (0): a decoded chunk
 * without a `syncType` is an initial bootstrap. The same goes for
 * `Conversation.id` and `GroupParticipant.userJid` when empty.
 */
export const HistorySync = Protobuf.message('HistorySync', {
  syncType: Protobuf.enum_(1, HistorySyncType),
  conversations: Protobuf.repeated(Protobuf.message_(2, Conversation)),
  statusV3Messages: Protobuf.repeated(Protobuf.message_(3, WebMessageInfo)),
  chunkOrder: Protobuf.uint32(5),
  progress: Protobuf.uint32(6),
  pushnames: Protobuf.repeated(Protobuf.message_(7, Pushname)),
  threadIdUserSecret: Protobuf.bytes(9),
  threadDsTimeframeOffset: Protobuf.uint32(10),
  pastParticipants: Protobuf.repeated(Protobuf.message_(12, PastParticipants)),
  phoneNumberToLidMappings: Protobuf.repeated(
    Protobuf.message_(15, PhoneNumberToLIDMapping),
  ),
  companionMetaNonce: Protobuf.string(16),
})
export type HistorySync = Protobuf.Type<typeof HistorySync>
