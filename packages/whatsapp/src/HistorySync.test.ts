import { Effect, Option, Ref, Result, Schema } from 'effect'

import { assert, describe, it } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import type { MessageKey } from './AuthCreds'
import * as History from './HistorySync'
import type { HistoryBlobReference, HistoryChunk } from './HistorySync'
import type { StoredMessage } from './MessageStore'
import { storedFromWebMessageInfo } from './Messages'
import * as F from './fixtures/historySync'
import * as MediaFixtures from './fixtures/media'
import {
  EndOfHistoryTransferType,
  GroupParticipantRank,
  HistorySync,
  HistorySyncType,
  LeaveReason,
  Message,
  PeerDataOperationRequestType,
  ProtocolMessageType,
  WebMessageInfoStatus,
} from './proto'
import type {
  Conversation,
  HistorySyncNotification,
  WebMessageInfo,
} from './proto'

const fromHex = hexToBytes

// ---------------------------------------------------------------------------
// Values: the ones the fixtures were encoded from (see fixtures/historySync.ts)

/** Deterministic filler bytes: byte `i` is `(seed + i * 31) & 0xff`. */
const seq = (length: number, seed: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (seed + i * 31) & 0xff)

const alicePn = '5521988887777@s.whatsapp.net'
const aliceLid = '55512345678901@lid'
const bobPn = '5511999998888@s.whatsapp.net'
const bobLid = '98765432109876@lid'
const carolPn = '4915123456789@s.whatsapp.net'
const carolLid = '44455566677788@lid'
const frankPn = '5491155556666@s.whatsapp.net'
const frankLid = '33322211100099@lid'
const gracePn = '34600111222@s.whatsapp.net'
const familyGroup = '120363012345678901@g.us'
const oldGroup = '120363055555555555@g.us'
const statusJid = 'status@broadcast'

interface MessageOptions {
  /** The group member or status author: `key.participant` and `participant`. */
  readonly sender?: string
  /** The `userJid`s of the message's `userReceipt` entries, in order. */
  readonly receipts?: ReadonlyArray<string>
}

/** A text message with a distinct id and a timestamp of `1700000000 + n`. */
const webMessage = (
  n: number,
  remoteJid: string,
  fromMe: boolean,
  options: MessageOptions = {},
): WebMessageInfo => ({
  key: {
    remoteJid,
    fromMe,
    id: `3EB0${(0xb000 + n).toString(16).toUpperCase()}`,
    ...(options.sender === undefined ? {} : { participant: options.sender }),
  },
  message: { conversation: `history message ${n}` },
  messageTimestamp: BigInt(1700000000 + n),
  status:
    n % 2 === 0 ? WebMessageInfoStatus.READ : WebMessageInfoStatus.DELIVERY_ACK,
  ...(options.sender === undefined ? {} : { participant: options.sender }),
  pushName: fromMe ? 'Álvaro 🚀' : `Contact ${n}`,
  ...(options.receipts === undefined
    ? {}
    : {
        userReceipt: options.receipts.map(userJid => ({
          userJid,
          receiptTimestamp: BigInt(1700000000 + n),
        })),
      }),
})

/** A 1:1 phone-number chat that knows the contact's LID. Newest message first. */
const aliceChat: Conversation = {
  id: alicePn,
  messages: [
    { message: webMessage(5, alicePn, true), msgOrderId: 3n },
    { message: webMessage(3, alicePn, false), msgOrderId: 2n },
    { message: webMessage(1, alicePn, false), msgOrderId: 1n },
  ],
  lastMsgTimestamp: 1700000005n,
  unreadCount: 2,
  readOnly: true,
  endOfHistoryTransfer: true,
  endOfHistoryTransferType:
    EndOfHistoryTransferType.COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY,
  conversationTimestamp: 1700000005n,
  name: 'Alice',
  archived: true,
  displayName: 'Alice Souza',
  username: 'alice',
  lidJid: aliceLid,
}

/**
 * A LID chat that carries the phone number. Its outgoing message has a receipt
 * for another number, which the `pnJid` must win over.
 */
const bobChat: Conversation = {
  id: bobLid,
  messages: [
    {
      message: webMessage(8, bobLid, true, { receipts: [carolPn] }),
      msgOrderId: 5n,
    },
    { message: webMessage(6, bobLid, false), msgOrderId: 4n },
  ],
  lastMsgTimestamp: 1700000008n,
  unreadCount: 1,
  conversationTimestamp: 1700000008n,
  name: 'Bob',
  pinned: 1700000100,
  markedAsUnread: true,
  unreadMentionCount: 3,
  pnJid: bobPn,
  username: 'bob',
  accountLid: bobLid,
}

/**
 * A LID chat without `pnJid`: the number comes from the receipt of the first
 * outgoing message whose receipt names a phone number. The newest outgoing
 * message's receipt names a LID, and the incoming message's one another number.
 */
const carolChat: Conversation = {
  id: carolLid,
  messages: [
    {
      message: webMessage(12, carolLid, true, { receipts: [aliceLid] }),
      msgOrderId: 8n,
    },
    {
      message: webMessage(11, carolLid, false, { receipts: [bobPn] }),
      msgOrderId: 7n,
    },
    {
      message: webMessage(10, carolLid, true, { receipts: [carolPn, bobPn] }),
      msgOrderId: 6n,
    },
  ],
  lastMsgTimestamp: 1700000012n,
  conversationTimestamp: 1700000012n,
  name: 'Carol',
}

/**
 * A group: every kind of field, a trusted-contact token, and messages the
 * processing must skip (one without a key, one without a message).
 */
const familyChat: Conversation = {
  id: familyGroup,
  messages: [
    {
      message: webMessage(21, familyGroup, false, { sender: alicePn }),
      msgOrderId: 12n,
    },
    {
      message: webMessage(20, familyGroup, true, { sender: bobPn }),
      msgOrderId: 11n,
    },
    {
      message: {
        message: { conversation: 'a message without a key' },
        messageTimestamp: 1700000099n,
      },
      msgOrderId: 10n,
    },
    { msgOrderId: 9n },
  ],
  newJid: '120363099999999999@g.us',
  oldJid: '120363011111111111@g.us',
  lastMsgTimestamp: 1700000021n,
  unreadCount: 12,
  readOnly: true,
  endOfHistoryTransfer: true,
  ephemeralExpiration: 86400,
  ephemeralSettingTimestamp: 1699990000n,
  endOfHistoryTransferType:
    EndOfHistoryTransferType.COMPLETE_ON_DEMAND_SYNC_BUT_MORE_MSG_REMAIN_ON_PRIMARY,
  conversationTimestamp: 1700000021n,
  name: 'Família 👨‍👩‍👧',
  pHash: '2:abc123',
  notSpam: true,
  archived: true,
  unreadMentionCount: 2,
  markedAsUnread: true,
  participant: [
    { userJid: alicePn, rank: GroupParticipantRank.SUPERADMIN },
    { userJid: bobLid, rank: GroupParticipantRank.ADMIN },
    { userJid: carolLid, rank: GroupParticipantRank.REGULAR },
  ],
  tcToken: seq(20, 5),
  tcTokenTimestamp: 1699999000n,
  pinned: 1700000200,
  muteEndTime: 1800000000n,
  tcTokenSenderTimestamp: 1699999500n,
  createdAt: 1600000000n,
  createdBy: alicePn,
  description: 'Almoço de domingo',
  displayName: 'Família',
}

/** A conversation without an id cannot be addressed: it and its messages are skipped. */
const ghostChat: Conversation = {
  messages: [{ message: webMessage(30, alicePn, false), msgOrderId: 13n }],
  name: 'Ghost',
}

/** A chat that holds nothing but its id. */
const frankChat: Conversation = { id: frankPn }

/** The `RECENT` chunk: chats, mappings, former group members. */
const recentChunk: HistorySync = {
  syncType: HistorySyncType.RECENT,
  conversations: [
    aliceChat,
    bobChat,
    carolChat,
    familyChat,
    ghostChat,
    frankChat,
  ],
  chunkOrder: 2,
  progress: 37,
  // Push names are not read from a `RECENT` chunk.
  pushnames: [{ id: alicePn, pushname: 'Alice S.' }],
  threadIdUserSecret: seq(32, 99),
  threadDsTimeframeOffset: 30,
  pastParticipants: [
    {
      groupJid: familyGroup,
      pastParticipants: [
        {
          userJid: alicePn,
          leaveReason: LeaveReason.LEFT,
          leaveTs: 1699000000n,
        },
        {
          userJid: bobLid,
          leaveReason: LeaveReason.REMOVED,
          leaveTs: 1699500000n,
        },
      ],
    },
    {
      groupJid: oldGroup,
      pastParticipants: [
        {
          userJid: carolPn,
          leaveReason: LeaveReason.REMOVED,
          leaveTs: 1698000000n,
        },
      ],
    },
  ],
  // The first and third repeat what the chats say; the last has no LID.
  phoneNumberToLidMappings: [
    { pnJid: alicePn, lidJid: aliceLid },
    { pnJid: frankPn, lidJid: frankLid },
    { pnJid: bobPn, lidJid: bobLid },
    { pnJid: gracePn },
  ],
  companionMetaNonce: 'nonce-abc123',
}

/** The `PUSH_NAME` chunk: the names contacts chose for themselves. */
const pushNameChunk: HistorySync = {
  syncType: HistorySyncType.PUSH_NAME,
  pushnames: [
    { id: alicePn, pushname: 'Alice S.' },
    { id: bobLid, pushname: 'Bob 🚀' },
    { id: carolPn, pushname: 'Carol' },
  ],
  chunkOrder: 4,
  progress: 62,
}

/** The `INITIAL_STATUS_V3` chunk: the status feed, with one post without a key. */
const statusChunk: HistorySync = {
  syncType: HistorySyncType.INITIAL_STATUS_V3,
  statusV3Messages: [
    webMessage(41, statusJid, false, { sender: alicePn }),
    {
      message: { conversation: 'a status without a key' },
      messageTimestamp: 1700000098n,
    },
    webMessage(42, statusJid, false, { sender: bobLid }),
  ],
  chunkOrder: 1,
  progress: 50,
}

/**
 * The `INITIAL_BOOTSTRAP` chunk, which is what a notification carries inline.
 * `syncType` is left out: the value 0 is not written on the wire.
 */
const bootstrapChunk: HistorySync = {
  conversations: [
    {
      id: bobPn,
      messages: [{ message: webMessage(51, bobPn, false), msgOrderId: 1n }],
      lastMsgTimestamp: 1700000051n,
      unreadCount: 1,
      name: 'Bob',
      lidJid: bobLid,
    },
  ],
  chunkOrder: 1,
  progress: 12,
}

// ---------------------------------------------------------------------------
// Helpers and expected results

const stored = (info: WebMessageInfo): StoredMessage =>
  Option.getOrThrow(storedFromWebMessageInfo(info))

/** A chunk of `syncType` with nothing in it, except what `rest` says. */
const chunk = (
  syncType: number,
  rest: Partial<Omit<HistoryChunk, 'syncType'>> = {},
): HistoryChunk => ({
  syncType,
  chats: [],
  contacts: [],
  messages: [],
  statusMessages: [],
  lidMappings: [],
  pastParticipants: [],
  ...rest,
})

const expectedRecent: HistoryChunk = chunk(HistorySyncType.RECENT, {
  progress: 37,
  chunkOrder: 2,
  chats: [
    {
      id: alicePn,
      name: 'Alice',
      displayName: 'Alice Souza',
      username: 'alice',
      lidJid: aliceLid,
      unreadCount: 2,
      readOnly: true,
      archived: true,
      endOfHistoryTransfer: true,
      endOfHistoryTransferType: 1,
      conversationTimestamp: 1700000005,
      lastMessageTimestamp: 1700000005,
      lastMessageReceivedTimestamp: 1700000003,
    },
    {
      id: bobLid,
      name: 'Bob',
      username: 'bob',
      pnJid: bobPn,
      accountLid: bobLid,
      unreadCount: 1,
      pinned: 1700000100,
      markedAsUnread: true,
      unreadMentionCount: 3,
      conversationTimestamp: 1700000008,
      lastMessageTimestamp: 1700000008,
      lastMessageReceivedTimestamp: 1700000006,
    },
    {
      id: carolLid,
      name: 'Carol',
      conversationTimestamp: 1700000012,
      lastMessageTimestamp: 1700000012,
      lastMessageReceivedTimestamp: 1700000011,
    },
    {
      id: familyGroup,
      name: 'Família 👨‍👩‍👧',
      displayName: 'Família',
      newJid: '120363099999999999@g.us',
      oldJid: '120363011111111111@g.us',
      unreadCount: 12,
      unreadMentionCount: 2,
      readOnly: true,
      archived: true,
      pinned: 1700000200,
      markedAsUnread: true,
      notSpam: true,
      muteEndTime: 1800000000,
      ephemeralExpiration: 86400,
      ephemeralSettingTimestamp: 1699990000,
      conversationTimestamp: 1700000021,
      lastMessageTimestamp: 1700000021,
      lastMessageReceivedTimestamp: 1700000021,
      endOfHistoryTransfer: true,
      endOfHistoryTransferType: 2,
      createdAt: 1600000000,
      createdBy: alicePn,
      description: 'Almoço de domingo',
      pHash: '2:abc123',
      participants: [
        { jid: alicePn, rank: 'superadmin' },
        { jid: bobLid, rank: 'admin' },
        { jid: carolLid, rank: 'regular' },
      ],
      tcToken: seq(20, 5),
      tcTokenTimestamp: 1699999000,
      tcTokenSenderTimestamp: 1699999500,
    },
    { id: frankPn },
  ],
  contacts: [
    { id: alicePn, name: 'Alice Souza', username: 'alice', lid: aliceLid },
    {
      id: bobLid,
      name: 'Bob',
      username: 'bob',
      lid: bobLid,
      phoneNumber: bobPn,
    },
    { id: carolLid, name: 'Carol' },
    { id: familyGroup, name: 'Família' },
    { id: frankPn },
  ],
  messages: [
    stored(webMessage(5, alicePn, true)),
    stored(webMessage(3, alicePn, false)),
    stored(webMessage(1, alicePn, false)),
    stored(webMessage(8, bobLid, true, { receipts: [carolPn] })),
    stored(webMessage(6, bobLid, false)),
    stored(webMessage(12, carolLid, true, { receipts: [aliceLid] })),
    stored(webMessage(11, carolLid, false, { receipts: [bobPn] })),
    stored(webMessage(10, carolLid, true, { receipts: [carolPn, bobPn] })),
    stored(webMessage(21, familyGroup, false, { sender: alicePn })),
    stored(webMessage(20, familyGroup, true, { sender: bobPn })),
  ],
  // The explicit list first (the chats repeat its first and third entry), then
  // what the chats add: Carol's number from the receipt of her chat.
  lidMappings: [
    { lid: aliceLid, pn: alicePn },
    { lid: frankLid, pn: frankPn },
    { lid: bobLid, pn: bobPn },
    { lid: carolLid, pn: carolPn },
  ],
  pastParticipants: [
    { groupJid: familyGroup, jid: alicePn, reason: 'left', leftAt: 1699000000 },
    {
      groupJid: familyGroup,
      jid: bobLid,
      reason: 'removed',
      leftAt: 1699500000,
    },
    {
      groupJid: oldGroup,
      jid: carolPn,
      reason: 'removed',
      leftAt: 1698000000,
    },
  ],
})

const expectedPushName: HistoryChunk = chunk(HistorySyncType.PUSH_NAME, {
  progress: 62,
  chunkOrder: 4,
  contacts: [
    { id: alicePn, notify: 'Alice S.' },
    { id: bobLid, notify: 'Bob 🚀' },
    { id: carolPn, notify: 'Carol' },
  ],
})

const expectedStatus: HistoryChunk = chunk(HistorySyncType.INITIAL_STATUS_V3, {
  progress: 50,
  chunkOrder: 1,
  statusMessages: [
    stored(webMessage(41, statusJid, false, { sender: alicePn })),
    stored(webMessage(42, statusJid, false, { sender: bobLid })),
  ],
})

const expectedBootstrap: HistoryChunk = chunk(
  HistorySyncType.INITIAL_BOOTSTRAP,
  {
    progress: 12,
    chunkOrder: 1,
    chats: [
      {
        id: bobPn,
        name: 'Bob',
        lidJid: bobLid,
        unreadCount: 1,
        lastMessageTimestamp: 1700000051,
        lastMessageReceivedTimestamp: 1700000051,
      },
    ],
    contacts: [{ id: bobPn, name: 'Bob', lid: bobLid }],
    messages: [stored(webMessage(51, bobPn, false))],
    lidMappings: [{ lid: bobLid, pn: bobPn }],
  },
)

/** Every fixture: its name, the value it was encoded from, its bytes, and the result. */
const fixtures: ReadonlyArray<
  readonly [
    name: string,
    value: HistorySync,
    raw: string,
    zlib: string,
    expected: HistoryChunk,
  ]
> = [
  [
    'recentChunk',
    recentChunk,
    F.recentChunk,
    F.recentChunkZlib,
    expectedRecent,
  ],
  [
    'pushNameChunk',
    pushNameChunk,
    F.pushNameChunk,
    F.pushNameChunkZlib,
    expectedPushName,
  ],
  [
    'statusChunk',
    statusChunk,
    F.statusChunk,
    F.statusChunkZlib,
    expectedStatus,
  ],
  [
    'bootstrapChunk',
    bootstrapChunk,
    F.bootstrapChunk,
    F.bootstrapChunkZlib,
    expectedBootstrap,
  ],
]

const decodeHex = (hex: string): HistorySync =>
  Result.getOrThrow(History.decode(fromHex(hex)))

/** The failure of a `Result`, failing the test on a success. */
const failureOf = <A, E>(result: Result.Result<A, E>): E =>
  Result.match(result, {
    onSuccess: () => assert.fail('expected a failure'),
    onFailure: error => error,
  })

const assertHistoryError = (
  error: unknown,
  reason: History.HistorySyncErrorReason,
): void => {
  assert.instanceOf(error, History.HistorySyncError)
  if (error instanceof History.HistorySyncError) {
    assert.strictEqual(error.reason, reason)
  }
}

/** A chunk of `syncType` holding the given conversations. */
const syncOf = (
  syncType: HistorySyncType,
  conversations: ReadonlyArray<Conversation>,
): HistorySync => ({ syncType, conversations })

// ---------------------------------------------------------------------------
// Fixtures

describe('HistorySync fixtures', () => {
  for (const [name, value, raw] of fixtures) {
    it(`${name}: our protobuf codec matches protobufjs`, () => {
      assert.strictEqual(bytesToHex(HistorySync.encode(value)), raw)
      assert.deepStrictEqual(decodeHex(raw), value)
    })
  }
})

// ---------------------------------------------------------------------------
// inflate and decode

describe('HistorySync.inflate', () => {
  for (const [name, , raw, compressed] of fixtures) {
    it.effect(`inflates ${name} to the protobufjs bytes`, () =>
      Effect.gen(function* () {
        const inflated = yield* History.inflate(fromHex(compressed))
        assert.strictEqual(bytesToHex(inflated), raw)
      }),
    )
  }

  it.effect('reads a stream that sits inside a larger buffer', () =>
    Effect.gen(function* () {
      const stream = fromHex(F.recentChunkZlib)
      const buffer = new Uint8Array(stream.length + 7).fill(0xee)
      buffer.set(stream, 4)
      const inflated = yield* History.inflate(
        buffer.subarray(4, 4 + stream.length),
      )
      assert.strictEqual(bytesToHex(inflated), F.recentChunk)
    }),
  )

  it.effect('does not modify its input', () =>
    Effect.gen(function* () {
      const stream = fromHex(F.statusChunkZlib)
      const copy = stream.slice()
      yield* History.inflate(stream)
      assert.deepStrictEqual(stream, copy)
    }),
  )

  it.effect('fails with Inflate for bytes that are not zlib', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(History.inflate(fromHex(F.recentChunk)))
      assertHistoryError(error, 'Inflate')
      assert.isDefined(error.cause)
    }),
  )

  it.effect('fails with Inflate for a truncated stream', () =>
    Effect.gen(function* () {
      const stream = fromHex(F.recentChunkZlib)
      const error = yield* Effect.flip(
        History.inflate(stream.subarray(0, stream.length >> 1)),
      )
      assertHistoryError(error, 'Inflate')
    }),
  )

  it.effect('fails with Inflate for an empty input', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(History.inflate(new Uint8Array(0)))
      assertHistoryError(error, 'Inflate')
    }),
  )

  it.effect('fails with Inflate when the checksum is wrong', () =>
    Effect.gen(function* () {
      const stream = fromHex(F.bootstrapChunkZlib)
      stream[stream.length - 1] = (stream[stream.length - 1] ?? 0) ^ 0xff
      const error = yield* Effect.flip(History.inflate(stream))
      assertHistoryError(error, 'Inflate')
    }),
  )
})

describe('HistorySync.decode', () => {
  it('reads empty bytes as an empty chunk', () => {
    assert.deepStrictEqual(
      Result.getOrThrow(History.decode(new Uint8Array(0))),
      {},
    )
  })

  it('skips fields the proto definitions do not have', () => {
    const decoded = decodeHex(F.historySyncWithUnknownFields)
    assert.strictEqual(decoded.syncType, HistorySyncType.RECENT)
    assert.lengthOf(decoded.conversations ?? [], 1)
  })

  it('fails with Decode for an invalid wire type', () => {
    const error = failureOf(History.decode(Uint8Array.of(0x07)))
    assertHistoryError(error, 'Decode')
    assert.isDefined(error.cause)
  })

  it('fails with Decode for a length that runs past the input', () => {
    const error = failureOf(History.decode(Uint8Array.of(0x12, 0x05, 0x00)))
    assertHistoryError(error, 'Decode')
  })

  it('fails with Decode for a truncated chunk', () => {
    const raw = fromHex(F.recentChunk)
    const error = failureOf(History.decode(raw.subarray(0, raw.length - 3)))
    assertHistoryError(error, 'Decode')
  })
})

// ---------------------------------------------------------------------------
// process

describe('HistorySync.process', () => {
  for (const [name, , raw, , expected] of fixtures) {
    it(`decodes and processes ${name}`, () => {
      assert.deepStrictEqual(History.process(decodeHex(raw)), expected)
    })
  }

  it('is total: an empty chunk is an empty initial bootstrap', () => {
    assert.deepStrictEqual(
      History.process({}),
      chunk(HistorySyncType.INITIAL_BOOTSTRAP),
    )
  })

  it('serialises to JSON and back', () => {
    const codec = Schema.fromJsonString(History.HistoryChunk)
    for (const [, , raw] of fixtures) {
      const processed = History.process(decodeHex(raw))
      const text = Schema.encodeSync(codec)(processed)
      assert.deepStrictEqual(Schema.decodeSync(codec)(text), processed)
    }
    const text = Schema.encodeSync(codec)(expectedRecent)
    const family = JSON.parse(text).chats[3]
    assert.strictEqual(family.tcToken, btoa(String.fromCharCode(...seq(20, 5))))
  })

  describe('which chunks yield what', () => {
    const conversation: Conversation = { id: alicePn, name: 'Alice' }
    const status = webMessage(1, statusJid, false, { sender: alicePn })

    for (const syncType of [
      HistorySyncType.INITIAL_BOOTSTRAP,
      HistorySyncType.FULL,
      HistorySyncType.RECENT,
      HistorySyncType.ON_DEMAND,
    ]) {
      it(`reads the conversations of sync type ${syncType}`, () => {
        const processed = History.process(syncOf(syncType, [conversation]))
        assert.deepStrictEqual(processed.chats, [
          { id: alicePn, name: 'Alice' },
        ])
        assert.deepStrictEqual(processed.contacts, [
          { id: alicePn, name: 'Alice' },
        ])
      })
    }

    for (const syncType of [
      HistorySyncType.INITIAL_STATUS_V3,
      HistorySyncType.PUSH_NAME,
      HistorySyncType.NON_BLOCKING_DATA,
      HistorySyncType.NO_HISTORY,
      HistorySyncType.MESSAGE_ACCESS_STATUS,
    ]) {
      it(`ignores the conversations of sync type ${syncType}`, () => {
        const processed = History.process(syncOf(syncType, [conversation]))
        assert.deepStrictEqual(processed, chunk(syncType))
      })
    }

    it('reads push names only from a PUSH_NAME chunk', () => {
      const pushnames = [{ id: alicePn, pushname: 'Alice S.' }]
      assert.deepStrictEqual(
        History.process({ syncType: HistorySyncType.RECENT, pushnames })
          .contacts,
        [],
      )
      assert.deepStrictEqual(
        History.process({ syncType: HistorySyncType.PUSH_NAME, pushnames })
          .contacts,
        [{ id: alicePn, notify: 'Alice S.' }],
      )
    })

    it('skips push names without an id or without a name', () => {
      const processed = History.process({
        syncType: HistorySyncType.PUSH_NAME,
        pushnames: [
          { id: alicePn },
          { pushname: 'Nobody' },
          { id: bobLid, pushname: '' },
          { id: carolPn, pushname: 'Carol' },
        ],
      })
      assert.deepStrictEqual(processed.contacts, [
        { id: carolPn, notify: 'Carol' },
      ])
    })

    it('reads the status feed of whatever chunk carries one', () => {
      const processed = History.process({
        syncType: HistorySyncType.NON_BLOCKING_DATA,
        statusV3Messages: [status],
      })
      assert.deepStrictEqual(processed.statusMessages, [stored(status)])
    })

    it('reads progress and chunk order when present', () => {
      assert.deepStrictEqual(
        History.process({ syncType: HistorySyncType.RECENT }),
        chunk(HistorySyncType.RECENT),
      )
      assert.deepStrictEqual(
        History.process({
          syncType: HistorySyncType.RECENT,
          progress: 55,
          chunkOrder: 6,
        }),
        chunk(HistorySyncType.RECENT, { progress: 55, chunkOrder: 6 }),
      )
    })
  })

  describe('chats and messages', () => {
    const processedChats = (conversations: ReadonlyArray<Conversation>) =>
      History.process(syncOf(HistorySyncType.RECENT, conversations))

    it('skips a conversation without an id, with its messages', () => {
      const processed = processedChats([
        { messages: [{ message: webMessage(1, alicePn, false) }] },
        { id: '', name: 'Empty id' },
        { id: bobPn },
      ])
      assert.deepStrictEqual(processed.chats, [{ id: bobPn }])
      assert.deepStrictEqual(processed.contacts, [{ id: bobPn }])
      assert.deepStrictEqual(processed.messages, [])
    })

    it('skips messages without a key, a chat or an id', () => {
      const processed = processedChats([
        {
          id: alicePn,
          messages: [
            { msgOrderId: 1n },
            { message: { messageTimestamp: 1700000001n } },
            { message: { key: { id: 'NO-CHAT' } } },
            { message: { key: { remoteJid: alicePn } } },
            { message: webMessage(2, alicePn, false) },
          ],
        },
      ])
      assert.deepStrictEqual(processed.messages, [
        stored(webMessage(2, alicePn, false)),
      ])
    })

    it('keeps the message exactly as storedFromWebMessageInfo reads it', () => {
      const info: WebMessageInfo = {
        key: { remoteJid: familyGroup, fromMe: false, id: 'ABC' },
        participant: alicePn,
        message: { extendedTextMessage: { text: 'hello' } },
        messageTimestamp: 1700000042n,
        pushName: 'Alice',
        messageStubType: 1,
        messageStubParameters: ['a', 'b'],
      }
      const processed = processedChats([
        { id: familyGroup, messages: [{ message: info }] },
      ])
      assert.deepStrictEqual(processed.messages, [stored(info)])
      assert.strictEqual(processed.messages[0]?.key.participant, alicePn)
    })

    it('converts every 64-bit field to a number of seconds', () => {
      const processed = processedChats([
        {
          id: alicePn,
          lastMsgTimestamp: 1700000001n,
          conversationTimestamp: 1700000002n,
          ephemeralSettingTimestamp: 1700000003n,
          muteEndTime: 1700000004n,
          createdAt: 1700000005n,
          tcTokenTimestamp: 1700000006n,
          tcTokenSenderTimestamp: 1700000007n,
        },
      ])
      assert.deepStrictEqual(processed.chats, [
        {
          id: alicePn,
          lastMessageTimestamp: 1700000001,
          conversationTimestamp: 1700000002,
          ephemeralSettingTimestamp: 1700000003,
          muteEndTime: 1700000004,
          createdAt: 1700000005,
          tcTokenTimestamp: 1700000006,
          tcTokenSenderTimestamp: 1700000007,
        },
      ])
    })

    it('keeps explicit zero and false values', () => {
      const [chat] = processedChats([
        {
          id: alicePn,
          unreadCount: 0,
          readOnly: false,
          pinned: 0,
          lastMsgTimestamp: 0n,
          endOfHistoryTransferType:
            EndOfHistoryTransferType.COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY,
        },
      ]).chats
      assert.deepStrictEqual(chat, {
        id: alicePn,
        unreadCount: 0,
        readOnly: false,
        pinned: 0,
        lastMessageTimestamp: 0,
        endOfHistoryTransferType: 0,
      })
    })

    it('dates the last incoming message by the newest, whatever the order', () => {
      const [chat] = processedChats([
        {
          id: alicePn,
          messages: [
            { message: webMessage(2, alicePn, false) },
            { message: webMessage(9, alicePn, true) },
            { message: webMessage(7, alicePn, false) },
            { message: webMessage(4, alicePn, false) },
          ],
        },
      ]).chats
      assert.strictEqual(chat?.lastMessageReceivedTimestamp, 1700000007)
    })

    it('has no last incoming message without an incoming message', () => {
      const [onlyMine, none] = processedChats([
        {
          id: alicePn,
          messages: [
            { message: webMessage(2, alicePn, true) },
            { message: webMessage(3, alicePn, true) },
          ],
        },
        { id: bobPn, messages: [] },
      ]).chats
      assert.deepStrictEqual(onlyMine, { id: alicePn })
      assert.deepStrictEqual(none, { id: bobPn })
    })

    it('does not count a message that was skipped', () => {
      const [chat] = processedChats([
        {
          id: alicePn,
          messages: [
            {
              message: {
                key: { fromMe: false },
                messageTimestamp: 1700000099n,
              },
            },
            { message: webMessage(3, alicePn, false) },
          ],
        },
      ]).chats
      assert.strictEqual(chat?.lastMessageReceivedTimestamp, 1700000003)
    })
  })

  describe('participants', () => {
    it('reads the rank, taking an absent one as regular', () => {
      const [chat] = History.process(
        syncOf(HistorySyncType.RECENT, [
          {
            id: familyGroup,
            participant: [
              { userJid: alicePn, rank: GroupParticipantRank.SUPERADMIN },
              { userJid: bobPn, rank: GroupParticipantRank.ADMIN },
              { userJid: carolPn, rank: GroupParticipantRank.REGULAR },
              { userJid: frankPn },
            ],
          },
        ]),
      ).chats
      assert.deepStrictEqual(chat?.participants, [
        { jid: alicePn, rank: 'superadmin' },
        { jid: bobPn, rank: 'admin' },
        { jid: carolPn, rank: 'regular' },
        { jid: frankPn, rank: 'regular' },
      ])
    })

    it('drops a member without a JID and has none for a chat without any', () => {
      const [group, direct] = History.process(
        syncOf(HistorySyncType.RECENT, [
          {
            id: familyGroup,
            participant: [
              { rank: GroupParticipantRank.ADMIN },
              { userJid: '' },
            ],
          },
          { id: alicePn },
        ]),
      ).chats
      assert.deepStrictEqual(group?.participants, [])
      assert.isFalse(direct !== undefined && 'participants' in direct)
    })
  })

  describe('contacts', () => {
    const contactsOf = (conversation: Conversation) =>
      History.process(syncOf(HistorySyncType.RECENT, [conversation])).contacts

    it('names a contact by display name, else name, else username', () => {
      assert.deepStrictEqual(
        contactsOf({
          id: alicePn,
          displayName: 'Display',
          name: 'Name',
          username: 'user',
        }),
        [{ id: alicePn, name: 'Display', username: 'user' }],
      )
      assert.deepStrictEqual(
        contactsOf({ id: alicePn, name: 'Name', username: 'user' }),
        [{ id: alicePn, name: 'Name', username: 'user' }],
      )
      assert.deepStrictEqual(contactsOf({ id: alicePn, username: 'user' }), [
        { id: alicePn, name: 'user', username: 'user' },
      ])
    })

    it('leaves out empty strings', () => {
      assert.deepStrictEqual(
        contactsOf({
          id: alicePn,
          displayName: '',
          name: '',
          username: '',
          lidJid: '',
          accountLid: '',
          pnJid: '',
        }),
        [{ id: alicePn }],
      )
    })

    it('takes the LID from lidJid, else accountLid, and the number from pnJid', () => {
      assert.deepStrictEqual(
        contactsOf({ id: alicePn, lidJid: aliceLid, accountLid: bobLid }),
        [{ id: alicePn, lid: aliceLid }],
      )
      assert.deepStrictEqual(
        contactsOf({
          id: bobLid,
          lidJid: '',
          accountLid: bobLid,
          pnJid: bobPn,
        }),
        [{ id: bobLid, lid: bobLid, phoneNumber: bobPn }],
      )
    })
  })

  describe('LID mappings', () => {
    const mappingsOf = (
      conversations: ReadonlyArray<Conversation>,
      mappings: HistorySync['phoneNumberToLidMappings'] = [],
    ) =>
      History.process({
        syncType: HistorySyncType.RECENT,
        conversations,
        phoneNumberToLidMappings: mappings,
      }).lidMappings

    it('reads the number of a LID chat and the LID of a number chat', () => {
      assert.deepStrictEqual(
        mappingsOf([
          { id: bobLid, pnJid: bobPn },
          { id: alicePn, lidJid: aliceLid },
        ]),
        [
          { lid: bobLid, pn: bobPn },
          { lid: aliceLid, pn: alicePn },
        ],
      )
    })

    it('handles the hosted servers', () => {
      assert.deepStrictEqual(
        mappingsOf([
          { id: '123@hosted.lid', pnJid: '456@hosted' },
          { id: '789@hosted', lidJid: '1011@hosted.lid' },
        ]),
        [
          { lid: '123@hosted.lid', pn: '456@hosted' },
          { lid: '1011@hosted.lid', pn: '789@hosted' },
        ],
      )
    })

    it('reads nothing from chats that are neither, or lack the other half', () => {
      assert.deepStrictEqual(
        mappingsOf([
          { id: familyGroup, pnJid: bobPn, lidJid: bobLid },
          { id: statusJid, pnJid: bobPn, lidJid: bobLid },
          { id: alicePn, pnJid: bobPn },
          { id: bobLid, lidJid: aliceLid },
          { id: carolLid, pnJid: '' },
        ]),
        [],
      )
    })

    describe('from the receipts of a LID chat without a number', () => {
      const receiptsOf = (...messages: ReadonlyArray<WebMessageInfo>) =>
        mappingsOf([
          { id: carolLid, messages: messages.map(message => ({ message })) },
        ])

      it('takes the first outgoing message whose receipt names a number', () => {
        assert.deepStrictEqual(
          receiptsOf(
            webMessage(1, carolLid, true, { receipts: [aliceLid] }),
            webMessage(2, carolLid, true, { receipts: [carolPn, bobPn] }),
            webMessage(3, carolLid, true, { receipts: [bobPn] }),
          ),
          [{ lid: carolLid, pn: carolPn }],
        )
      })

      it('accepts a hosted number', () => {
        assert.deepStrictEqual(
          receiptsOf(
            webMessage(1, carolLid, true, { receipts: ['4915@hosted'] }),
          ),
          [{ lid: carolLid, pn: '4915@hosted' }],
        )
      })

      it('looks at the first receipt of a message only', () => {
        assert.deepStrictEqual(
          receiptsOf(
            webMessage(1, carolLid, true, { receipts: [aliceLid, carolPn] }),
          ),
          [],
        )
      })

      it('ignores incoming messages, messages without receipts and groups', () => {
        assert.deepStrictEqual(
          receiptsOf(
            webMessage(1, carolLid, false, { receipts: [carolPn] }),
            webMessage(2, carolLid, true),
            webMessage(3, carolLid, true, { receipts: [] }),
          ),
          [],
        )
        assert.deepStrictEqual(
          mappingsOf([
            {
              id: familyGroup,
              messages: [
                {
                  message: webMessage(1, familyGroup, true, {
                    receipts: [carolPn],
                  }),
                },
              ],
            },
          ]),
          [],
        )
      })
    })

    it('reads the explicit list of any chunk, skipping incomplete entries', () => {
      const processed = History.process({
        syncType: HistorySyncType.NON_BLOCKING_DATA,
        phoneNumberToLidMappings: [
          { pnJid: alicePn, lidJid: aliceLid },
          { pnJid: bobPn },
          { lidJid: bobLid },
          { pnJid: '', lidJid: carolLid },
          {},
        ],
      })
      assert.deepStrictEqual(processed.lidMappings, [
        { lid: aliceLid, pn: alicePn },
      ])
    })

    it('keeps the first mapping of a LID, the explicit list before the chats', () => {
      assert.deepStrictEqual(
        mappingsOf(
          [
            { id: bobLid, pnJid: carolPn },
            { id: carolLid, pnJid: alicePn },
            { id: carolLid, pnJid: frankPn },
          ],
          [
            { pnJid: bobPn, lidJid: bobLid },
            { pnJid: gracePn, lidJid: bobLid },
          ],
        ),
        [
          { lid: bobLid, pn: bobPn },
          { lid: carolLid, pn: alicePn },
        ],
      )
    })
  })

  describe('former group members', () => {
    const pastOf = (past: NonNullable<HistorySync['pastParticipants']>) =>
      History.process({
        syncType: HistorySyncType.RECENT,
        pastParticipants: past,
      }).pastParticipants

    it('flattens the groups, one entry per member', () => {
      assert.deepStrictEqual(
        pastOf([
          {
            groupJid: familyGroup,
            pastParticipants: [
              { userJid: alicePn, leaveReason: LeaveReason.LEFT, leaveTs: 5n },
              { userJid: bobPn, leaveReason: LeaveReason.REMOVED, leaveTs: 6n },
            ],
          },
          {
            groupJid: oldGroup,
            pastParticipants: [{ userJid: alicePn }],
          },
        ]),
        [
          { groupJid: familyGroup, jid: alicePn, reason: 'left', leftAt: 5 },
          { groupJid: familyGroup, jid: bobPn, reason: 'removed', leftAt: 6 },
          { groupJid: oldGroup, jid: alicePn, reason: 'left' },
        ],
      )
    })

    it('skips members without a JID and groups without one', () => {
      assert.deepStrictEqual(
        pastOf([
          { groupJid: familyGroup, pastParticipants: [{ leaveTs: 1n }] },
          { groupJid: oldGroup },
          { pastParticipants: [{ userJid: alicePn }] },
        ]),
        [],
      )
    })
  })
})

// ---------------------------------------------------------------------------
// shouldProcess

describe('HistorySync.shouldProcess', () => {
  /** Whether each sync type is processed without and with `syncFullHistory`. */
  const expectations: ReadonlyArray<
    readonly [HistorySyncType, boolean, boolean]
  > = [
    [HistorySyncType.INITIAL_BOOTSTRAP, true, true],
    [HistorySyncType.INITIAL_STATUS_V3, true, true],
    [HistorySyncType.FULL, false, true],
    [HistorySyncType.RECENT, true, true],
    [HistorySyncType.PUSH_NAME, true, true],
    [HistorySyncType.NON_BLOCKING_DATA, true, true],
    [HistorySyncType.ON_DEMAND, true, true],
    [HistorySyncType.NO_HISTORY, false, false],
    [HistorySyncType.MESSAGE_ACCESS_STATUS, false, false],
  ]

  it('covers every sync type', () => {
    assert.sameMembers(
      expectations.map(([syncType]) => syncType),
      Object.values(HistorySyncType),
    )
  })

  for (const [syncType, withoutFull, withFull] of expectations) {
    it(`sync type ${syncType}: ${withoutFull} by default, ${withFull} with the full history`, () => {
      assert.strictEqual(
        History.shouldProcess({ syncType }, { syncFullHistory: false }),
        withoutFull,
      )
      assert.strictEqual(
        History.shouldProcess({ syncType }, { syncFullHistory: true }),
        withFull,
      )
    })
  }

  it('takes a notification without a sync type as an initial bootstrap', () => {
    assert.isTrue(History.shouldProcess({}, { syncFullHistory: false }))
    assert.isTrue(History.shouldProcess({}, { syncFullHistory: true }))
  })

  it('processes the sync types 0 to 6', () => {
    assert.sameMembers([...History.PROCESSED_SYNC_TYPES], [0, 1, 2, 3, 4, 5, 6])
  })
})

// ---------------------------------------------------------------------------
// fromNotification

describe('HistorySync.fromNotification', () => {
  const mediaKey = seq(32, 7)
  const fileSha256 = seq(32, 8)
  const fileEncSha256 = seq(32, 9)
  const directPath = '/v/t62.7118-24/history-1?ccb=11-4'

  /** A download that records its calls and answers with `blob`. */
  const recordingDownload = (
    calls: Ref.Ref<ReadonlyArray<HistoryBlobReference>>,
    blob: Uint8Array,
  ) =>
    Effect.fnUntraced(function* (reference: HistoryBlobReference) {
      yield* Ref.update(calls, list => [...list, reference])
      return blob
    })

  it.effect('uses the inline payload and does not download', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<ReadonlyArray<HistoryBlobReference>>([])
      const processed = yield* History.fromNotification(
        {
          syncType: HistorySyncType.INITIAL_BOOTSTRAP,
          initialHistBootstrapInlinePayload: fromHex(F.bootstrapChunkZlib),
          chunkOrder: 1,
          progress: 12,
        },
        recordingDownload(calls, new Uint8Array(0)),
      )
      assert.deepStrictEqual(processed, expectedBootstrap)
      assert.lengthOf(yield* Ref.get(calls), 0)
    }),
  )

  it.effect('prefers the inline payload to a blob it also names', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<ReadonlyArray<HistoryBlobReference>>([])
      const processed = yield* History.fromNotification(
        {
          initialHistBootstrapInlinePayload: fromHex(F.bootstrapChunkZlib),
          mediaKey,
          directPath,
        },
        recordingDownload(calls, fromHex(F.statusChunkZlib)),
      )
      assert.deepStrictEqual(processed, expectedBootstrap)
      assert.lengthOf(yield* Ref.get(calls), 0)
    }),
  )

  it.effect('downloads the blob the notification points at', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<ReadonlyArray<HistoryBlobReference>>([])
      const processed = yield* History.fromNotification(
        {
          fileSha256,
          fileLength: 195n,
          mediaKey,
          fileEncSha256,
          directPath,
          syncType: HistorySyncType.INITIAL_STATUS_V3,
          chunkOrder: 1,
          progress: 50,
        },
        recordingDownload(calls, fromHex(F.statusChunkZlib)),
      )
      assert.deepStrictEqual(processed, expectedStatus)
      assert.deepStrictEqual(yield* Ref.get(calls), [
        { mediaKey, directPath, fileSha256, fileEncSha256, fileLength: 195n },
      ])
    }),
  )

  it.effect('leaves out the hashes and length the notification lacks', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<ReadonlyArray<HistoryBlobReference>>([])
      yield* History.fromNotification(
        { mediaKey, directPath },
        recordingDownload(calls, fromHex(F.pushNameChunkZlib)),
      )
      assert.deepStrictEqual(yield* Ref.get(calls), [{ mediaKey, directPath }])
    }),
  )

  it.effect('downloads when the inline payload is empty', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<ReadonlyArray<HistoryBlobReference>>([])
      const processed = yield* History.fromNotification(
        {
          initialHistBootstrapInlinePayload: new Uint8Array(0),
          mediaKey,
          directPath,
        },
        recordingDownload(calls, fromHex(F.pushNameChunkZlib)),
      )
      assert.deepStrictEqual(processed, expectedPushName)
      assert.lengthOf(yield* Ref.get(calls), 1)
    }),
  )

  it.effect('passes the download error through untouched', () =>
    Effect.gen(function* () {
      class DownloadFailed extends Schema.TaggedError<DownloadFailed>()(
        'DownloadFailed',
        { status: Schema.Number },
      ) {}
      const failure = new DownloadFailed({ status: 404 })
      const error = yield* Effect.flip(
        History.fromNotification({ mediaKey, directPath }, () =>
          Effect.fail(failure),
        ),
      )
      assert.strictEqual(error, failure)
    }),
  )

  it.effect('fails with Download when there is nothing to read or fetch', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<ReadonlyArray<HistoryBlobReference>>([])
      const download = recordingDownload(calls, fromHex(F.statusChunkZlib))
      const notifications: ReadonlyArray<HistorySyncNotification> = [
        {},
        { syncType: HistorySyncType.RECENT, chunkOrder: 1 },
        { mediaKey },
        { directPath },
        { mediaKey, directPath: '' },
        { initialHistBootstrapInlinePayload: new Uint8Array(0) },
      ]
      for (const notification of notifications) {
        const error = yield* Effect.flip(
          History.fromNotification(notification, download),
        )
        assertHistoryError(error, 'Download')
      }
      assert.lengthOf(yield* Ref.get(calls), 0)
    }),
  )

  it.effect('fails with Inflate when the payload is not zlib', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<ReadonlyArray<HistoryBlobReference>>([])
      const junk = fromHex(F.recentChunk)
      const inline = yield* Effect.flip(
        History.fromNotification(
          { initialHistBootstrapInlinePayload: junk },
          recordingDownload(calls, junk),
        ),
      )
      assertHistoryError(inline, 'Inflate')
      const downloaded = yield* Effect.flip(
        History.fromNotification(
          { mediaKey, directPath },
          recordingDownload(calls, junk),
        ),
      )
      assertHistoryError(downloaded, 'Inflate')
    }),
  )

  it.effect(
    'fails with Decode when the inflated bytes are not a HistorySync',
    () =>
      Effect.gen(function* () {
        const calls = yield* Ref.make<ReadonlyArray<HistoryBlobReference>>([])
        const bad = fromHex(F.invalidProtobufZlib)
        const inline = yield* Effect.flip(
          History.fromNotification(
            { initialHistBootstrapInlinePayload: bad },
            recordingDownload(calls, bad),
          ),
        )
        assertHistoryError(inline, 'Decode')
        const downloaded = yield* Effect.flip(
          History.fromNotification(
            { mediaKey, directPath },
            recordingDownload(calls, bad),
          ),
        )
        assertHistoryError(downloaded, 'Decode')
      }),
  )

  it.effect(
    'takes chunk order and progress from the notification when the chunk has none',
    () =>
      Effect.gen(function* () {
        const calls = yield* Ref.make<ReadonlyArray<HistoryBlobReference>>([])
        const empty = fromHex(F.emptyChunkZlib)
        const filled = yield* History.fromNotification(
          { chunkOrder: 7, progress: 99, mediaKey, directPath },
          recordingDownload(calls, empty),
        )
        assert.deepStrictEqual(
          filled,
          chunk(HistorySyncType.INITIAL_BOOTSTRAP, {
            chunkOrder: 7,
            progress: 99,
          }),
        )
        const bare = yield* History.fromNotification(
          { mediaKey, directPath },
          recordingDownload(calls, empty),
        )
        assert.deepStrictEqual(bare, chunk(HistorySyncType.INITIAL_BOOTSTRAP))
      }),
  )

  it.effect('keeps the chunk order and progress the chunk carries', () =>
    Effect.gen(function* () {
      const processed = yield* History.fromNotification(
        {
          initialHistBootstrapInlinePayload: fromHex(F.bootstrapChunkZlib),
          chunkOrder: 9,
          progress: 90,
        },
        () => Effect.succeed(new Uint8Array(0)),
      )
      assert.strictEqual(processed.chunkOrder, 1)
      assert.strictEqual(processed.progress, 12)
    }),
  )
})

// ---------------------------------------------------------------------------
// Store entries

describe('HistorySync.lidMappingEntries', () => {
  it('maps the number to the LID and the LID back, users only', () => {
    assert.deepStrictEqual(
      History.lidMappingEntries([
        { lid: bobLid, pn: bobPn },
        { lid: aliceLid, pn: alicePn },
      ]),
      {
        '5511999998888': '98765432109876',
        '98765432109876_reverse': '5511999998888',
        '5521988887777': '55512345678901',
        '55512345678901_reverse': '5521988887777',
      },
    )
  })

  it('strips devices and agents and accepts the hosted servers', () => {
    assert.deepStrictEqual(
      History.lidMappingEntries([
        { lid: '123:7@lid', pn: '456:2@s.whatsapp.net' },
        { lid: '789@hosted.lid', pn: '1011_1:3@hosted' },
        { lid: '1213@lid', pn: '1415@c.us' },
      ]),
      {
        '456': '123',
        '123_reverse': '456',
        '1011': '789',
        '789_reverse': '1011',
        '1415': '1213',
        '1213_reverse': '1415',
      },
    )
  })

  it('skips pairs that do not decode or have no user', () => {
    assert.deepStrictEqual(
      History.lidMappingEntries([
        { lid: 'nonsense', pn: bobPn },
        { lid: bobLid, pn: 'nonsense' },
        { lid: bobLid, pn: 'user@unknown.server' },
        { lid: '@lid', pn: bobPn },
        { lid: bobLid, pn: '@s.whatsapp.net' },
        { lid: '', pn: '' },
        { lid: aliceLid, pn: alicePn },
      ]),
      {
        '5521988887777': '55512345678901',
        '55512345678901_reverse': '5521988887777',
      },
    )
  })

  it('is empty without mappings', () => {
    assert.deepStrictEqual(History.lidMappingEntries([]), {})
  })

  it('turns the mappings of a processed chunk into store writes', () => {
    assert.deepStrictEqual(
      History.lidMappingEntries(expectedRecent.lidMappings),
      {
        '5521988887777': '55512345678901',
        '55512345678901_reverse': '5521988887777',
        '5491155556666': '33322211100099',
        '33322211100099_reverse': '5491155556666',
        '5511999998888': '98765432109876',
        '98765432109876_reverse': '5511999998888',
        '4915123456789': '44455566677788',
        '44455566677788_reverse': '4915123456789',
      },
    )
  })
})

describe('HistorySync.tcTokenEntries', () => {
  const token = seq(20, 5)
  const newer = seq(20, 6)
  /** A chat with the default token; `null` leaves the token out. */
  const chatWith = (
    id: string,
    tcTokenTimestamp: number | undefined,
    tcToken: Uint8Array | null = token,
  ): History.HistoryChat => ({
    id,
    ...(tcToken === null ? {} : { tcToken }),
    ...(tcTokenTimestamp === undefined ? {} : { tcTokenTimestamp }),
  })

  it('writes the token of a chat with no stored one', () => {
    assert.deepStrictEqual(
      History.tcTokenEntries([chatWith(alicePn, 1700000000)], {}),
      { [alicePn]: { token, timestamp: '1700000000' } },
    )
  })

  it('replaces a stored token only when the new one is strictly newer', () => {
    const existing = {
      [alicePn]: { token: newer, timestamp: '1700000000' },
      [bobPn]: { token: newer, timestamp: '1700000000' },
      [carolPn]: { token: newer, timestamp: '1700000000' },
    }
    assert.deepStrictEqual(
      History.tcTokenEntries(
        [
          chatWith(alicePn, 1700000001),
          chatWith(bobPn, 1700000000),
          chatWith(carolPn, 1699999999),
        ],
        existing,
      ),
      { [alicePn]: { token, timestamp: '1700000001' } },
    )
  })

  it('replaces a stored token that has no usable timestamp', () => {
    assert.deepStrictEqual(
      History.tcTokenEntries(
        [chatWith(alicePn, 5), chatWith(bobPn, 5), chatWith(carolPn, 5)],
        {
          [alicePn]: { token: newer },
          [bobPn]: { token: newer, timestamp: 'soon' },
          [carolPn]: { token: newer, timestamp: '0' },
        },
      ),
      {
        [alicePn]: { token, timestamp: '5' },
        [bobPn]: { token, timestamp: '5' },
        [carolPn]: { token, timestamp: '5' },
      },
    )
  })

  it('skips an empty token and a timestamp that is not above zero', () => {
    assert.deepStrictEqual(
      History.tcTokenEntries(
        [
          chatWith(alicePn, 1700000000, new Uint8Array(0)),
          chatWith(bobPn, 1700000000, null),
          chatWith(carolPn, 0),
          chatWith(frankPn, undefined),
          chatWith(gracePn, -1),
        ],
        {},
      ),
      {},
    )
  })

  it('files the token under the normalised JID', () => {
    assert.deepStrictEqual(
      History.tcTokenEntries(
        [
          chatWith('5511999998888:3@s.whatsapp.net', 10),
          chatWith('5521988887777@c.us', 11),
          chatWith(bobLid, 12),
        ],
        {},
      ),
      {
        [bobPn]: { token, timestamp: '10' },
        [alicePn]: { token, timestamp: '11' },
        [bobLid]: { token, timestamp: '12' },
      },
    )
  })

  it('compares against the stored token under the normalised JID', () => {
    assert.deepStrictEqual(
      History.tcTokenEntries([chatWith('5511999998888:3@s.whatsapp.net', 10)], {
        [bobPn]: { token: newer, timestamp: '10' },
      }),
      {},
    )
  })

  it('keeps the newest of two chats with the same normalised JID', () => {
    assert.deepStrictEqual(
      History.tcTokenEntries(
        [
          chatWith(bobPn, 20, token),
          chatWith('5511999998888@c.us', 30, newer),
          chatWith('5511999998888:1@s.whatsapp.net', 25, token),
        ],
        {},
      ),
      { [bobPn]: { token: newer, timestamp: '30' } },
    )
  })

  it('skips a chat whose id is not a JID', () => {
    assert.deepStrictEqual(
      History.tcTokenEntries([chatWith('nonsense', 10), chatWith('', 10)], {}),
      {},
    )
  })

  it('reads the tokens of a processed chunk', () => {
    assert.deepStrictEqual(History.tcTokenEntries(expectedRecent.chats, {}), {
      [familyGroup]: { token: seq(20, 5), timestamp: '1699999000' },
    })
  })
})

// ---------------------------------------------------------------------------
// Messages to and from the phone

describe('HistorySync requests and responses', () => {
  const roundTrip = (message: Message): Message =>
    Result.getOrThrow(Message.decode(Message.encode(message)))

  const notification: HistorySyncNotification = {
    fileSha256: seq(32, 8),
    fileLength: 4096n,
    mediaKey: seq(32, 7),
    fileEncSha256: seq(32, 9),
    directPath: '/v/t62.7118-24/history-1?ccb=11-4',
    syncType: HistorySyncType.ON_DEMAND,
    chunkOrder: 2,
    originalMessageId: '3EB0A1B2C3D4E5F6A7B9',
    progress: 100,
    oldestMsgInChunkTimestampSec: 1690000000n,
    peerDataRequestSessionId: '3EB0CAFEBABE0001',
  }

  const notificationMessage: Message = {
    protocolMessage: {
      type: ProtocolMessageType.HISTORY_SYNC_NOTIFICATION,
      historySyncNotification: notification,
    },
  }

  const response = {
    peerDataOperationRequestType:
      PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
    stanzaId: '3EB0CAFEBABE0002',
    peerDataOperationResult: [
      {
        placeholderMessageResendResponse: {
          webMessageInfoBytes: seq(40, 3),
        },
      },
    ],
  }

  const responseMessage: Message = {
    protocolMessage: {
      type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
      peerDataOperationRequestResponseMessage: response,
    },
  }

  describe('onDemandRequest', () => {
    const oldest: MessageKey = {
      remoteJid: familyGroup,
      fromMe: false,
      id: '3EB0CAFEBABE0002',
      participant: alicePn,
    }

    it('asks for messages older than the oldest one we have', () => {
      const request = History.onDemandRequest({
        chatJid: familyGroup,
        oldestMessage: oldest,
        oldestTimestamp: 1700000000,
        count: 50,
      })
      assert.deepStrictEqual(request, {
        protocolMessage: {
          type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
          peerDataOperationRequestMessage: {
            peerDataOperationRequestType:
              PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND,
            historySyncOnDemandRequest: {
              chatJid: familyGroup,
              oldestMsgId: '3EB0CAFEBABE0002',
              oldestMsgFromMe: false,
              onDemandMsgCount: 50,
              // Seconds, whatever the field's name says.
              oldestMsgTimestampMs: 1700000000n,
            },
          },
        },
      })
      assert.deepStrictEqual(roundTrip(request), request)
    })

    it('says whether the oldest message is ours', () => {
      const request = History.onDemandRequest({
        chatJid: bobPn,
        oldestMessage: { remoteJid: bobPn, fromMe: true, id: 'MINE' },
        oldestTimestamp: 1,
        count: 1,
      })
      const decoded = roundTrip(request)
      assert.strictEqual(
        decoded.protocolMessage?.peerDataOperationRequestMessage
          ?.historySyncOnDemandRequest?.oldestMsgFromMe,
        true,
      )
    })

    it('sends whole seconds, and zero for a time that is not a number', () => {
      const timestampOf = (oldestTimestamp: number) =>
        History.onDemandRequest({
          chatJid: bobPn,
          oldestMessage: oldest,
          oldestTimestamp,
          count: 5,
        }).protocolMessage?.peerDataOperationRequestMessage
          ?.historySyncOnDemandRequest?.oldestMsgTimestampMs
      assert.strictEqual(timestampOf(1700000000.9), 1700000000n)
      assert.strictEqual(timestampOf(Number.NaN), 0n)
      assert.strictEqual(timestampOf(Number.POSITIVE_INFINITY), 0n)
    })

    it('encodes like protobufjs does', () => {
      const request = History.onDemandRequest({
        chatJid: '5511999990001@s.whatsapp.net',
        oldestMessage: {
          remoteJid: '5511999990001@s.whatsapp.net',
          fromMe: false,
          id: '3EB0CAFEBABE0002',
        },
        // The vector's value; protobufjs encoded the number, not its unit.
        oldestTimestamp: 1700000000123,
        count: 50,
      })
      // The media vector also carries `accountLid`, which we do not send.
      const reference = Result.getOrThrow(
        Message.decode(fromHex(MediaFixtures.onDemandRequest)),
      )
      const { accountLid: _accountLid, ...referenceRequest } =
        reference.protocolMessage?.peerDataOperationRequestMessage
          ?.historySyncOnDemandRequest ?? {}
      assert.deepStrictEqual(
        request.protocolMessage?.peerDataOperationRequestMessage
          ?.historySyncOnDemandRequest,
        referenceRequest,
      )
    })

    it('is neither a notification nor a response', () => {
      const request = History.onDemandRequest({
        chatJid: bobPn,
        oldestMessage: oldest,
        oldestTimestamp: 1,
        count: 1,
      })
      assert.isTrue(Option.isNone(History.notificationOf(request)))
      assert.isTrue(Option.isNone(History.peerDataResponseOf(request)))
    })
  })

  describe('placeholderResendRequest', () => {
    const groupKey: MessageKey = {
      remoteJid: '120363025246125486@g.us',
      fromMe: false,
      id: '3EB0AAAA0001',
      participant: '5511999990001@s.whatsapp.net',
    }
    const directKey: MessageKey = {
      remoteJid: '5511999990002@s.whatsapp.net',
      fromMe: false,
      id: '3EB0AAAA0002',
    }
    const keys: ReadonlyArray<MessageKey> = [groupKey, directKey]

    it('asks for each message by key', () => {
      const request = History.placeholderResendRequest(keys)
      assert.deepStrictEqual(request, {
        protocolMessage: {
          type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
          peerDataOperationRequestMessage: {
            peerDataOperationRequestType:
              PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
            placeholderMessageResendRequest: [
              { messageKey: groupKey },
              { messageKey: directKey },
            ],
          },
        },
      })
      assert.deepStrictEqual(roundTrip(request), request)
    })

    it('encodes like protobufjs does', () => {
      assert.strictEqual(
        bytesToHex(Message.encode(History.placeholderResendRequest(keys))),
        MediaFixtures.placeholderResendRequest,
      )
    })

    it('does not share the keys it was given', () => {
      const key: MessageKey = { remoteJid: bobPn, fromMe: true, id: 'X' }
      const request = History.placeholderResendRequest([key])
      assert.notStrictEqual(
        request.protocolMessage?.peerDataOperationRequestMessage
          ?.placeholderMessageResendRequest?.[0]?.messageKey,
        key,
      )
    })
  })

  describe('notificationOf', () => {
    it('finds the notification of a history sync message', () => {
      assert.deepStrictEqual(
        History.notificationOf(notificationMessage),
        Option.some(notification),
      )
      assert.deepStrictEqual(
        History.notificationOf(roundTrip(notificationMessage)),
        Option.some(notification),
      )
    })

    it('sees through wrappers', () => {
      for (const wrapped of [
        { ephemeralMessage: { message: notificationMessage } },
        {
          deviceSentMessage: {
            destinationJid: bobPn,
            message: notificationMessage,
          },
        },
        {
          ephemeralMessage: {
            message: {
              deviceSentMessage: {
                destinationJid: bobPn,
                message: notificationMessage,
              },
            },
          },
        },
      ] satisfies ReadonlyArray<Message>) {
        assert.deepStrictEqual(
          History.notificationOf(roundTrip(wrapped)),
          Option.some(notification),
        )
      }
    })

    it('finds nothing in other messages', () => {
      const others: ReadonlyArray<Message> = [
        { conversation: 'hello' },
        { extendedTextMessage: { text: 'hello' } },
        {},
        // A revoke carries no `type` on the wire; a stray notification does not count.
        { protocolMessage: { historySyncNotification: notification } },
        {
          protocolMessage: {
            type: ProtocolMessageType.REVOKE,
            historySyncNotification: notification,
          },
        },
        {
          protocolMessage: {
            type: ProtocolMessageType.HISTORY_SYNC_NOTIFICATION,
          },
        },
        responseMessage,
        { ephemeralMessage: { message: { conversation: 'hello' } } },
      ]
      for (const message of others) {
        assert.isTrue(Option.isNone(History.notificationOf(message)))
      }
    })
  })

  describe('peerDataResponseOf', () => {
    it('finds the response of a peer data operation', () => {
      assert.deepStrictEqual(
        History.peerDataResponseOf(responseMessage),
        Option.some(response),
      )
      assert.deepStrictEqual(
        History.peerDataResponseOf(roundTrip(responseMessage)),
        Option.some(response),
      )
    })

    it('sees through wrappers', () => {
      for (const wrapped of [
        { ephemeralMessage: { message: responseMessage } },
        {
          deviceSentMessage: {
            destinationJid: bobPn,
            message: responseMessage,
          },
        },
      ] satisfies ReadonlyArray<Message>) {
        assert.deepStrictEqual(
          History.peerDataResponseOf(roundTrip(wrapped)),
          Option.some(response),
        )
      }
    })

    it('finds nothing in other messages', () => {
      const others: ReadonlyArray<Message> = [
        { conversation: 'hello' },
        {},
        notificationMessage,
        {
          protocolMessage: {
            type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
          },
        },
        {
          protocolMessage: {
            type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
            peerDataOperationRequestResponseMessage: response,
          },
        },
        { ephemeralMessage: { message: { conversation: 'hello' } } },
      ]
      for (const message of others) {
        assert.isTrue(Option.isNone(History.peerDataResponseOf(message)))
      }
    })
  })
})
