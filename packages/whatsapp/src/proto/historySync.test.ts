import { Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import type * as Protobuf from '../Protobuf'
import * as fixtures from '../fixtures/historySync'
import {
  Conversation,
  EndOfHistoryTransferType,
  GroupParticipantRank,
  HistoryGroupParticipant,
  HistorySync,
  HistorySyncMsg,
  HistorySyncType,
  LeaveReason,
  PastParticipant,
  PastParticipants,
  PhoneNumberToLIDMapping,
  Pushname,
  type WebMessageInfo,
  WebMessageInfoStatus,
} from './index'

/** Deterministic filler bytes, so the values below match the generator's. */
const seq = (length: number, seed: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (seed + i * 31) & 0xff)

const fromHex = (text: string): Uint8Array => hexToBytes(text)

/**
 * The fixture holds protobufjs' encoding of `value`: ours must be byte for
 * byte identical, and decoding it must give `value` back.
 */
const matchesProtobufjs = <T>(
  message: Protobuf.Message<T>,
  value: T,
  expectedHex: string,
): void => {
  assert.strictEqual(bytesToHex(message.encode(value)), expectedHex)
  assert.deepStrictEqual(
    Result.getOrThrow(message.decode(fromHex(expectedHex))),
    value,
  )
}

const pnJid = '5511999998888@s.whatsapp.net'
const lidJid = '98765432109876@lid'
const aliceJid = '5521988887777@s.whatsapp.net'
const bobLid = '55512345678901@lid'
const groupJid = '120363012345678901@g.us'
const statusJid = 'status@broadcast'

/**
 * A text message with a distinct id and timestamp per `n`. `sender` is the
 * group member (or status author) that wrote it, as `key.participant` and
 * `participant`; leave it out in a 1:1 chat.
 */
const webMessage = (
  n: number,
  remoteJid: string,
  fromMe: boolean,
  sender?: string,
): WebMessageInfo => ({
  key: {
    remoteJid,
    fromMe,
    id: `3EB0${(0xa000 + n).toString(16).toUpperCase()}`,
    ...(sender === undefined ? {} : { participant: sender }),
  },
  message: { conversation: `message number ${n}` },
  messageTimestamp: BigInt(1700000000 + n),
  status:
    n % 2 === 0 ? WebMessageInfoStatus.READ : WebMessageInfoStatus.DELIVERY_ACK,
  ...(sender === undefined ? {} : { participant: sender }),
  pushName: fromMe ? 'Álvaro 🚀' : `Contact ${n}`,
})

const historySyncMsg: HistorySyncMsg = {
  message: webMessage(1, lidJid, true),
  msgOrderId: 7n,
}

const historyGroupParticipant: HistoryGroupParticipant = {
  userJid: aliceJid,
  rank: GroupParticipantRank.SUPERADMIN,
}

const historyGroupParticipantRegular: HistoryGroupParticipant = {
  userJid: bobLid,
  rank: GroupParticipantRank.REGULAR,
}

/** Every field `Conversation` defines. */
const conversationFull: Conversation = {
  id: groupJid,
  messages: [
    { message: webMessage(11, groupJid, false, aliceJid), msgOrderId: 3n },
  ],
  newJid: '120363099999999999@g.us',
  oldJid: '120363011111111111@g.us',
  lastMsgTimestamp: 1700000011n,
  unreadCount: 4,
  readOnly: true,
  endOfHistoryTransfer: true,
  ephemeralExpiration: 604800,
  ephemeralSettingTimestamp: 1699990000n,
  endOfHistoryTransferType:
    EndOfHistoryTransferType.COMPLETE_ON_DEMAND_SYNC_BUT_MORE_MSG_REMAIN_ON_PRIMARY,
  conversationTimestamp: 1700000011n,
  name: 'Família 👨‍👩‍👧',
  pHash: '2:abc123',
  notSpam: true,
  archived: true,
  unreadMentionCount: 2,
  markedAsUnread: true,
  participant: [
    { userJid: aliceJid, rank: GroupParticipantRank.REGULAR },
    { userJid: bobLid, rank: GroupParticipantRank.ADMIN },
    { userJid: pnJid, rank: GroupParticipantRank.SUPERADMIN },
  ],
  tcToken: seq(24, 41),
  tcTokenTimestamp: 1699999000n,
  pinned: 1700000100,
  muteEndTime: 18446744073709551615n,
  tcTokenSenderTimestamp: 1699999500n,
  createdAt: 1600000000n,
  createdBy: aliceJid,
  description: 'Almoço de domingo',
  displayName: 'Família',
  pnJid,
  lidJid,
  username: 'familia',
  accountLid: bobLid,
}

/** A 1:1 chat addressed by LID, with the phone number it maps to. */
const conversationLid: Conversation = {
  id: lidJid,
  messages: [
    { message: webMessage(1, lidJid, true), msgOrderId: 2n },
    { message: webMessage(2, lidJid, false), msgOrderId: 1n },
  ],
  lastMsgTimestamp: 1700000002n,
  unreadCount: 1,
  readOnly: false,
  endOfHistoryTransfer: true,
  endOfHistoryTransferType:
    EndOfHistoryTransferType.COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY,
  conversationTimestamp: 1700000002n,
  name: 'Bob',
  archived: false,
  pinned: 0,
  displayName: 'Bob',
  pnJid,
  lidJid,
  username: 'bob',
  accountLid: lidJid,
}

/** A group with its members and a trusted-contact token. */
const conversationGroup: Conversation = {
  id: groupJid,
  messages: [
    { message: webMessage(3, groupJid, false, aliceJid), msgOrderId: 4n },
    { message: webMessage(4, groupJid, true, pnJid), msgOrderId: 3n },
  ],
  lastMsgTimestamp: 1700000004n,
  unreadCount: 12,
  ephemeralExpiration: 86400,
  ephemeralSettingTimestamp: 1699990000n,
  endOfHistoryTransferType:
    EndOfHistoryTransferType.COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY,
  conversationTimestamp: 1700000004n,
  name: 'Família 👨‍👩‍👧',
  participant: [
    { userJid: pnJid, rank: GroupParticipantRank.SUPERADMIN },
    { userJid: aliceJid, rank: GroupParticipantRank.ADMIN },
    { userJid: bobLid, rank: GroupParticipantRank.REGULAR },
  ],
  tcToken: seq(20, 5),
  tcTokenTimestamp: 1699999000n,
  muteEndTime: 1800000000n,
  createdAt: 1600000000n,
  createdBy: aliceJid,
  description: 'Almoço de domingo',
}

/** Optional fields that are present but zero, false or the first enum value. */
const conversationZeroValues: Conversation = {
  id: lidJid,
  lastMsgTimestamp: 0n,
  unreadCount: 0,
  readOnly: false,
  endOfHistoryTransfer: false,
  ephemeralExpiration: 0,
  ephemeralSettingTimestamp: 0n,
  endOfHistoryTransferType:
    EndOfHistoryTransferType.COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY,
  conversationTimestamp: 0n,
  notSpam: false,
  archived: false,
  unreadMentionCount: 0,
  markedAsUnread: false,
  pinned: 0,
  muteEndTime: 0n,
}

/**
 * What decoding `fixtures.conversationWithUnknownFields` must give: only the
 * fields `Conversation` defines. The fixture also sets `disappearingMode`,
 * `contactPrimaryIdentityKey`, `wallpaper`, `mediaVisibility`, `suspended`,
 * `terminated`, `support`, `isParentGroup`, `isDefaultSubgroup`,
 * `parentGroupId`, `shareOwnPn`, `pnhDuplicateLidThread`, `lidOriginType`,
 * `commentsCount`, `locked`, `capiCreatedGroup`, `limitSharing*` and
 * `maibaAiThreadEnabled`, and a `memberLabel` on the group participant.
 */
const conversationKnownFields: Conversation = {
  id: groupJid,
  messages: [
    { message: webMessage(31, groupJid, false, aliceJid), msgOrderId: 5n },
  ],
  newJid: '120363099999999999@g.us',
  lastMsgTimestamp: 1700000031n,
  unreadCount: 6,
  name: 'Família',
  participant: [{ userJid: aliceJid, rank: GroupParticipantRank.ADMIN }],
  tcToken: seq(16, 3),
  displayName: 'Família',
  pnJid,
  lidJid,
  accountLid: bobLid,
}

const pushname: Pushname = { id: pnJid, pushname: 'Álvaro 🚀' }

const pastParticipantLeft: PastParticipant = {
  userJid: aliceJid,
  leaveReason: LeaveReason.LEFT,
  leaveTs: 1699000000n,
}

const pastParticipantRemoved: PastParticipant = {
  userJid: bobLid,
  leaveReason: LeaveReason.REMOVED,
  leaveTs: 1699500000n,
}

const pastParticipants: PastParticipants = {
  groupJid,
  pastParticipants: [pastParticipantLeft, pastParticipantRemoved],
}

const phoneNumberToLidMapping: PhoneNumberToLIDMapping = { pnJid, lidJid }

/** A `RECENT` chunk: two chats plus everything else a chunk can carry. */
const historySyncRecent: HistorySync = {
  syncType: HistorySyncType.RECENT,
  conversations: [conversationLid, conversationGroup],
  chunkOrder: 2,
  progress: 37,
  pushnames: [pushname, { id: lidJid, pushname: 'Bob' }],
  threadIdUserSecret: seq(32, 99),
  threadDsTimeframeOffset: 30,
  pastParticipants: [
    pastParticipants,
    {
      groupJid: '120363055555555555@g.us',
      pastParticipants: [
        {
          userJid: pnJid,
          leaveReason: LeaveReason.LEFT,
          leaveTs: 1698000000n,
        },
      ],
    },
  ],
  phoneNumberToLidMappings: [
    phoneNumberToLidMapping,
    { pnJid: aliceJid, lidJid: bobLid },
  ],
  companionMetaNonce: 'nonce-abc123',
}

const historySyncPushName: HistorySync = {
  syncType: HistorySyncType.PUSH_NAME,
  pushnames: [
    pushname,
    { id: aliceJid, pushname: 'Alice' },
    { id: bobLid, pushname: 'Bob (LID)' },
  ],
}

const historySyncStatusV3: HistorySync = {
  syncType: HistorySyncType.INITIAL_STATUS_V3,
  statusV3Messages: [
    webMessage(21, statusJid, false, aliceJid),
    webMessage(22, statusJid, false, bobLid),
  ],
  chunkOrder: 1,
  progress: 50,
}

/**
 * An initial bootstrap chunk. proto3 leaves the default `syncType` (0) off the
 * wire, so protobufjs' encoding has no field 1 and decodes without `syncType`.
 */
const historySyncInitialBootstrap: HistorySync = {
  syncType: HistorySyncType.INITIAL_BOOTSTRAP,
  conversations: [conversationLid],
  chunkOrder: 0,
  progress: 12,
}

/**
 * What decoding `fixtures.historySyncWithUnknownFields` must give. The fixture
 * also sets `globalSettings`, `recentStickers`, `callLogRecords`,
 * `aiWaitListState`, `accounts` and `shareableChatIdentifierEncryptionKey`.
 */
const historySyncKnownFields: HistorySync = {
  syncType: HistorySyncType.RECENT,
  conversations: [conversationLid],
  chunkOrder: 3,
  progress: 80,
  pushnames: [pushname],
  companionMetaNonce: 'nonce-abc123',
}

/** `chats` conversations of `perChat` messages each, all distinct. */
const manyChats = (chats: number, perChat: number): HistorySync => ({
  syncType: HistorySyncType.FULL,
  conversations: Array.from({ length: chats }, (_, c): Conversation => {
    const id = `${100000000000 + c}@lid`
    return {
      id,
      messages: Array.from({ length: perChat }, (_, m) => ({
        message: webMessage(c * perChat + m, id, m % 3 === 0),
        msgOrderId: BigInt(m + 1),
      })),
      lastMsgTimestamp: BigInt(1700000000 + c),
      unreadCount: c % 7,
      name: `Chat ${c}`,
      tcToken: seq(20, c),
      tcTokenTimestamp: BigInt(1699000000 + c),
    }
  }),
  chunkOrder: 1,
  progress: 100,
})

describe('HistorySyncMsg', () => {
  it('encodes a message with its order id like protobufjs', () => {
    matchesProtobufjs(HistorySyncMsg, historySyncMsg, fixtures.historySyncMsg)
  })
})

describe('GroupParticipant', () => {
  it('encodes a participant like protobufjs', () => {
    matchesProtobufjs(
      HistoryGroupParticipant,
      historyGroupParticipant,
      fixtures.historyGroupParticipant,
    )
  })

  it('writes a regular rank (0) that is present', () => {
    matchesProtobufjs(
      HistoryGroupParticipant,
      historyGroupParticipantRegular,
      fixtures.historyGroupParticipantRegular,
    )
  })
})

describe('Conversation', () => {
  it('encodes every defined field like protobufjs', () => {
    matchesProtobufjs(Conversation, conversationFull, fixtures.conversationFull)
  })

  it('covers every field the definition has', () => {
    assert.deepStrictEqual(
      Object.keys(conversationFull).sort(),
      Object.keys(Conversation.fields).sort(),
    )
  })

  it('encodes a LID chat with its phone number like protobufjs', () => {
    matchesProtobufjs(Conversation, conversationLid, fixtures.conversationLid)
  })

  it('encodes a group with participants and a tctoken like protobufjs', () => {
    matchesProtobufjs(
      Conversation,
      conversationGroup,
      fixtures.conversationGroup,
    )
  })

  it('writes optional fields that are zero, false or the first enum value', () => {
    matchesProtobufjs(
      Conversation,
      conversationZeroValues,
      fixtures.conversationZeroValues,
    )
  })

  it('keeps the messages and participants in order', () => {
    const decoded = Result.getOrThrow(
      Conversation.decode(fromHex(fixtures.conversationGroup)),
    )
    assert.deepStrictEqual(
      decoded.messages?.map(entry => entry.message?.key?.id),
      ['3EB0A003', '3EB0A004'],
    )
    assert.deepStrictEqual(
      decoded.participant?.map(entry => entry.rank),
      [
        GroupParticipantRank.SUPERADMIN,
        GroupParticipantRank.ADMIN,
        GroupParticipantRank.REGULAR,
      ],
    )
  })

  it('carries a uint64 above 2^53 (mute forever) intact', () => {
    const decoded = Result.getOrThrow(
      Conversation.decode(fromHex(fixtures.conversationFull)),
    )
    assert.strictEqual(decoded.muteEndTime, 18446744073709551615n)
  })

  it('decodes a protobufjs encoding with fields it does not define', () => {
    // wallpaper, disappearingMode, mediaVisibility and the rest are skipped,
    // including a memberLabel nested in a participant.
    assert.deepStrictEqual(
      Result.getOrThrow(
        Conversation.decode(fromHex(fixtures.conversationWithUnknownFields)),
      ),
      conversationKnownFields,
    )
  })

  it('drops an enum value it does not list instead of failing', () => {
    // id "a", endOfHistoryTransferType = 7
    assert.deepStrictEqual(
      Result.getOrThrow(Conversation.decode(fromHex('0a0161' + '5807'))),
      { id: 'a' },
    )
  })
})

describe('Pushname', () => {
  it('encodes a push name like protobufjs', () => {
    matchesProtobufjs(Pushname, pushname, fixtures.pushname)
  })
})

describe('PastParticipants', () => {
  it('encodes a participant who left like protobufjs', () => {
    matchesProtobufjs(
      PastParticipant,
      pastParticipantLeft,
      fixtures.pastParticipantLeft,
    )
  })

  it('encodes a removed participant like protobufjs', () => {
    matchesProtobufjs(
      PastParticipant,
      pastParticipantRemoved,
      fixtures.pastParticipantRemoved,
    )
  })

  it('encodes a group with its past participants like protobufjs', () => {
    matchesProtobufjs(
      PastParticipants,
      pastParticipants,
      fixtures.pastParticipants,
    )
  })

  it('drops a leave reason it does not list instead of failing', () => {
    // userJid "a", leaveReason = 5
    assert.deepStrictEqual(
      Result.getOrThrow(PastParticipant.decode(fromHex('0a0161' + '1005'))),
      { userJid: 'a' },
    )
  })
})

describe('PhoneNumberToLIDMapping', () => {
  it('encodes a mapping like protobufjs', () => {
    matchesProtobufjs(
      PhoneNumberToLIDMapping,
      phoneNumberToLidMapping,
      fixtures.phoneNumberToLidMapping,
    )
  })
})

describe('HistorySync', () => {
  it('encodes a RECENT chunk with chats, push names and mappings like protobufjs', () => {
    matchesProtobufjs(
      HistorySync,
      historySyncRecent,
      fixtures.historySyncRecent,
    )
  })

  it('reaches the messages of both conversations', () => {
    const decoded = Result.getOrThrow(
      HistorySync.decode(fromHex(fixtures.historySyncRecent)),
    )
    assert.strictEqual(decoded.syncType, HistorySyncType.RECENT)
    assert.deepStrictEqual(
      decoded.conversations?.map(chat => [
        chat.id,
        chat.messages?.map(entry => entry.message?.message?.conversation),
      ]),
      [
        [lidJid, ['message number 1', 'message number 2']],
        [groupJid, ['message number 3', 'message number 4']],
      ],
    )
    assert.strictEqual(decoded.conversations?.[0]?.pnJid, pnJid)
    assert.deepStrictEqual(
      decoded.conversations?.[1]?.tcToken,
      conversationGroup.tcToken,
    )
  })

  it('encodes a PUSH_NAME chunk with only push names like protobufjs', () => {
    matchesProtobufjs(
      HistorySync,
      historySyncPushName,
      fixtures.historySyncPushName,
    )
  })

  it('encodes an INITIAL_STATUS_V3 chunk with status posts like protobufjs', () => {
    matchesProtobufjs(
      HistorySync,
      historySyncStatusV3,
      fixtures.historySyncStatusV3,
    )
  })

  it('covers every field the definition has', () => {
    assert.deepStrictEqual(
      [
        ...new Set([
          ...Object.keys(historySyncRecent),
          ...Object.keys(historySyncStatusV3),
        ]),
      ].sort(),
      Object.keys(HistorySync.fields).sort(),
    )
  })

  it('leaves syncType off the wire for INITIAL_BOOTSTRAP, like proto3', () => {
    const { syncType: _syncType, ...withoutSyncType } =
      historySyncInitialBootstrap
    // protobufjs omits the default; we read it back as absent ...
    assert.deepStrictEqual(
      Result.getOrThrow(
        HistorySync.decode(fromHex(fixtures.historySyncInitialBootstrap)),
      ),
      withoutSyncType,
    )
    assert.strictEqual(
      bytesToHex(HistorySync.encode(withoutSyncType)),
      fixtures.historySyncInitialBootstrap,
    )
    // ... while an explicit 0 is a valid encoding that round-trips.
    assert.strictEqual(
      bytesToHex(HistorySync.encode(historySyncInitialBootstrap)),
      '0800' + fixtures.historySyncInitialBootstrap,
    )
    assert.deepStrictEqual(
      Result.getOrThrow(
        HistorySync.decode(HistorySync.encode(historySyncInitialBootstrap)),
      ),
      historySyncInitialBootstrap,
    )
  })

  it('decodes a protobufjs encoding with fields it does not define', () => {
    // globalSettings, recentStickers, callLogRecords, ... are skipped.
    assert.deepStrictEqual(
      Result.getOrThrow(
        HistorySync.decode(fromHex(fixtures.historySyncWithUnknownFields)),
      ),
      historySyncKnownFields,
    )
  })

  it('decodes an empty buffer to an empty chunk', () => {
    assert.deepStrictEqual(
      Result.getOrThrow(HistorySync.decode(new Uint8Array())),
      {},
    )
  })

  it('drops a sync type it does not list instead of failing', () => {
    // syncType = 99, chunkOrder = 4
    assert.deepStrictEqual(
      Result.getOrThrow(HistorySync.decode(fromHex('0863' + '2804'))),
      { chunkOrder: 4 },
    )
  })

  it('fails on truncated input and never throws', () => {
    const bytes = fromHex(fixtures.historySyncRecent)
    for (let length = 0; length < bytes.length; length++) {
      const result = HistorySync.decode(bytes.subarray(0, length))
      if (length === bytes.length - 1) assert.isTrue(Result.isFailure(result))
    }
  })

  it('fails when a nested length runs past the end of the buffer', () => {
    // conversations (field 2) claiming 5 bytes with only 1 present
    const result = HistorySync.decode(fromHex('1205' + '0a'))
    assert.isTrue(Result.isFailure(result))
  })

  it('fails on a corrupted nested message and names it', () => {
    // conversations[0] holds a message (field 2) that is cut short
    const result = HistorySync.decode(fromHex('1205' + '1203' + '0a0a' + '01'))
    assert.isTrue(Result.isFailure(result))
    if (Result.isFailure(result)) {
      assert.match(result.failure.message, /^Cannot decode HistorySync: /)
    }
  })

  it('types sync types as the enum and 64-bit timestamps as bigint', () => {
    // @ts-expect-error 99 is not a HistorySyncType
    const _syncType: HistorySync = { syncType: 99 }
    // @ts-expect-error muteEndTime is a uint64, so a bigint
    const _muteEndTime: Conversation = { muteEndTime: 5 }
    assert.strictEqual(HistorySyncType.RECENT, 3)
  })
})

describe('a large chunk', () => {
  it('decodes 50 conversations of 20 messages each', () => {
    const chunk = manyChats(50, 20)
    const bytes = HistorySync.encode(chunk)
    const decoded = Result.getOrThrow(HistorySync.decode(bytes))
    const conversations = decoded.conversations ?? []
    assert.strictEqual(conversations.length, 50)
    assert.isTrue(conversations.every(chat => chat.messages?.length === 20))
    assert.strictEqual(
      conversations.reduce(
        (total, chat) => total + (chat.messages?.length ?? 0),
        0,
      ),
      1000,
    )
    assert.deepStrictEqual(
      conversations.at(-1)?.messages?.at(-1)?.message?.key?.id,
      '3EB0A3E7',
    )
    assert.deepStrictEqual(decoded, chunk)
  })
})
