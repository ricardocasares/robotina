import { Context, Effect, Layer, Logger, Option, Result, Schema } from 'effect'
import { SecureRandom } from 'effect/crypto'
import { TestClock } from 'effect/testing'

import { assert, describe, it } from '@effect/vitest'

import type { Account } from './AuthCreds'
import { AuthCreds } from './AuthCreds'
import { AuthStore } from './AuthStore'
import { decodeUncompressed, encode as encodeNode } from './BinaryCodec'
import { child, children, node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { Curve } from './Crypto'
import { StoredMessage } from './MessageStore'
import {
  MessageError,
  ackStanza,
  addressingContext,
  contentType,
  decodeMessage,
  decodeMessageStanza,
  decryptStanza,
  deviceSentMessage,
  encNode,
  encodeDeviceIdentity,
  encodeMessage,
  encryptForDevices,
  encryptForGroup,
  encryptForPeer,
  encryptKeysQuery,
  generateMessageId,
  messageAssociation,
  messageStanza,
  pad,
  parsePreKeyBundles,
  parseUsyncDevices,
  participantHash,
  participantNode,
  peerPriority,
  peerStanza,
  protoKey,
  quoteContext,
  reactionMessage,
  receiptStanza,
  retryReceipt,
  senderKeyDistributionMessage,
  stanzaTypeOf,
  statusFromReceiptType,
  storedFromWebMessageInfo,
  textMessage,
  textOf,
  toStoredMessage,
  unpad,
  unwrapMessage,
  usyncDevicesQuery,
  webMessageInfoFromStored,
} from './Messages'
import type { DecodedMessageStanza } from './Messages'
import { SignalError, SignalRepository } from './SignalRepository'
import { ADVSignedDeviceIdentity } from './proto/Adv'
import {
  Message,
  MessageAssociationType,
  PeerDataOperationRequestType,
  ProtocolMessageType,
  WebMessageInfo,
  WebMessageInfoStatus,
  WebMessageInfoStubType,
} from './proto/Message'
import { layerTestCrypto } from './testing/TestCrypto'

// ---------------------------------------------------------------------------
// Fixtures

const utf8 = new TextEncoder()
const bytes = (length: number, seed: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (seed + i) & 0xff)

const u32 = (value: number): Uint8Array => {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value)
  return out
}
const u24 = (value: number): Uint8Array =>
  Uint8Array.of((value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff)

/** Our account: device 7 of 15551230001, with a LID. */
const ME = { id: '15551230001:7@s.whatsapp.net', lid: '99887766:7@lid' }
const BOB = '15551230002@s.whatsapp.net'
const GROUP = '120363000000000001@g.us'

/** A `SecureRandom` whose random bytes are all `value`. */
const constantCrypto = (value: number) =>
  Layer.succeed(
    SecureRandom.SecureRandom,
    SecureRandom.make(size => new Uint8Array(size).fill(value)),
  )

const failureOf = <A>(result: Result.Result<A, MessageError>): MessageError => {
  if (Result.isSuccess(result)) return assert.fail('expected a failure')
  return result.failure
}

/** Captures log output so a test can look for what was logged. */
const captureLogs = () => {
  const entries: Array<{ readonly level: string; readonly message: string }> =
    []
  const logger = Logger.make<unknown, void>(({ logLevel, message }) => {
    entries.push({
      level: logLevel,
      message: Array.isArray(message)
        ? message.map(String).join(' ')
        : String(message),
    })
  })
  return { entries, layer: Logger.layer([logger]) }
}

// ---------------------------------------------------------------------------
// Padding

describe('padding', () => {
  it.effect(
    'appends 1 to 16 bytes of the pad length, for every random byte',
    () =>
      Effect.gen(function* () {
        const payload = utf8.encode('payload')
        for (let low = 0; low < 16; low++) {
          // The high nibble of the random byte plays no part.
          for (const random of [low, low | 0xf0]) {
            const padded = yield* pad(payload).pipe(
              Effect.provide(constantCrypto(random)),
            )
            const length = low + 1
            assert.strictEqual(padded.length, payload.length + length)
            assert.deepStrictEqual(padded.subarray(0, payload.length), payload)
            assert.deepStrictEqual(
              padded.subarray(payload.length),
              new Uint8Array(length).fill(length),
            )
            assert.deepStrictEqual(Result.getOrThrow(unpad(padded)), payload)
          }
        }
      }),
  )

  it.effect('pads empty input and round-trips with real randomness', () =>
    Effect.gen(function* () {
      const padded = yield* pad(new Uint8Array(0)).pipe(
        Effect.provide(constantCrypto(2)),
      )
      assert.deepStrictEqual(padded, Uint8Array.of(3, 3, 3))
      assert.deepStrictEqual(
        Result.getOrThrow(unpad(padded)),
        new Uint8Array(0),
      )

      const lengths = new Set<number>()
      for (let i = 0; i < 200; i++) {
        const input = bytes(40, i)
        const out = yield* pad(input)
        const added = out.length - input.length
        assert.isTrue(added >= 1 && added <= 16)
        lengths.add(added)
        assert.deepStrictEqual(Result.getOrThrow(unpad(out)), input)
      }
      assert.isTrue(lengths.size > 8)
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'rejects empty input, a zero pad and a pad longer than the input',
    () =>
      Effect.sync(() => {
        for (const bad of [
          new Uint8Array(0),
          Uint8Array.of(1, 2, 0),
          Uint8Array.of(9),
          Uint8Array.of(1, 2, 3, 5),
        ]) {
          const error = failureOf(unpad(bad))
          assert.strictEqual(error._tag, 'MessageError')
          assert.strictEqual(error.reason, 'Padding')
        }
        // A pad as long as the input leaves nothing, which is fine.
        assert.deepStrictEqual(
          Result.getOrThrow(unpad(Uint8Array.of(2, 2))),
          new Uint8Array(0),
        )
      }),
  )

  it.effect('encodes and decodes a message', () =>
    Effect.gen(function* () {
      const message = textMessage('hello', { mentions: [BOB] })
      const encoded = yield* encodeMessage(message)
      assert.deepStrictEqual(Result.getOrThrow(decodeMessage(encoded)), message)
      // The padding is the only difference from the plain encoding.
      const plain = Message.encode(message)
      assert.deepStrictEqual(encoded.subarray(0, plain.length), plain)
      assert.isTrue(encoded.length > plain.length)
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('tells padding errors from protobuf errors', () =>
    Effect.sync(() => {
      assert.strictEqual(
        failureOf(decodeMessage(Uint8Array.of(0x0a, 0x01, 0x41, 0))).reason,
        'Padding',
      )
      // Valid padding around a truncated length-delimited field.
      const error = failureOf(decodeMessage(Uint8Array.of(0x0a, 0xff, 0x01)))
      assert.strictEqual(error.reason, 'Decode')
      assert.isString(error.detail)
      assert.include(error.message, 'Decode')
    }),
  )
})

// ---------------------------------------------------------------------------
// Ids and hashes

describe('generateMessageId', () => {
  // Reference values come from a scratchpad script that hashes
  // u64 BE seconds || utf8(user@c.us) || 16 random bytes (all 0x07) with
  // node:crypto, the way whatsmeow and Baileys' generateMessageIDV2 do.
  it.effect('hashes the clock, the user and 16 random bytes', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_700_000_000_000)
      assert.strictEqual(
        yield* generateMessageId('15551230001:3@s.whatsapp.net'),
        '3EB03767414C6ABB3B6FE2',
      )
      // Seconds, not milliseconds, and the device does not matter.
      yield* TestClock.setTime(1_700_000_000_999)
      assert.strictEqual(
        yield* generateMessageId('15551230001@s.whatsapp.net'),
        '3EB03767414C6ABB3B6FE2',
      )
      assert.strictEqual(
        yield* generateMessageId('15551230001@c.us'),
        '3EB03767414C6ABB3B6FE2',
      )
      // Without a JID the user part is empty.
      assert.strictEqual(yield* generateMessageId(), '3EB0246502C472CEA9233C')
      assert.strictEqual(
        yield* generateMessageId('not a jid'),
        '3EB0246502C472CEA9233C',
      )
      yield* TestClock.setTime(1_700_000_001_000)
      assert.strictEqual(
        yield* generateMessageId('15551230001:3@s.whatsapp.net'),
        '3EB0CF2DBFC9DDD3832843',
      )
    }).pipe(Effect.provide(constantCrypto(7))),
  )

  it.effect('has the 3EB0 + 18 uppercase hex shape and does not repeat', () =>
    Effect.gen(function* () {
      const ids = new Set<string>()
      for (let i = 0; i < 50; i++) {
        const id = yield* generateMessageId(ME.id)
        assert.match(id, /^3EB0[0-9A-F]{18}$/)
        ids.add(id)
      }
      assert.strictEqual(ids.size, 50)
    }).pipe(Effect.provide(layerTestCrypto)),
  )
})

describe('participantHash', () => {
  // Computed in the same scratchpad script: '2:' + base64(sha256(sorted.join('')))[0..6].
  const jids = [
    '15551230002@s.whatsapp.net',
    '15551230001:1@s.whatsapp.net',
    '99887766@lid',
    '15551230002:3@s.whatsapp.net',
  ]

  it.effect('hashes the sorted JIDs', () =>
    Effect.sync(() => {
      assert.strictEqual(participantHash(jids), '2:Kxn7Py')
      assert.strictEqual(participantHash([...jids].reverse()), '2:Kxn7Py')
      assert.strictEqual(
        participantHash(['15551230002@s.whatsapp.net']),
        '2:IrYGFJ',
      )
    }),
  )

  it.effect(
    'uses the standard base64 alphabet and leaves its input alone',
    () =>
      Effect.sync(() => {
        assert.strictEqual(participantHash(['1@s.whatsapp.net']), '2:C2F/o8')
        const input = [...jids]
        participantHash(input)
        assert.deepStrictEqual(input, jids)
      }),
  )
})

// ---------------------------------------------------------------------------
// Content

describe('content builders', () => {
  const quotedKey = { remoteJid: BOB, fromMe: false, id: 'Q1' }

  it.effect('builds plain text as an extendedTextMessage', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(textMessage('hi'), {
        extendedTextMessage: { text: 'hi' },
      })
      assert.deepStrictEqual(textMessage('hi', { mentions: [] }), {
        extendedTextMessage: { text: 'hi' },
      })
    }),
  )

  it.effect('quotes a message from the other side', () =>
    Effect.sync(() => {
      const quoted = textMessage('what time?', { mentions: [ME.id] })
      assert.deepStrictEqual(
        textMessage('noon', { quoted: { key: quotedKey, message: quoted } }),
        {
          extendedTextMessage: {
            text: 'noon',
            contextInfo: {
              stanzaId: 'Q1',
              participant: BOB,
              // The quote keeps the text, not its own context.
              quotedMessage: { extendedTextMessage: { text: 'what time?' } },
            },
          },
        },
      )
    }),
  )

  it.effect(
    'quotes our own message, a group member and a message of another chat',
    () =>
      Effect.sync(() => {
        const mine = textMessage('hello', {
          quoted: {
            key: { remoteJid: BOB, fromMe: true, id: 'Q2' },
            message: { conversation: 'earlier' },
          },
          meJid: ME.id,
        })
        assert.deepStrictEqual(mine.extendedTextMessage?.contextInfo, {
          stanzaId: 'Q2',
          participant: '15551230001@s.whatsapp.net',
          quotedMessage: { conversation: 'earlier' },
        })

        // Without our JID the author of our own message is left out.
        const unknownAuthor = textMessage('hello', {
          quoted: { key: { remoteJid: BOB, fromMe: true, id: 'Q2' } },
        })
        assert.deepStrictEqual(unknownAuthor.extendedTextMessage?.contextInfo, {
          stanzaId: 'Q2',
        })

        const inGroup = textMessage('yes', {
          quoted: {
            key: {
              remoteJid: GROUP,
              fromMe: false,
              id: 'Q3',
              participant: '15551230003:4@s.whatsapp.net',
            },
            message: { ephemeralMessage: { message: { conversation: 'in' } } },
          },
          chatJid: GROUP,
        })
        assert.deepStrictEqual(inGroup.extendedTextMessage?.contextInfo, {
          stanzaId: 'Q3',
          participant: '15551230003@s.whatsapp.net',
          quotedMessage: { conversation: 'in' },
        })

        // A quote from another chat names that chat.
        const crossChat = textMessage('fwd', {
          quoted: { key: quotedKey },
          chatJid: GROUP,
        })
        assert.strictEqual(
          crossChat.extendedTextMessage?.contextInfo?.remoteJid,
          BOB,
        )
      }),
  )

  it.effect('adds mentions, alone or next to a quote', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        textMessage('@bob hi', { mentions: [BOB] }).extendedTextMessage
          ?.contextInfo,
        { mentionedJid: [BOB] },
      )
      assert.deepStrictEqual(
        textMessage('@bob hi', {
          mentions: [BOB],
          quoted: { key: quotedKey },
        }).extendedTextMessage?.contextInfo,
        { stanzaId: 'Q1', participant: BOB, mentionedJid: [BOB] },
      )
    }),
  )

  it.effect('survives protobuf encoding', () =>
    Effect.sync(() => {
      const message = textMessage('noon', {
        quoted: { key: quotedKey, message: { conversation: 'when?' } },
        mentions: [BOB],
      })
      assert.deepStrictEqual(
        Result.getOrThrow(Message.decode(Message.encode(message))),
        message,
      )
    }),
  )

  it.effect('builds reactions, device-sent wrappers and key deliveries', () =>
    Effect.sync(() => {
      const key = {
        remoteJid: GROUP,
        fromMe: false,
        id: 'R1',
        participant: BOB,
      }
      assert.deepStrictEqual(reactionMessage(key, '👍', 1_700_000_000_123.9), {
        reactionMessage: {
          key,
          text: '👍',
          senderTimestampMs: 1_700_000_000_123n,
        },
      })
      assert.deepStrictEqual(
        reactionMessage({ remoteJid: BOB, fromMe: true, id: 'R2' }, '', 5)
          .reactionMessage?.key,
        { remoteJid: BOB, fromMe: true, id: 'R2' },
      )

      const inner: Message = {
        conversation: 'x',
        messageContextInfo: { messageSecret: bytes(4, 1) },
      }
      assert.deepStrictEqual(deviceSentMessage(BOB, inner), {
        deviceSentMessage: { destinationJid: BOB, message: inner },
        messageContextInfo: { messageSecret: bytes(4, 1) },
      })
      assert.deepStrictEqual(deviceSentMessage(BOB, { conversation: 'y' }), {
        deviceSentMessage: {
          destinationJid: BOB,
          message: { conversation: 'y' },
        },
      })

      assert.deepStrictEqual(senderKeyDistributionMessage(GROUP, bytes(5, 9)), {
        senderKeyDistributionMessage: {
          groupId: GROUP,
          axolotlSenderKeyDistributionMessage: bytes(5, 9),
        },
      })
    }),
  )
})

describe('textOf', () => {
  it('reads the text, a caption, or a file name and caption', () => {
    const read = (message: Message) => Option.getOrUndefined(textOf(message))

    assert.strictEqual(read({ conversation: 'hola' }), 'hola')
    assert.strictEqual(read({ extendedTextMessage: { text: 'hola' } }), 'hola')
    assert.strictEqual(read({ imageMessage: { caption: 'foto' } }), 'foto')
    assert.strictEqual(read({ videoMessage: { caption: 'clip' } }), 'clip')
    assert.strictEqual(
      read({ documentMessage: { fileName: 'a.pdf', caption: 'factura' } }),
      'a.pdf factura',
    )
  })

  it('sees through the wrappers', () => {
    assert.deepStrictEqual(
      textOf({
        ephemeralMessage: {
          message: {
            documentWithCaptionMessage: {
              message: { documentMessage: { fileName: 'a.pdf' } },
            },
          },
        },
      }),
      Option.some('a.pdf'),
    )
  })

  it('finds no words in a message without any', () => {
    assert.isTrue(Option.isNone(textOf({})))
    assert.isTrue(Option.isNone(textOf({ conversation: '' })))
    assert.isTrue(Option.isNone(textOf({ imageMessage: {} })))
    assert.isTrue(Option.isNone(textOf({ reactionMessage: { text: 'heart' } })))
  })

  it('leaves the words of another version to its parent', () => {
    const copy = (associationType: MessageAssociationType): Message => ({
      imageMessage: { caption: 'foto' },
      messageContextInfo: { messageAssociation: { associationType } },
    })

    assert.isTrue(
      Option.isNone(textOf(copy(MessageAssociationType.HD_IMAGE_DUAL_UPLOAD))),
    )
    assert.deepStrictEqual(
      textOf(copy(MessageAssociationType.MEDIA_ALBUM)),
      Option.some('foto'),
    )
  })
})

describe('unwrapMessage, contentType and stanzaTypeOf', () => {
  const text: Message = { conversation: 'inner' }

  it.effect('peels every kind of wrapper', () =>
    Effect.sync(() => {
      for (const wrapped of [
        deviceSentMessage(BOB, text),
        { ephemeralMessage: { message: text } },
        { viewOnceMessage: { message: text } },
        { viewOnceMessageV2: { message: text } },
        { viewOnceMessageV2Extension: { message: text } },
        { documentWithCaptionMessage: { message: text } },
        { editedMessage: { message: text } },
        { associatedChildMessage: { message: text } },
      ] satisfies ReadonlyArray<Message>) {
        assert.deepStrictEqual(unwrapMessage(wrapped), text)
      }
      assert.strictEqual(unwrapMessage(text), text)
    }),
  )

  it.effect(
    'peels nested wrappers up to a depth of 5 and keeps empty ones',
    () =>
      Effect.sync(() => {
        const nest = (depth: number): Message =>
          depth === 0
            ? text
            : { ephemeralMessage: { message: nest(depth - 1) } }
        assert.deepStrictEqual(unwrapMessage(nest(3)), text)
        assert.deepStrictEqual(unwrapMessage(nest(5)), text)
        assert.deepStrictEqual(unwrapMessage(nest(6)), {
          ephemeralMessage: { message: text },
        })

        // A wrapper without a message, and a protocolMessage's edit, are not peeled.
        const empty: Message = { ephemeralMessage: {} }
        assert.strictEqual(unwrapMessage(empty), empty)
        const edit: Message = {
          protocolMessage: { type: 14, editedMessage: text },
        }
        assert.strictEqual(unwrapMessage(edit), edit)
      }),
  )

  it.effect('finds the first content field', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(contentType(text), Option.some('conversation'))
      assert.deepStrictEqual(
        contentType(textMessage('x')),
        Option.some('extendedTextMessage'),
      )
      // Key material and context are not content.
      assert.deepStrictEqual(
        contentType({
          ...senderKeyDistributionMessage(GROUP, bytes(2, 0)),
          messageContextInfo: {},
          reactionMessage: { text: 'x' },
        }),
        Option.some('reactionMessage'),
      )
      assert.deepStrictEqual(
        contentType(senderKeyDistributionMessage(GROUP, bytes(2, 0))),
        Option.none(),
      )
      assert.deepStrictEqual(contentType({}), Option.none())
    }),
  )

  it.effect(
    'finds the association a message declares, on it or on the message it wraps',
    () =>
      Effect.sync(() => {
        const hdCopy = {
          associationType: MessageAssociationType.HD_IMAGE_DUAL_UPLOAD,
          parentMessageKey: { remoteJid: BOB, fromMe: false, id: 'PARENT' },
        }
        const image: Message = {
          imageMessage: { mimetype: 'image/jpeg' },
          messageContextInfo: { messageAssociation: hdCopy },
        }

        assert.deepStrictEqual(
          messageAssociation({ associatedChildMessage: { message: image } }),
          Option.some(hdCopy),
        )
        assert.deepStrictEqual(
          messageAssociation({
            messageContextInfo: { messageAssociation: hdCopy },
            associatedChildMessage: { message: { conversation: 'x' } },
          }),
          Option.some(hdCopy),
        )
        assert.deepStrictEqual(
          messageAssociation({
            deviceSentMessage: {
              message: { associatedChildMessage: { message: image } },
            },
          }),
          Option.some(hdCopy),
        )
        assert.deepStrictEqual(
          messageAssociation({ imageMessage: {}, messageContextInfo: {} }),
          Option.none(),
        )
      }),
  )

  it.effect('names the stanza type', () =>
    Effect.sync(() => {
      assert.strictEqual(stanzaTypeOf(text), 'text')
      assert.strictEqual(
        stanzaTypeOf(
          reactionMessage({ remoteJid: BOB, fromMe: true, id: 'a' }, 'x', 1),
        ),
        'reaction',
      )
      assert.strictEqual(
        stanzaTypeOf({
          ephemeralMessage: {
            message: reactionMessage(
              { remoteJid: BOB, fromMe: true, id: 'a' },
              'x',
              1,
            ),
          },
        }),
        'reaction',
      )
    }),
  )
})

// ---------------------------------------------------------------------------
// Incoming stanzas

const messageNode = (
  attrs: Record<string, string | undefined>,
  content?: ReadonlyArray<BinaryNode>,
): BinaryNode =>
  node('message', { id: 'MSG1', t: '1700000000', ...attrs }, content)

const decodeStanza = (
  attrs: Record<string, string | undefined>,
  content?: ReadonlyArray<BinaryNode>,
) => decodeMessageStanza(messageNode(attrs, content), ME)

describe('addressingContext', () => {
  it.effect('reads the mode from the attribute or the sender', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        addressingContext(node('message', { from: BOB })),
        {
          addressingMode: 'pn',
        },
      )
      assert.deepStrictEqual(
        addressingContext(node('message', { from: '99887766@lid' })),
        { addressingMode: 'lid' },
      )
      // The participant, not the group, decides.
      assert.deepStrictEqual(
        addressingContext(
          node('message', { from: GROUP, participant: '99887766:2@lid' }),
        ),
        { addressingMode: 'lid' },
      )
      assert.deepStrictEqual(
        addressingContext(
          node('message', {
            from: GROUP,
            participant: BOB,
            addressing_mode: 'lid',
          }),
        ),
        { addressingMode: 'lid' },
      )
      // An unknown mode falls back to the sender.
      assert.deepStrictEqual(
        addressingContext(
          node('message', { from: BOB, addressing_mode: 'other' }),
        ),
        { addressingMode: 'pn' },
      )
    }),
  )

  it.effect('picks the alternate JIDs of the other namespace', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        addressingContext(
          node('message', {
            from: '99887766@lid',
            sender_pn: BOB,
            recipient_pn: ME.id,
            participant_lid: 'ignored@lid',
          }),
        ),
        { addressingMode: 'lid', senderAlt: BOB, recipientAlt: ME.id },
      )
      assert.deepStrictEqual(
        addressingContext(
          node('message', {
            from: BOB,
            participant_lid: '',
            peer_recipient_lid: '99887766@lid',
            recipient_lid: '11@lid',
            sender_pn: 'ignored@s.whatsapp.net',
          }),
        ),
        {
          addressingMode: 'pn',
          senderAlt: '99887766@lid',
          recipientAlt: '11@lid',
        },
      )
      assert.deepStrictEqual(
        addressingContext(
          node('message', {
            from: GROUP,
            participant: '99887766@lid',
            participant_pn: BOB,
            sender_pn: 'later@s.whatsapp.net',
          }),
        ),
        { addressingMode: 'lid', senderAlt: BOB },
      )
    }),
  )
})

describe('decodeMessageStanza', () => {
  it.effect('decodes a chat message from someone else', () =>
    Effect.sync(() => {
      const content = bytes(8, 1)
      const decoded = Result.getOrThrow(
        decodeStanza({ from: BOB, notify: 'Bob', category: 'peer' }, [
          node('enc', { v: '2', type: 'pkmsg', count: '2' }, content),
          node('enc', { v: '2', type: 'msg' }, bytes(3, 4)),
        ]),
      )
      assert.deepStrictEqual(decoded, {
        key: {
          remoteJid: BOB,
          fromMe: false,
          id: 'MSG1',
          addressingMode: 'pn',
        },
        type: 'chat',
        author: BOB,
        decryptionJid: BOB,
        timestamp: 1_700_000_000,
        pushName: 'Bob',
        category: 'peer',
        enc: [
          { type: 'pkmsg', content, count: 2 },
          { type: 'msg', content: bytes(3, 4) },
        ],
      } satisfies DecodedMessageStanza)
    }),
  )

  it.effect(
    'decodes a chat message we sent from another device, via recipient',
    () =>
      Effect.sync(() => {
        const decoded = Result.getOrThrow(
          decodeStanza(
            { from: '15551230001:2@s.whatsapp.net', recipient: BOB },
            [node('enc', { type: 'msg' }, bytes(2, 0))],
          ),
        )
        assert.deepStrictEqual(decoded.key, {
          remoteJid: BOB,
          fromMe: true,
          id: 'MSG1',
          addressingMode: 'pn',
        })
        assert.strictEqual(decoded.type, 'chat')
        assert.strictEqual(decoded.author, '15551230001:2@s.whatsapp.net')
        assert.strictEqual(
          decoded.decryptionJid,
          '15551230001:2@s.whatsapp.net',
        )

        // The same through our LID.
        const viaLid = Result.getOrThrow(
          decodeStanza(
            { from: '99887766:3@lid', recipient: '11223344@lid' },
            [],
          ),
        )
        assert.strictEqual(viaLid.key.fromMe, true)
        assert.strictEqual(viaLid.key.remoteJid, '11223344@lid')
        assert.strictEqual(viaLid.key.addressingMode, 'lid')
      }),
  )

  it.effect('decodes a peer self stanza without a recipient', () =>
    Effect.sync(() => {
      const own = '15551230001@s.whatsapp.net'
      const decoded = Result.getOrThrow(
        decodeStanza({ from: own, category: 'peer' }, [
          node('enc', { type: 'msg' }, bytes(2, 0)),
        ]),
      )
      assert.strictEqual(decoded.key.fromMe, true)
      assert.strictEqual(decoded.key.remoteJid, own)
      assert.strictEqual(decoded.author, own)
      assert.strictEqual(decoded.category, 'peer')
      // By LID too.
      assert.isTrue(
        Result.getOrThrow(decodeStanza({ from: '99887766@lid' })).key.fromMe,
      )
    }),
  )

  it.effect('treats a recipient that is Meta AI as no recipient', () =>
    Effect.sync(() => {
      const decoded = Result.getOrThrow(
        decodeStanza({ from: BOB, recipient: '13135550002@bot' }),
      )
      assert.strictEqual(decoded.key.fromMe, false)
      assert.strictEqual(decoded.key.remoteJid, BOB)
    }),
  )

  it.effect('decodes group messages, which need a participant', () =>
    Effect.sync(() => {
      const decoded = Result.getOrThrow(
        decodeStanza({ from: GROUP, participant: BOB }, [
          node('enc', { type: 'skmsg' }, bytes(4, 0)),
        ]),
      )
      assert.deepStrictEqual(decoded, {
        key: {
          remoteJid: GROUP,
          fromMe: false,
          id: 'MSG1',
          participant: BOB,
          addressingMode: 'pn',
        },
        type: 'group',
        author: BOB,
        decryptionJid: GROUP,
        timestamp: 1_700_000_000,
        enc: [{ type: 'skmsg', content: bytes(4, 0) }],
      } satisfies DecodedMessageStanza)

      const mine = Result.getOrThrow(
        decodeStanza({ from: GROUP, participant: '99887766:9@lid' }),
      )
      assert.isTrue(mine.key.fromMe)
      assert.isTrue(
        Result.getOrThrow(
          decodeStanza({
            from: GROUP,
            participant: '15551230001:3@s.whatsapp.net',
          }),
        ).key.fromMe,
      )

      assert.strictEqual(
        failureOf(decodeStanza({ from: GROUP })).reason,
        'InvalidStanza',
      )
    }),
  )

  it.effect('keeps the alternate JID of a LID sender where it belongs', () =>
    Effect.sync(() => {
      const inGroup = Result.getOrThrow(
        decodeStanza({
          from: GROUP,
          participant: '55443322:1@lid',
          addressing_mode: 'lid',
          participant_pn: BOB,
        }),
      )
      assert.deepStrictEqual(inGroup.key, {
        remoteJid: GROUP,
        fromMe: false,
        id: 'MSG1',
        participant: '55443322:1@lid',
        participantAlt: BOB,
        addressingMode: 'lid',
      })

      const inChat = Result.getOrThrow(
        decodeStanza({ from: '55443322@lid', sender_pn: BOB }),
      )
      assert.deepStrictEqual(inChat.key, {
        remoteJid: '55443322@lid',
        fromMe: false,
        id: 'MSG1',
        remoteJidAlt: BOB,
        addressingMode: 'lid',
      })
    }),
  )

  it.effect('classifies status and broadcast list messages', () =>
    Effect.sync(() => {
      const status = (participant: string) =>
        Result.getOrThrow(
          decodeStanza({ from: 'status@broadcast', participant }),
        )
      const other = status(BOB)
      assert.strictEqual(other.type, 'other_status')
      assert.isFalse(other.key.fromMe)
      assert.strictEqual(other.key.remoteJid, 'status@broadcast')
      assert.strictEqual(other.author, BOB)
      assert.strictEqual(other.decryptionJid, 'status@broadcast')
      assert.strictEqual(other.key.participant, BOB)

      const own = status('15551230001:3@s.whatsapp.net')
      assert.strictEqual(own.type, 'direct_peer_status')
      assert.isTrue(own.key.fromMe)
      // Our LID counts as us here, which Baileys does not check.
      assert.strictEqual(status('99887766:2@lid').type, 'direct_peer_status')

      const list = (participant: string) =>
        Result.getOrThrow(
          decodeStanza({ from: '1700000000@broadcast', participant }),
        )
      assert.strictEqual(list(BOB).type, 'other_broadcast')
      assert.strictEqual(
        list('15551230001:3@s.whatsapp.net').type,
        'peer_broadcast',
      )
      assert.isTrue(list('15551230001:3@s.whatsapp.net').key.fromMe)

      assert.strictEqual(
        failureOf(decodeStanza({ from: 'status@broadcast' })).reason,
        'InvalidStanza',
      )
    }),
  )

  it.effect('decodes newsletter messages with their plaintext', () =>
    Effect.sync(() => {
      const newsletter = '120363111111111111@newsletter'
      const decoded = Result.getOrThrow(
        decodeStanza({ from: newsletter, server_id: '42' }, [
          node('plaintext', {}, bytes(6, 0)),
        ]),
      )
      assert.deepStrictEqual(decoded, {
        key: {
          remoteJid: newsletter,
          fromMe: false,
          id: 'MSG1',
          addressingMode: 'pn',
        },
        type: 'newsletter',
        author: newsletter,
        decryptionJid: newsletter,
        timestamp: 1_700_000_000,
        enc: [{ type: 'plaintext', content: bytes(6, 0) }],
      } satisfies DecodedMessageStanza)
    }),
  )

  it.effect('collects only enc and plaintext children with byte content', () =>
    Effect.sync(() => {
      const decoded = Result.getOrThrow(
        decodeStanza({ from: BOB }, [
          node('verified_name', {}, bytes(2, 0)),
          node('enc', { type: 'pkmsg', count: 'x' }, bytes(2, 1)),
          node('enc', { type: 'msg' }, 'text content'),
          node('enc', { type: 'msg' }),
          node('enc', {}, bytes(2, 2)),
          node('plaintext', { type: 'ignored', count: '3' }, bytes(2, 3)),
          node('device-identity', {}, bytes(2, 4)),
        ]),
      )
      assert.deepStrictEqual(decoded.enc, [
        { type: 'pkmsg', content: bytes(2, 1) },
        { type: '', content: bytes(2, 2) },
        { type: 'plaintext', content: bytes(2, 3) },
      ])
      assert.isUndefined(decoded.unavailable)

      const unavailable = Result.getOrThrow(
        decodeStanza({ from: BOB }, [
          node('unavailable', { type: 'view_once' }),
        ]),
      )
      assert.deepStrictEqual(unavailable.enc, [])
      assert.strictEqual(unavailable.unavailable, 'view_once')
    }),
  )

  it.effect('rejects what it cannot place', () =>
    Effect.sync(() => {
      const detailOf = (
        attrs: Record<string, string | undefined>,
      ): string | undefined => {
        const error = failureOf(decodeStanza(attrs))
        assert.strictEqual(error.reason, 'InvalidStanza')
        return error.detail
      }
      assert.include(detailOf({ from: BOB, id: undefined }), 'id')
      assert.include(detailOf({ from: BOB, id: '' }), 'id')
      assert.include(detailOf({ from: undefined }), 'from')
      assert.include(detailOf({ from: BOB, t: undefined }), 't attribute')
      assert.include(detailOf({ from: BOB, t: 'soon' }), 't attribute')
      assert.include(detailOf({ from: BOB, t: '-5' }), 't attribute')
      assert.include(
        detailOf({ from: BOB, recipient: '15551230009@s.whatsapp.net' }),
        'recipient',
      )
      assert.include(detailOf({ from: GROUP }), 'participant')
      assert.include(detailOf({ from: '1@broadcast' }), 'participant')
      assert.include(
        detailOf({ from: '15551230009@call' }),
        'unknown message type',
      )
      assert.include(
        detailOf({ from: '15551230009@bot' }),
        'unknown message type',
      )
      assert.include(detailOf({ from: 'nonsense' }), 'unknown message type')
    }),
  )

  it.effect('knows no LID when we have none', () =>
    Effect.sync(() => {
      const decoded = decodeMessageStanza(
        messageNode({ from: '99887766@lid' }),
        { id: ME.id },
      )
      assert.isFalse(Result.getOrThrow(decoded).key.fromMe)
    }),
  )
})

// ---------------------------------------------------------------------------
// Acks and receipts

describe('ackStanza', () => {
  const stanza = node('message', {
    id: 'ID1',
    from: GROUP,
    participant: BOB,
    recipient: ME.id,
    type: 'text',
    t: '1',
    notify: 'Bob',
  })

  it.effect('mirrors the stanza and adds our id on message acks', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(ackStanza(stanza, ME.id), {
        tag: 'ack',
        attrs: {
          id: 'ID1',
          to: GROUP,
          class: 'message',
          participant: BOB,
          recipient: ME.id,
          type: 'text',
          from: ME.id,
        },
      })
    }),
  )

  it.effect('adds the error of a nack, and nothing for code 0', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(ackStanza(stanza, ME.id, 487).attrs, {
        id: 'ID1',
        to: GROUP,
        class: 'message',
        participant: BOB,
        recipient: ME.id,
        type: 'text',
        from: ME.id,
        error: '487',
      })
      assert.isUndefined(ackStanza(stanza, ME.id, 0).attrs.error)
    }),
  )

  it.effect(
    'leaves out what the stanza lacks and what other classes do not take',
    () =>
      Effect.sync(() => {
        assert.deepStrictEqual(
          ackStanza(node('message', { id: 'ID2', from: BOB }), undefined),
          { tag: 'ack', attrs: { id: 'ID2', to: BOB, class: 'message' } },
        )
        // Only message acks carry `from`.
        assert.deepStrictEqual(
          ackStanza(
            node('receipt', {
              id: 'ID3',
              from: BOB,
              type: 'read',
              participant: '',
            }),
            ME.id,
          ),
          {
            tag: 'ack',
            attrs: { id: 'ID3', to: BOB, class: 'receipt', type: 'read' },
          },
        )
        assert.strictEqual(
          ackStanza(node('notification', { id: 'ID4', from: BOB }), ME.id).attrs
            .class,
          'notification',
        )
      }),
  )
})

describe('receiptStanza', () => {
  it.effect('sends a plain delivery receipt without a type', () =>
    Effect.sync(() => {
      const expected = { tag: 'receipt', attrs: { id: 'A', to: BOB } }
      assert.deepStrictEqual(
        receiptStanza({ jid: BOB, messageIds: ['A'] }),
        expected,
      )
      assert.deepStrictEqual(
        receiptStanza({ jid: BOB, messageIds: ['A'], type: 'delivery' }),
        expected,
      )
    }),
  )

  it.effect('lists the further ids and stamps read receipts', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        receiptStanza({
          jid: GROUP,
          participant: BOB,
          messageIds: ['A', 'B', 'C'],
          type: 'read',
          timestamp: 1_700_000_000,
        }),
        {
          tag: 'receipt',
          attrs: {
            id: 'A',
            t: '1700000000',
            to: GROUP,
            participant: BOB,
            type: 'read',
          },
          content: [
            {
              tag: 'list',
              attrs: {},
              content: [
                { tag: 'item', attrs: { id: 'B' } },
                { tag: 'item', attrs: { id: 'C' } },
              ],
            },
          ],
        },
      )
      assert.deepStrictEqual(
        receiptStanza({
          jid: 'status@broadcast',
          participant: BOB,
          messageIds: ['A'],
          type: 'read-self',
          timestamp: 5,
        }).attrs,
        {
          id: 'A',
          t: '5',
          to: 'status@broadcast',
          participant: BOB,
          type: 'read-self',
        },
      )
    }),
  )

  it.effect('stamps only read receipts', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        receiptStanza({ jid: BOB, messageIds: ['A'], type: 'read' }).attrs,
        { id: 'A', to: BOB, type: 'read' },
      )
      assert.deepStrictEqual(
        receiptStanza({
          jid: BOB,
          messageIds: ['A'],
          type: 'played',
          timestamp: 9,
        }).attrs,
        { id: 'A', to: BOB, type: 'played' },
      )
      assert.deepStrictEqual(
        receiptStanza({ jid: BOB, messageIds: ['A'], timestamp: 9 }).attrs,
        { id: 'A', to: BOB },
      )
    }),
  )

  it.effect(
    'addresses sender receipts to the device, naming the chat as recipient',
    () =>
      Effect.sync(() => {
        const device = '15551230001:2@s.whatsapp.net'
        assert.deepStrictEqual(
          receiptStanza({
            jid: BOB,
            participant: device,
            messageIds: ['A'],
            type: 'sender',
          }),
          {
            tag: 'receipt',
            attrs: { id: 'A', recipient: BOB, to: device, type: 'sender' },
          },
        )
        assert.deepStrictEqual(
          receiptStanza({
            jid: '11223344@lid',
            participant: '99887766:2@lid',
            messageIds: ['A'],
            type: 'sender',
          }).attrs,
          {
            id: 'A',
            recipient: '11223344@lid',
            to: '99887766:2@lid',
            type: 'sender',
          },
        )
        // Groups and a missing participant keep the ordinary addressing.
        assert.deepStrictEqual(
          receiptStanza({
            jid: GROUP,
            participant: BOB,
            messageIds: ['A'],
            type: 'sender',
          }).attrs,
          { id: 'A', to: GROUP, participant: BOB, type: 'sender' },
        )
        assert.deepStrictEqual(
          receiptStanza({ jid: BOB, messageIds: ['A'], type: 'sender' }).attrs,
          { id: 'A', to: BOB, type: 'sender' },
        )
      }),
  )

  it.effect('passes the other types through', () =>
    Effect.sync(() => {
      for (const type of [
        'inactive',
        'peer_msg',
        'hist_sync',
        'retry',
      ] as const) {
        assert.strictEqual(
          receiptStanza({ jid: BOB, messageIds: ['A'], type }).attrs.type,
          type,
        )
      }
    }),
  )
})

describe('retryReceipt', () => {
  it.effect('asks for a re-send with our registration id', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        retryReceipt({
          stanza: { id: 'ID1', from: BOB, t: '1700000000' },
          count: 1,
          registrationId: 0x01020304,
        }),
        {
          tag: 'receipt',
          attrs: { id: 'ID1', type: 'retry', to: BOB },
          content: [
            {
              tag: 'retry',
              attrs: {
                count: '1',
                id: 'ID1',
                t: '1700000000',
                v: '1',
                error: '0',
              },
            },
            {
              tag: 'registration',
              attrs: {},
              content: Uint8Array.of(1, 2, 3, 4),
            },
          ],
        },
      )
    }),
  )

  it.effect('names the participant and recipient and attaches our keys', () =>
    Effect.sync(() => {
      const receipt = retryReceipt({
        stanza: {
          id: 'ID2',
          from: GROUP,
          participant: BOB,
          recipient: undefined,
          t: 1_700_000_001,
        },
        count: 2,
        registrationId: 258,
        keys: {
          identityKey: bytes(32, 0),
          signedPreKey: {
            keyId: 0x010203,
            publicKey: bytes(32, 40),
            signature: bytes(64, 80),
          },
          preKey: { keyId: 7, publicKey: bytes(32, 120) },
          deviceIdentity: bytes(5, 200),
        },
      })
      assert.deepStrictEqual(receipt, {
        tag: 'receipt',
        attrs: { id: 'ID2', type: 'retry', to: GROUP, participant: BOB },
        content: [
          {
            tag: 'retry',
            attrs: {
              count: '2',
              id: 'ID2',
              t: '1700000001',
              v: '1',
              error: '0',
            },
          },
          {
            tag: 'registration',
            attrs: {},
            content: Uint8Array.of(0, 0, 1, 2),
          },
          {
            tag: 'keys',
            attrs: {},
            content: [
              { tag: 'type', attrs: {}, content: Uint8Array.of(5) },
              { tag: 'identity', attrs: {}, content: bytes(32, 0) },
              {
                tag: 'key',
                attrs: {},
                content: [
                  { tag: 'id', attrs: {}, content: Uint8Array.of(0, 0, 7) },
                  { tag: 'value', attrs: {}, content: bytes(32, 120) },
                ],
              },
              {
                tag: 'skey',
                attrs: {},
                content: [
                  { tag: 'id', attrs: {}, content: Uint8Array.of(1, 2, 3) },
                  { tag: 'value', attrs: {}, content: bytes(32, 40) },
                  { tag: 'signature', attrs: {}, content: bytes(64, 80) },
                ],
              },
              { tag: 'device-identity', attrs: {}, content: bytes(5, 200) },
            ],
          },
        ],
      })

      const withRecipient = retryReceipt({
        stanza: {
          id: 'ID3',
          from: '15551230001:2@s.whatsapp.net',
          recipient: BOB,
          t: '1',
        },
        count: 1,
        registrationId: 1,
        keys: {
          identityKey: bytes(32, 0),
          signedPreKey: {
            keyId: 1,
            publicKey: bytes(32, 0),
            signature: bytes(64, 0),
          },
          deviceIdentity: bytes(1, 0),
        },
      })
      assert.strictEqual(withRecipient.attrs.recipient, BOB)
      // No one-time pre-key left: the keys node skips it.
      const keys = child(withRecipient, 'keys')
      assert.isTrue(Option.isSome(keys))
      if (Option.isSome(keys)) {
        assert.deepStrictEqual(
          Array.isArray(keys.value.content)
            ? keys.value.content.map(part => part.tag)
            : [],
          ['type', 'identity', 'skey', 'device-identity'],
        )
      }
    }),
  )
})

// ---------------------------------------------------------------------------
// Devices and keys

describe('usyncDevicesQuery and encryptKeysQuery', () => {
  it.effect('builds the devices query', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        usyncDevicesQuery([BOB, '15551230001@s.whatsapp.net'], '12.34-5'),
        {
          tag: 'iq',
          attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'usync' },
          content: [
            {
              tag: 'usync',
              attrs: {
                context: 'message',
                mode: 'query',
                sid: '12.34-5',
                last: 'true',
                index: '0',
              },
              content: [
                {
                  tag: 'query',
                  attrs: {},
                  content: [{ tag: 'devices', attrs: { version: '2' } }],
                },
                {
                  tag: 'list',
                  attrs: {},
                  content: [
                    { tag: 'user', attrs: { jid: BOB } },
                    {
                      tag: 'user',
                      attrs: { jid: '15551230001@s.whatsapp.net' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      )
    }),
  )

  it.effect('reduces JIDs to users, drops duplicates and takes a context', () =>
    Effect.sync(() => {
      const query = usyncDevicesQuery(
        [BOB, '15551230002:3@s.whatsapp.net', '15551230002@c.us', 'nonsense'],
        'sid',
        'background',
      )
      const usync = child(query, 'usync')
      assert.isTrue(Option.isSome(usync))
      if (Option.isSome(usync)) {
        assert.strictEqual(usync.value.attrs.context, 'background')
        const list = child(usync.value, 'list')
        assert.deepStrictEqual(
          Option.isSome(list) ? children(list.value, 'user') : [],
          [{ tag: 'user', attrs: { jid: BOB } }],
        )
      }
    }),
  )

  it.effect('builds the key query, optionally forcing fresh keys', () =>
    Effect.sync(() => {
      const devices = [BOB, '15551230002:3@s.whatsapp.net']
      assert.deepStrictEqual(encryptKeysQuery(devices), {
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'encrypt' },
        content: [
          {
            tag: 'key',
            attrs: {},
            content: [
              { tag: 'user', attrs: { jid: BOB } },
              { tag: 'user', attrs: { jid: '15551230002:3@s.whatsapp.net' } },
            ],
          },
        ],
      })
      const forced = encryptKeysQuery([BOB], { force: true })
      assert.deepStrictEqual(forced.content, [
        {
          tag: 'key',
          attrs: {},
          content: [{ tag: 'user', attrs: { jid: BOB, reason: 'identity' } }],
        },
      ])
    }),
  )
})

describe('parseUsyncDevices', () => {
  interface Listed {
    readonly id: number
    readonly keyIndex?: number
    readonly hosted?: boolean
  }
  const user = (jid: string | undefined, devices: ReadonlyArray<Listed>) =>
    node('user', { jid }, [
      node('devices', {}, [
        node(
          'device-list',
          {},
          devices.map(d =>
            node('device', {
              id: String(d.id),
              'key-index':
                d.keyIndex === undefined ? undefined : String(d.keyIndex),
              is_hosted: d.hosted ? 'true' : undefined,
            }),
          ),
        ),
        node('key-index-list', { ts: '1700000000' }, bytes(3, 0)),
      ]),
    ])
  const result = (users: ReadonlyArray<BinaryNode>) =>
    node('iq', { type: 'result', id: '1' }, [
      node('usync', { sid: 'x', mode: 'query' }, [
        node('result', {}, [node('devices', {})]),
        node('list', {}, users),
      ]),
    ])
  const parse = (
    users: ReadonlyArray<BinaryNode>,
    excludeZeroDevices = false,
    me: { id: string; lid?: string } = ME,
  ) =>
    Result.getOrThrow(parseUsyncDevices(result(users), me, excludeZeroDevices))

  it.effect('lists devices and skips our own', () =>
    Effect.sync(() => {
      const devices = parse([
        user(BOB, [{ id: 0 }, { id: 1, keyIndex: 3 }, { id: 2, keyIndex: 5 }]),
        user('15551230001@s.whatsapp.net', [
          { id: 0 },
          { id: 7, keyIndex: 2 },
          { id: 8, keyIndex: 9 },
        ]),
      ])
      assert.deepStrictEqual(devices, [
        BOB,
        '15551230002:1@s.whatsapp.net',
        '15551230002:2@s.whatsapp.net',
        '15551230001@s.whatsapp.net',
        '15551230001:8@s.whatsapp.net',
      ])
    }),
  )

  it.effect('can leave out device 0', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        parse(
          [
            user(BOB, [{ id: 0 }, { id: 1, keyIndex: 3 }]),
            user('15551230001@s.whatsapp.net', [
              { id: 0 },
              { id: 8, keyIndex: 9 },
            ]),
          ],
          true,
        ),
        ['15551230002:1@s.whatsapp.net', '15551230001:8@s.whatsapp.net'],
      )
    }),
  )

  it.effect('requires a key index for devices other than 0', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        parse([
          user(BOB, [
            { id: 0 },
            { id: 1 },
            { id: 2, keyIndex: 0 },
            { id: 3, keyIndex: 1 },
          ]),
        ]),
        [BOB, '15551230002:3@s.whatsapp.net'],
      )
    }),
  )

  it.effect('skips our own device under our LID as well', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        parse([
          user('99887766@lid', [
            { id: 0 },
            { id: 7, keyIndex: 1 },
            { id: 9, keyIndex: 2 },
          ]),
        ]),
        ['99887766@lid', '99887766:9@lid'],
      )
      // The same user is not ours without a matching LID, and a LID with no
      // device of its own follows the phone number's device.
      assert.deepStrictEqual(
        parse([user('99887766@lid', [{ id: 7, keyIndex: 1 }])], false, {
          id: ME.id,
        }),
        ['99887766:7@lid'],
      )
      assert.deepStrictEqual(
        parse(
          [
            user('99887766@lid', [
              { id: 7, keyIndex: 1 },
              { id: 8, keyIndex: 1 },
            ]),
          ],
          false,
          { id: ME.id, lid: '99887766@lid' },
        ),
        ['99887766:8@lid'],
      )
    }),
  )

  it.effect('moves hosted devices to the hosted servers', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        parse([
          user('15551230003@s.whatsapp.net', [
            { id: 0 },
            { id: 99, keyIndex: 1, hosted: true },
            { id: 4, keyIndex: 2 },
          ]),
          user('44332211@lid', [
            { id: 99, keyIndex: 1, hosted: true },
            { id: 0 },
          ]),
        ]),
        [
          '15551230003@s.whatsapp.net',
          '15551230003:99@hosted',
          '15551230003:4@s.whatsapp.net',
          '44332211:99@hosted.lid',
          '44332211@lid',
        ],
      )
    }),
  )

  it.effect('ignores users it cannot use and drops duplicates', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        parse([
          user(undefined, [{ id: 0 }]),
          user('nonsense', [{ id: 0 }]),
          node('user', { jid: BOB }),
          node('user', { jid: BOB }, [node('devices', {})]),
          user(BOB, [{ id: 0 }, { id: 0 }]),
          user(BOB, [{ id: 0 }]),
        ]),
        [BOB],
      )
      assert.deepStrictEqual(parse([]), [])
    }),
  )

  it.effect('also reads a list that is not wrapped in <usync>', () =>
    Effect.sync(() => {
      const bare = node('iq', { type: 'result' }, [
        node('list', {}, [user(BOB, [{ id: 0 }])]),
      ])
      assert.deepStrictEqual(
        Result.getOrThrow(parseUsyncDevices(bare, ME, false)),
        [BOB],
      )
      assert.deepStrictEqual(
        Result.getOrThrow(
          parseUsyncDevices(node('iq', { type: 'result' }), ME, false),
        ),
        [],
      )
    }),
  )

  it.effect('fails on errors', () =>
    Effect.sync(() => {
      const withError = node('user', { jid: BOB }, [
        node('devices', {}, [
          node('error', { code: '401', text: 'not-authorized' }),
        ]),
      ])
      const failed = failureOf(
        parseUsyncDevices(result([withError]), ME, false),
      )
      assert.strictEqual(failed.reason, 'InvalidStanza')
      assert.include(failed.detail, '401')
      assert.include(failed.detail, BOB)

      assert.strictEqual(
        failureOf(
          parseUsyncDevices(
            node('iq', { type: 'error' }, [
              node('error', { code: '500', text: 'internal-server-error' }),
            ]),
            ME,
            false,
          ),
        ).reason,
        'InvalidStanza',
      )
      assert.include(
        failureOf(parseUsyncDevices(node('iq', { type: 'set' }), ME, false))
          .detail,
        'unexpected iq type',
      )
    }),
  )
})

describe('parsePreKeyBundles', () => {
  const bundleUser = (
    jid: string,
    options: {
      readonly identity?: Uint8Array
      readonly skey?: Uint8Array
      readonly withKey?: boolean
      readonly withIdentity?: boolean
    } = {},
  ) =>
    node('user', { jid }, [
      node('registration', {}, Uint8Array.of(0, 0, 0x30, 0x39)),
      node('type', {}, Uint8Array.of(5)),
      ...(options.withIdentity === false
        ? []
        : [node('identity', {}, options.identity ?? bytes(32, 0x10))]),
      node('skey', {}, [
        node('id', {}, Uint8Array.of(0, 0, 7)),
        node('value', {}, options.skey ?? bytes(32, 0x20)),
        node('signature', {}, bytes(64, 0x30)),
      ]),
      ...(options.withKey === false
        ? []
        : [
            node('key', {}, [
              node('id', {}, Uint8Array.of(1, 2, 3)),
              node('value', {}, bytes(32, 0x40)),
            ]),
          ]),
    ])
  const result = (users: ReadonlyArray<BinaryNode>) =>
    node('iq', { type: 'result', id: '9' }, [node('list', {}, users)])
  const prefixed = (key: Uint8Array) => Uint8Array.of(5, ...key)

  it.effect('reads bundles with 33-byte public keys', () =>
    Effect.sync(() => {
      const parsed = Result.getOrThrow(
        parsePreKeyBundles(
          result([bundleUser(BOB), bundleUser('15551230002:3@s.whatsapp.net')]),
        ),
      )
      assert.deepStrictEqual(parsed, [
        {
          jid: BOB,
          bundle: {
            registrationId: 12345,
            identityKey: prefixed(bytes(32, 0x10)),
            signedPreKey: {
              keyId: 7,
              publicKey: prefixed(bytes(32, 0x20)),
              signature: bytes(64, 0x30),
            },
            preKey: { keyId: 66051, publicKey: prefixed(bytes(32, 0x40)) },
          },
        },
        {
          jid: '15551230002:3@s.whatsapp.net',
          bundle: {
            registrationId: 12345,
            identityKey: prefixed(bytes(32, 0x10)),
            signedPreKey: {
              keyId: 7,
              publicKey: prefixed(bytes(32, 0x20)),
              signature: bytes(64, 0x30),
            },
            preKey: { keyId: 66051, publicKey: prefixed(bytes(32, 0x40)) },
          },
        },
      ])
    }),
  )

  it.effect(
    'leaves out the pre-key a device ran out of, and keeps prefixed keys',
    () =>
      Effect.sync(() => {
        const parsed = Result.getOrThrow(
          parsePreKeyBundles(
            result([
              bundleUser(BOB, {
                withKey: false,
                identity: prefixed(bytes(32, 0x10)),
              }),
            ]),
          ),
        )
        assert.deepStrictEqual(
          parsed[0]?.bundle.identityKey,
          prefixed(bytes(32, 0x10)),
        )
        assert.notProperty(parsed[0]?.bundle ?? {}, 'preKey')
      }),
  )

  it.effect('skips devices the server has no keys for', () =>
    Effect.sync(() => {
      const parsed = Result.getOrThrow(
        parsePreKeyBundles(
          result([
            node('user', { jid: '15551230009@s.whatsapp.net' }, [
              node('error', { code: '406', text: 'not-acceptable' }),
            ]),
            bundleUser(BOB),
          ]),
        ),
      )
      assert.deepStrictEqual(
        parsed.map(entry => entry.jid),
        [BOB],
      )
      assert.deepStrictEqual(
        Result.getOrThrow(parsePreKeyBundles(result([]))),
        [],
      )
    }),
  )

  it.effect('fails on malformed users and error results', () =>
    Effect.sync(() => {
      const missing = failureOf(
        parsePreKeyBundles(result([bundleUser(BOB, { withIdentity: false })])),
      )
      assert.strictEqual(missing.reason, 'InvalidStanza')
      assert.include(missing.detail, 'identity')
      assert.include(missing.detail, BOB)

      assert.include(
        failureOf(
          parsePreKeyBundles(
            result([bundleUser(BOB, { identity: bytes(31, 0) })]),
          ),
        ).detail,
        '32 bytes',
      )
      assert.include(
        failureOf(
          parsePreKeyBundles(result([bundleUser(BOB, { skey: bytes(34, 0) })])),
        ).detail,
        'signed pre-key',
      )
      assert.include(
        failureOf(
          parsePreKeyBundles(
            result([node('user', {}, [node('registration', {}, u32(1))])]),
          ),
        ).detail,
        'jid',
      )
      assert.strictEqual(
        failureOf(
          parsePreKeyBundles(
            node('iq', { type: 'error' }, [
              node('error', { code: '500', text: 'x' }),
            ]),
          ),
        ).reason,
        'InvalidStanza',
      )
      // Registration bytes shorter than 4 are not an id.
      assert.include(
        failureOf(
          parsePreKeyBundles(
            result([
              node('user', { jid: BOB }, [
                node('registration', {}, Uint8Array.of(1, 2)),
              ]),
            ]),
          ),
        ).detail,
        'registration',
      )
    }),
  )
})

// ---------------------------------------------------------------------------
// Outgoing stanzas

describe('participantNode, encNode and messageStanza', () => {
  const enc = { type: 'pkmsg', ciphertext: bytes(6, 0xa0) }

  it.effect('wraps ciphertext for one device', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(participantNode(BOB, enc), {
        tag: 'to',
        attrs: { jid: BOB },
        content: [
          {
            tag: 'enc',
            attrs: { v: '2', type: 'pkmsg' },
            content: bytes(6, 0xa0),
          },
        ],
      })
      assert.deepStrictEqual(
        participantNode(
          BOB,
          { type: 'msg', ciphertext: bytes(1, 0) },
          {
            mediatype: 'image',
          },
        ).content,
        [
          {
            tag: 'enc',
            attrs: { v: '2', type: 'msg', mediatype: 'image' },
            content: bytes(1, 0),
          },
        ],
      )
      assert.deepStrictEqual(
        encNode(
          { type: 'skmsg', ciphertext: bytes(2, 0) },
          { 'decrypt-fail': 'hide' },
        ),
        {
          tag: 'enc',
          attrs: { v: '2', type: 'skmsg', 'decrypt-fail': 'hide' },
          content: bytes(2, 0),
        },
      )
    }),
  )

  it.effect(
    'builds a 1:1 message with participants and the device identity',
    () =>
      Effect.sync(() => {
        assert.deepStrictEqual(
          messageStanza({
            id: '3EB0AAAA',
            to: BOB,
            participants: [participantNode(BOB, enc)],
            deviceIdentity: bytes(4, 0xd0),
          }),
          {
            tag: 'message',
            attrs: { id: '3EB0AAAA', to: BOB, type: 'text' },
            content: [
              {
                tag: 'participants',
                attrs: {},
                content: [
                  {
                    tag: 'to',
                    attrs: { jid: BOB },
                    content: [
                      {
                        tag: 'enc',
                        attrs: { v: '2', type: 'pkmsg' },
                        content: bytes(6, 0xa0),
                      },
                    ],
                  },
                ],
              },
              { tag: 'device-identity', attrs: {}, content: bytes(4, 0xd0) },
            ],
          },
        )
      }),
  )

  it.effect('builds a group message: skmsg enc first, then participants', () =>
    Effect.sync(() => {
      const skmsg = encNode({ type: 'skmsg', ciphertext: bytes(3, 0) })
      const stanza = messageStanza({
        id: '3EB0BBBB',
        to: GROUP,
        type: 'reaction',
        enc: skmsg,
        participants: [participantNode(BOB, enc)],
        phash: '2:Kxn7Py',
        extraAttrs: {
          addressing_mode: 'lid',
          id: 'overridden',
          phash: 'overridden',
        },
      })
      assert.deepStrictEqual(stanza.attrs, {
        addressing_mode: 'lid',
        id: '3EB0BBBB',
        to: GROUP,
        type: 'reaction',
        phash: '2:Kxn7Py',
      })
      assert.deepStrictEqual(
        Array.isArray(stanza.content)
          ? stanza.content.map(part => part.tag)
          : [],
        ['enc', 'participants'],
      )
    }),
  )

  it.effect(
    'builds a retry resend for one participant, and an empty message',
    () =>
      Effect.sync(() => {
        const resend = messageStanza({
          id: '3EB0CCCC',
          to: GROUP,
          participant: BOB,
          enc: encNode(
            { type: 'msg', ciphertext: bytes(3, 0) },
            { count: '1' },
          ),
          participants: [],
        })
        assert.deepStrictEqual(resend, {
          tag: 'message',
          attrs: { id: '3EB0CCCC', to: GROUP, type: 'text', participant: BOB },
          content: [
            {
              tag: 'enc',
              attrs: { v: '2', type: 'msg', count: '1' },
              content: bytes(3, 0),
            },
          ],
        })
        assert.deepStrictEqual(messageStanza({ id: 'x', to: BOB }), {
          tag: 'message',
          attrs: { id: 'x', to: BOB, type: 'text' },
        })
      }),
  )

  it.effect('survives the binary codec', () =>
    Effect.sync(() => {
      const stanza = messageStanza({
        id: '3EB0DDDD',
        to: GROUP,
        enc: encNode({ type: 'skmsg', ciphertext: bytes(40, 0) }),
        participants: [
          participantNode(BOB, enc),
          participantNode('15551230002:3@s.whatsapp.net', {
            ...enc,
            type: 'msg',
          }),
        ],
        deviceIdentity: bytes(9, 1),
        phash: participantHash([BOB]),
      })
      assert.deepStrictEqual(
        Result.getOrThrow(decodeUncompressed(encodeNode(stanza))),
        stanza,
      )
      const receipt = retryReceipt({
        stanza: { id: 'ID1', from: BOB, t: 1 },
        count: 1,
        registrationId: 77,
      })
      assert.deepStrictEqual(
        Result.getOrThrow(decodeUncompressed(encodeNode(receipt))),
        receipt,
      )
    }),
  )
})

describe('peerStanza', () => {
  const phone = '15551230001@s.whatsapp.net'
  const enc = encNode({ type: 'msg', ciphertext: bytes(6, 0xa0) })
  const attrs = {
    id: '3EB0PEER',
    to: phone,
    type: 'text',
    category: 'peer',
  }

  it.effect('puts the enc straight under the stanza, then the meta node', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(peerStanza({ id: '3EB0PEER', to: phone, enc }), {
        tag: 'message',
        attrs,
        content: [enc, { tag: 'meta', attrs: { appdata: 'default' } }],
      })
    }),
  )

  it.effect('adds the device identity of a pkmsg between them', () =>
    Effect.sync(() => {
      const pkmsg = encNode({ type: 'pkmsg', ciphertext: bytes(6, 0xb0) })
      const stanza = peerStanza({
        id: '3EB0PEER',
        to: phone,
        enc: pkmsg,
        deviceIdentity: bytes(4, 0xd0),
      })
      assert.deepStrictEqual(stanza.attrs, attrs)
      assert.deepStrictEqual(
        Array.isArray(stanza.content)
          ? stanza.content.map(entry => entry.tag)
          : [],
        ['enc', 'device-identity', 'meta'],
      )
      assert.deepStrictEqual(
        child(stanza, 'device-identity').pipe(
          Option.map(identity => identity.content),
          Option.getOrUndefined,
        ),
        bytes(4, 0xd0),
      )
      // It is a stanza of its own: no participants, no phash.
      assert.isTrue(Option.isNone(child(stanza, 'participants')))
      assert.isUndefined(stanza.attrs.phash)
    }),
  )

  it.effect('says how urgently the server pushes it', () =>
    Effect.sync(() => {
      const stanza = peerStanza({
        id: '3EB0PEER',
        to: phone,
        enc,
        pushPriority: 'high_force',
        privacySensitive: true,
      })
      assert.deepStrictEqual(stanza.attrs, {
        ...attrs,
        push_priority: 'high_force',
        privacy_sensitive: '1',
      })
    }),
  )

  it.effect('survives the binary codec', () =>
    Effect.sync(() => {
      const stanza = peerStanza({
        id: '3EB0PEER',
        to: phone,
        enc,
        deviceIdentity: bytes(9, 1),
        pushPriority: 'high',
      })
      assert.deepStrictEqual(
        Result.getOrThrow(decodeUncompressed(encodeNode(stanza))),
        stanza,
      )
    }),
  )
})

describe('peerPriority', () => {
  const peerData = (
    peerDataOperationRequestType: PeerDataOperationRequestType,
  ): Message => ({
    protocolMessage: {
      type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
      peerDataOperationRequestMessage: { peerDataOperationRequestType },
    },
  })

  it.effect('pushes a key request high', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        peerPriority({
          protocolMessage: {
            type: ProtocolMessageType.APP_STATE_SYNC_KEY_REQUEST,
            appStateSyncKeyRequest: { keyIds: [] },
          },
        }),
        { pushPriority: 'high' },
      )
    }),
  )

  it.effect('forces a history request through and marks it sensitive', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        peerPriority(
          peerData(PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND),
        ),
        { pushPriority: 'high_force', privacySensitive: true },
      )
    }),
  )

  it.effect('leaves other peer messages alone', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        peerPriority(
          peerData(PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND),
        ),
        {},
      )
      assert.deepStrictEqual(peerPriority(textMessage('hi')), {})
    }),
  )
})

describe('protoKey and quoteContext', () => {
  it.effect('protoKey leaves out an absent participant', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        protoKey({ remoteJid: BOB, fromMe: false, id: 'K1' }),
        { remoteJid: BOB, fromMe: false, id: 'K1' },
      )
      assert.deepStrictEqual(
        protoKey({
          remoteJid: GROUP,
          fromMe: true,
          id: 'K2',
          participant: BOB,
        }),
        { remoteJid: GROUP, fromMe: true, id: 'K2', participant: BOB },
      )
    }),
  )

  it.effect('quoteContext is the context a text message embeds', () =>
    Effect.sync(() => {
      const quoted = {
        key: { remoteJid: BOB, fromMe: false, id: 'Q1' },
        message: textMessage('what time?'),
      }
      const options = { meJid: ME.id, chatJid: BOB }
      assert.deepStrictEqual(quoteContext(quoted, options), {
        stanzaId: 'Q1',
        participant: BOB,
        quotedMessage: { extendedTextMessage: { text: 'what time?' } },
      })
      assert.deepStrictEqual(
        textMessage('noon', { quoted, ...options }).extendedTextMessage
          ?.contextInfo,
        quoteContext(quoted, options),
      )
      // Our own message is quoted under our user JID; a quote from another
      // chat names it.
      assert.deepStrictEqual(
        quoteContext(
          { key: { remoteJid: GROUP, fromMe: true, id: 'Q2' } },
          options,
        ),
        {
          stanzaId: 'Q2',
          participant: '15551230001@s.whatsapp.net',
          remoteJid: GROUP,
        },
      )
    }),
  )
})

describe('encodeDeviceIdentity', () => {
  const account: Account = {
    details: bytes(12, 1),
    accountSignatureKey: bytes(32, 2),
    accountSignature: bytes(64, 3),
    deviceSignature: bytes(64, 4),
  }

  it.effect('encodes the signed identity with the account signature key', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        Result.getOrThrow(
          ADVSignedDeviceIdentity.decode(encodeDeviceIdentity(account)),
        ),
        account,
      )
    }),
  )

  it.effect('leaves out an empty account signature key', () =>
    Effect.sync(() => {
      const { accountSignatureKey: _key, ...rest } = account
      assert.deepStrictEqual(
        Result.getOrThrow(
          ADVSignedDeviceIdentity.decode(
            encodeDeviceIdentity({
              ...account,
              accountSignatureKey: new Uint8Array(0),
            }),
          ),
        ),
        rest,
      )
    }),
  )
})

// ---------------------------------------------------------------------------
// Encrypting and decrypting with real Signal sessions

/** A device with its own store, credentials and repository. */
const makeDevice = Effect.fnUntraced(function* (user: string, device = 0) {
  const context = yield* Layer.build(
    Layer.provideMerge(SignalRepository.layer, AuthStore.layerMemory),
  )
  const store = Context.get(context, AuthStore)
  const repo = Context.get(context, SignalRepository)
  const creds = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
  yield* store.saveCreds(creds)
  const jid =
    device === 0 ? `${user}@s.whatsapp.net` : `${user}:${device}@s.whatsapp.net`
  return { user, jid, store, repo, creds }
})
type Device = Effect.Success<ReturnType<typeof makeDevice>>

/** Runs an effect as one of the devices. */
const as = (device: Device) =>
  Effect.provideService(SignalRepository, device.repo)

/** The `<user>` the server answers a key query with for `device`; its one-time pre-key is kept in its store. */
const keyUser = Effect.fnUntraced(function* (device: Device, preKeyId: number) {
  const preKey = yield* Curve.generateKeyPair()
  yield* device.store.setKeys({ 'pre-key': { [String(preKeyId)]: preKey } })
  const { creds } = device
  return node('user', { jid: device.jid }, [
    node('registration', {}, u32(creds.registrationId)),
    node('type', {}, Uint8Array.of(5)),
    node('identity', {}, creds.signedIdentityKey.publicKey),
    node('skey', {}, [
      node('id', {}, u24(creds.signedPreKey.keyId)),
      node('value', {}, creds.signedPreKey.keyPair.publicKey),
      node('signature', {}, creds.signedPreKey.signature),
    ]),
    node('key', {}, [
      node('id', {}, u24(preKeyId)),
      node('value', {}, preKey.publicKey),
    ]),
  ])
})

/** `sender` asks the server for the keys of `targets` and starts sessions with them. */
const establish = Effect.fnUntraced(function* (
  sender: Device,
  targets: ReadonlyArray<Device>,
) {
  const users = yield* Effect.forEach(targets, (target, index) =>
    keyUser(target, 10 + index),
  )
  const reply = node('iq', { type: 'result', id: 'k' }, [
    node('list', {}, users),
  ])
  const bundles = Result.getOrThrow(parsePreKeyBundles(reply))
  yield* Effect.forEach(
    bundles,
    ({ jid, bundle }) => sender.repo.injectE2ESession(jid, bundle),
    { discard: true },
  )
})

/**
 * What the server delivers to `recipient`: the `<enc>` nodes addressed to its
 * device (from `<participants>`) followed by the shared ones, in a stanza
 * with the receiver's view of the attributes.
 */
const deliveredTo = (
  sent: BinaryNode,
  recipient: string,
  attrs: Record<string, string | undefined>,
): BinaryNode => {
  const participants = children(
    Option.getOrUndefined(child(sent, 'participants')),
    'to',
  )
  const addressed = participants
    .filter(to => to.attrs.jid === recipient)
    .flatMap(to => children(to, 'enc'))
  return node('message', { id: sent.attrs.id, t: '1700000000', ...attrs }, [
    ...addressed,
    ...children(sent, 'enc'),
  ])
}

const encTypes = (decoded: DecodedMessageStanza) =>
  decoded.enc.map(part => part.type)

const noopRepository = SignalRepository.of({
  encryptMessage: () => Effect.die('unused'),
  decryptMessage: () => Effect.die('unused'),
  encryptGroupMessage: () => Effect.die('unused'),
  decryptGroupMessage: () => Effect.die('unused'),
  processSenderKeyDistributionMessage: () => Effect.die('unused'),
  injectE2ESession: () => Effect.die('unused'),
  hasSession: () => Effect.die('unused'),
  deleteSessions: () => Effect.die('unused'),
})

describe('encryptForDevices and decryptStanza, 1:1', () => {
  it.effect('sends a text pkmsg, then msg once the peer answered', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001', 1)
      const bob = yield* makeDevice('15551230002')
      yield* establish(alice, [bob])

      const hello = textMessage('hello bob')
      const sent = yield* encryptForDevices([bob.jid], alice.jid, hello, {
        destinationJid: bob.jid,
      }).pipe(as(alice))
      assert.isTrue(sent.shouldIncludeDeviceIdentity)
      assert.strictEqual(sent.nodes.length, 1)

      const stanza = messageStanza({
        id: 'MSG-1',
        to: bob.jid,
        participants: sent.nodes,
        deviceIdentity: bytes(4, 0),
        phash: participantHash([bob.jid]),
      })
      assert.strictEqual(stanza.attrs.phash, participantHash([bob.jid]))

      // Bob receives it.
      const decoded = Result.getOrThrow(
        decodeMessageStanza(
          deliveredTo(stanza, bob.jid, { from: alice.jid, notify: 'Alice' }),
          { id: bob.jid },
        ),
      )
      assert.deepStrictEqual(encTypes(decoded), ['pkmsg'])
      const received = yield* decryptStanza(decoded).pipe(as(bob))
      assert.deepStrictEqual(received.message, hello)
      assert.deepStrictEqual(received.failures, [])
      assert.isUndefined(received.senderKeyDistribution)

      const stored = toStoredMessage(decoded, received.message)
      assert.deepStrictEqual(
        { ...stored, message: undefined },
        {
          // Filed under Alice's account, not the device she wrote from.
          key: {
            remoteJid: '15551230001@s.whatsapp.net',
            fromMe: false,
            id: 'MSG-1',
          },
          timestamp: 1_700_000_000,
          status: WebMessageInfoStatus.PENDING,
          pushName: 'Alice',
          message: undefined,
        },
      )
      assert.deepStrictEqual(
        Result.getOrThrow(Message.decode(stored.message ?? new Uint8Array(0))),
        hello,
      )
      assert.isTrue(Schema.is(StoredMessage)(stored))

      // Bob answers: he has a session now, and it is a plain msg.
      const answer = textMessage('hi alice')
      const reply = yield* encryptForDevices([alice.jid], bob.jid, answer, {
        destinationJid: alice.jid,
      }).pipe(as(bob))
      assert.isFalse(reply.shouldIncludeDeviceIdentity)
      const replyStanza = messageStanza({
        id: 'MSG-2',
        to: alice.jid,
        participants: reply.nodes,
      })
      const replyDecoded = Result.getOrThrow(
        decodeMessageStanza(
          deliveredTo(replyStanza, alice.jid, { from: bob.jid }),
          { id: alice.jid },
        ),
      )
      assert.deepStrictEqual(encTypes(replyDecoded), ['msg'])
      const answered = yield* decryptStanza(replyDecoded).pipe(as(alice))
      assert.deepStrictEqual(answered.message, answer)

      // Alice's next message is a msg as well, and needs no device identity.
      const next = yield* encryptForDevices(
        [bob.jid],
        alice.jid,
        textMessage('again'),
        { destinationJid: bob.jid },
      ).pipe(as(alice))
      assert.isFalse(next.shouldIncludeDeviceIdentity)
      const nextDecoded = Result.getOrThrow(
        decodeMessageStanza(
          deliveredTo(
            messageStanza({
              id: 'MSG-3',
              to: bob.jid,
              participants: next.nodes,
            }),
            bob.jid,
            { from: alice.jid },
          ),
          { id: bob.jid },
        ),
      )
      assert.deepStrictEqual(encTypes(nextDecoded), ['msg'])
      assert.deepStrictEqual(
        (yield* decryptStanza(nextDecoded).pipe(as(bob))).message,
        textMessage('again'),
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('wraps the message for our own devices and skips the sender', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001', 1)
      const phone = yield* makeDevice('15551230001')
      const bob = yield* makeDevice('15551230002')
      yield* establish(alice, [bob, phone])

      const hello = textMessage('hello from my laptop')
      const sent = yield* encryptForDevices(
        // Our own device and a duplicate are left out.
        [bob.jid, phone.jid, alice.jid, bob.jid],
        alice.jid,
        hello,
        { destinationJid: bob.jid, extraAttrs: { mediatype: 'none' } },
      ).pipe(as(alice))
      assert.deepStrictEqual(
        sent.nodes.map(to => to.attrs.jid),
        [bob.jid, phone.jid],
      )
      assert.isTrue(sent.shouldIncludeDeviceIdentity)
      const stanza = messageStanza({
        id: 'MSG-1',
        to: bob.jid,
        participants: sent.nodes,
      })
      const encOf = (to: BinaryNode) => children(to, 'enc')[0]?.attrs.mediatype
      assert.deepStrictEqual(sent.nodes.map(encOf), ['none', 'none'])

      // The phone sees a message we sent, to Bob, unwrapped.
      const asPhone = Result.getOrThrow(
        decodeMessageStanza(
          deliveredTo(stanza, phone.jid, {
            from: alice.jid,
            recipient: bob.jid,
          }),
          { id: phone.jid },
        ),
      )
      assert.isTrue(asPhone.key.fromMe)
      assert.strictEqual(asPhone.key.remoteJid, bob.jid)
      const wrapped = children(
        sent.nodes.find(to => to.attrs.jid === phone.jid),
        'enc',
      )[0]
      const raw = yield* phone.repo.decryptMessage(
        alice.jid,
        asPhone.enc[0]?.type === 'msg' ? 'msg' : 'pkmsg',
        wrapped?.content instanceof Uint8Array
          ? wrapped.content
          : new Uint8Array(0),
      )
      const rawMessage = Result.getOrThrow(decodeMessage(raw))
      assert.strictEqual(rawMessage.deviceSentMessage?.destinationJid, bob.jid)
      assert.deepStrictEqual(rawMessage.deviceSentMessage?.message, hello)

      // Bob gets the plain message.
      const asBob = Result.getOrThrow(
        decodeMessageStanza(deliveredTo(stanza, bob.jid, { from: alice.jid }), {
          id: bob.jid,
        }),
      )
      assert.deepStrictEqual(
        (yield* decryptStanza(asBob).pipe(as(bob))).message,
        hello,
      )

      // The pipeline unwraps a device-sent message by itself.
      const second = yield* encryptForDevices([phone.jid], alice.jid, hello, {
        destinationJid: bob.jid,
      }).pipe(as(alice))
      const secondDecoded = Result.getOrThrow(
        decodeMessageStanza(
          deliveredTo(
            messageStanza({
              id: 'MSG-2',
              to: bob.jid,
              participants: second.nodes,
            }),
            phone.jid,
            { from: alice.jid, recipient: bob.jid },
          ),
          { id: phone.jid },
        ),
      )
      const received = yield* decryptStanza(secondDecoded).pipe(as(phone))
      assert.deepStrictEqual(received.message, hello)
      assert.strictEqual(
        toStoredMessage(secondDecoded, received.message).status,
        WebMessageInfoStatus.SERVER_ACK,
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('treats devices of our LID as our own', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('99887766', 1)
      const ownLid = yield* makeDevice('99887766')
      const peer = yield* makeDevice('55443322')
      // These are LID users in spirit; the address form differs only in the server.
      const lidJid = (device: Device) =>
        device.jid.replace('s.whatsapp.net', 'lid')
      yield* alice.repo.injectE2ESession(
        lidJid(ownLid),
        Result.getOrThrow(
          parsePreKeyBundles(
            node('iq', {}, [node('list', {}, [yield* keyUser(ownLid, 20)])]),
          ),
        )[0]!.bundle,
      )
      yield* alice.repo.injectE2ESession(
        lidJid(peer),
        Result.getOrThrow(
          parsePreKeyBundles(
            node('iq', {}, [node('list', {}, [yield* keyUser(peer, 21)])]),
          ),
        )[0]!.bundle,
      )

      const sent = yield* encryptForDevices(
        [lidJid(peer), lidJid(ownLid)],
        '15551230001:1@s.whatsapp.net',
        textMessage('lid chat'),
        { destinationJid: lidJid(peer), meLid: lidJid(alice) },
      ).pipe(as(alice))
      assert.strictEqual(sent.nodes.length, 2)

      const toOwn = children(sent.nodes[1], 'enc')[0]
      const raw = yield* ownLid.repo.decryptMessage(
        lidJid(alice),
        'pkmsg',
        toOwn?.content instanceof Uint8Array
          ? toOwn.content
          : new Uint8Array(0),
      )
      assert.strictEqual(
        Result.getOrThrow(decodeMessage(raw)).deviceSentMessage?.destinationJid,
        lidJid(peer),
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'logs and drops devices it cannot encrypt for, and fails when none work',
    () =>
      Effect.gen(function* () {
        const logs = captureLogs()
        const alice = yield* makeDevice('15551230001', 1)
        const bob = yield* makeDevice('15551230002')
        const stranger = '15551230009@s.whatsapp.net'
        yield* establish(alice, [bob])

        const sent = yield* encryptForDevices(
          [stranger, bob.jid],
          alice.jid,
          textMessage('x'),
          { destinationJid: bob.jid },
        ).pipe(as(alice), Effect.provide(logs.layer))
        assert.deepStrictEqual(
          sent.nodes.map(to => to.attrs.jid),
          [bob.jid],
        )
        assert.isTrue(
          logs.entries.some(
            entry =>
              entry.level === 'Warn' &&
              entry.message.includes(stranger) &&
              entry.message.includes('NoSession'),
          ),
        )

        const error = yield* encryptForDevices(
          [stranger],
          alice.jid,
          textMessage('x'),
          { destinationJid: stranger },
        ).pipe(as(alice), Effect.provide(logs.layer), Effect.flip)
        assert.instanceOf(error, MessageError)
        assert.strictEqual(error.reason, 'Encrypt')

        // Nothing to send to is not a failure.
        const none = yield* encryptForDevices([], alice.jid, textMessage('x'), {
          destinationJid: bob.jid,
        }).pipe(as(alice))
        assert.deepStrictEqual(none, {
          nodes: [],
          shouldIncludeDeviceIdentity: false,
        })
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'reports a session failure as NoDecryptable with the Signal reason',
    () =>
      Effect.gen(function* () {
        const alice = yield* makeDevice('15551230001', 1)
        const bob = yield* makeDevice('15551230002')
        yield* establish(alice, [bob])
        const sent = yield* encryptForDevices(
          [bob.jid],
          alice.jid,
          textMessage('once'),
          { destinationJid: bob.jid },
        ).pipe(as(alice))
        const decoded = Result.getOrThrow(
          decodeMessageStanza(
            deliveredTo(
              messageStanza({
                id: 'MSG-1',
                to: bob.jid,
                participants: sent.nodes,
              }),
              bob.jid,
              { from: alice.jid },
            ),
            { id: bob.jid },
          ),
        )
        yield* decryptStanza(decoded).pipe(as(bob))

        // The same ciphertext again is a replay.
        const replay = yield* decryptStanza(decoded).pipe(as(bob), Effect.flip)
        assert.strictEqual(replay.reason, 'NoDecryptable')
        assert.strictEqual(replay.detail, 'DuplicateMessage')
        assert.strictEqual(replay.message, 'NoDecryptable: DuplicateMessage')

        // A device we never met cannot be read at all.
        const carol = yield* makeDevice('15551230003')
        const noSession = yield* decryptStanza({
          ...decoded,
          enc: [{ type: 'msg', content: bytes(40, 0) }],
        }).pipe(as(carol), Effect.flip)
        assert.strictEqual(noSession.detail, 'NoSession')
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('reports padding and protobuf failures of a decrypted part', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001', 1)
      const bob = yield* makeDevice('15551230002')
      yield* establish(alice, [bob])
      const decodedFor = (ciphertext: {
        type: string
        ciphertext: Uint8Array
      }) =>
        Result.getOrThrow(
          decodeMessageStanza(
            deliveredTo(
              messageStanza({
                id: 'MSG-1',
                to: bob.jid,
                participants: [participantNode(bob.jid, ciphertext)],
              }),
              bob.jid,
              { from: alice.jid },
            ),
            { id: bob.jid },
          ),
        )

      const badPad = yield* alice.repo.encryptMessage(
        bob.jid,
        Uint8Array.of(1, 2, 0),
      )
      const padding = yield* decryptStanza(decodedFor(badPad)).pipe(
        as(bob),
        Effect.flip,
      )
      assert.strictEqual(padding.reason, 'Padding')

      const badProto = yield* alice.repo.encryptMessage(
        bob.jid,
        Uint8Array.of(0x0a, 0xff, 0x01),
      )
      const decode = yield* decryptStanza(decodedFor(badProto)).pipe(
        as(bob),
        Effect.flip,
      )
      assert.strictEqual(decode.reason, 'Decode')
    }).pipe(Effect.provide(layerTestCrypto)),
  )
})

describe('encryptForPeer', () => {
  it.effect('encrypts a request for the phone as it is, unwrapped', () =>
    Effect.gen(function* () {
      const laptop = yield* makeDevice('15551230001', 1)
      const phone = yield* makeDevice('15551230001')
      yield* establish(laptop, [phone])

      const request: Message = {
        protocolMessage: {
          type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
          peerDataOperationRequestMessage: {
            peerDataOperationRequestType:
              PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND,
          },
        },
      }
      const { enc, isPreKey } = yield* encryptForPeer(phone.jid, request).pipe(
        as(laptop),
      )
      // The first message starts the session.
      assert.isTrue(isPreKey)
      assert.strictEqual(enc.tag, 'enc')
      assert.deepStrictEqual(enc.attrs, { v: '2', type: 'pkmsg' })

      const raw = yield* phone.repo.decryptMessage(
        laptop.jid,
        'pkmsg',
        enc.content instanceof Uint8Array ? enc.content : new Uint8Array(0),
      )
      // No DeviceSentMessage around it: it is the request itself.
      assert.deepStrictEqual(Result.getOrThrow(decodeMessage(raw)), request)
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('fails with Encrypt without a session', () =>
    Effect.gen(function* () {
      const laptop = yield* makeDevice('15551230001', 1)
      const error = yield* encryptForPeer(
        '15551230001@s.whatsapp.net',
        textMessage('x'),
      ).pipe(as(laptop), Effect.flip)
      assert.strictEqual(error.reason, 'Encrypt')
    }).pipe(Effect.provide(layerTestCrypto)),
  )
})

describe('decryptStanza without Signal sessions', () => {
  const decodedWith = (
    enc: DecodedMessageStanza['enc'],
  ): DecodedMessageStanza => ({
    key: { remoteJid: BOB, fromMe: false, id: 'MSG1', addressingMode: 'pn' },
    type: 'chat',
    author: BOB,
    decryptionJid: BOB,
    timestamp: 1_700_000_000,
    enc,
  })
  const run = (decoded: DecodedMessageStanza) =>
    decryptStanza(decoded).pipe(
      Effect.provideService(SignalRepository, noopRepository),
    )

  it.effect('reads a plaintext part as is, without unpadding', () =>
    Effect.gen(function* () {
      const news = textMessage('from a newsletter')
      const result = yield* run(
        decodedWith([{ type: 'plaintext', content: Message.encode(news) }]),
      )
      assert.deepStrictEqual(result.message, news)
      assert.deepStrictEqual(result.failures, [])
    }),
  )

  it.effect('fails on an empty stanza and on unknown encryption types', () =>
    Effect.gen(function* () {
      const none = yield* run(decodedWith([])).pipe(Effect.flip)
      assert.strictEqual(none.reason, 'NoDecryptable')
      assert.strictEqual(none.detail, 'Message absent from node')

      const unknown = yield* run(
        decodedWith([{ type: 'frobnicate', content: bytes(4, 0) }]),
      ).pipe(Effect.flip)
      assert.strictEqual(unknown.reason, 'UnknownEncType')
      assert.include(unknown.detail, 'frobnicate')

      const untyped = yield* run(
        decodedWith([{ type: '', content: bytes(4, 0) }]),
      ).pipe(Effect.flip)
      assert.strictEqual(untyped.reason, 'UnknownEncType')
    }),
  )

  it.effect(
    'merges parts like Object.assign and keeps the failures of the others',
    () =>
      Effect.gen(function* () {
        const result = yield* run(
          decodedWith([
            {
              type: 'plaintext',
              content: Message.encode({
                conversation: 'first',
                messageContextInfo: { messageSecret: bytes(2, 0) },
              }),
            },
            { type: 'frobnicate', content: bytes(1, 0) },
            {
              type: 'plaintext',
              content: Message.encode({
                conversation: 'second',
                reactionMessage: { text: 'x' },
              }),
            },
            { type: 'plaintext', content: Uint8Array.of(0x0a, 0xff) },
          ]),
        )
        assert.deepStrictEqual(result.message, {
          conversation: 'second',
          messageContextInfo: { messageSecret: bytes(2, 0) },
          reactionMessage: { text: 'x' },
        })
        assert.deepStrictEqual(
          result.failures.map(failure => failure.reason),
          ['UnknownEncType', 'Decode'],
        )
      }),
  )

  it.effect('unwraps a device-sent message but keeps other wrappers', () =>
    Effect.gen(function* () {
      const viewOnce: Message = {
        viewOnceMessage: { message: { conversation: 'secret' } },
      }
      const result = yield* run(
        decodedWith([
          {
            type: 'plaintext',
            content: Message.encode(deviceSentMessage(BOB, viewOnce)),
          },
        ]),
      )
      assert.deepStrictEqual(result.message, viewOnce)
      assert.deepStrictEqual(unwrapMessage(result.message), {
        conversation: 'secret',
      })
    }),
  )

  it.effect('hands a distribution to the repository for the author', () =>
    Effect.gen(function* () {
      const calls: Array<{ group: string; author: string; bytes: Uint8Array }> =
        []
      const repository = SignalRepository.of({
        ...noopRepository,
        processSenderKeyDistributionMessage: (group, author, bytes) => {
          calls.push({ group, author, bytes })
          return Effect.void
        },
      })
      const result = yield* decryptStanza(
        decodedWith([
          {
            type: 'plaintext',
            content: Message.encode({
              conversation: 'x',
              ...senderKeyDistributionMessage(GROUP, bytes(5, 3)),
            }),
          },
        ]),
      ).pipe(Effect.provideService(SignalRepository, repository))
      assert.deepStrictEqual(calls, [
        { group: GROUP, author: BOB, bytes: bytes(5, 3) },
      ])
      assert.deepStrictEqual(result.senderKeyDistribution, {
        groupId: GROUP,
        bytes: bytes(5, 3),
      })
      assert.deepStrictEqual(result.message, { conversation: 'x' })
    }),
  )

  it.effect('logs a distribution the repository rejects and carries on', () =>
    Effect.gen(function* () {
      const logs = captureLogs()
      const repository = SignalRepository.of({
        ...noopRepository,
        processSenderKeyDistributionMessage: () =>
          Effect.fail(new SignalError({ reason: 'Version' })),
      })
      const result = yield* decryptStanza(
        decodedWith([
          {
            type: 'plaintext',
            content: Message.encode({
              conversation: 'x',
              ...senderKeyDistributionMessage(GROUP, bytes(5, 3)),
            }),
          },
        ]),
      ).pipe(
        Effect.provideService(SignalRepository, repository),
        Effect.provide(logs.layer),
      )
      assert.deepStrictEqual(result.message, { conversation: 'x' })
      assert.isUndefined(result.senderKeyDistribution)
      assert.deepStrictEqual(result.failures, [])
      assert.isTrue(
        logs.entries.some(
          entry =>
            entry.level === 'Warn' &&
            entry.message.includes('sender key distribution') &&
            entry.message.includes('Version'),
        ),
      )
    }),
  )

  it.effect('does not store a distribution that is malformed', () =>
    Effect.gen(function* () {
      const logs = captureLogs()
      const result = yield* run(
        decodedWith([
          {
            type: 'plaintext',
            content: Message.encode({
              conversation: 'x',
              senderKeyDistributionMessage: { groupId: GROUP },
            }),
          },
        ]),
      ).pipe(Effect.provide(logs.layer))
      assert.deepStrictEqual(result.message, { conversation: 'x' })
      assert.isUndefined(result.senderKeyDistribution)
      assert.isTrue(
        logs.entries.some(
          entry => entry.level === 'Warn' && entry.message.includes('MSG1'),
        ),
      )
    }),
  )
})

describe('encryptForGroup, encryptForDevices and decryptStanza, groups', () => {
  it.effect('delivers the sender key in a pkmsg next to the skmsg', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001', 1)
      const bob = yield* makeDevice('15551230002')
      const carol = yield* makeDevice('15551230003', 2)
      yield* establish(alice, [bob, carol])

      const hello = textMessage('hello group')
      const { enc, distribution } = yield* encryptForGroup(
        GROUP,
        alice.jid,
        hello,
      ).pipe(as(alice))
      assert.strictEqual(enc.attrs.type, 'skmsg')
      assert.strictEqual(enc.attrs.v, '2')

      const fanOut = yield* encryptForDevices(
        [bob.jid, carol.jid, alice.jid],
        alice.jid,
        {},
        { destinationJid: GROUP, distribution },
      ).pipe(as(alice))
      assert.isTrue(fanOut.shouldIncludeDeviceIdentity)
      assert.deepStrictEqual(
        fanOut.nodes.map(to => to.attrs.jid),
        [bob.jid, carol.jid],
      )

      const stanza = messageStanza({
        id: 'GRP-1',
        to: GROUP,
        enc,
        participants: fanOut.nodes,
        deviceIdentity: bytes(3, 0),
        phash: participantHash([bob.jid, carol.jid]),
        extraAttrs: { addressing_mode: 'pn' },
      })
      assert.deepStrictEqual(
        Array.isArray(stanza.content)
          ? stanza.content.map(part => part.tag)
          : [],
        ['enc', 'participants', 'device-identity'],
      )

      for (const member of [bob, carol]) {
        const decoded = Result.getOrThrow(
          decodeMessageStanza(
            deliveredTo(stanza, member.jid, {
              from: GROUP,
              participant: alice.jid,
              notify: 'Alice',
            }),
            { id: member.jid },
          ),
        )
        assert.strictEqual(decoded.type, 'group')
        assert.strictEqual(decoded.decryptionJid, GROUP)
        assert.deepStrictEqual(encTypes(decoded), ['pkmsg', 'skmsg'])

        const received = yield* decryptStanza(decoded).pipe(as(member))
        assert.deepStrictEqual(received.message, hello)
        assert.deepStrictEqual(received.failures, [])
        // The pkmsg opened a session with the author's device, not with the group.
        assert.isTrue(yield* member.repo.hasSession(alice.jid))
        assert.isFalse(yield* member.repo.hasSession(GROUP))
        assert.strictEqual(received.senderKeyDistribution?.groupId, GROUP)
        assert.deepStrictEqual(
          received.senderKeyDistribution?.bytes,
          distribution,
        )

        const stored = toStoredMessage(decoded, received.message)
        assert.deepStrictEqual(stored.key, {
          remoteJid: GROUP,
          fromMe: false,
          id: 'GRP-1',
          participant: '15551230001@s.whatsapp.net',
        })
        assert.strictEqual(stored.pushName, 'Alice')
        assert.deepStrictEqual(
          Result.getOrThrow(
            Message.decode(stored.message ?? new Uint8Array(0)),
          ),
          hello,
        )
      }

      // Later messages are skmsgs alone.
      const later = yield* encryptForGroup(
        GROUP,
        alice.jid,
        textMessage('more'),
      ).pipe(as(alice))
      const laterDecoded = Result.getOrThrow(
        decodeMessageStanza(
          deliveredTo(
            messageStanza({ id: 'GRP-2', to: GROUP, enc: later.enc }),
            bob.jid,
            { from: GROUP, participant: alice.jid },
          ),
          { id: bob.jid },
        ),
      )
      assert.deepStrictEqual(encTypes(laterDecoded), ['skmsg'])
      const laterReceived = yield* decryptStanza(laterDecoded).pipe(as(bob))
      assert.deepStrictEqual(laterReceived.message, textMessage('more'))
      assert.isUndefined(laterReceived.senderKeyDistribution)
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect(
    'fails without the sender key, and keeps going when only the skmsg fails',
    () =>
      Effect.gen(function* () {
        const alice = yield* makeDevice('15551230001', 1)
        const bob = yield* makeDevice('15551230002')
        const dave = yield* makeDevice('15551230004')
        yield* establish(alice, [bob])

        const { enc, distribution } = yield* encryptForGroup(
          GROUP,
          alice.jid,
          textMessage('hello group'),
        ).pipe(as(alice))
        const skmsgOnly = Result.getOrThrow(
          decodeMessageStanza(
            deliveredTo(
              messageStanza({ id: 'GRP-1', to: GROUP, enc }),
              dave.jid,
              { from: GROUP, participant: alice.jid },
            ),
            { id: dave.jid },
          ),
        )
        const missing = yield* decryptStanza(skmsgOnly).pipe(
          as(dave),
          Effect.flip,
        )
        assert.strictEqual(missing.reason, 'NoDecryptable')
        assert.strictEqual(missing.detail, 'NoSession')

        // The pkmsg carries the key, the skmsg after it is garbage: the stanza
        // still yields the distribution, and reports the failure.
        const fanOut = yield* encryptForDevices(
          [bob.jid],
          alice.jid,
          {},
          {
            destinationJid: GROUP,
            distribution,
          },
        ).pipe(as(alice))
        const partial = Result.getOrThrow(
          decodeMessageStanza(
            deliveredTo(
              messageStanza({
                id: 'GRP-2',
                to: GROUP,
                enc: encNode({
                  type: 'skmsg',
                  ciphertext: Uint8Array.of(0x33, 1, 2, 3),
                }),
                participants: fanOut.nodes,
              }),
              bob.jid,
              { from: GROUP, participant: alice.jid },
            ),
            { id: bob.jid },
          ),
        )
        const received = yield* decryptStanza(partial).pipe(as(bob))
        assert.deepStrictEqual(received.message, {})
        assert.strictEqual(received.senderKeyDistribution?.groupId, GROUP)
        assert.strictEqual(received.failures.length, 1)
        assert.strictEqual(received.failures[0]?.reason, 'NoDecryptable')
        assert.isTrue(
          Option.isNone(contentType(received.message)) &&
            received.failures.length > 0,
        )

        // The key was kept: the real skmsg now decrypts.
        const real = Result.getOrThrow(
          decodeMessageStanza(
            deliveredTo(
              messageStanza({ id: 'GRP-3', to: GROUP, enc }),
              bob.jid,
              { from: GROUP, participant: alice.jid },
            ),
            { id: bob.jid },
          ),
        )
        assert.deepStrictEqual(
          (yield* decryptStanza(real).pipe(as(bob))).message,
          textMessage('hello group'),
        )
      }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('reports a sender key that cannot be made as Encrypt', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001', 1)
      const error = yield* encryptForGroup(
        GROUP,
        'not a jid',
        textMessage('x'),
      ).pipe(as(alice), Effect.flip)
      assert.instanceOf(error, MessageError)
      assert.strictEqual(error.reason, 'Encrypt')
      assert.strictEqual(error.detail, 'InvalidMessage')
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('does not send sender keys to hosted devices', () =>
    Effect.gen(function* () {
      const alice = yield* makeDevice('15551230001', 1)
      const bob = yield* makeDevice('15551230002')
      yield* establish(alice, [bob])
      const { distribution } = yield* encryptForGroup(
        GROUP,
        alice.jid,
        textMessage('x'),
      ).pipe(as(alice))
      const fanOut = yield* encryptForDevices(
        ['15551230003:99@hosted', '44332211:99@hosted.lid', bob.jid],
        alice.jid,
        {},
        { destinationJid: GROUP, distribution },
      ).pipe(as(alice))
      assert.deepStrictEqual(
        fanOut.nodes.map(to => to.attrs.jid),
        [bob.jid],
      )
    }).pipe(Effect.provide(layerTestCrypto)),
  )
})

// ---------------------------------------------------------------------------
// Stored messages and statuses

describe('toStoredMessage', () => {
  const decoded: DecodedMessageStanza = {
    key: {
      remoteJid: GROUP,
      fromMe: true,
      id: 'S1',
      participant: ME.id,
      remoteJidAlt: 'alt@s.whatsapp.net',
      participantAlt: 'alt2@lid',
      addressingMode: 'lid',
    },
    type: 'group',
    author: ME.id,
    decryptionJid: GROUP,
    timestamp: 1_700_000_123,
    pushName: 'Me',
    category: 'x',
    enc: [],
  }

  it.effect('keeps only the stored key fields and acks our own messages', () =>
    Effect.sync(() => {
      const message = textMessage('mine')
      const stored = toStoredMessage(decoded, message)
      assert.deepStrictEqual(stored, {
        key: {
          remoteJid: GROUP,
          fromMe: true,
          id: 'S1',
          participant: '15551230001@s.whatsapp.net',
        },
        timestamp: 1_700_000_123,
        status: WebMessageInfoStatus.SERVER_ACK,
        pushName: 'Me',
        message: Message.encode(message),
      })
      assert.isTrue(Schema.is(StoredMessage)(stored))
    }),
  )

  it.effect('marks incoming messages pending and records a stub', () =>
    Effect.sync(() => {
      const incoming: DecodedMessageStanza = {
        key: { remoteJid: BOB, fromMe: false, id: 'S2', addressingMode: 'pn' },
        type: 'chat',
        author: BOB,
        decryptionJid: BOB,
        timestamp: 5,
        enc: [],
      }
      assert.deepStrictEqual(
        toStoredMessage(incoming, undefined, {
          type: WebMessageInfoStubType.CIPHERTEXT,
          parameters: ['NoDecryptable: NoSession'],
        }),
        {
          key: { remoteJid: BOB, fromMe: false, id: 'S2' },
          timestamp: 5,
          status: WebMessageInfoStatus.PENDING,
          stubType: WebMessageInfoStubType.CIPHERTEXT,
          stubParameters: ['NoDecryptable: NoSession'],
        },
      )
      // An empty message (a pure key delivery) is still a message.
      assert.deepStrictEqual(
        toStoredMessage(incoming, {}).message,
        new Uint8Array(0),
      )
    }),
  )
})

describe('statusFromReceiptType', () => {
  it.effect('maps receipt types to message statuses', () =>
    Effect.sync(() => {
      const status = (type: string | undefined) =>
        Option.getOrUndefined(statusFromReceiptType(type))
      assert.strictEqual(status(undefined), WebMessageInfoStatus.DELIVERY_ACK)
      assert.strictEqual(status('delivery'), WebMessageInfoStatus.DELIVERY_ACK)
      assert.strictEqual(status('sender'), WebMessageInfoStatus.SERVER_ACK)
      assert.strictEqual(status('played'), WebMessageInfoStatus.PLAYED)
      assert.strictEqual(status('read'), WebMessageInfoStatus.READ)
      assert.strictEqual(status('read-self'), WebMessageInfoStatus.READ)
      for (const other of ['retry', 'inactive', 'peer_msg', 'hist_sync', 'x']) {
        assert.isTrue(Option.isNone(statusFromReceiptType(other)))
      }
    }),
  )
})

describe('WebMessageInfo conversion', () => {
  const stored: StoredMessage = {
    key: { remoteJid: GROUP, fromMe: false, id: 'W1', participant: BOB },
    timestamp: 1_700_000_456,
    status: WebMessageInfoStatus.READ,
    pushName: 'Bob',
    message: Message.encode(textMessage('stored')),
    stubType: WebMessageInfoStubType.CIPHERTEXT,
    stubParameters: ['a', 'b'],
  }

  it.effect('converts a stored message to WebMessageInfo and back', () =>
    Effect.sync(() => {
      const info = webMessageInfoFromStored(stored)
      assert.deepStrictEqual(info, {
        key: { remoteJid: GROUP, fromMe: false, id: 'W1', participant: BOB },
        message: textMessage('stored'),
        messageTimestamp: 1_700_000_456n,
        status: WebMessageInfoStatus.READ,
        participant: BOB,
        pushName: 'Bob',
        messageStubType: WebMessageInfoStubType.CIPHERTEXT,
        messageStubParameters: ['a', 'b'],
      })
      // And through the protobuf wire.
      const wire = Result.getOrThrow(
        WebMessageInfo.decode(WebMessageInfo.encode(info)),
      )
      assert.deepStrictEqual(
        Option.getOrUndefined(storedFromWebMessageInfo(wire)),
        {
          ...stored,
          message: Message.encode(textMessage('stored')),
        },
      )
    }),
  )

  it.effect('copes with minimal records and odd values', () =>
    Effect.sync(() => {
      const minimal: StoredMessage = {
        key: { remoteJid: BOB, fromMe: true, id: 'W2' },
        timestamp: 3,
        status: WebMessageInfoStatus.ERROR,
      }
      assert.deepStrictEqual(webMessageInfoFromStored(minimal), {
        key: { remoteJid: BOB, fromMe: true, id: 'W2' },
        messageTimestamp: 3n,
        status: WebMessageInfoStatus.ERROR,
      })
      assert.deepStrictEqual(
        Option.getOrUndefined(
          storedFromWebMessageInfo(webMessageInfoFromStored(minimal)),
        ),
        minimal,
      )

      // Values outside the enums and undecodable bytes are dropped.
      assert.deepStrictEqual(
        webMessageInfoFromStored({
          ...minimal,
          status: 99,
          stubType: 9999,
          message: Uint8Array.of(0x0a, 0xff),
        }),
        {
          key: { remoteJid: BOB, fromMe: true, id: 'W2' },
          messageTimestamp: 3n,
        },
      )
    }),
  )

  it.effect('reads incomplete WebMessageInfo records', () =>
    Effect.sync(() => {
      assert.isTrue(Option.isNone(storedFromWebMessageInfo({})))
      assert.isTrue(
        Option.isNone(storedFromWebMessageInfo({ key: { remoteJid: BOB } })),
      )
      assert.deepStrictEqual(
        Option.getOrUndefined(
          storedFromWebMessageInfo({
            key: { remoteJid: GROUP, id: 'W3' },
            participant: BOB,
          }),
        ),
        {
          key: { remoteJid: GROUP, fromMe: false, id: 'W3', participant: BOB },
          timestamp: 0,
          status: WebMessageInfoStatus.PENDING,
        },
      )
    }),
  )
})
