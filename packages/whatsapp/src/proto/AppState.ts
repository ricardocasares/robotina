import * as Protobuf from '../Protobuf'
import { MessageKey } from './Message'

/**
 * App-state sync ("syncd"), from `WAProto.proto`: the versioned, MAC-protected
 * collections of chat settings and contacts that every device of an account
 * keeps in step (`SyncdPatch`, `SyncdSnapshot`, their records), and the
 * actions inside them (`SyncActionData` → `SyncActionValue`).
 *
 * Only the actions this client interprets are defined on `SyncActionValue`;
 * the rest are skipped on decode and reported as unknown. Nested messages are
 * exported flat (`ArchiveChatAction`, not `SyncActionValue.ArchiveChatAction`),
 * and `SyncdMutation.SyncdOperation` as `SyncdOperation`.
 */

/** `SyncdMutation.SyncdOperation`. */
export const SyncdOperation = {
  SET: 0,
  REMOVE: 1,
} as const
export type SyncdOperation =
  (typeof SyncdOperation)[keyof typeof SyncdOperation]

export const KeyId = Protobuf.message('KeyId', {
  id: Protobuf.bytes(1),
})
export type KeyId = Protobuf.Type<typeof KeyId>

export const SyncdVersion = Protobuf.message('SyncdVersion', {
  version: Protobuf.uint64(1),
})
export type SyncdVersion = Protobuf.Type<typeof SyncdVersion>

export const SyncdIndex = Protobuf.message('SyncdIndex', {
  blob: Protobuf.bytes(1),
})
export type SyncdIndex = Protobuf.Type<typeof SyncdIndex>

export const SyncdValue = Protobuf.message('SyncdValue', {
  blob: Protobuf.bytes(1),
})
export type SyncdValue = Protobuf.Type<typeof SyncdValue>

/**
 * One entry of a collection: the MAC of its index (`index.blob`), its
 * encrypted value followed by the value MAC (`value.blob`), and the id of the
 * app-state key both were made with.
 */
export const SyncdRecord = Protobuf.message('SyncdRecord', {
  index: Protobuf.message_(1, SyncdIndex),
  value: Protobuf.message_(2, SyncdValue),
  keyId: Protobuf.message_(3, KeyId),
})
export type SyncdRecord = Protobuf.Type<typeof SyncdRecord>

export const SyncdMutation = Protobuf.message('SyncdMutation', {
  operation: Protobuf.enum_(1, SyncdOperation),
  record: Protobuf.message_(2, SyncdRecord),
})
export type SyncdMutation = Protobuf.Type<typeof SyncdMutation>

/** The body of a patch too large for the stanza, downloaded from the CDN. */
export const SyncdMutations = Protobuf.message('SyncdMutations', {
  mutations: Protobuf.repeated(Protobuf.message_(1, SyncdMutation)),
})
export type SyncdMutations = Protobuf.Type<typeof SyncdMutations>

/** A blob on the media CDN: the same fields a media message carries. */
export const ExternalBlobReference = Protobuf.message('ExternalBlobReference', {
  mediaKey: Protobuf.bytes(1),
  directPath: Protobuf.string(2),
  handle: Protobuf.string(3),
  fileSizeBytes: Protobuf.uint64(4),
  fileSha256: Protobuf.bytes(5),
  fileEncSha256: Protobuf.bytes(6),
})
export type ExternalBlobReference = Protobuf.Type<typeof ExternalBlobReference>

/**
 * One version step of a collection. `version` is the version the patch brings
 * the collection to (the server omits it in a sync reply, where it follows
 * from the collection's version), `snapshotMac` authenticates the LT-hash
 * after the patch and `patchMac` the patch itself.
 */
export const SyncdPatch = Protobuf.message('SyncdPatch', {
  version: Protobuf.message_(1, SyncdVersion),
  mutations: Protobuf.repeated(Protobuf.message_(2, SyncdMutation)),
  externalMutations: Protobuf.message_(3, ExternalBlobReference),
  snapshotMac: Protobuf.bytes(4),
  patchMac: Protobuf.bytes(5),
  keyId: Protobuf.message_(6, KeyId),
  deviceIndex: Protobuf.uint32(8),
})
export type SyncdPatch = Protobuf.Type<typeof SyncdPatch>

/** A whole collection at one version: its records and the LT-hash MAC. */
export const SyncdSnapshot = Protobuf.message('SyncdSnapshot', {
  version: Protobuf.message_(1, SyncdVersion),
  records: Protobuf.repeated(Protobuf.message_(2, SyncdRecord)),
  mac: Protobuf.bytes(3),
  keyId: Protobuf.message_(4, KeyId),
})
export type SyncdSnapshot = Protobuf.Type<typeof SyncdSnapshot>

// ---------------------------------------------------------------------------
// Actions

/** `SyncActionValue.SyncActionMessage`: a message a range is bounded by. */
export const SyncActionMessage = Protobuf.message(
  'SyncActionValue.SyncActionMessage',
  {
    key: Protobuf.message_(1, MessageKey),
    timestamp: Protobuf.int64(2),
  },
)
export type SyncActionMessage = Protobuf.Type<typeof SyncActionMessage>

/**
 * `SyncActionValue.SyncActionMessageRange`: which messages a chat action
 * applies to, as the newest message's timestamp and the latest messages.
 */
export const SyncActionMessageRange = Protobuf.message(
  'SyncActionValue.SyncActionMessageRange',
  {
    lastMessageTimestamp: Protobuf.int64(1),
    lastSystemMessageTimestamp: Protobuf.int64(2),
    messages: Protobuf.repeated(Protobuf.message_(3, SyncActionMessage)),
  },
)
export type SyncActionMessageRange = Protobuf.Type<
  typeof SyncActionMessageRange
>

export const StarAction = Protobuf.message('SyncActionValue.StarAction', {
  starred: Protobuf.bool(1),
})
export type StarAction = Protobuf.Type<typeof StarAction>

export const ContactAction = Protobuf.message('SyncActionValue.ContactAction', {
  fullName: Protobuf.string(1),
  firstName: Protobuf.string(2),
  lidJid: Protobuf.string(3),
  saveOnPrimaryAddressbook: Protobuf.bool(4),
  pnJid: Protobuf.string(5),
  username: Protobuf.string(6),
})
export type ContactAction = Protobuf.Type<typeof ContactAction>

export const MuteAction = Protobuf.message('SyncActionValue.MuteAction', {
  muted: Protobuf.bool(1),
  muteEndTimestamp: Protobuf.int64(2),
  autoMuted: Protobuf.bool(3),
})
export type MuteAction = Protobuf.Type<typeof MuteAction>

export const PinAction = Protobuf.message('SyncActionValue.PinAction', {
  pinned: Protobuf.bool(1),
})
export type PinAction = Protobuf.Type<typeof PinAction>

export const PushNameSetting = Protobuf.message(
  'SyncActionValue.PushNameSetting',
  {
    name: Protobuf.string(1),
  },
)
export type PushNameSetting = Protobuf.Type<typeof PushNameSetting>

export const LabelEditAction = Protobuf.message(
  'SyncActionValue.LabelEditAction',
  {
    name: Protobuf.string(1),
    color: Protobuf.int32(2),
    predefinedId: Protobuf.int32(3),
    deleted: Protobuf.bool(4),
    orderIndex: Protobuf.int32(5),
    isActive: Protobuf.bool(6),
  },
)
export type LabelEditAction = Protobuf.Type<typeof LabelEditAction>

export const LabelAssociationAction = Protobuf.message(
  'SyncActionValue.LabelAssociationAction',
  {
    labeled: Protobuf.bool(1),
  },
)
export type LabelAssociationAction = Protobuf.Type<
  typeof LabelAssociationAction
>

export const LocaleSetting = Protobuf.message('SyncActionValue.LocaleSetting', {
  locale: Protobuf.string(1),
})
export type LocaleSetting = Protobuf.Type<typeof LocaleSetting>

export const ArchiveChatAction = Protobuf.message(
  'SyncActionValue.ArchiveChatAction',
  {
    archived: Protobuf.bool(1),
    messageRange: Protobuf.message_(2, SyncActionMessageRange),
  },
)
export type ArchiveChatAction = Protobuf.Type<typeof ArchiveChatAction>

export const DeleteMessageForMeAction = Protobuf.message(
  'SyncActionValue.DeleteMessageForMeAction',
  {
    deleteMedia: Protobuf.bool(1),
    messageTimestamp: Protobuf.int64(2),
  },
)
export type DeleteMessageForMeAction = Protobuf.Type<
  typeof DeleteMessageForMeAction
>

export const MarkChatAsReadAction = Protobuf.message(
  'SyncActionValue.MarkChatAsReadAction',
  {
    read: Protobuf.bool(1),
    messageRange: Protobuf.message_(2, SyncActionMessageRange),
  },
)
export type MarkChatAsReadAction = Protobuf.Type<typeof MarkChatAsReadAction>

export const ClearChatAction = Protobuf.message(
  'SyncActionValue.ClearChatAction',
  {
    messageRange: Protobuf.message_(1, SyncActionMessageRange),
  },
)
export type ClearChatAction = Protobuf.Type<typeof ClearChatAction>

export const DeleteChatAction = Protobuf.message(
  'SyncActionValue.DeleteChatAction',
  {
    messageRange: Protobuf.message_(1, SyncActionMessageRange),
  },
)
export type DeleteChatAction = Protobuf.Type<typeof DeleteChatAction>

export const UnarchiveChatsSetting = Protobuf.message(
  'SyncActionValue.UnarchiveChatsSetting',
  {
    unarchiveChats: Protobuf.bool(1),
  },
)
export type UnarchiveChatsSetting = Protobuf.Type<typeof UnarchiveChatsSetting>

export const TimeFormatAction = Protobuf.message(
  'SyncActionValue.TimeFormatAction',
  {
    isTwentyFourHourFormatEnabled: Protobuf.bool(1),
  },
)
export type TimeFormatAction = Protobuf.Type<typeof TimeFormatAction>

export const PnForLidChatAction = Protobuf.message(
  'SyncActionValue.PnForLidChatAction',
  {
    pnJid: Protobuf.string(1),
  },
)
export type PnForLidChatAction = Protobuf.Type<typeof PnForLidChatAction>

export const LockChatAction = Protobuf.message(
  'SyncActionValue.LockChatAction',
  {
    locked: Protobuf.bool(1),
  },
)
export type LockChatAction = Protobuf.Type<typeof LockChatAction>

export const LidContactAction = Protobuf.message(
  'SyncActionValue.LidContactAction',
  {
    fullName: Protobuf.string(1),
    firstName: Protobuf.string(2),
    username: Protobuf.string(3),
  },
)
export type LidContactAction = Protobuf.Type<typeof LidContactAction>

/**
 * `SyncActionValue`: what one record of a collection says. Exactly one of the
 * action fields is set; `timestamp` is in milliseconds.
 */
export const SyncActionValue = Protobuf.message('SyncActionValue', {
  timestamp: Protobuf.int64(1),
  starAction: Protobuf.message_(2, StarAction),
  contactAction: Protobuf.message_(3, ContactAction),
  muteAction: Protobuf.message_(4, MuteAction),
  pinAction: Protobuf.message_(5, PinAction),
  pushNameSetting: Protobuf.message_(7, PushNameSetting),
  labelEditAction: Protobuf.message_(14, LabelEditAction),
  labelAssociationAction: Protobuf.message_(15, LabelAssociationAction),
  localeSetting: Protobuf.message_(16, LocaleSetting),
  archiveChatAction: Protobuf.message_(17, ArchiveChatAction),
  deleteMessageForMeAction: Protobuf.message_(18, DeleteMessageForMeAction),
  markChatAsReadAction: Protobuf.message_(20, MarkChatAsReadAction),
  clearChatAction: Protobuf.message_(21, ClearChatAction),
  deleteChatAction: Protobuf.message_(22, DeleteChatAction),
  unarchiveChatsSetting: Protobuf.message_(23, UnarchiveChatsSetting),
  timeFormatAction: Protobuf.message_(30, TimeFormatAction),
  pnForLidChatAction: Protobuf.message_(37, PnForLidChatAction),
  lockChatAction: Protobuf.message_(50, LockChatAction),
  lidContactAction: Protobuf.message_(61, LidContactAction),
})
export type SyncActionValue = Protobuf.Type<typeof SyncActionValue>

/**
 * `SyncActionData`: the plaintext of a record's value. `index` is the JSON
 * array that names the record (`["archive", "<jid>"]`), `version` the
 * app-state API version the writer used.
 */
export const SyncActionData = Protobuf.message('SyncActionData', {
  index: Protobuf.bytes(1),
  value: Protobuf.message_(2, SyncActionValue),
  padding: Protobuf.bytes(3),
  version: Protobuf.int32(4),
})
export type SyncActionData = Protobuf.Type<typeof SyncActionData>
