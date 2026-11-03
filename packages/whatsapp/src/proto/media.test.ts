import { Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import type * as Protobuf from '../Protobuf'
import * as fixtures from '../fixtures/media'
import {
  AudioMessage,
  type ContextInfo,
  DocumentMessage,
  HistorySyncNotification,
  HistorySyncType,
  ImageMessage,
  MediaRetryNotification,
  MediaRetryResultType,
  Message,
  MessageAssociationType,
  PeerDataOperationRequestType,
  ProtocolMessageType,
  ServerErrorReceipt,
  StickerMessage,
  VideoAttribution,
  VideoMessage,
  WebMessageInfo,
  WebMessageInfoStatus,
} from './Message'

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

const quotedContext: ContextInfo = {
  stanzaId: '3EB0C767D0A1F2E8B1C4',
  participant: '5511999990001@s.whatsapp.net',
  quotedMessage: { conversation: 'original text' },
  remoteJid: '120363025246125486@g.us',
  mentionedJid: ['5511999990002@s.whatsapp.net', '123456789@lid'],
  forwardingScore: 3,
  isForwarded: true,
  expiration: 86400,
}

// The five media messages with every field this library defines populated.

const imageMessage: ImageMessage = {
  url: 'https://mmg.whatsapp.net/o1/v/t62.7118-24/f1/m235/up-oil-image-1?ccb=9-4',
  mimetype: 'image/jpeg',
  caption: 'Sunset at the beach 🌅',
  fileSha256: seq(32, 40),
  fileLength: 184320n,
  height: 1080,
  width: 1920,
  mediaKey: seq(32, 41),
  fileEncSha256: seq(32, 42),
  directPath: '/o1/v/t62.7118-24/f1/m235/up-oil-image-1?ccb=9-4',
  mediaKeyTimestamp: 1700000000n,
  jpegThumbnail: seq(48, 43),
  contextInfo: quotedContext,
  viewOnce: true,
  thumbnailDirectPath: '/v/t62.36145-24/thumb-image-1',
  thumbnailSha256: seq(32, 44),
  thumbnailEncSha256: seq(32, 45),
  staticUrl: 'https://static.whatsapp.net/image/1.jpg',
}

const videoMessage: VideoMessage = {
  url: 'https://mmg.whatsapp.net/v/t62.7161-24/video-1?ccb=11-4',
  mimetype: 'video/mp4',
  fileSha256: seq(32, 50),
  fileLength: 4294967297n,
  seconds: 93,
  mediaKey: seq(32, 51),
  caption: 'Dancing cat 🐈',
  gifPlayback: true,
  height: 720,
  width: 1280,
  fileEncSha256: seq(32, 52),
  directPath: '/v/t62.7161-24/video-1?ccb=11-4',
  mediaKeyTimestamp: 1700000100n,
  jpegThumbnail: seq(40, 53),
  contextInfo: quotedContext,
  streamingSidecar: seq(24, 54),
  gifAttribution: VideoAttribution.TENOR,
  viewOnce: false,
  thumbnailDirectPath: '/v/t62.36147-24/thumb-video-1',
  thumbnailSha256: seq(32, 55),
  thumbnailEncSha256: seq(32, 56),
  staticUrl: 'https://static.whatsapp.net/video/1.mp4',
}

/** Zero values that are present are written, unlike proto3 implicit fields. */
const videoMessageZeroValues: VideoMessage = {
  seconds: 0,
  gifPlayback: false,
  gifAttribution: VideoAttribution.NONE,
}

const audioMessage: AudioMessage = {
  url: 'https://mmg.whatsapp.net/v/t62.7117-24/audio-1?ccb=11-4',
  mimetype: 'audio/ogg; codecs=opus',
  fileSha256: seq(32, 60),
  fileLength: 24576n,
  seconds: 7,
  ptt: true,
  mediaKey: seq(32, 61),
  fileEncSha256: seq(32, 62),
  directPath: '/v/t62.7117-24/audio-1?ccb=11-4',
  mediaKeyTimestamp: 1700000200n,
  contextInfo: quotedContext,
  streamingSidecar: seq(16, 63),
  waveform: Uint8Array.from({ length: 64 }, (_, i) => (i * 7) % 101),
  backgroundArgb: 4278190335,
  viewOnce: false,
}

const documentMessage: DocumentMessage = {
  url: 'https://mmg.whatsapp.net/v/t62.7119-24/document-1?ccb=11-4',
  mimetype: 'application/pdf',
  title: 'Quarterly report',
  fileSha256: seq(32, 70),
  fileLength: 1048576n,
  pageCount: 42,
  mediaKey: seq(32, 71),
  fileName: 'quarterly-report.pdf',
  fileEncSha256: seq(32, 72),
  directPath: '/v/t62.7119-24/document-1?ccb=11-4',
  mediaKeyTimestamp: 1700000300n,
  contactVcard: false,
  thumbnailDirectPath: '/v/t62.36144-24/thumb-document-1',
  thumbnailSha256: seq(32, 73),
  thumbnailEncSha256: seq(32, 74),
  jpegThumbnail: seq(36, 75),
  contextInfo: quotedContext,
  thumbnailHeight: 480,
  thumbnailWidth: 339,
  caption: 'Please review before Friday',
}

const stickerMessage: StickerMessage = {
  url: 'https://mmg.whatsapp.net/v/t62.15575-24/sticker-1?ccb=11-4',
  fileSha256: seq(32, 80),
  fileEncSha256: seq(32, 81),
  mediaKey: seq(32, 82),
  mimetype: 'image/webp',
  height: 512,
  width: 512,
  directPath: '/v/t62.15575-24/sticker-1?ccb=11-4',
  fileLength: 30720n,
  mediaKeyTimestamp: 1700000400n,
  firstFrameLength: 0,
  firstFrameSidecar: seq(12, 83),
  isAnimated: true,
  pngThumbnail: seq(44, 84),
  contextInfo: quotedContext,
  stickerSentTs: 1700000401000n,
  isAvatar: false,
  isAiSticker: true,
  isLottie: false,
}

/** The fields every media message uses to locate and verify its blob. */
const blob = (seed: number) => ({
  url: `https://mmg.whatsapp.net/v/t62.7118-24/${seed}?ccb=11-4`,
  fileSha256: seq(32, seed),
  fileLength: 100000n + BigInt(seed),
  mediaKey: seq(32, seed + 1),
  fileEncSha256: seq(32, seed + 2),
  directPath: `/v/t62.7118-24/${seed}?ccb=11-4`,
  mediaKeyTimestamp: 1700000000n,
})

// The same messages as they arrive: inside a `Message`, as a typical sender
// builds them, next to a `messageContextInfo`.

const messageContextInfo = {
  deviceListMetadataVersion: 2,
  messageSecret: seq(32, 90),
}

const imageInMessage: Message = {
  imageMessage: {
    ...blob(100),
    mimetype: 'image/jpeg',
    caption: 'look!',
    height: 600,
    width: 800,
    jpegThumbnail: seq(24, 101),
  },
  messageContextInfo,
}

const videoInMessage: Message = {
  videoMessage: {
    ...blob(110),
    mimetype: 'video/mp4',
    seconds: 12,
    height: 720,
    width: 1280,
    jpegThumbnail: seq(24, 111),
  },
  messageContextInfo,
}

const audioInMessage: Message = {
  audioMessage: {
    ...blob(120),
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 4,
    ptt: true,
  },
  messageContextInfo,
}

const documentInMessage: Message = {
  documentMessage: {
    ...blob(130),
    mimetype: 'application/pdf',
    title: 'report',
    fileName: 'report.pdf',
    pageCount: 12,
  },
  messageContextInfo,
}

const stickerInMessage: Message = {
  stickerMessage: {
    ...blob(140),
    mimetype: 'image/webp',
    height: 512,
    width: 512,
    isAnimated: true,
  },
  messageContextInfo,
}

const ptvInMessage: Message = {
  ptvMessage: {
    ...blob(150),
    mimetype: 'video/mp4',
    seconds: 9,
    height: 480,
    width: 480,
    gifPlayback: false,
    jpegThumbnail: seq(24, 151),
  },
  messageContextInfo,
}

const documentWithCaption: Message = {
  documentWithCaptionMessage: {
    message: {
      documentMessage: {
        ...blob(160),
        mimetype: 'application/pdf',
        title: 'invoice',
        fileName: 'invoice-2024-03.pdf',
        pageCount: 3,
        caption: 'The March invoice',
        jpegThumbnail: seq(24, 161),
      },
    },
  },
}

// History sync notifications.

const historyInline: Message = {
  protocolMessage: {
    type: ProtocolMessageType.HISTORY_SYNC_NOTIFICATION,
    historySyncNotification: {
      syncType: HistorySyncType.INITIAL_BOOTSTRAP,
      chunkOrder: 1,
      progress: 12,
      oldestMsgInChunkTimestampSec: 1699000000n,
      originalMessageId: '3EB0A1B2C3D4E5F6A7B8',
      initialHistBootstrapInlinePayload: seq(160, 170),
    },
  },
}

const historyDownload: Message = {
  protocolMessage: {
    type: ProtocolMessageType.HISTORY_SYNC_NOTIFICATION,
    historySyncNotification: {
      fileSha256: seq(32, 180),
      fileLength: 1048576n,
      mediaKey: seq(32, 181),
      fileEncSha256: seq(32, 182),
      directPath: '/v/t62.7118-24/history-1?ccb=11-4',
      syncType: HistorySyncType.ON_DEMAND,
      chunkOrder: 2,
      originalMessageId: '3EB0A1B2C3D4E5F6A7B9',
      progress: 100,
      oldestMsgInChunkTimestampSec: 1690000000n,
      peerDataRequestSessionId: '3EB0CAFEBABE0001',
    },
  },
}

// Peer data operations: a request to the primary phone and its response.

const onDemandRequest: Message = {
  protocolMessage: {
    type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
    peerDataOperationRequestMessage: {
      peerDataOperationRequestType:
        PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND,
      historySyncOnDemandRequest: {
        chatJid: '5511999990001@s.whatsapp.net',
        oldestMsgId: '3EB0CAFEBABE0002',
        oldestMsgFromMe: false,
        onDemandMsgCount: 50,
        oldestMsgTimestampMs: 1700000000123n,
        accountLid: '123456789@lid',
      },
    },
  },
}

const placeholderResendRequest: Message = {
  protocolMessage: {
    type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
    peerDataOperationRequestMessage: {
      peerDataOperationRequestType:
        PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
      placeholderMessageResendRequest: [
        {
          messageKey: {
            remoteJid: '120363025246125486@g.us',
            fromMe: false,
            id: '3EB0AAAA0001',
            participant: '5511999990001@s.whatsapp.net',
          },
        },
        {
          messageKey: {
            remoteJid: '5511999990002@s.whatsapp.net',
            fromMe: false,
            id: '3EB0AAAA0002',
          },
        },
      ],
    },
  },
}

const resentWebMessageInfo: WebMessageInfo = {
  key: {
    remoteJid: '5511999990002@s.whatsapp.net',
    fromMe: false,
    id: '3EB0AAAA0002',
  },
  message: { imageMessage: { ...blob(200), mimetype: 'image/jpeg' } },
  messageTimestamp: 1700000500n,
  pushName: 'Bob',
}

const placeholderResendResponse: Message = {
  protocolMessage: {
    type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
    peerDataOperationRequestResponseMessage: {
      peerDataOperationRequestType:
        PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
      stanzaId: '3EB0CAFEBABE0003',
      peerDataOperationResult: [
        {
          placeholderMessageResendResponse: {
            webMessageInfoBytes: WebMessageInfo.encode(resentWebMessageInfo),
          },
        },
        {
          mediaUploadResult: MediaRetryResultType.SUCCESS,
          stickerMessage: {
            ...blob(210),
            mimetype: 'image/webp',
            isAnimated: false,
          },
        },
        { mediaUploadResult: MediaRetryResultType.GENERAL_ERROR },
      ],
    },
  },
}

// Media retry.

const mediaRetrySuccess: MediaRetryNotification = {
  stanzaId: '3EB0CAFEBABE0004',
  directPath: '/v/t62.7118-24/reuploaded-1?ccb=11-4',
  result: MediaRetryResultType.SUCCESS,
  messageSecret: seq(32, 220),
}

const mediaRetryGeneralError: MediaRetryNotification = {
  stanzaId: '3EB0CAFEBABE0005',
  result: MediaRetryResultType.GENERAL_ERROR,
}

const serverErrorReceipt: ServerErrorReceipt = {
  stanzaId: '3EB0CAFEBABE0004',
}

// A sent message with its per-recipient receipts.

const webMessageInfoWithReceipts: WebMessageInfo = {
  key: {
    remoteJid: '120363025246125486@g.us',
    fromMe: true,
    id: '3EB0EEEE0001',
  },
  message: { conversation: 'delivered to the group' },
  messageTimestamp: 1700000000n,
  status: WebMessageInfoStatus.DELIVERY_ACK,
  messageC2STimestamp: 1700000001n,
  verifiedBizName: 'Acme Corp',
  userReceipt: [
    {
      userJid: '5511999990001@s.whatsapp.net',
      receiptTimestamp: 1700000002n,
      readTimestamp: 1700000010n,
      playedTimestamp: 1700000020n,
    },
    {
      userJid: '5511999990002@s.whatsapp.net',
      receiptTimestamp: 1700000003n,
      pendingDeviceJid: [
        '5511999990002:3@s.whatsapp.net',
        '5511999990002:4@s.whatsapp.net',
      ],
      deliveredDeviceJid: [
        '5511999990002@s.whatsapp.net',
        '5511999990002:1@s.whatsapp.net',
      ],
    },
  ],
}

describe('media messages', () => {
  it('encodes an image message like protobufjs', () => {
    matchesProtobufjs(ImageMessage, imageMessage, fixtures.imageMessage)
  })

  it('encodes a video message like protobufjs', () => {
    matchesProtobufjs(VideoMessage, videoMessage, fixtures.videoMessage)
  })

  it('encodes an audio message like protobufjs', () => {
    matchesProtobufjs(AudioMessage, audioMessage, fixtures.audioMessage)
  })

  it('encodes a document message like protobufjs', () => {
    matchesProtobufjs(
      DocumentMessage,
      documentMessage,
      fixtures.documentMessage,
    )
  })

  it('encodes a sticker message like protobufjs', () => {
    matchesProtobufjs(StickerMessage, stickerMessage, fixtures.stickerMessage)
  })

  it('keeps a file length above 2^32 exact', () => {
    const decoded = Result.getOrThrow(
      VideoMessage.decode(fromHex(fixtures.videoMessage)),
    )
    assert.strictEqual(decoded.fileLength, 4294967297n)
  })

  it('reads an unsigned fixed32 above 2^31 as a positive number', () => {
    const decoded = Result.getOrThrow(
      AudioMessage.decode(fromHex(fixtures.audioMessage)),
    )
    assert.strictEqual(decoded.backgroundArgb, 0xff0000ff)
  })

  it('reaches the quoted message through the context info', () => {
    const decoded = Result.getOrThrow(
      ImageMessage.decode(fromHex(fixtures.imageMessage)),
    )
    assert.strictEqual(
      decoded.contextInfo?.quotedMessage?.conversation,
      'original text',
    )
  })

  it('writes present zero values (a GIF attribution of NONE, a false flag)', () => {
    matchesProtobufjs(
      VideoMessage,
      videoMessageZeroValues,
      fixtures.videoMessageZeroValues,
    )
  })

  it('types 64-bit fields as bigint and enums as their literal unions', () => {
    // @ts-expect-error fileLength is a uint64, so a bigint
    const _fileLength: ImageMessage = { fileLength: 5 }
    // @ts-expect-error mediaKeyTimestamp is an int64, so a bigint
    const _timestamp: AudioMessage = { mediaKeyTimestamp: 1700000000 }
    // @ts-expect-error 9 is not a VideoAttribution
    const _attribution: VideoMessage = { gifAttribution: 9 }
    assert.strictEqual(VideoAttribution.KLIPY, 3)
  })
})

describe('Message with media', () => {
  it('encodes an image message like protobufjs', () => {
    matchesProtobufjs(Message, imageInMessage, fixtures.imageInMessage)
  })

  it('encodes a video message like protobufjs', () => {
    matchesProtobufjs(Message, videoInMessage, fixtures.videoInMessage)
  })

  it('encodes an audio message like protobufjs', () => {
    matchesProtobufjs(Message, audioInMessage, fixtures.audioInMessage)
  })

  it('encodes a document message like protobufjs', () => {
    matchesProtobufjs(Message, documentInMessage, fixtures.documentInMessage)
  })

  it('encodes a sticker message like protobufjs', () => {
    matchesProtobufjs(Message, stickerInMessage, fixtures.stickerInMessage)
  })

  it('encodes a push-to-video note (ptvMessage) like protobufjs', () => {
    matchesProtobufjs(Message, ptvInMessage, fixtures.ptvInMessage)
  })

  it('keeps a ptvMessage apart from a videoMessage', () => {
    const decoded = Result.getOrThrow(
      Message.decode(fromHex(fixtures.ptvInMessage)),
    )
    assert.strictEqual(decoded.videoMessage, undefined)
    assert.strictEqual(decoded.ptvMessage?.seconds, 9)
  })

  it('encodes a document with a caption inside its wrapper like protobufjs', () => {
    matchesProtobufjs(
      Message,
      documentWithCaption,
      fixtures.documentWithCaption,
    )
  })

  it('reaches the document through documentWithCaptionMessage', () => {
    const decoded = Result.getOrThrow(
      Message.decode(fromHex(fixtures.documentWithCaption)),
    )
    assert.strictEqual(
      decoded.documentWithCaptionMessage?.message?.documentMessage?.caption,
      'The March invoice',
    )
  })
})

describe('history sync notification', () => {
  it('encodes an inline-payload notification like protobufjs', () => {
    matchesProtobufjs(Message, historyInline, fixtures.historyInline)
  })

  it('encodes a downloadable notification like protobufjs', () => {
    matchesProtobufjs(Message, historyDownload, fixtures.historyDownload)
  })

  it('carries the inline payload bytes intact', () => {
    const decoded = Result.getOrThrow(
      Message.decode(fromHex(fixtures.historyInline)),
    )
    assert.deepStrictEqual(
      decoded.protocolMessage?.historySyncNotification
        ?.initialHistBootstrapInlinePayload,
      seq(160, 170),
    )
  })

  it('reads the sync type as the shared HistorySyncType', () => {
    const decoded = Result.getOrThrow(
      Message.decode(fromHex(fixtures.historyDownload)),
    )
    assert.strictEqual(
      decoded.protocolMessage?.historySyncNotification?.syncType,
      HistorySyncType.ON_DEMAND,
    )
  })

  it('encodes the notification on its own the same way', () => {
    const notification =
      historyDownload.protocolMessage?.historySyncNotification
    assert.isDefined(notification)
    const bytes = HistorySyncNotification.encode(notification ?? {})
    assert.deepStrictEqual(
      Result.getOrThrow(HistorySyncNotification.decode(bytes)),
      notification,
    )
  })
})

describe('peer data operations', () => {
  it('encodes an on-demand history request like protobufjs', () => {
    matchesProtobufjs(Message, onDemandRequest, fixtures.onDemandRequest)
  })

  it('encodes a placeholder resend request with repeated keys like protobufjs', () => {
    matchesProtobufjs(
      Message,
      placeholderResendRequest,
      fixtures.placeholderResendRequest,
    )
  })

  it('keeps the repeated resend keys in order', () => {
    const decoded = Result.getOrThrow(
      Message.decode(fromHex(fixtures.placeholderResendRequest)),
    )
    assert.deepStrictEqual(
      decoded.protocolMessage?.peerDataOperationRequestMessage?.placeholderMessageResendRequest?.map(
        request => request.messageKey?.id,
      ),
      ['3EB0AAAA0001', '3EB0AAAA0002'],
    )
  })

  it('encodes a resent web message info like protobufjs', () => {
    matchesProtobufjs(
      WebMessageInfo,
      resentWebMessageInfo,
      fixtures.resentWebMessageInfo,
    )
  })

  it('encodes a placeholder resend response like protobufjs', () => {
    matchesProtobufjs(
      Message,
      placeholderResendResponse,
      fixtures.placeholderResendResponse,
    )
  })

  it('carries a web message info the response can decode', () => {
    const decoded = Result.getOrThrow(
      Message.decode(fromHex(fixtures.placeholderResendResponse)),
    )
    const bytes =
      decoded.protocolMessage?.peerDataOperationRequestResponseMessage
        ?.peerDataOperationResult?.[0]?.placeholderMessageResendResponse
        ?.webMessageInfoBytes
    assert.isDefined(bytes)
    assert.deepStrictEqual(
      Result.getOrThrow(WebMessageInfo.decode(bytes ?? new Uint8Array())),
      resentWebMessageInfo,
    )
  })

  it('writes a media upload result of GENERAL_ERROR (0) when it is present', () => {
    const decoded = Result.getOrThrow(
      Message.decode(fromHex(fixtures.placeholderResendResponse)),
    )
    assert.strictEqual(
      decoded.protocolMessage?.peerDataOperationRequestResponseMessage
        ?.peerDataOperationResult?.[2]?.mediaUploadResult,
      MediaRetryResultType.GENERAL_ERROR,
    )
  })
})

describe('media retry', () => {
  it('encodes a successful notification like protobufjs', () => {
    matchesProtobufjs(
      MediaRetryNotification,
      mediaRetrySuccess,
      fixtures.mediaRetrySuccess,
    )
  })

  it('encodes a GENERAL_ERROR notification like protobufjs', () => {
    matchesProtobufjs(
      MediaRetryNotification,
      mediaRetryGeneralError,
      fixtures.mediaRetryGeneralError,
    )
  })

  it('encodes a server error receipt like protobufjs', () => {
    matchesProtobufjs(
      ServerErrorReceipt,
      serverErrorReceipt,
      fixtures.serverErrorReceipt,
    )
  })

  it('names the result values like WhatsApp', () => {
    assert.deepStrictEqual(MediaRetryResultType, {
      GENERAL_ERROR: 0,
      SUCCESS: 1,
      NOT_FOUND: 2,
      DECRYPTION_ERROR: 3,
    })
  })
})

describe('WebMessageInfo receipts', () => {
  it('encodes user receipts, the client timestamp and the verified name like protobufjs', () => {
    matchesProtobufjs(
      WebMessageInfo,
      webMessageInfoWithReceipts,
      fixtures.webMessageInfoWithReceipts,
    )
  })

  it('keeps the repeated device lists of a receipt in order', () => {
    const decoded = Result.getOrThrow(
      WebMessageInfo.decode(fromHex(fixtures.webMessageInfoWithReceipts)),
    )
    assert.deepStrictEqual(decoded.userReceipt?.[1]?.deliveredDeviceJid, [
      '5511999990002@s.whatsapp.net',
      '5511999990002:1@s.whatsapp.net',
    ])
    assert.deepStrictEqual(decoded.userReceipt?.[1]?.pendingDeviceJid, [
      '5511999990002:3@s.whatsapp.net',
      '5511999990002:4@s.whatsapp.net',
    ])
  })
})

describe('associated messages', () => {
  const hdImageChild: Message = {
    associatedChildMessage: {
      message: {
        imageMessage: {
          mimetype: 'image/jpeg',
          fileSha256: seq(32, 211),
          fileLength: 2400000n,
          height: 3000,
          width: 4000,
          mediaKey: seq(32, 221),
          fileEncSha256: seq(32, 231),
          directPath: '/v/t62.7118-24/hd-1',
          mediaKeyTimestamp: 1700000500n,
        },
        messageContextInfo: {
          messageAssociation: {
            associationType: MessageAssociationType.HD_IMAGE_DUAL_UPLOAD,
            parentMessageKey: {
              remoteJid: '5511999990002@s.whatsapp.net',
              fromMe: false,
              id: '3EB0HDPARENT0001',
            },
            messageIndex: 1,
          },
        },
      },
    },
  }

  it('encodes the HD copy of a photo like protobufjs', () => {
    matchesProtobufjs(Message, hdImageChild, fixtures.hdImageChild)
  })

  it('names the association types like WhatsApp', () => {
    assert.strictEqual(MessageAssociationType.MEDIA_ALBUM, 1)
    assert.strictEqual(MessageAssociationType.HD_VIDEO_DUAL_UPLOAD, 5)
    assert.strictEqual(MessageAssociationType.HD_IMAGE_DUAL_UPLOAD, 10)
    assert.strictEqual(MessageAssociationType.MOTION_PHOTO, 12)
    assert.strictEqual(MessageAssociationType.HEVC_VIDEO_DUAL_UPLOAD, 19)
  })
})

describe('fields this library does not define', () => {
  // The `*UnknownFields` fixtures are the values above plus fields that
  // `media.test.ts` has no definition for (see `src/fixtures/media.ts`); they
  // must decode to the defined fields alone.
  it('skips the image fields it does not define', () => {
    assert.isAbove(
      fixtures.imageMessageUnknownFields.length,
      fixtures.imageMessage.length,
    )
    const decoded = Result.getOrThrow(
      ImageMessage.decode(fromHex(fixtures.imageMessageUnknownFields)),
    )
    assert.deepStrictEqual(decoded, imageMessage)
    assert.deepStrictEqual(
      Object.keys(decoded).sort(),
      Object.keys(imageMessage).sort(),
    )
    assert.strictEqual(
      bytesToHex(ImageMessage.encode(decoded)),
      fixtures.imageMessage,
    )
  })

  it('skips unknown fields at every level of a peer data request', () => {
    assert.isAbove(
      fixtures.peerDataRequestUnknownFields.length,
      fixtures.onDemandRequest.length,
    )
    assert.deepStrictEqual(
      Result.getOrThrow(
        Message.decode(fromHex(fixtures.peerDataRequestUnknownFields)),
      ),
      onDemandRequest,
    )
  })

  it('skips unknown fields in a peer data response', () => {
    assert.isAbove(
      fixtures.peerDataResponseUnknownFields.length,
      fixtures.placeholderResendResponse.length,
    )
    assert.deepStrictEqual(
      Result.getOrThrow(
        Message.decode(fromHex(fixtures.peerDataResponseUnknownFields)),
      ),
      placeholderResendResponse,
    )
  })
})

describe('malformed input', () => {
  it('fails on a truncated media message', () => {
    const bytes = fromHex(fixtures.imageMessage)
    assert.isTrue(
      Result.isFailure(
        ImageMessage.decode(bytes.subarray(0, bytes.length - 3)),
      ),
    )
  })

  it('fails on a truncated message that wraps media', () => {
    const bytes = fromHex(fixtures.videoInMessage)
    assert.isTrue(
      Result.isFailure(Message.decode(bytes.subarray(0, bytes.length - 3))),
    )
  })

  it('drops a sync type it does not list', () => {
    // field 6 (syncType) = 99
    assert.deepStrictEqual(
      Result.getOrThrow(
        HistorySyncNotification.decode(Uint8Array.of(0x30, 0x63)),
      ),
      {},
    )
  })

  it('drops a media retry result it does not list', () => {
    // field 3 (result) = 99
    assert.deepStrictEqual(
      Result.getOrThrow(
        MediaRetryNotification.decode(Uint8Array.of(0x18, 0x63)),
      ),
      {},
    )
  })
})
