/**
 * History sync: how the primary phone hands a freshly linked device the
 * conversations, contacts and messages it already has, and how a companion
 * asks it for more.
 *
 * Everything here is a plain synchronous function over values. Effects appear
 * only where work can fail asynchronously ({@link inflate}) or needs the
 * network ({@link fromNotification}, which takes the download as a callback so
 * this module does not depend on the media service). Writing the results to
 * the stores, receipts and events is the caller's job.
 *
 * Wire facts follow Baileys (`Utils/history.ts`, `Utils/process-message.ts`,
 * `Socket/messages-recv.ts`), written from scratch:
 *
 * - The phone announces each chunk in a peer message from our own account:
 *   `protocolMessage { type = HISTORY_SYNC_NOTIFICATION, historySyncNotification }`
 *   ({@link notificationOf}). The chunk is a zlib-compressed `HistorySync`
 *   protobuf, either inline (`initialHistBootstrapInlinePayload`) or a blob on
 *   the media CDN (`directPath` + `mediaKey`, media type `history`).
 * - `syncType` says what a chunk carries. `INITIAL_BOOTSTRAP`, `RECENT`, `FULL`
 *   and `ON_DEMAND` carry conversations with their messages, `PUSH_NAME` the
 *   contacts' own display names, `INITIAL_STATUS_V3` the status feed.
 *   `NO_HISTORY` and `MESSAGE_ACCESS_STATUS` are acknowledged but not
 *   processed, and `FULL` only when the consumer asked for the full history
 *   ({@link shouldProcess}).
 * - LID and phone-number identities of the same account are linked by
 *   `phoneNumberToLidMappings`, by `pnJid`/`lidJid` on a conversation, and, as
 *   a last resort, by the `userReceipt` of an outgoing message in a LID chat.
 *   They are stored as `lid-mapping` keys ({@link lidMappingEntries}).
 * - A companion fetches older messages of a chat with a
 *   `PEER_DATA_OPERATION_REQUEST_MESSAGE` peer message
 *   ({@link onDemandRequest}), and asks for a message it could not decrypt
 *   with the same message type ({@link placeholderResendRequest}); the phone
 *   answers with `PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE`
 *   ({@link peerDataResponseOf}).
 *
 * @module
 */
import { Array as Arr, Effect, Option, Result, Schema, Struct } from 'effect'

import type { MessageKey } from './AuthCreds'
import * as Jid from './Jid'
import { StoredMessage } from './MessageStore'
import { storedFromWebMessageInfo, unwrapMessage } from './Messages'
import { Bytes } from './Types'
import {
  GroupParticipantRank,
  HistorySync,
  LeaveReason,
} from './proto/HistorySync'
import type {
  Conversation,
  HistoryGroupParticipant,
  HistorySyncMsg,
} from './proto/HistorySync'
import {
  HistorySyncType,
  PeerDataOperationRequestType,
  ProtocolMessageType,
} from './proto/Message'
import type {
  HistorySyncNotification,
  Message,
  PeerDataOperationRequestResponseMessage,
  MessageKey as ProtoMessageKey,
} from './proto/Message'

// ---------------------------------------------------------------------------
// Errors

/**
 * Why a history-sync chunk could not be turned into a {@link HistoryChunk}.
 *
 * - `Inflate`: the payload is not a zlib stream (or is truncated).
 * - `Decode`: the inflated bytes are not a protobuf `HistorySync`.
 * - `Download`: the notification names no payload this module can fetch (no
 *   inline payload and no `directPath` + `mediaKey`). Failures of the download
 *   itself keep the error type of the `download` callback and never become a
 *   `HistorySyncError`.
 * - `Store`: writing a processed chunk to the stores failed. Raised by the
 *   caller; this module never persists anything.
 */
export class HistorySyncError extends Schema.TaggedError<HistorySyncError>()(
  'HistorySyncError',
  {
    reason: Schema.Literals(['Inflate', 'Decode', 'Download', 'Store']),
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

export type HistorySyncErrorReason = HistorySyncError['reason']

const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause)

// ---------------------------------------------------------------------------
// Schemas

/** A member's role in a group: `GroupParticipant.Rank` as a word. */
export const HistoryParticipantRank = Schema.Literals([
  'regular',
  'admin',
  'superadmin',
])
export type HistoryParticipantRank = typeof HistoryParticipantRank.Type

/** A member of a group chat, as the phone lists it in `Conversation.participant`. */
export const HistoryParticipant = Schema.Struct({
  jid: Schema.String,
  rank: HistoryParticipantRank,
})
export type HistoryParticipant = typeof HistoryParticipant.Type

/**
 * A chat's state on the phone: a `Conversation` without its messages. Every
 * timestamp is a number of seconds since the epoch (the protocol's `uint64`
 * values converted with `Number`), and absent protobuf fields are absent keys.
 *
 * Two timestamps are easy to confuse:
 *
 * - `lastMessageTimestamp` is `Conversation.lastMsgTimestamp` (field 5), the
 *   time of the chat's newest message as the phone counts it.
 * - `lastMessageReceivedTimestamp` is not on the wire. It is computed from the
 *   chunk's messages as the time of the newest message that is not `fromMe`
 *   (Baileys' `lastMessageRecvTimestamp`), and absent when the chunk holds no
 *   incoming message of the chat.
 *
 * `conversationTimestamp` is `Conversation.conversationTimestamp` (field 12),
 * when the chat last had activity, which is what chat lists sort by.
 */
export const HistoryChat = Schema.Struct({
  /** The chat's JID: a user, a LID, a group, a broadcast list. */
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  displayName: Schema.optionalKey(Schema.String),
  username: Schema.optionalKey(Schema.String),
  /** The LID of a phone-number chat's account. */
  lidJid: Schema.optionalKey(Schema.String),
  /** The phone-number JID of a LID chat's account. */
  pnJid: Schema.optionalKey(Schema.String),
  /** The account's own LID (`Conversation.accountLid`). */
  accountLid: Schema.optionalKey(Schema.String),
  newJid: Schema.optionalKey(Schema.String),
  oldJid: Schema.optionalKey(Schema.String),
  unreadCount: Schema.optionalKey(Schema.Number),
  unreadMentionCount: Schema.optionalKey(Schema.Number),
  readOnly: Schema.optionalKey(Schema.Boolean),
  archived: Schema.optionalKey(Schema.Boolean),
  /** When the chat was pinned (seconds); absent when it is not pinned. */
  pinned: Schema.optionalKey(Schema.Number),
  markedAsUnread: Schema.optionalKey(Schema.Boolean),
  notSpam: Schema.optionalKey(Schema.Boolean),
  /** Until when the chat is muted (seconds). */
  muteEndTime: Schema.optionalKey(Schema.Number),
  /** The disappearing-messages timer in seconds. */
  ephemeralExpiration: Schema.optionalKey(Schema.Number),
  ephemeralSettingTimestamp: Schema.optionalKey(Schema.Number),
  conversationTimestamp: Schema.optionalKey(Schema.Number),
  /** `Conversation.lastMsgTimestamp`. */
  lastMessageTimestamp: Schema.optionalKey(Schema.Number),
  /** Computed: the newest message of the chunk that is not `fromMe`. */
  lastMessageReceivedTimestamp: Schema.optionalKey(Schema.Number),
  endOfHistoryTransfer: Schema.optionalKey(Schema.Boolean),
  /** A `Conversation.EndOfHistoryTransferType` value. */
  endOfHistoryTransferType: Schema.optionalKey(Schema.Number),
  createdAt: Schema.optionalKey(Schema.Number),
  createdBy: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  /** The group's participant hash (`Conversation.pHash`). */
  pHash: Schema.optionalKey(Schema.String),
  participants: Schema.optionalKey(Schema.Array(HistoryParticipant)),
  /** The trusted-contact token for the chat and when it was issued. */
  tcToken: Schema.optionalKey(Bytes),
  tcTokenTimestamp: Schema.optionalKey(Schema.Number),
  tcTokenSenderTimestamp: Schema.optionalKey(Schema.Number),
})
export type HistoryChat = typeof HistoryChat.Type

/**
 * What the phone knows about a contact. A chat yields `name` (its display
 * name, else name, else username), `username`, `lid` (`lidJid`, else
 * `accountLid`) and `phoneNumber` (`pnJid`); a `PUSH_NAME` chunk yields
 * `notify`, the name the contact chose for itself.
 */
export const HistoryContact = Schema.Struct({
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  notify: Schema.optionalKey(Schema.String),
  lid: Schema.optionalKey(Schema.String),
  phoneNumber: Schema.optionalKey(Schema.String),
  username: Schema.optionalKey(Schema.String),
  verifiedName: Schema.optionalKey(Schema.String),
})
export type HistoryContact = typeof HistoryContact.Type

/** A LID and the phone-number JID of the same account (full JIDs). */
export const LidMapping = Schema.Struct({
  lid: Schema.String,
  pn: Schema.String,
})
export type LidMapping = typeof LidMapping.Type

/** A former member of a group: when (seconds) and why they stopped being one. */
export const PastGroupParticipant = Schema.Struct({
  groupJid: Schema.String,
  jid: Schema.String,
  reason: Schema.Literals(['left', 'removed']),
  leftAt: Schema.optionalKey(Schema.Number),
})
export type PastGroupParticipant = typeof PastGroupParticipant.Type

/**
 * One processed chunk of history. `syncType` is a `HistorySyncType` value;
 * `progress` is the percentage of the whole history delivered so far and
 * `chunkOrder` the chunk's position in the sequence. Serialises to JSON.
 */
export const HistoryChunk = Schema.Struct({
  syncType: Schema.Number,
  progress: Schema.optionalKey(Schema.Number),
  chunkOrder: Schema.optionalKey(Schema.Number),
  chats: Schema.Array(HistoryChat),
  contacts: Schema.Array(HistoryContact),
  /** The messages of every chat, in the order the phone sent them. */
  messages: Schema.Array(StoredMessage),
  /** The status posts of an `INITIAL_STATUS_V3` chunk. */
  statusMessages: Schema.Array(StoredMessage),
  lidMappings: Schema.Array(LidMapping),
  pastParticipants: Schema.Array(PastGroupParticipant),
})
export type HistoryChunk = typeof HistoryChunk.Type

// ---------------------------------------------------------------------------
// Which chunks to process

/**
 * The sync types a companion processes: `INITIAL_BOOTSTRAP` (0) to `ON_DEMAND`
 * (6). `NO_HISTORY` (7) and `MESSAGE_ACCESS_STATUS` (8) are acknowledged only.
 * `FULL` is in the set but is additionally gated by {@link shouldProcess}.
 */
export const PROCESSED_SYNC_TYPES: ReadonlySet<HistorySyncType> = new Set([
  HistorySyncType.INITIAL_BOOTSTRAP,
  HistorySyncType.INITIAL_STATUS_V3,
  HistorySyncType.FULL,
  HistorySyncType.RECENT,
  HistorySyncType.PUSH_NAME,
  HistorySyncType.NON_BLOCKING_DATA,
  HistorySyncType.ON_DEMAND,
])

/** The sync types whose `conversations` become chats, contacts and messages. */
const CONVERSATION_SYNC_TYPES: ReadonlySet<HistorySyncType> = new Set([
  HistorySyncType.INITIAL_BOOTSTRAP,
  HistorySyncType.FULL,
  HistorySyncType.RECENT,
  HistorySyncType.ON_DEMAND,
])

/**
 * A notification without a `syncType`: the field has implicit presence in the
 * `.proto`, so the phone leaves `INITIAL_BOOTSTRAP` (0) off the wire.
 */
const syncTypeOf = (value: { readonly syncType?: HistorySyncType }) =>
  value.syncType ?? HistorySyncType.INITIAL_BOOTSTRAP

/**
 * Whether a history-sync notification is to be downloaded and processed: its
 * `syncType` is one of {@link PROCESSED_SYNC_TYPES}, and a `FULL` history only
 * when `syncFullHistory` is set. An absent `syncType` is `INITIAL_BOOTSTRAP`.
 * Notifications that are not processed are still acknowledged by the caller.
 */
export const shouldProcess = (
  notification: HistorySyncNotification,
  options: { readonly syncFullHistory: boolean },
): boolean => {
  const syncType = syncTypeOf(notification)
  if (!PROCESSED_SYNC_TYPES.has(syncType)) return false
  return syncType !== HistorySyncType.FULL || options.syncFullHistory
}

// ---------------------------------------------------------------------------
// Finding payloads in messages

/**
 * The history-sync notification a peer message carries: its
 * `protocolMessage` of type `HISTORY_SYNC_NOTIFICATION`, seen through any
 * `deviceSentMessage`/`ephemeralMessage` wrapper. `None` for any other message.
 * The caller must still check that the message key is `fromMe`; a notification
 * from anyone else is spoofed.
 */
export const notificationOf = (
  message: Message,
): Option.Option<HistorySyncNotification> => {
  const protocol = unwrapMessage(message).protocolMessage
  return protocol?.type === ProtocolMessageType.HISTORY_SYNC_NOTIFICATION
    ? Option.fromUndefinedOr(protocol.historySyncNotification)
    : Option.none()
}

/**
 * The phone's answer to a peer data operation request: a `protocolMessage` of
 * type `PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE`, seen through any
 * wrapper. `None` for any other message. The caller must still check that the
 * message key is `fromMe`.
 */
export const peerDataResponseOf = (
  message: Message,
): Option.Option<PeerDataOperationRequestResponseMessage> => {
  const protocol = unwrapMessage(message).protocolMessage
  return protocol?.type ===
    ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE
    ? Option.fromUndefinedOr(protocol.peerDataOperationRequestResponseMessage)
    : Option.none()
}

// ---------------------------------------------------------------------------
// Payload: inflate, decode

/**
 * Decompresses a zlib stream (`DecompressionStream('deflate')` reads the zlib
 * format, which is what the phone compresses `HistorySync` with). Fails with
 * `Inflate` when the input is not zlib or ends early.
 */
export const inflate = (
  compressed: Uint8Array,
): Effect.Effect<Uint8Array, HistorySyncError> =>
  Effect.tryPromise({
    try: async () => {
      const stream = new Blob([compressed.slice()])
        .stream()
        .pipeThrough(new DecompressionStream('deflate'))
      return new Uint8Array(await new Response(stream).arrayBuffer())
    },
    catch: cause =>
      new HistorySyncError({
        reason: 'Inflate',
        message: `inflate failed: ${describeCause(cause)}`,
        cause,
      }),
  })

/**
 * Decodes an inflated chunk as a protobuf `HistorySync`. Unknown fields are
 * skipped; malformed protobuf fails with `Decode`.
 */
export const decode = (
  bytes: Uint8Array,
): Result.Result<HistorySync, HistorySyncError> =>
  HistorySync.decode(bytes).pipe(
    Result.mapError(
      error =>
        new HistorySyncError({
          reason: 'Decode',
          message: `not a HistorySync: ${error.message}`,
          cause: error,
        }),
    ),
  )

// ---------------------------------------------------------------------------
// Processing

/** `None` for an absent or empty string: protobuf strings default to `''`. */
const nonEmpty = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value

const isPhoneNumberJid = (jid: string): boolean =>
  Jid.isUser(jid) || Jid.isHostedUser(jid)

const isLidJid = (jid: string): boolean =>
  Jid.isLid(jid) || Jid.isHostedLid(jid)

const rankOf = (
  rank: GroupParticipantRank | undefined,
): HistoryParticipantRank => {
  switch (rank) {
    case GroupParticipantRank.SUPERADMIN:
      return 'superadmin'
    case GroupParticipantRank.ADMIN:
      return 'admin'
    default:
      return 'regular'
  }
}

/** A group member; `[]` for an entry without a JID, which names nobody. */
const participantOf = (
  member: HistoryGroupParticipant,
): ReadonlyArray<HistoryParticipant> => {
  const jid = nonEmpty(member.userJid)
  return jid === undefined ? [] : [{ jid, rank: rankOf(member.rank) }]
}

const leaveReasonOf = (
  reason: LeaveReason | undefined,
): PastGroupParticipant['reason'] =>
  reason === LeaveReason.REMOVED ? 'removed' : 'left'

/**
 * The phone number of a LID chat, found in the receipts of its outgoing
 * messages: for a message we sent in a 1:1 chat `userReceipt[0].userJid` is the
 * recipient. The first outgoing message whose receipt names a phone-number JID
 * wins.
 */
const phoneNumberFromReceipts = (
  entries: ReadonlyArray<HistorySyncMsg>,
): Option.Option<string> =>
  Arr.findFirst(entries, entry =>
    entry.message?.key?.fromMe === true
      ? Option.fromUndefinedOr(entry.message.userReceipt?.[0]?.userJid).pipe(
          Option.filter(isPhoneNumberJid),
        )
      : Option.none(),
  )

/**
 * The LID/phone-number pair a conversation reveals, in Baileys' order: the
 * `pnJid` of a LID chat, the `lidJid` of a phone-number chat, then the
 * receipt fallback for a LID chat without `pnJid`.
 */
const mappingOf = (
  id: string,
  conversation: Conversation,
): Option.Option<LidMapping> => {
  const pnJid = nonEmpty(conversation.pnJid)
  const lidJid = nonEmpty(conversation.lidJid)
  if (isLidJid(id)) {
    return pnJid !== undefined
      ? Option.some({ lid: id, pn: pnJid })
      : phoneNumberFromReceipts(conversation.messages ?? []).pipe(
          Option.map(pn => ({ lid: id, pn })),
        )
  }
  return isPhoneNumberJid(id) && lidJid !== undefined
    ? Option.some({ lid: lidJid, pn: id })
    : Option.none()
}

const contactOf = (id: string, conversation: Conversation): HistoryContact => {
  const username = nonEmpty(conversation.username)
  const name =
    nonEmpty(conversation.displayName) ??
    nonEmpty(conversation.name) ??
    username
  const lid = nonEmpty(conversation.lidJid) ?? nonEmpty(conversation.accountLid)
  const phoneNumber = nonEmpty(conversation.pnJid)
  return {
    id,
    ...(name === undefined ? {} : { name }),
    ...(username === undefined ? {} : { username }),
    ...(lid === undefined ? {} : { lid }),
    ...(phoneNumber === undefined ? {} : { phoneNumber }),
  }
}

/** The newest incoming (not `fromMe`) message's time, if there is one. */
const lastReceivedTimestamp = (
  messages: ReadonlyArray<StoredMessage>,
): number | undefined =>
  messages.reduce<number | undefined>(
    (newest, message) =>
      message.key.fromMe ||
      (newest !== undefined && newest >= message.timestamp)
        ? newest
        : message.timestamp,
    undefined,
  )

const chatOf = (
  id: string,
  conversation: Conversation,
  messages: ReadonlyArray<StoredMessage>,
): HistoryChat => {
  const received = lastReceivedTimestamp(messages)
  const {
    lastMsgTimestamp,
    conversationTimestamp,
    ephemeralSettingTimestamp,
    muteEndTime,
    createdAt,
    tcTokenTimestamp,
    tcTokenSenderTimestamp,
    participant,
  } = conversation
  return {
    id,
    ...Struct.pick(conversation, [
      'name',
      'displayName',
      'username',
      'lidJid',
      'pnJid',
      'accountLid',
      'newJid',
      'oldJid',
      'unreadCount',
      'unreadMentionCount',
      'readOnly',
      'archived',
      'pinned',
      'markedAsUnread',
      'notSpam',
      'ephemeralExpiration',
      'endOfHistoryTransfer',
      'endOfHistoryTransferType',
      'createdBy',
      'description',
      'pHash',
      'tcToken',
    ]),
    ...(muteEndTime === undefined ? {} : { muteEndTime: Number(muteEndTime) }),
    ...(ephemeralSettingTimestamp === undefined
      ? {}
      : { ephemeralSettingTimestamp: Number(ephemeralSettingTimestamp) }),
    ...(conversationTimestamp === undefined
      ? {}
      : { conversationTimestamp: Number(conversationTimestamp) }),
    ...(lastMsgTimestamp === undefined
      ? {}
      : { lastMessageTimestamp: Number(lastMsgTimestamp) }),
    ...(received === undefined
      ? {}
      : { lastMessageReceivedTimestamp: received }),
    ...(createdAt === undefined ? {} : { createdAt: Number(createdAt) }),
    ...(participant === undefined
      ? {}
      : { participants: participant.flatMap(participantOf) }),
    ...(tcTokenTimestamp === undefined
      ? {}
      : { tcTokenTimestamp: Number(tcTokenTimestamp) }),
    ...(tcTokenSenderTimestamp === undefined
      ? {}
      : { tcTokenSenderTimestamp: Number(tcTokenSenderTimestamp) }),
  }
}

interface ProcessedConversation {
  readonly chat: HistoryChat
  readonly contact: HistoryContact
  readonly messages: ReadonlyArray<StoredMessage>
  readonly mapping: Option.Option<LidMapping>
}

/** `None` for a conversation without an `id`, which cannot be addressed. */
const processConversation = (
  conversation: Conversation,
): Option.Option<ProcessedConversation> => {
  const id = nonEmpty(conversation.id)
  if (id === undefined) return Option.none()
  const messages = Arr.getSomes(
    (conversation.messages ?? []).map(entry =>
      Option.fromUndefinedOr(entry.message).pipe(
        Option.flatMap(storedFromWebMessageInfo),
      ),
    ),
  )
  return Option.some({
    chat: chatOf(id, conversation, messages),
    contact: contactOf(id, conversation),
    messages,
    mapping: mappingOf(id, conversation),
  })
}

/** The first mapping of each LID wins; the explicit list comes first. */
const dedupeByLid = (
  mappings: ReadonlyArray<LidMapping>,
): ReadonlyArray<LidMapping> => {
  const seen = new Set<string>()
  return mappings.filter(({ lid }) => {
    if (seen.has(lid)) return false
    seen.add(lid)
    return true
  })
}

const explicitMappings = (sync: HistorySync): ReadonlyArray<LidMapping> =>
  Arr.getSomes(
    (sync.phoneNumberToLidMappings ?? []).map(mapping => {
      const pn = nonEmpty(mapping.pnJid)
      const lid = nonEmpty(mapping.lidJid)
      return pn === undefined || lid === undefined
        ? Option.none()
        : Option.some({ lid, pn })
    }),
  )

const pushNameContacts = (sync: HistorySync): ReadonlyArray<HistoryContact> =>
  Arr.getSomes(
    (sync.pushnames ?? []).map(entry => {
      const id = nonEmpty(entry.id)
      const notify = nonEmpty(entry.pushname)
      return id === undefined || notify === undefined
        ? Option.none()
        : Option.some({ id, notify })
    }),
  )

const pastParticipantsOf = (
  sync: HistorySync,
): ReadonlyArray<PastGroupParticipant> =>
  (sync.pastParticipants ?? []).flatMap(group => {
    const groupJid = nonEmpty(group.groupJid)
    return groupJid === undefined
      ? []
      : Arr.getSomes(
          (group.pastParticipants ?? []).map(member => {
            const jid = nonEmpty(member.userJid)
            return jid === undefined
              ? Option.none()
              : Option.some({
                  groupJid,
                  jid,
                  reason: leaveReasonOf(member.leaveReason),
                  ...(member.leaveTs === undefined
                    ? {}
                    : { leftAt: Number(member.leaveTs) }),
                })
          }),
        )
  })

/**
 * Turns a decoded `HistorySync` into a {@link HistoryChunk} (Baileys'
 * `processHistoryMessage`, plus the status feed). Pure and total.
 *
 * - `INITIAL_BOOTSTRAP`, `RECENT`, `FULL` and `ON_DEMAND` chunks yield, per
 *   conversation, a chat (every field but the messages), a contact, the
 *   conversation's messages as `StoredMessage`s, and a LID mapping when the
 *   conversation reveals one. A conversation without an `id` is skipped, and
 *   so is a message without a key.
 * - `PUSH_NAME` chunks yield `{ id, notify }` contacts and no chats.
 * - `phoneNumberToLidMappings` are mappings for every chunk; mappings are
 *   de-duplicated by LID, the explicit list taking precedence.
 * - `statusV3Messages` are the `statusMessages`; `pastParticipants` are
 *   flattened to one entry per former member.
 * - An absent `syncType` is `INITIAL_BOOTSTRAP`.
 *
 * The contacts Baileys derives from `BIZ_PRIVACY_MODE_TO_BSP`/`_TO_FB` stub
 * messages are not produced: `WebMessageInfoStubType` does not define those
 * values, so the decoder drops them.
 */
export const process = (sync: HistorySync): HistoryChunk => {
  const syncType = syncTypeOf(sync)
  const conversations = CONVERSATION_SYNC_TYPES.has(syncType)
    ? Arr.getSomes((sync.conversations ?? []).map(processConversation))
    : []
  return {
    syncType,
    ...(sync.progress === undefined ? {} : { progress: sync.progress }),
    ...(sync.chunkOrder === undefined ? {} : { chunkOrder: sync.chunkOrder }),
    chats: conversations.map(({ chat }) => chat),
    contacts: [
      ...conversations.map(({ contact }) => contact),
      ...(syncType === HistorySyncType.PUSH_NAME ? pushNameContacts(sync) : []),
    ],
    messages: conversations.flatMap(({ messages }) => messages),
    statusMessages: Arr.getSomes(
      (sync.statusV3Messages ?? []).map(storedFromWebMessageInfo),
    ),
    lidMappings: dedupeByLid([
      ...explicitMappings(sync),
      ...Arr.getSomes(conversations.map(({ mapping }) => mapping)),
    ]),
    pastParticipants: pastParticipantsOf(sync),
  }
}

// ---------------------------------------------------------------------------
// Downloading

/**
 * What the media service needs to fetch and decrypt a history blob: the
 * fields of the notification that locate and verify it. Structurally the
 * media service's `MediaReference`.
 */
export interface HistoryBlobReference {
  readonly mediaKey: Uint8Array
  readonly directPath: string
  readonly fileSha256?: Uint8Array | undefined
  readonly fileEncSha256?: Uint8Array | undefined
  readonly fileLength?: bigint | undefined
}

/**
 * The blob a notification points at, `None` when it has no `directPath` or
 * `mediaKey`. Fields the phone did not send are left out.
 */
const blobReferenceOf = (
  notification: HistorySyncNotification,
): Option.Option<HistoryBlobReference> => {
  const { mediaKey, fileSha256, fileEncSha256, fileLength } = notification
  const directPath = nonEmpty(notification.directPath)
  if (mediaKey === undefined || directPath === undefined) return Option.none()
  return Option.some({
    mediaKey,
    directPath,
    ...(fileSha256 === undefined ? {} : { fileSha256 }),
    ...(fileEncSha256 === undefined ? {} : { fileEncSha256 }),
    ...(fileLength === undefined ? {} : { fileLength }),
  })
}

/**
 * The compressed `HistorySync`: the notification's inline payload when it has
 * one (an empty one counts as none), else the downloaded and decrypted blob.
 */
const compressedPayload = <E, R>(
  notification: HistorySyncNotification,
  download: (
    reference: HistoryBlobReference,
  ) => Effect.Effect<Uint8Array, E, R>,
): Effect.Effect<Uint8Array, HistorySyncError | E, R> => {
  const inline = notification.initialHistBootstrapInlinePayload
  if (inline !== undefined && inline.length > 0) return Effect.succeed(inline)
  return Option.match(blobReferenceOf(notification), {
    onNone: () =>
      Effect.fail(
        new HistorySyncError({
          reason: 'Download',
          message:
            'history sync notification has no inline payload and no directPath and mediaKey',
        }),
      ),
    onSome: download,
  })
}

/**
 * Reads one history chunk from its notification: the inline payload when
 * present, else `download({ mediaKey, directPath, fileSha256, fileEncSha256,
 * fileLength })`, the media service fetching and decrypting the `history`
 * blob. The payload is then inflated, decoded and {@link process}ed.
 *
 * A notification with neither payload fails with `Download`; the error of
 * the `download` callback passes through untouched. When the chunk itself
 * carries no `chunkOrder` or `progress`, the notification's are used.
 */
export const fromNotification: <E, R>(
  notification: HistorySyncNotification,
  download: (
    reference: HistoryBlobReference,
  ) => Effect.Effect<Uint8Array, E, R>,
) => Effect.Effect<HistoryChunk, HistorySyncError | E, R> = Effect.fn(
  'HistorySync.fromNotification',
)(function* <E, R>(
  notification: HistorySyncNotification,
  download: (
    reference: HistoryBlobReference,
  ) => Effect.Effect<Uint8Array, E, R>,
) {
  const compressed = yield* compressedPayload(notification, download)
  const sync = yield* inflate(compressed).pipe(
    Effect.flatMap(inflated => Effect.fromResult(decode(inflated))),
  )
  const chunk = process(sync)
  const { chunkOrder, progress } = notification
  return {
    ...chunk,
    ...(chunk.chunkOrder === undefined && chunkOrder !== undefined
      ? { chunkOrder }
      : {}),
    ...(chunk.progress === undefined && progress !== undefined
      ? { progress }
      : {}),
  } satisfies HistoryChunk
})

// ---------------------------------------------------------------------------
// Store entries

/**
 * The `lid-mapping` writes for a set of mappings, the convention Baileys'
 * `LIDMappingStore` uses: `{ [pnUser]: lidUser, [`${lidUser}_reverse`]:
 * pnUser }` with the user parts only (no server, agent or device). A pair
 * whose JIDs do not decode, or have no user, is skipped.
 */
export const lidMappingEntries = (
  mappings: ReadonlyArray<LidMapping>,
): Record<string, string> =>
  Object.fromEntries(
    mappings.flatMap(({ lid, pn }) => {
      const lidUser = Option.map(Jid.decode(lid), jid => jid.user)
      const pnUser = Option.map(Jid.decode(pn), jid => jid.user)
      return Option.isSome(lidUser) &&
        Option.isSome(pnUser) &&
        lidUser.value !== '' &&
        pnUser.value !== ''
        ? [
            [pnUser.value, lidUser.value],
            [`${lidUser.value}_reverse`, pnUser.value],
          ]
        : []
    }),
  )

/** A stored `tctoken` value: the token and the second it was issued at. */
export interface TcTokenEntry {
  readonly token: Uint8Array
  readonly timestamp: string
}

/** A stored timestamp in seconds, 0 when missing or not a number. */
const storedSeconds = (timestamp: string | undefined): number => {
  const seconds = Number(timestamp)
  return Number.isFinite(seconds) ? seconds : 0
}

/**
 * The `tctoken` writes for the trusted-contact tokens a set of chats carries
 * (Baileys' `storeTcTokensFromHistorySync`): keyed by the normalised chat JID,
 * valued `{ token, timestamp }` with the timestamp as a string of seconds. A
 * chat needs a non-empty `tcToken` and a `tcTokenTimestamp` above zero, and its
 * token is written only when strictly newer than the one in `existing`; for
 * chats that normalise to the same JID the newest token wins.
 */
export const tcTokenEntries = (
  chats: ReadonlyArray<HistoryChat>,
  existing: Readonly<
    Record<string, { readonly token: Uint8Array; readonly timestamp?: string }>
  >,
): Record<string, TcTokenEntry> => {
  const entries = new Map<string, TcTokenEntry>()
  for (const chat of chats) {
    const { tcToken, tcTokenTimestamp } = chat
    const id = Jid.normalizeUser(chat.id)
    if (id === '' || tcToken === undefined || tcToken.length === 0) continue
    if (tcTokenTimestamp === undefined || tcTokenTimestamp <= 0) continue
    const known = Math.max(
      storedSeconds(existing[id]?.timestamp),
      storedSeconds(entries.get(id)?.timestamp),
    )
    if (known >= tcTokenTimestamp) continue
    entries.set(id, { token: tcToken, timestamp: String(tcTokenTimestamp) })
  }
  return Object.fromEntries(entries)
}

// ---------------------------------------------------------------------------
// Requests to the phone

const protoKey = (key: MessageKey): ProtoMessageKey => ({
  remoteJid: key.remoteJid,
  fromMe: key.fromMe,
  id: key.id,
  ...(key.participant === undefined ? {} : { participant: key.participant }),
})

/** `BigInt` of a finite number of milliseconds, 0 ("unknown") for NaN or infinity. */
const toMilliseconds = (value: number): bigint =>
  Number.isFinite(value) ? BigInt(Math.trunc(value)) : 0n

/**
 * The peer message that asks the phone for older messages of a chat: a
 * `protocolMessage` of type `PEER_DATA_OPERATION_REQUEST_MESSAGE` whose
 * `HISTORY_SYNC_ON_DEMAND` request names the oldest message the companion
 * has (`oldestMessage`, with its time in milliseconds) and how many messages
 * before it to send (`count`). The phone answers with a
 * `PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE` and then `ON_DEMAND` chunks
 * that carry this request's `peerDataRequestSessionId`. The caller encrypts
 * the message for the phone only and sends it as a `category="peer"` stanza.
 */
export const onDemandRequest = (options: {
  readonly chatJid: string
  readonly oldestMessage: MessageKey
  readonly oldestTimestampMs: number
  readonly count: number
}): Message => ({
  protocolMessage: {
    type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
    peerDataOperationRequestMessage: {
      peerDataOperationRequestType:
        PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND,
      historySyncOnDemandRequest: {
        chatJid: options.chatJid,
        oldestMsgId: options.oldestMessage.id,
        oldestMsgFromMe: options.oldestMessage.fromMe,
        onDemandMsgCount: options.count,
        oldestMsgTimestampMs: toMilliseconds(options.oldestTimestampMs),
      },
    },
  },
})

/**
 * The peer message that asks the phone to send again messages this device
 * could not decrypt: a `protocolMessage` of type
 * `PEER_DATA_OPERATION_REQUEST_MESSAGE` whose `PLACEHOLDER_MESSAGE_RESEND`
 * request holds one `messageKey` per message. The phone answers with the
 * messages in a `PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE`.
 */
export const placeholderResendRequest = (
  keys: ReadonlyArray<MessageKey>,
): Message => ({
  protocolMessage: {
    type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
    peerDataOperationRequestMessage: {
      peerDataOperationRequestType:
        PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
      placeholderMessageResendRequest: keys.map(key => ({
        messageKey: protoKey(key),
      })),
    },
  },
})
