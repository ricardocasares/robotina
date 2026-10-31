import { Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import type * as Protobuf from '../Protobuf'
import * as fixtures from '../fixtures/appState'
import {
  Message,
  ProtocolMessageType,
  SyncActionData,
  SyncdMutations,
  SyncdOperation,
  SyncdPatch,
  SyncdSnapshot,
} from './index'

/** `n` bytes counting up from `start`, as the generator made them. */
const run = (length: number, start: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (start + i) & 0xff)

const fromHex = (text: string): Uint8Array => hexToBytes(text)

const utf8 = new TextEncoder()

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

const keyId = { id: fromHex(fixtures.macs.keyId) }

const BOB = '5511999998888@s.whatsapp.net'

describe('SyncActionData', () => {
  it('encodes an archive action with its message range', () => {
    matchesProtobufjs(
      SyncActionData,
      {
        index: utf8.encode(JSON.stringify(['archive', BOB])),
        value: {
          timestamp: 1_700_000_000_123n,
          archiveChatAction: {
            archived: true,
            messageRange: {
              lastMessageTimestamp: 1_700_000_000n,
              messages: [
                {
                  key: { remoteJid: BOB, fromMe: false, id: 'ABC' },
                  timestamp: 1_700_000_000n,
                },
              ],
            },
          },
        },
        padding: new Uint8Array(0),
        version: 3,
      },
      fixtures.syncActionDataArchive,
    )
  })

  it('encodes a mute action', () => {
    matchesProtobufjs(
      SyncActionData,
      {
        index: utf8.encode(JSON.stringify(['mute', BOB])),
        value: {
          timestamp: 1_700_000_001_000n,
          muteAction: { muted: true, muteEndTimestamp: 1_700_086_400_000n },
        },
        padding: new Uint8Array(0),
        version: 3,
      },
      fixtures.syncActionDataMute,
    )
  })

  it('encodes a contact action', () => {
    matchesProtobufjs(
      SyncActionData,
      {
        index: utf8.encode(JSON.stringify(['contact', BOB])),
        value: {
          timestamp: 1_700_000_002_000n,
          contactAction: {
            fullName: 'Bob Example',
            firstName: 'Bob',
            lidJid: '98765432109876@lid',
          },
        },
        version: 3,
      },
      fixtures.syncActionDataContact,
    )
  })
})

describe('Syncd', () => {
  it('encodes a patch with inline mutations', () => {
    matchesProtobufjs(
      SyncdPatch,
      {
        version: { version: 8n },
        mutations: [
          {
            operation: SyncdOperation.SET,
            record: {
              index: { blob: run(32, 0x60) },
              value: { blob: run(64, 0x70) },
              keyId,
            },
          },
          {
            operation: SyncdOperation.REMOVE,
            record: {
              index: { blob: run(32, 0x80) },
              value: { blob: run(48, 0x90) },
              keyId,
            },
          },
        ],
        snapshotMac: run(32, 0x50),
        patchMac: run(32, 0x51),
        keyId,
        deviceIndex: 2,
      },
      fixtures.syncdPatch,
    )
  })

  it('encodes a patch whose mutations are external', () => {
    matchesProtobufjs(
      SyncdPatch,
      {
        version: { version: 9n },
        externalMutations: {
          mediaKey: run(32, 0x11),
          directPath: '/v/t62.1-24/app-state?ccb=11-4&oh=x',
          fileSizeBytes: 1234n,
          fileSha256: run(32, 0x12),
          fileEncSha256: run(32, 0x13),
        },
        snapshotMac: run(32, 0x52),
        patchMac: run(32, 0x53),
        keyId,
      },
      fixtures.syncdPatchExternal,
    )
  })

  it('encodes a snapshot', () => {
    matchesProtobufjs(
      SyncdSnapshot,
      {
        version: { version: 5n },
        records: [
          {
            index: { blob: run(32, 0x60) },
            value: { blob: run(64, 0x70) },
            keyId,
          },
        ],
        mac: run(32, 0x54),
        keyId,
      },
      fixtures.syncdSnapshot,
    )
  })

  it('encodes external mutations', () => {
    matchesProtobufjs(
      SyncdMutations,
      {
        mutations: [
          {
            operation: SyncdOperation.REMOVE,
            record: {
              index: { blob: run(32, 0x80) },
              value: { blob: run(48, 0x90) },
              keyId,
            },
          },
        ],
      },
      fixtures.syncdMutations,
    )
  })
})

describe('app-state key messages', () => {
  it('encodes a key share', () => {
    matchesProtobufjs(
      Message,
      {
        protocolMessage: {
          type: ProtocolMessageType.APP_STATE_SYNC_KEY_SHARE,
          appStateSyncKeyShare: {
            keys: [
              {
                keyId: { keyId: fromHex(fixtures.macs.keyId) },
                keyData: {
                  keyData: fromHex(fixtures.keyData),
                  fingerprint: {
                    rawId: 7,
                    currentIndex: 1,
                    deviceIndexes: [0, 1, 3],
                  },
                  timestamp: 1_700_000_000_000n,
                },
              },
            ],
          },
        },
      },
      fixtures.keyShareMessage,
    )
  })

  it('encodes a key request', () => {
    matchesProtobufjs(
      Message,
      {
        protocolMessage: {
          type: ProtocolMessageType.APP_STATE_SYNC_KEY_REQUEST,
          appStateSyncKeyRequest: {
            keyIds: [
              { keyId: fromHex(fixtures.macs.keyId) },
              { keyId: Uint8Array.from([4, 5, 6]) },
            ],
          },
        },
      },
      fixtures.keyRequestMessage,
    )
  })

  it('encodes a fatal exception notification', () => {
    matchesProtobufjs(
      Message,
      {
        protocolMessage: {
          type: ProtocolMessageType.APP_STATE_FATAL_EXCEPTION_NOTIFICATION,
          appStateFatalExceptionNotification: {
            collectionNames: ['regular_high', 'regular'],
            timestamp: 1_700_000_000_000n,
          },
        },
      },
      fixtures.fatalExceptionMessage,
    )
  })
})
