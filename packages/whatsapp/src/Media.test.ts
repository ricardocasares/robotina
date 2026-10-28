import {
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Ref,
  Result,
  Stream,
} from 'effect'
import { HttpClient, HttpClientError, HttpClientResponse } from 'effect/http'
import type { HttpClientRequest } from 'effect/http'
import { TestClock } from 'effect/testing'

import { assert, describe, it, layer } from '@effect/vitest'

import { AuthCreds } from './AuthCreds'
import type { MessageKey } from './AuthCreds'
import { AuthStore } from './AuthStore'
import { child, childBytes, children, node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { withConfig } from './Config'
import type { WhatsAppConfigService } from './Config'
import { Connection } from './Connection'
import {
  Curve,
  aesGcmDecrypt,
  aesGcmEncrypt,
  concat,
  equals,
  sha256,
} from './Crypto'
import {
  DEFAULT_MIMETYPES,
  Media,
  MediaError,
  decodeReuploadNotification,
  mediaConnQuery,
  mediaContent,
  mediaMessage,
  mediaTypeAttr,
  mediaTypeOf,
  parseMediaConn,
  reuploadRequest,
} from './Media'
import type { MediaInput, MediaKind, Uploaded } from './Media'
import * as MediaCrypto from './MediaCrypto'
import type { MediaType } from './MediaCrypto'
import {
  MediaRetryNotification,
  MediaRetryResultType,
  Message,
  ServerErrorReceipt,
} from './proto/Message'
import { make as makeFakeMediaServer } from './testing/FakeMediaServer'
import type {
  FakeMediaServer,
  FakeMediaServerOptions,
} from './testing/FakeMediaServer'
import { make as makeFakeServer } from './testing/FakeServer'
import type { FakeServer, FakeServerOptions } from './testing/FakeServer'
import { layerTestCrypto } from './testing/TestCrypto'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const utf8 = new TextEncoder()

/** 2023-11-14T22:13:20Z, the clock of every service test. */
const NOW_MS = 1_700_000_000_000
const NOW_S = NOW_MS / 1000

const ME = '15551234567:7@s.whatsapp.net'
const ME_USER = '15551234567@s.whatsapp.net'
const CHAT = '15551230002@s.whatsapp.net'
const GROUP = '120363000000000001@g.us'
const MEMBER = '15551230003@s.whatsapp.net'

/** Deterministic filler bytes. */
const filler = (length: number, mul = 31, add = 7): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (i * mul + add) & 0xff)

const MEDIA_KEY = filler(32, 5, 3)

const flipByte = (bytes: Uint8Array, index: number): Uint8Array => {
  const copy = Uint8Array.from(bytes)
  copy[index] = (copy[index] ?? 0) ^ 0x01
  return copy
}

const sameBytes = (a: Uint8Array | undefined, b: Uint8Array): boolean =>
  a !== undefined && equals(a, b)

const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], pair => Number.parseInt(pair, 16))

const failureOf = <A>(result: Result.Result<A, MediaError>): MediaError => {
  if (Result.isSuccess(result)) return assert.fail('expected a failure')
  return result.failure
}

// ---------------------------------------------------------------------------
// mediaConnQuery and parseMediaConn
// ---------------------------------------------------------------------------

describe('mediaConnQuery', () => {
  it('asks the server for the media connection', () => {
    assert.deepStrictEqual(mediaConnQuery(), {
      tag: 'iq',
      attrs: { type: 'set', xmlns: 'w:m', to: 's.whatsapp.net' },
      content: [{ tag: 'media_conn', attrs: {} }],
    })
  })
})

describe('parseMediaConn', () => {
  const reply = (mediaConn: BinaryNode | undefined) =>
    node(
      'iq',
      { type: 'result', from: 's.whatsapp.net', id: '9' },
      mediaConn === undefined ? undefined : [mediaConn],
    )
  const mediaConnWith = (
    attrs: Record<string, string | undefined>,
    hosts: ReadonlyArray<BinaryNode>,
  ) => node('media_conn', attrs, hosts)
  const host = (hostname: string, max?: string) =>
    node('host', { hostname, maxContentLengthBytes: max })

  it('reads the token, ttl and hosts', () => {
    const parsed = parseMediaConn(
      reply(
        mediaConnWith(
          { auth: 'tok+/=', ttl: '300', auth_ttl: '21600', max_buckets: '12' },
          [host('mmg-a.test', '134217728'), host('mmg-b.test')],
        ),
      ),
      1234,
    )
    assert.deepStrictEqual(Result.getOrThrow(parsed), {
      auth: 'tok+/=',
      ttl: 300,
      hosts: [
        { hostname: 'mmg-a.test', maxContentLengthBytes: 134217728 },
        { hostname: 'mmg-b.test' },
      ],
      fetchedAt: 1234,
    })
  })

  it('skips hosts without a hostname and ignores a bad size limit', () => {
    const parsed = Result.getOrThrow(
      parseMediaConn(
        reply(
          mediaConnWith({ auth: 'a', ttl: '60' }, [
            host('', '10'),
            node('host'),
            host('mmg-a.test', 'lots'),
            host('mmg-b.test', '-5'),
          ]),
        ),
        0,
      ),
    )
    assert.deepStrictEqual(parsed.hosts, [
      { hostname: 'mmg-a.test' },
      { hostname: 'mmg-b.test' },
    ])
    assert.notProperty(parsed.hosts[0] ?? {}, 'maxContentLengthBytes')
  })

  it('fails with Protocol without a <media_conn>', () => {
    const error = failureOf(parseMediaConn(reply(undefined), 0))
    assert.instanceOf(error, MediaError)
    assert.strictEqual(error.reason, 'Protocol')
    assert.include(error.message, 'media_conn')
  })

  it('fails with Iq when the reply is an error', () => {
    const error = failureOf(
      parseMediaConn(
        node('iq', { type: 'error', id: '9' }, [
          node('error', { code: '401', text: 'not-authorized' }),
        ]),
        0,
      ),
    )
    assert.strictEqual(error.reason, 'Iq')
    assert.include(error.message, '401')
    assert.include(error.message, 'not-authorized')
  })

  it('fails when the auth is missing or empty', () => {
    for (const auth of [undefined, '']) {
      const error = failureOf(
        parseMediaConn(
          reply(mediaConnWith({ auth, ttl: '300' }, [host('mmg.test')])),
          0,
        ),
      )
      assert.strictEqual(error.reason, 'Protocol')
      assert.include(error.message, 'auth')
    }
  })

  it('fails when the ttl is not a number of seconds', () => {
    for (const ttl of [undefined, '', 'soon', '-1', '1.5', '3e2', '0x10']) {
      const error = failureOf(
        parseMediaConn(
          reply(mediaConnWith({ auth: 'a', ttl }, [host('mmg.test')])),
          0,
        ),
      )
      assert.strictEqual(error.reason, 'Protocol', `ttl ${ttl}`)
      assert.include(error.message, 'ttl', `ttl ${ttl}`)
    }
  })

  it('fails when there is no usable host', () => {
    for (const hosts of [[], [node('host', {})], [host('')]]) {
      const error = failureOf(
        parseMediaConn(
          reply(mediaConnWith({ auth: 'a', ttl: '300' }, hosts)),
          0,
        ),
      )
      assert.strictEqual(error.reason, 'Protocol')
      assert.include(error.message, 'hosts')
    }
  })
})

// ---------------------------------------------------------------------------
// Media in messages
// ---------------------------------------------------------------------------

describe('mediaContent', () => {
  const refFields = {
    url: 'https://mmg.whatsapp.net/v/t62.7118-24/1_abc?ccb=11-4',
    directPath: '/v/t62.7118-24/1_abc?ccb=11-4',
    mediaKey: MEDIA_KEY,
    fileSha256: filler(32, 7, 1),
    fileEncSha256: filler(32, 9, 2),
    fileLength: 1234n,
  }
  const reference = {
    mediaKey: MEDIA_KEY,
    directPath: refFields.directPath,
    url: refFields.url,
    fileSha256: refFields.fileSha256,
    fileEncSha256: refFields.fileEncSha256,
    fileLength: 1234n,
  }

  const cases: ReadonlyArray<readonly [string, Message, MediaKind, MediaType]> =
    [
      ['an image', { imageMessage: { ...refFields } }, 'image', 'image'],
      ['a video', { videoMessage: { ...refFields } }, 'video', 'video'],
      [
        'a push-to-video note',
        { ptvMessage: { ...refFields } },
        'video',
        'video',
      ],
      [
        'audio',
        { audioMessage: { ...refFields, ptt: true } },
        'audio',
        'audio',
      ],
      [
        'a document',
        { documentMessage: { ...refFields, fileName: 'a.pdf' } },
        'document',
        'document',
      ],
      ['a sticker', { stickerMessage: { ...refFields } }, 'sticker', 'sticker'],
    ]

  for (const [name, message, kind, type] of cases) {
    it(`finds ${name}`, () => {
      const found = Option.getOrThrow(mediaContent(message))
      assert.strictEqual(found.kind, kind)
      assert.strictEqual(found.type, type)
      assert.deepStrictEqual(found.reference, reference)
      const inner =
        message.imageMessage ??
        message.videoMessage ??
        message.ptvMessage ??
        message.audioMessage ??
        message.documentMessage ??
        message.stickerMessage
      assert.strictEqual(found.content, inner)
    })
  }

  it('looks through wrappers', () => {
    const image: Message = { imageMessage: { ...refFields } }
    const document: Message = {
      documentMessage: { ...refFields, fileName: 'a.pdf' },
    }
    const wrapped: ReadonlyArray<readonly [Message, MediaKind]> = [
      [{ viewOnceMessage: { message: image } }, 'image'],
      [{ viewOnceMessageV2: { message: image } }, 'image'],
      [{ ephemeralMessage: { message: image } }, 'image'],
      [{ documentWithCaptionMessage: { message: document } }, 'document'],
      [
        { deviceSentMessage: { destinationJid: CHAT, message: image } },
        'image',
      ],
      [
        {
          ephemeralMessage: {
            message: { viewOnceMessage: { message: image } },
          },
        },
        'image',
      ],
    ]
    for (const [message, kind] of wrapped) {
      const found = Option.getOrThrow(mediaContent(message))
      assert.strictEqual(found.kind, kind)
      assert.deepStrictEqual(found.reference, reference)
    }
  })

  it('finds nothing in messages without media', () => {
    const texts: ReadonlyArray<Message> = [
      {},
      { conversation: 'hello' },
      { extendedTextMessage: { text: 'hello' } },
      { viewOnceMessage: { message: { conversation: 'hello' } } },
      { reactionMessage: { text: 'x' } },
    ]
    for (const message of texts) {
      assert.isTrue(Option.isNone(mediaContent(message)))
    }
  })

  it('finds nothing in media that has no mediaKey', () => {
    const { mediaKey: _mediaKey, ...withoutKey } = refFields
    const keyless: ReadonlyArray<Message> = [
      { imageMessage: withoutKey },
      { videoMessage: { ...withoutKey, mediaKey: new Uint8Array(0) } },
      { stickerMessage: {} },
      { viewOnceMessage: { message: { imageMessage: withoutKey } } },
    ]
    for (const message of keyless) {
      assert.isTrue(Option.isNone(mediaContent(message)))
    }
  })

  it('leaves absent fields out of the reference', () => {
    const found = Option.getOrThrow(
      mediaContent({
        imageMessage: { mediaKey: MEDIA_KEY, directPath: '/v/x' },
      }),
    )
    assert.deepStrictEqual(Object.keys(found.reference).sort(), [
      'directPath',
      'mediaKey',
    ])
  })
})

describe('mediaTypeAttr', () => {
  const body = { mediaKey: MEDIA_KEY }
  const cases: ReadonlyArray<readonly [Message, string]> = [
    [{ imageMessage: body }, 'image'],
    [{ videoMessage: body }, 'video'],
    [{ videoMessage: { ...body, gifPlayback: true } }, 'gif'],
    [{ videoMessage: { ...body, gifPlayback: false } }, 'video'],
    [{ audioMessage: body }, 'audio'],
    [{ audioMessage: { ...body, ptt: true } }, 'ptt'],
    [{ audioMessage: { ...body, ptt: false } }, 'audio'],
    [{ documentMessage: body }, 'document'],
    [{ stickerMessage: body }, 'sticker'],
    [{ ptvMessage: body }, 'ptv'],
  ]

  it('names the mediatype of every kind of media message', () => {
    for (const [message, expected] of cases) {
      assert.deepStrictEqual(mediaTypeAttr(message), Option.some(expected))
    }
    assert.sameMembers(
      cases.map(([, expected]) => expected),
      [
        'image',
        'video',
        'gif',
        'video',
        'audio',
        'ptt',
        'audio',
        'document',
        'sticker',
        'ptv',
      ],
    )
  })

  it('covers all eight values', () => {
    const seen = new Set(
      cases.map(([message]) => Option.getOrThrow(mediaTypeAttr(message))),
    )
    assert.deepStrictEqual([...seen].sort(), [
      'audio',
      'document',
      'gif',
      'image',
      'ptt',
      'ptv',
      'sticker',
      'video',
    ])
  })

  it('looks through wrappers and does not need a mediaKey', () => {
    assert.deepStrictEqual(
      mediaTypeAttr({
        viewOnceMessage: { message: { imageMessage: body } },
      }),
      Option.some('image'),
    )
    assert.deepStrictEqual(
      mediaTypeAttr({ imageMessage: {} }),
      Option.some('image'),
    )
  })

  it('is None for messages without media', () => {
    assert.isTrue(Option.isNone(mediaTypeAttr({ conversation: 'hi' })))
    assert.isTrue(
      Option.isNone(mediaTypeAttr({ extendedTextMessage: { text: 'hi' } })),
    )
    assert.isTrue(Option.isNone(mediaTypeAttr({})))
  })
})

describe('mediaTypeOf', () => {
  it('maps each kind to the media type it is encrypted and uploaded as', () => {
    const kinds: ReadonlyArray<MediaKind> = [
      'image',
      'video',
      'audio',
      'document',
      'sticker',
    ]
    for (const kind of kinds) assert.strictEqual(mediaTypeOf({ kind }), kind)
  })
})

describe('mediaMessage', () => {
  const plaintext = filler(1000)
  const uploadedAs = (type: MediaType): Uploaded => ({
    ...MediaCrypto.encryptWithKey(plaintext, MEDIA_KEY, type),
    url: 'https://mmg.test/v/t62.7118-24/1_abc?ccb=11-4&oh=test',
    directPath: '/v/t62.7118-24/1_abc?ccb=11-4&oh=test',
    mediaKeyTimestamp: NOW_S,
  })
  const COMMON = [
    'directPath',
    'fileEncSha256',
    'fileLength',
    'fileSha256',
    'mediaKey',
    'mediaKeyTimestamp',
    'mimetype',
    'url',
  ]
  const subMessageOf = (message: Message) => {
    const [key, ...rest] = Object.keys(message)
    assert.isDefined(key)
    assert.lengthOf(rest, 0)
    const sub = (message as Record<string, unknown>)[key ?? '']
    assert.isObject(sub)
    return sub as Record<string, unknown>
  }
  const keysOf = (value: object) => Object.keys(value).sort()

  const kinds: ReadonlyArray<MediaKind> = [
    'image',
    'video',
    'audio',
    'document',
    'sticker',
  ]
  const fieldOf: Record<MediaKind, string> = {
    image: 'imageMessage',
    video: 'videoMessage',
    audio: 'audioMessage',
    document: 'documentMessage',
    sticker: 'stickerMessage',
  }

  for (const kind of kinds) {
    it(`builds a ${kind} message from an upload`, () => {
      const uploaded = uploadedAs(mediaTypeOf({ kind }))
      const message = mediaMessage({ kind, data: plaintext }, uploaded)
      assert.deepStrictEqual(Object.keys(message), [fieldOf[kind]])
      const sub = subMessageOf(message)
      const extra = kind === 'document' ? ['fileName'] : []
      assert.deepStrictEqual(keysOf(sub), [...COMMON, ...extra].sort())
      assert.strictEqual(sub.url, uploaded.url)
      assert.strictEqual(sub.directPath, uploaded.directPath)
      assert.strictEqual(sub.mediaKey, uploaded.mediaKey)
      assert.strictEqual(sub.fileSha256, uploaded.fileSha256)
      assert.strictEqual(sub.fileEncSha256, uploaded.fileEncSha256)
      assert.strictEqual(sub.fileLength, 1000n)
      assert.strictEqual(sub.mediaKeyTimestamp, BigInt(NOW_S))
      assert.strictEqual(sub.mimetype, DEFAULT_MIMETYPES[kind])
    })
  }

  it('defaults the mimetype per kind', () => {
    assert.deepStrictEqual(DEFAULT_MIMETYPES, {
      image: 'image/jpeg',
      video: 'video/mp4',
      audio: 'audio/ogg; codecs=opus',
      document: 'application/pdf',
      sticker: 'image/webp',
    })
  })

  it('takes the mimetype from the input', () => {
    const message = mediaMessage(
      { kind: 'image', data: plaintext, mimetype: 'image/png' },
      uploadedAs('image'),
    )
    assert.strictEqual(message.imageMessage?.mimetype, 'image/png')
  })

  it('names a document without a file name "file"', () => {
    const uploaded = uploadedAs('document')
    const bare = mediaMessage({ kind: 'document', data: plaintext }, uploaded)
    assert.strictEqual(bare.documentMessage?.fileName, 'file')
    const named = mediaMessage(
      { kind: 'document', data: plaintext, fileName: 'report.pdf' },
      uploaded,
    )
    assert.strictEqual(named.documentMessage?.fileName, 'report.pdf')
  })

  it('carries what the input says for an image', () => {
    const contextInfo = { stanzaId: 'QUOTED', participant: CHAT }
    const message = mediaMessage(
      {
        kind: 'image',
        data: plaintext,
        caption: 'look',
        width: 640,
        height: 480,
        jpegThumbnail: filler(8),
        viewOnce: true,
        contextInfo,
      },
      uploadedAs('image'),
    )
    const sub = subMessageOf(message)
    assert.deepStrictEqual(
      keysOf(sub),
      [
        ...COMMON,
        'caption',
        'contextInfo',
        'height',
        'jpegThumbnail',
        'viewOnce',
        'width',
      ].sort(),
    )
    assert.strictEqual(sub.caption, 'look')
    assert.strictEqual(sub.width, 640)
    assert.strictEqual(sub.height, 480)
    assert.strictEqual(sub.viewOnce, true)
    assert.deepStrictEqual(sub.contextInfo, contextInfo)
    assert.notProperty(message, 'viewOnceMessage')
  })

  it('carries what the input says for a video', () => {
    const message = mediaMessage(
      {
        kind: 'video',
        data: plaintext,
        caption: 'clip',
        seconds: 12,
        gifPlayback: true,
        width: 320,
        height: 240,
        jpegThumbnail: filler(8),
        viewOnce: true,
      },
      uploadedAs('video'),
    )
    assert.deepStrictEqual(
      keysOf(subMessageOf(message)),
      [
        ...COMMON,
        'caption',
        'gifPlayback',
        'height',
        'jpegThumbnail',
        'seconds',
        'viewOnce',
        'width',
      ].sort(),
    )
    assert.strictEqual(message.videoMessage?.gifPlayback, true)
    assert.strictEqual(message.videoMessage?.seconds, 12)
  })

  it('carries what the input says for audio', () => {
    const waveform = filler(64, 1, 0).map(byte => byte % 100)
    const message = mediaMessage(
      {
        kind: 'audio',
        data: plaintext,
        seconds: 7,
        ptt: true,
        waveform,
        viewOnce: true,
      },
      uploadedAs('audio'),
    )
    assert.deepStrictEqual(
      keysOf(subMessageOf(message)),
      [...COMMON, 'ptt', 'seconds', 'viewOnce', 'waveform'].sort(),
    )
    assert.strictEqual(message.audioMessage?.ptt, true)
    assert.isTrue(sameBytes(message.audioMessage?.waveform, waveform))
  })

  it('carries what the input says for a document', () => {
    const message = mediaMessage(
      {
        kind: 'document',
        data: plaintext,
        fileName: 'report.pdf',
        title: 'Report',
        pageCount: 3,
        caption: 'the report',
        jpegThumbnail: filler(8),
        viewOnce: true,
      },
      uploadedAs('document'),
    )
    // Documents cannot be view-once.
    assert.deepStrictEqual(
      keysOf(subMessageOf(message)),
      [
        ...COMMON,
        'caption',
        'fileName',
        'jpegThumbnail',
        'pageCount',
        'title',
      ].sort(),
    )
  })

  it('carries what the input says for a sticker', () => {
    const message = mediaMessage(
      {
        kind: 'sticker',
        data: plaintext,
        width: 512,
        height: 512,
        isAnimated: true,
        caption: 'ignored',
        viewOnce: true,
      },
      uploadedAs('sticker'),
    )
    assert.deepStrictEqual(
      keysOf(subMessageOf(message)),
      [...COMMON, 'height', 'isAnimated', 'width'].sort(),
    )
  })

  it('never writes a key whose value is undefined', () => {
    for (const kind of kinds) {
      const input: MediaInput = {
        kind,
        data: plaintext,
        mimetype: undefined,
        caption: undefined,
        fileName: undefined,
        title: undefined,
        pageCount: undefined,
        seconds: undefined,
        ptt: undefined,
        waveform: undefined,
        gifPlayback: undefined,
        width: undefined,
        height: undefined,
        jpegThumbnail: undefined,
        isAnimated: undefined,
        viewOnce: undefined,
        contextInfo: undefined,
      }
      const sub = subMessageOf(
        mediaMessage(input, uploadedAs(mediaTypeOf({ kind }))),
      )
      for (const [key, value] of Object.entries(sub)) {
        assert.isDefined(value, `${kind}.${key}`)
      }
      const extra = kind === 'document' ? ['fileName'] : []
      assert.deepStrictEqual(keysOf(sub), [...COMMON, ...extra].sort())
    }
  })

  it('round-trips through the protobuf codec and mediaContent', () => {
    for (const kind of kinds) {
      const type = mediaTypeOf({ kind })
      const uploaded = uploadedAs(type)
      const message = mediaMessage(
        { kind, data: plaintext, width: 10, height: 20 },
        uploaded,
      )
      const decoded = Result.getOrThrow(Message.decode(Message.encode(message)))
      assert.deepStrictEqual(decoded, message)
      const found = Option.getOrThrow(mediaContent(decoded))
      assert.strictEqual(found.kind, kind)
      assert.strictEqual(found.type, type)
      assert.isTrue(equals(found.reference.mediaKey, uploaded.mediaKey))
      assert.strictEqual(found.reference.directPath, uploaded.directPath)
      assert.strictEqual(found.reference.url, uploaded.url)
      assert.strictEqual(found.reference.fileLength, 1000n)
      assert.isTrue(
        sameBytes(found.reference.fileEncSha256, uploaded.fileEncSha256),
      )
      assert.isTrue(Option.isSome(mediaTypeAttr(decoded)))
    }
  })
})

// ---------------------------------------------------------------------------
// Media retry
// ---------------------------------------------------------------------------

/**
 * A reference vector made with Node's crypto (HKDF-SHA256 and AES-256-GCM)
 * and hand-encoded protobuf, independent of `src/Crypto.ts` and
 * `src/Protobuf.ts`: a throwaway Bun script derived the retry key from
 * `MEDIA_KEY`-style bytes (`(i * 5 + 3) & 0xff`) with info
 * `WhatsApp Media Retry Notification`, then sealed
 * `ServerErrorReceipt { stanzaId }` and
 * `MediaRetryNotification { stanzaId, directPath, result = SUCCESS }` with
 * the 12-byte `iv` and the message id as additional data.
 */
const VECTOR = {
  mediaKey: fromHex(
    '03080d12171c21262b30353a3f44494e53585d62676c71767b80858a8f94999e',
  ),
  iv: fromHex('010c17222d38434e59646f7a'),
  id: '3EB0A1B2C3D4E5F60718',
  directPath: '/v/t62.7117-24/12345_67890?ccb=11-4&oh=01_reupload&oe=ABCDEF01',
  requestEncP: fromHex(
    '8df53fc4430a012fd3fdc6e0e3a15ee39b26d65071074246eaec2a296838b6f57797746e6b28',
  ),
  notificationEncP: fromHex(
    '8df53fc4430a012fd3fdc6e0e3a15ee39b26d6507107872fd0271f50d8c5897fa87345e2af67d9d004d2a3ff7c413a3dab577e30549f93f8d0b51a40127602030b38585fa035d44ea01f1f29a40d6b6e2bd3b295b01b3b60da3b438a0c111e429cb7800d4b5ceb65',
  ),
}

describe('reuploadRequest', () => {
  const iv = filler(12, 11, 1)
  const key: MessageKey = {
    remoteJid: GROUP,
    fromMe: false,
    id: 'MSG1',
    participant: MEMBER,
  }

  it('builds the server-error receipt', () => {
    const stanza = reuploadRequest({ key, mediaKey: MEDIA_KEY, meJid: ME, iv })
    assert.strictEqual(stanza.tag, 'receipt')
    assert.deepStrictEqual(stanza.attrs, {
      id: 'MSG1',
      to: ME_USER,
      type: 'server-error',
    })
    assert.deepStrictEqual(
      (stanza.content as ReadonlyArray<BinaryNode>).map(part => part.tag),
      ['encrypt', 'rmr'],
    )
    const encrypt = Option.getOrThrow(child(stanza, 'encrypt'))
    assert.deepStrictEqual(
      (encrypt.content as ReadonlyArray<BinaryNode>).map(part => part.tag),
      ['enc_p', 'enc_iv'],
    )
    assert.isTrue(equals(Option.getOrThrow(childBytes(encrypt, 'enc_iv')), iv))
    const rmr = Option.getOrThrow(child(stanza, 'rmr'))
    assert.deepStrictEqual(rmr.attrs, {
      jid: GROUP,
      from_me: 'false',
      participant: MEMBER,
    })
    assert.isUndefined(rmr.content)
  })

  it('encrypts a ServerErrorReceipt under the retry key with the id as AAD', () => {
    const stanza = reuploadRequest({ key, mediaKey: MEDIA_KEY, meJid: ME, iv })
    const encrypt = Option.getOrThrow(child(stanza, 'encrypt'))
    const plaintext = Result.getOrThrow(
      aesGcmDecrypt(
        MediaCrypto.retryKey(MEDIA_KEY),
        iv,
        Option.getOrThrow(childBytes(encrypt, 'enc_p')),
        utf8.encode('MSG1'),
      ),
    )
    assert.deepStrictEqual(
      Result.getOrThrow(ServerErrorReceipt.decode(plaintext)),
      { stanzaId: 'MSG1' },
    )
  })

  it('matches a reference vector from Node crypto', () => {
    const stanza = reuploadRequest({
      key: { remoteJid: CHAT, fromMe: true, id: VECTOR.id },
      mediaKey: VECTOR.mediaKey,
      meJid: ME,
      iv: VECTOR.iv,
    })
    const encrypt = Option.getOrThrow(child(stanza, 'encrypt'))
    assert.isTrue(
      equals(
        Option.getOrThrow(childBytes(encrypt, 'enc_p')),
        VECTOR.requestEncP,
      ),
    )
  })

  it('leaves participant off for a chat and marks our own messages', () => {
    const stanza = reuploadRequest({
      key: { remoteJid: CHAT, fromMe: true, id: 'MSG2' },
      mediaKey: MEDIA_KEY,
      meJid: ME_USER,
      iv,
    })
    const rmr = Option.getOrThrow(child(stanza, 'rmr'))
    assert.deepStrictEqual(rmr.attrs, { jid: CHAT, from_me: 'true' })
    assert.strictEqual(stanza.attrs.to, ME_USER)
  })
})

describe('decodeReuploadNotification', () => {
  const iv = filler(12, 11, 1)
  const key: MessageKey = {
    remoteJid: GROUP,
    fromMe: false,
    id: 'MSG1',
    participant: MEMBER,
  }
  const knownKey = (_key: MessageKey) => Option.some(MEDIA_KEY)

  const seal = (
    answer: Uint8Array,
    options: {
      readonly mediaKey?: Uint8Array
      readonly aad?: string
    } = {},
  ) =>
    aesGcmEncrypt(
      MediaCrypto.retryKey(options.mediaKey ?? MEDIA_KEY),
      iv,
      answer,
      utf8.encode(options.aad ?? key.id),
    )

  const rmrOf = (messageKey: MessageKey) =>
    node('rmr', {
      jid: messageKey.remoteJid,
      from_me: String(messageKey.fromMe),
      participant: messageKey.participant,
    })

  /** The phone's `<notification type="mediaretry">` for `messageKey`. */
  const notificationFor = (
    answer: MediaRetryNotification,
    options: Parameters<typeof seal>[1] = {},
    messageKey: MessageKey = key,
  ): BinaryNode =>
    node(
      'notification',
      { from: 's.whatsapp.net', type: 'mediaretry', id: messageKey.id },
      [
        rmrOf(messageKey),
        node('encrypt', {}, [
          node(
            'enc_p',
            {},
            seal(MediaRetryNotification.encode(answer), options),
          ),
          node('enc_iv', {}, iv),
        ]),
      ],
    )

  const NEW_PATH = '/v/t62.7117-24/1_new?ccb=11-4'
  const success: MediaRetryNotification = {
    stanzaId: 'MSG1',
    directPath: NEW_PATH,
    result: MediaRetryResultType.SUCCESS,
  }

  const decoded = (notification: BinaryNode) =>
    Result.getOrThrow(decodeReuploadNotification(notification, knownKey))

  const innerFailure = (notification: BinaryNode): MediaError => {
    const outcome = decoded(notification)
    if (Result.isSuccess(outcome.result)) return assert.fail('expected failure')
    return outcome.result.failure
  }

  it('yields the new directPath for a request built from the same key material', () => {
    const request = reuploadRequest({ key, mediaKey: MEDIA_KEY, meJid: ME, iv })
    // The phone answers with the same iv, about the same message.
    const outcome = decoded(notificationFor(success))
    assert.deepStrictEqual(outcome.key, key)
    assert.deepStrictEqual(
      outcome.result,
      Result.succeed({ directPath: NEW_PATH }),
    )
    assert.strictEqual(request.attrs.id, outcome.key.id)
  })

  it('reads the message key from the id and the <rmr>', () => {
    const own: MessageKey = { remoteJid: CHAT, fromMe: true, id: 'OWN1' }
    const outcome = decoded(
      notificationFor({ ...success, stanzaId: 'OWN1' }, { aad: 'OWN1' }, own),
    )
    assert.deepStrictEqual(outcome.key, own)
    assert.notProperty(outcome.key, 'participant')
    assert.isTrue(Result.isSuccess(outcome.result))
  })

  it('asks for the media key of the message it is about', () => {
    const asked: Array<MessageKey> = []
    const outcome = Result.getOrThrow(
      decodeReuploadNotification(notificationFor(success), asked_ => {
        asked.push(asked_)
        return Option.some(MEDIA_KEY)
      }),
    )
    assert.deepStrictEqual(asked, [key])
    assert.isTrue(Result.isSuccess(outcome.result))
  })

  it('matches a reference vector from Node crypto', () => {
    const vectorKey: MessageKey = {
      remoteJid: CHAT,
      fromMe: true,
      id: VECTOR.id,
    }
    const outcome = Result.getOrThrow(
      decodeReuploadNotification(
        node('notification', { type: 'mediaretry', id: VECTOR.id }, [
          rmrOf(vectorKey),
          node('encrypt', {}, [
            node('enc_p', {}, VECTOR.notificationEncP),
            node('enc_iv', {}, VECTOR.iv),
          ]),
        ]),
        () => Option.some(VECTOR.mediaKey),
      ),
    )
    assert.deepStrictEqual(outcome.key, vectorKey)
    assert.deepStrictEqual(
      outcome.result,
      Result.succeed({ directPath: VECTOR.directPath }),
    )
  })

  it('fails with Protocol on an <error code> child', () => {
    const error = innerFailure(
      node('notification', { type: 'mediaretry', id: 'MSG1' }, [
        rmrOf(key),
        node('error', { code: '2' }),
      ]),
    )
    assert.strictEqual(error.reason, 'Protocol')
    assert.include(error.message, 'code 2')
  })

  it('fails with Protocol without ciphertext or iv', () => {
    const bare = node('notification', { type: 'mediaretry', id: 'MSG1' }, [
      rmrOf(key),
    ])
    const noIv = node('notification', { type: 'mediaretry', id: 'MSG1' }, [
      rmrOf(key),
      node('encrypt', {}, [node('enc_p', {}, filler(40))]),
    ])
    const noCiphertext = node(
      'notification',
      { type: 'mediaretry', id: 'MSG1' },
      [rmrOf(key), node('encrypt', {}, [node('enc_iv', {}, iv)])],
    )
    for (const notification of [bare, noIv, noCiphertext]) {
      assert.strictEqual(innerFailure(notification).reason, 'Protocol')
    }
  })

  it('fails with Protocol when there is no media key for the message', () => {
    const outcome = Result.getOrThrow(
      decodeReuploadNotification(notificationFor(success), () => Option.none()),
    )
    const error = failureOf(outcome.result)
    assert.strictEqual(error.reason, 'Protocol')
    assert.include(error.message, 'MSG1')
  })

  it('fails with Crypto under the wrong media key', () => {
    const outcome = Result.getOrThrow(
      decodeReuploadNotification(notificationFor(success), () =>
        Option.some(filler(32, 13, 9)),
      ),
    )
    assert.strictEqual(failureOf(outcome.result).reason, 'Crypto')
  })

  it('fails with Crypto when the ciphertext or its message id was tampered with', () => {
    const sealed = seal(MediaRetryNotification.encode(success))
    const tampered = node('notification', { type: 'mediaretry', id: 'MSG1' }, [
      rmrOf(key),
      node('encrypt', {}, [
        node('enc_p', {}, flipByte(sealed, 3)),
        node('enc_iv', {}, iv),
      ]),
    ])
    assert.strictEqual(innerFailure(tampered).reason, 'Crypto')
    // The id is authenticated: an answer sealed for another message fails.
    assert.strictEqual(
      innerFailure(notificationFor(success, { aad: 'OTHER' })).reason,
      'Crypto',
    )
  })

  it('fails with Protocol when the answer does not decode', () => {
    const garbage = node('notification', { type: 'mediaretry', id: 'MSG1' }, [
      rmrOf(key),
      node('encrypt', {}, [
        node('enc_p', {}, seal(Uint8Array.of(0x0a, 0xff, 0xff, 0xff))),
        node('enc_iv', {}, iv),
      ]),
    ])
    assert.strictEqual(innerFailure(garbage).reason, 'Protocol')
  })

  it('maps the phone result: NOT_FOUND is Expired, the rest Protocol', () => {
    const expectations: ReadonlyArray<
      readonly [MediaRetryResultType, string, string]
    > = [
      [MediaRetryResultType.NOT_FOUND, 'Expired', 'NOT_FOUND'],
      [MediaRetryResultType.GENERAL_ERROR, 'Protocol', 'GENERAL_ERROR'],
      [MediaRetryResultType.DECRYPTION_ERROR, 'Protocol', 'DECRYPTION_ERROR'],
    ]
    for (const [result, reason, name] of expectations) {
      const error = innerFailure(
        notificationFor({ stanzaId: 'MSG1', directPath: '/v/x', result }),
      )
      assert.strictEqual(error.reason, reason, name)
      assert.include(error.message, name)
    }
  })

  it('reads an answer without a result as GENERAL_ERROR', () => {
    const error = innerFailure(notificationFor({ stanzaId: 'MSG1' }))
    assert.strictEqual(error.reason, 'Protocol')
    assert.include(error.message, 'GENERAL_ERROR')
  })

  it('does not take SUCCESS without a directPath for a success', () => {
    for (const directPath of [undefined, '']) {
      const answer: MediaRetryNotification = {
        stanzaId: 'MSG1',
        result: MediaRetryResultType.SUCCESS,
        ...(directPath === undefined ? {} : { directPath }),
      }
      const error = innerFailure(notificationFor(answer))
      assert.strictEqual(error.reason, 'Protocol')
      assert.include(error.message, 'directPath')
    }
  })

  it('fails outright on a stanza it cannot read', () => {
    const withoutId = node('notification', { type: 'mediaretry' }, [rmrOf(key)])
    const withoutRmr = node(
      'notification',
      { type: 'mediaretry', id: 'MSG1' },
      [node('encrypt', {}, [node('enc_p', {}, filler(40))])],
    )
    const withoutJid = node(
      'notification',
      { type: 'mediaretry', id: 'MSG1' },
      [node('rmr', { from_me: 'false' })],
    )
    for (const notification of [
      withoutId,
      withoutRmr,
      withoutJid,
      node('notification', { type: 'mediaretry' }),
    ]) {
      const error = failureOf(
        decodeReuploadNotification(notification, knownKey),
      )
      assert.instanceOf(error, MediaError)
      assert.strictEqual(error.reason, 'Protocol')
    }
  })

  it('does not ask for a media key when the stanza is unreadable', () => {
    let asked = 0
    const result = decodeReuploadNotification(
      node('notification', { type: 'mediaretry' }, [rmrOf(key)]),
      () => {
        asked += 1
        return Option.some(MEDIA_KEY)
      },
    )
    assert.isTrue(Result.isFailure(result))
    assert.strictEqual(asked, 0)
  })

  it('ignores unrelated children of the notification', () => {
    const base = notificationFor(success)
    const extended = {
      ...base,
      content: [
        node('noise', {}),
        ...children(base, 'rmr'),
        ...children(base, 'encrypt'),
      ],
    }
    assert.isTrue(Result.isSuccess(decoded(extended).result))
  })
})

// ---------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------

class Fixtures extends Context.Service<
  Fixtures,
  { readonly loggedIn: AuthCreds }
>()('test/Media/Fixtures') {
  /** Key generation is slow-ish, so the credentials are made once. */
  static readonly layer = Layer.effect(
    Fixtures,
    Effect.gen(function* () {
      const creds = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
      const loggedIn: AuthCreds = {
        ...creds,
        me: { id: ME, name: 'Test' },
        registered: true,
      }
      return { loggedIn }
    }),
  )
}

interface Harness {
  readonly server: FakeServer
  readonly cdn: FakeMediaServer
  readonly media: Media['Service']
}

interface HarnessOptions {
  readonly server?: FakeServerOptions
  readonly cdn?: FakeMediaServerOptions
  readonly config?: Partial<WhatsAppConfigService>
  /** Replaces the fake CDN as the `HttpClient`. */
  readonly http?: Layer.Layer<HttpClient.HttpClient>
}

const withStore = Effect.provide(AuthStore.layerMemory)

/**
 * `Media` on a `Connection` to a fake WhatsApp gateway and a fake media CDN.
 * The clock starts at {@link NOW_MS}; keep-alive pings are pushed out of
 * reach so `TestClock.adjust` only moves the media timers.
 */
const start = Effect.fnUntraced(function* (options: HarnessOptions = {}) {
  yield* TestClock.setTime(NOW_MS)
  const { loggedIn } = yield* Fixtures
  const store = yield* AuthStore
  yield* store.saveCreds(loggedIn)
  const server = yield* makeFakeServer(options.server)
  const cdn = yield* makeFakeMediaServer(options.cdn)
  const context = yield* Layer.build(
    Media.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Connection.layer.pipe(Layer.provide(server.socketLayer)),
          options.http ?? cdn.layer,
        ),
      ),
    ),
  ).pipe(
    withConfig({
      noiseRootPublicKey: server.rootPublicKey,
      keepAliveInterval: Duration.days(1),
      ...options.config,
    }),
  )
  return {
    server,
    cdn,
    media: Context.get(context, Media),
  } satisfies Harness
})

const isMediaConn = (stanza: BinaryNode): boolean =>
  stanza.tag === 'iq' && stanza.attrs.xmlns === 'w:m'

const mediaQueries = (server: FakeServer) =>
  server.sent.pipe(Effect.map(sent => sent.filter(isMediaConn)))

const reasonOf = <A>(effect: Effect.Effect<A, MediaError>) =>
  Effect.flip(effect).pipe(
    Effect.tap(error =>
      Effect.sync(() => assert.instanceOf(error, MediaError)),
    ),
    Effect.map(error => error.reason),
  )

/** Waits (without moving the clock) until the CDN has seen `count` requests. */
const awaitRequests = Effect.fnUntraced(function* (
  cdn: FakeMediaServer,
  count: number,
) {
  while ((yield* cdn.requests).length < count) yield* Effect.yieldNow
})

/** An `HttpClient` that answers every request the same way. */
const stubClient = (
  respond: (
    request: HttpClientRequest.HttpClientRequest,
  ) => Effect.Effect<
    HttpClientResponse.HttpClientResponse,
    HttpClientError.HttpClientError
  >,
) => Layer.succeed(HttpClient.HttpClient, HttpClient.make(respond))

const replyWith = (status: number, body: string) =>
  stubClient(request =>
    Effect.succeed(
      HttpClientResponse.fromWeb(request, new Response(body, { status })),
    ),
  )

const unreachable = stubClient(request =>
  Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({
        request,
        cause: new Error('connection refused'),
      }),
    }),
  ),
)

const mediaConnResult = (
  request: BinaryNode,
  options: { readonly auth: string; readonly hosts: ReadonlyArray<string> },
) =>
  node('iq', { from: 's.whatsapp.net', type: 'result', id: request.attrs.id }, [
    node(
      'media_conn',
      { auth: options.auth, ttl: '300' },
      options.hosts.map(hostname => node('host', { hostname })),
    ),
  ])

const TWO_HOSTS = ['mmg-a.test', 'mmg-b.test']
const twoHosts = {
  server: { mediaHosts: TWO_HOSTS },
  cdn: { hosts: TWO_HOSTS },
} satisfies HarnessOptions

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Media connection',
  it => {
    it.effect('queries w:m once and serves the cache afterwards', () =>
      Effect.gen(function* () {
        const { server, media } = yield* start()
        const first = yield* media.connection()
        const second = yield* media.connection()

        const queries = yield* mediaQueries(server)
        assert.lengthOf(queries, 1)
        const [query] = queries
        assert.deepStrictEqual(
          { ...query, attrs: { ...query?.attrs, id: undefined } },
          {
            ...mediaConnQuery(),
            attrs: { ...mediaConnQuery().attrs, id: undefined },
          },
        )
        assert.isString(query?.attrs.id)
        assert.deepStrictEqual(first, {
          auth: 'test-auth',
          ttl: 300,
          hosts: [{ hostname: 'mmg.test', maxContentLengthBytes: 134217728 }],
          fetchedAt: NOW_MS,
        })
        assert.deepStrictEqual(second, first)
      }).pipe(withStore),
    )

    it.effect('queries again once the ttl has passed', () =>
      Effect.gen(function* () {
        const { server, media } = yield* start()
        yield* media.connection()

        yield* TestClock.adjust(Duration.seconds(299))
        yield* media.connection()
        assert.lengthOf(yield* mediaQueries(server), 1)

        yield* TestClock.adjust(Duration.seconds(1))
        const refreshed = yield* media.connection()
        assert.lengthOf(yield* mediaQueries(server), 2)
        assert.strictEqual(refreshed.fetchedAt, NOW_MS + 300_000)

        yield* media.connection()
        assert.lengthOf(yield* mediaQueries(server), 2)
      }).pipe(withStore),
    )

    it.effect('queries again when forced, and caches the new answer', () =>
      Effect.gen(function* () {
        const { server, media } = yield* start()
        yield* media.connection()
        yield* media.connection({ force: true })
        assert.lengthOf(yield* mediaQueries(server), 2)
        yield* media.connection({ force: false })
        yield* media.connection()
        assert.lengthOf(yield* mediaQueries(server), 2)
      }).pipe(withStore),
    )

    it.effect(
      'sends one query for concurrent callers with an empty cache',
      () =>
        Effect.gen(function* () {
          const { server, media } = yield* start()
          const connections = yield* Effect.all(
            [media.connection(), media.connection(), media.connection()],
            { concurrency: 'unbounded' },
          )
          assert.lengthOf(yield* mediaQueries(server), 1)
          assert.deepStrictEqual(connections[1], connections[0])
          assert.deepStrictEqual(connections[2], connections[0])
        }).pipe(withStore),
    )

    it.effect('lists the hosts the server names, in order', () =>
      Effect.gen(function* () {
        const { media } = yield* start({ server: { mediaHosts: TWO_HOSTS } })
        const conn = yield* media.connection()
        assert.deepStrictEqual(
          conn.hosts.map(host => host.hostname),
          TWO_HOSTS,
        )
      }).pipe(withStore),
    )

    it.effect(
      'fails with Iq when the server answers with an error, then recovers',
      () =>
        Effect.gen(function* () {
          const { server, media } = yield* start()
          const calls = yield* Ref.make(0)
          yield* server.handle(isMediaConn, request =>
            Ref.getAndUpdate(calls, n => n + 1).pipe(
              Effect.map(n =>
                Option.some(
                  n === 0
                    ? node('iq', { type: 'error', id: request.attrs.id }, [
                        node('error', {
                          code: '503',
                          text: 'service-unavailable',
                        }),
                      ])
                    : mediaConnResult(request, {
                        auth: 'a2',
                        hosts: ['h.test'],
                      }),
                ),
              ),
            ),
          )
          const error = yield* Effect.flip(media.connection())
          assert.instanceOf(error, MediaError)
          assert.strictEqual(error.reason, 'Iq')
          assert.include(error.message, '503')

          // The failed query does not wedge the lock or poison the cache.
          const conn = yield* media.connection()
          assert.strictEqual(conn.auth, 'a2')
          assert.lengthOf(yield* mediaQueries(server), 2)
        }).pipe(withStore),
    )

    it.effect(
      'fails with Protocol when the reply is not a media connection',
      () =>
        Effect.gen(function* () {
          const { server, media } = yield* start()
          yield* server.handle(isMediaConn, request =>
            Effect.succeed(
              Option.some(
                node('iq', { type: 'result', id: request.attrs.id }, [
                  node('media_conn', { auth: 'a', ttl: 'later' }),
                ]),
              ),
            ),
          )
          assert.strictEqual(yield* reasonOf(media.connection()), 'Protocol')
        }).pipe(withStore),
    )

    it.effect('fails with Connection when the server never answers', () =>
      Effect.gen(function* () {
        const { server, media } = yield* start({
          config: { queryTimeout: Duration.seconds(5) },
        })
        yield* server.handle(isMediaConn, () => Effect.succeed(Option.none()))
        const call = yield* Effect.forkChild(Effect.flip(media.connection()))
        yield* server.expect(isMediaConn, Duration.seconds(10))
        yield* TestClock.adjust(Duration.seconds(5))
        const error = yield* Fiber.join(call)
        assert.instanceOf(error, MediaError)
        assert.strictEqual(error.reason, 'Connection')
      }).pipe(withStore),
    )
  },
)

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Media upload',
  it => {
    const plaintext = filler(1000)

    it.effect('encrypts the blob and posts it to the first host', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const uploaded = yield* media.upload(plaintext, 'image')

        const uploads = yield* cdn.uploads
        assert.lengthOf(uploads, 1)
        const [upload] = uploads
        const token = MediaCrypto.uploadToken(uploaded.fileEncSha256)
        assert.strictEqual(
          upload?.url,
          `https://mmg.test/mms/image/${token}?auth=test-auth&token=${token}`,
        )
        assert.strictEqual(upload?.hostname, 'mmg.test')
        assert.strictEqual(upload?.path, '/mms/image')
        assert.strictEqual(upload?.token, token)
        assert.strictEqual(upload?.auth, 'test-auth')
        assert.strictEqual(upload?.headers.origin, MediaCrypto.MEDIA_ORIGIN)
        assert.strictEqual(
          upload?.headers['content-type'],
          'application/octet-stream',
        )
        const requests = yield* cdn.requests
        assert.lengthOf(requests, 1)
        assert.strictEqual(requests[0]?.method, 'POST')

        const expected = MediaCrypto.encryptWithKey(
          plaintext,
          uploaded.mediaKey,
          'image',
        )
        assert.isTrue(sameBytes(upload?.body, expected.data))
        assert.isTrue(equals(uploaded.data, expected.data))
        assert.isTrue(equals(uploaded.fileSha256, sha256(plaintext)))
        assert.isTrue(equals(uploaded.fileEncSha256, sha256(expected.data)))
        assert.strictEqual(uploaded.fileLength, plaintext.length)
        assert.lengthOf(uploaded.mediaKey, 32)
        assert.strictEqual(uploaded.mediaKeyTimestamp, NOW_S)

        assert.strictEqual(uploaded.directPath, upload?.directPath)
        assert.match(
          uploaded.directPath,
          new RegExp(`^/v/t62\\.7118-24/1_${token}\\?ccb=11-4&oh=test$`),
        )
        assert.strictEqual(
          uploaded.url,
          `https://mmg.test${uploaded.directPath}`,
        )
      }).pipe(withStore),
    )

    it.effect('uses a fresh media key for every upload', () =>
      Effect.gen(function* () {
        const { media } = yield* start()
        const first = yield* media.upload(plaintext, 'image')
        const second = yield* media.upload(plaintext, 'image')
        assert.isFalse(equals(first.mediaKey, second.mediaKey))
        assert.isFalse(equals(first.fileEncSha256, second.fileEncSha256))
        assert.isTrue(equals(first.fileSha256, second.fileSha256))
      }).pipe(withStore),
    )

    it.effect('takes the media connection from the cache', () =>
      Effect.gen(function* () {
        const { server, media } = yield* start()
        yield* media.upload(plaintext, 'image')
        yield* media.upload(plaintext, 'video')
        assert.lengthOf(yield* mediaQueries(server), 1)
      }).pipe(withStore),
    )

    it.effect('stamps the media key with the clock', () =>
      Effect.gen(function* () {
        const { media } = yield* start()
        yield* TestClock.adjust(Duration.millis(5_999))
        const uploaded = yield* media.upload(plaintext, 'image')
        assert.strictEqual(uploaded.mediaKeyTimestamp, NOW_S + 5)
      }).pipe(withStore),
    )

    it.effect('picks the CDN path from the media type', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const types: ReadonlyArray<readonly [MediaType, string]> = [
          ['image', '/mms/image'],
          ['sticker', '/mms/image'],
          ['video', '/mms/video'],
          ['audio', '/mms/audio'],
          ['document', '/mms/document'],
          ['history', '/mms/md-app-state'],
        ]
        for (const [type] of types) yield* media.upload(plaintext, type)
        const uploads = yield* cdn.uploads
        assert.deepStrictEqual(
          uploads.map(upload => upload.path),
          types.map(([, path]) => path),
        )
      }).pipe(withStore),
    )

    it.effect('encrypts each type under its own label', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const sticker = yield* media.upload(plaintext, 'sticker')
        const document = yield* media.upload(plaintext, 'document')
        const [stickerUpload, documentUpload] = yield* cdn.uploads
        // A sticker is encrypted like an image, a document like a document.
        assert.isTrue(
          sameBytes(
            stickerUpload?.body,
            MediaCrypto.encryptWithKey(plaintext, sticker.mediaKey, 'image')
              .data,
          ),
        )
        assert.isTrue(
          sameBytes(
            documentUpload?.body,
            MediaCrypto.encryptWithKey(plaintext, document.mediaKey, 'document')
              .data,
          ),
        )
      }).pipe(withStore),
    )

    it.effect(
      'refuses media types that are never uploaded, without any traffic',
      () =>
        Effect.gen(function* () {
          const { server, cdn, media } = yield* start()
          const types: ReadonlyArray<MediaType> = [
            'app-state',
            'image-thumbnail',
            'video-thumbnail',
            'document-thumbnail',
            'link-thumbnail',
          ]
          for (const type of types) {
            assert.strictEqual(
              yield* reasonOf(media.upload(plaintext, type)),
              'Protocol',
              type,
            )
          }
          assert.lengthOf(yield* mediaQueries(server), 0)
          assert.lengthOf(yield* cdn.requests, 0)
        }).pipe(withStore),
    )

    it.effect('uploads an empty blob', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const uploaded = yield* media.upload(new Uint8Array(0), 'document')
        assert.strictEqual(uploaded.fileLength, 0)
        const [upload] = yield* cdn.uploads
        assert.lengthOf(upload?.body ?? [], 26)
      }).pipe(withStore),
    )

    it.effect(
      'moves to the next host when one fails, with a refreshed connection',
      () =>
        Effect.gen(function* () {
          const { server, cdn, media } = yield* start(twoHosts)
          yield* cdn.failNextUpload('mmg-a.test')
          const uploaded = yield* media.upload(plaintext, 'image')

          const uploads = yield* cdn.uploads
          assert.lengthOf(uploads, 1)
          assert.strictEqual(uploads[0]?.hostname, 'mmg-b.test')
          assert.strictEqual(
            uploaded.url,
            `https://mmg-b.test${uploaded.directPath}`,
          )
          const requests = yield* cdn.requests
          assert.deepStrictEqual(
            requests.map(request => new URL(request.url).host),
            TWO_HOSTS,
          )
          // The first query, and the refresh after the failure.
          assert.lengthOf(yield* mediaQueries(server), 2)
        }).pipe(withStore),
    )

    it.effect('posts the same blob to every host it tries', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start(twoHosts)
        yield* cdn.failNextUpload('mmg-a.test')
        const uploaded = yield* media.upload(plaintext, 'image')
        const [upload] = yield* cdn.uploads
        assert.isTrue(sameBytes(upload?.body, uploaded.data))
        const requests = yield* cdn.requests
        const tokens = requests.map(request =>
          new URL(request.url).pathname.split('/').at(-1),
        )
        assert.deepStrictEqual(tokens, [
          MediaCrypto.uploadToken(uploaded.fileEncSha256),
          MediaCrypto.uploadToken(uploaded.fileEncSha256),
        ])
      }).pipe(withStore),
    )

    it.effect(
      'fails with Upload, naming the hosts, when every host fails',
      () =>
        Effect.gen(function* () {
          const { server, cdn, media } = yield* start(twoHosts)
          yield* cdn.failNextUpload('mmg-a.test')
          yield* cdn.failNextUpload('mmg-b.test')
          const error = yield* Effect.flip(media.upload(plaintext, 'image'))
          assert.instanceOf(error, MediaError)
          assert.strictEqual(error.reason, 'Upload')
          assert.include(error.message, 'mmg-a.test')
          assert.include(error.message, 'mmg-b.test')
          assert.include(error.message, 'HTTP 500')
          // The message must not leak the upload token.
          assert.notInclude(error.message, 'test-auth')
          assert.lengthOf(yield* cdn.uploads, 0)
          assert.lengthOf(yield* cdn.requests, 2)
          // The first query and a refresh after each failure.
          assert.lengthOf(yield* mediaQueries(server), 3)
        }).pipe(withStore),
    )

    it.effect('recovers on the next upload after every host failed', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        yield* cdn.failNextUpload('mmg.test')
        assert.strictEqual(
          yield* reasonOf(media.upload(plaintext, 'image')),
          'Upload',
        )
        const uploaded = yield* media.upload(plaintext, 'image')
        assert.lengthOf(yield* cdn.uploads, 1)
        assert.strictEqual(uploaded.fileLength, 1000)
      }).pipe(withStore),
    )

    it.effect('gives up on a host that does not answer in time', () =>
      Effect.gen(function* () {
        const { server, cdn, media } = yield* start({
          ...twoHosts,
          config: { mediaUploadTimeout: Duration.seconds(10) },
        })
        yield* cdn.delayUploads('mmg-a.test', Duration.minutes(5))
        const upload = yield* Effect.forkChild(media.upload(plaintext, 'image'))
        yield* awaitRequests(cdn, 1)
        assert.isUndefined(upload.pollUnsafe())

        yield* TestClock.adjust(Duration.seconds(10))
        const uploaded = yield* Fiber.join(upload)
        const uploads = yield* cdn.uploads
        assert.deepStrictEqual(
          uploads.map(each => each.hostname),
          ['mmg-b.test'],
        )
        assert.strictEqual(
          uploaded.url,
          `https://mmg-b.test${uploaded.directPath}`,
        )
        assert.lengthOf(yield* mediaQueries(server), 2)
      }).pipe(withStore),
    )

    it.effect('waits for a slow host up to the timeout and no longer', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start({
          config: { mediaUploadTimeout: Duration.seconds(10) },
        })
        yield* cdn.delayUploads('mmg.test', Duration.seconds(9))
        const upload = yield* Effect.forkChild(media.upload(plaintext, 'image'))
        yield* awaitRequests(cdn, 1)
        yield* TestClock.adjust(Duration.seconds(9))
        const uploaded = yield* Fiber.join(upload)
        assert.lengthOf(yield* cdn.uploads, 1)
        assert.strictEqual(uploaded.fileLength, 1000)
      }).pipe(withStore),
    )

    it.effect('fails with Upload when the only host times out', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start({
          config: { mediaUploadTimeout: Duration.seconds(10) },
        })
        yield* cdn.delayUploads('mmg.test', Duration.minutes(5))
        const upload = yield* Effect.forkChild(
          Effect.flip(media.upload(plaintext, 'image')),
        )
        yield* awaitRequests(cdn, 1)
        yield* TestClock.adjust(Duration.seconds(10))
        const error = yield* Fiber.join(upload)
        assert.strictEqual(error.reason, 'Upload')
        assert.include(error.message, 'mmg.test')
        assert.include(error.message, '10000ms')
      }).pipe(withStore),
    )

    it.effect('keeps going with the old token when the refresh fails', () =>
      Effect.gen(function* () {
        const { server, cdn, media } = yield* start(twoHosts)
        const calls = yield* Ref.make(0)
        yield* server.handle(isMediaConn, request =>
          Ref.getAndUpdate(calls, n => n + 1).pipe(
            Effect.map(n =>
              Option.some(
                n === 0
                  ? mediaConnResult(request, {
                      auth: 'first',
                      hosts: TWO_HOSTS,
                    })
                  : node('iq', { type: 'error', id: request.attrs.id }, [
                      node('error', { code: '503', text: 'nope' }),
                    ]),
              ),
            ),
          ),
        )
        yield* cdn.failNextUpload('mmg-a.test')
        yield* media.upload(plaintext, 'image')
        const [upload] = yield* cdn.uploads
        assert.strictEqual(upload?.hostname, 'mmg-b.test')
        assert.strictEqual(upload?.auth, 'first')
      }).pipe(withStore),
    )

    it.effect('uses the refreshed token on the next host', () =>
      Effect.gen(function* () {
        const { server, cdn, media } = yield* start(twoHosts)
        const calls = yield* Ref.make(0)
        yield* server.handle(isMediaConn, request =>
          Ref.updateAndGet(calls, n => n + 1).pipe(
            Effect.map(n =>
              Option.some(
                mediaConnResult(request, {
                  auth: `auth-${n}`,
                  hosts: TWO_HOSTS,
                }),
              ),
            ),
          ),
        )
        yield* cdn.failNextUpload('mmg-a.test')
        yield* media.upload(plaintext, 'image')
        const requests = yield* cdn.requests
        assert.deepStrictEqual(
          requests.map(request =>
            new URL(request.url).searchParams.get('auth'),
          ),
          ['auth-1', 'auth-2'],
        )
      }).pipe(withStore),
    )

    it.effect(
      'fails with the media connection error when none can be had',
      () =>
        Effect.gen(function* () {
          const { server, cdn, media } = yield* start()
          yield* server.handle(isMediaConn, request =>
            Effect.succeed(
              Option.some(
                node('iq', { type: 'error', id: request.attrs.id }, [
                  node('error', { code: '401', text: 'not-authorized' }),
                ]),
              ),
            ),
          )
          assert.strictEqual(
            yield* reasonOf(media.upload(plaintext, 'image')),
            'Iq',
          )
          assert.lengthOf(yield* cdn.requests, 0)
        }).pipe(withStore),
    )

    describe('replies', () => {
      const uploadWith = (status: number, body: string) =>
        Effect.gen(function* () {
          const { media } = yield* start({ http: replyWith(status, body) })
          return yield* media.upload(plaintext, 'image')
        }).pipe(withStore)

      it.effect('fills in the url from a bare direct_path', () =>
        Effect.gen(function* () {
          const uploaded = yield* uploadWith(
            200,
            JSON.stringify({ direct_path: '/v/t62.7118-24/9_abc?ccb=11-4' }),
          )
          assert.strictEqual(
            uploaded.directPath,
            '/v/t62.7118-24/9_abc?ccb=11-4',
          )
          assert.strictEqual(
            uploaded.url,
            'https://mmg.test/v/t62.7118-24/9_abc?ccb=11-4',
          )
        }),
      )

      it.effect('derives the direct_path from a bare url', () =>
        Effect.gen(function* () {
          const uploaded = yield* uploadWith(
            200,
            JSON.stringify({
              url: 'https://cdn.test/v/t62.7118-24/9_abc?ccb=11-4#x',
            }),
          )
          assert.strictEqual(
            uploaded.url,
            'https://cdn.test/v/t62.7118-24/9_abc?ccb=11-4#x',
          )
          assert.strictEqual(
            uploaded.directPath,
            '/v/t62.7118-24/9_abc?ccb=11-4',
          )
        }),
      )

      it.effect(
        'keeps both when the reply has both, and ignores extra fields',
        () =>
          Effect.gen(function* () {
            const uploaded = yield* uploadWith(
              200,
              JSON.stringify({
                url: 'https://other.test/v/abc',
                direct_path: '/v/abc',
                meta_hmac: 'beef',
                ts: 1700000000,
                fbid: 123456789,
                surprise: true,
              }),
            )
            assert.strictEqual(uploaded.url, 'https://other.test/v/abc')
            assert.strictEqual(uploaded.directPath, '/v/abc')
          }),
      )

      it.effect('treats an empty url as absent', () =>
        Effect.gen(function* () {
          const uploaded = yield* uploadWith(
            200,
            JSON.stringify({ url: '', direct_path: '/v/abc' }),
          )
          assert.strictEqual(uploaded.url, 'https://mmg.test/v/abc')
        }),
      )

      const unusable: ReadonlyArray<readonly [string, number, string]> = [
        ['an empty object', 200, '{}'],
        ['empty strings', 200, '{"url":"","direct_path":""}'],
        [
          'a direct_path that is not a path',
          200,
          '{"direct_path":"evil.example/x"}',
        ],
        ['a url that is not a URL', 200, '{"url":"not a url"}'],
        ['a body that is not JSON', 200, 'upload ok'],
        ['an empty body', 200, ''],
        ['fields of the wrong type', 200, '{"url":5}'],
        ['a 500 with a good body', 500, '{"direct_path":"/v/abc"}'],
        ['a 403', 403, '{"error":"forbidden"}'],
        ['a 3xx', 302, ''],
      ]
      for (const [name, status, body] of unusable) {
        it.effect(`fails with Upload on ${name}`, () =>
          Effect.gen(function* () {
            const { media } = yield* start({ http: replyWith(status, body) })
            const error = yield* Effect.flip(media.upload(plaintext, 'image'))
            assert.strictEqual(error.reason, 'Upload')
            assert.include(error.message, 'mmg.test')
            assert.notInclude(error.message, 'test-auth')
          }).pipe(withStore),
        )
      }

      it.effect('fails with Upload when the host is unreachable', () =>
        Effect.gen(function* () {
          const { media } = yield* start({ http: unreachable })
          const error = yield* Effect.flip(media.upload(plaintext, 'image'))
          assert.strictEqual(error.reason, 'Upload')
          assert.include(error.message, 'connection refused')
          assert.notInclude(error.message, 'test-auth')
        }).pipe(withStore),
      )
    })
  },
)

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Media download',
  it => {
    const plaintext = filler(1000, 17, 5)
    const DIRECT_PATH = '/v/t62.7118-24/42_abc?ccb=11-4&oh=test'

    /** A blob on the CDN and the reference a message would carry for it. */
    const stored = (type: MediaType, path = DIRECT_PATH) => {
      const encrypted = MediaCrypto.encryptWithKey(plaintext, MEDIA_KEY, type)
      const reference = {
        mediaKey: MEDIA_KEY,
        directPath: path,
        fileSha256: encrypted.fileSha256,
        fileEncSha256: encrypted.fileEncSha256,
        fileLength: BigInt(encrypted.fileLength),
      }
      return { encrypted, reference }
    }

    /** Runs a stream, remembering every chunk it emitted before it ended. */
    const collect = (stream: Stream.Stream<Uint8Array, MediaError>) =>
      Effect.gen(function* () {
        const chunks: Array<Uint8Array> = []
        const outcome = yield* stream.pipe(
          Stream.runForEach(chunk =>
            Effect.sync(() => void chunks.push(chunk)),
          ),
          Effect.result,
        )
        return { chunks, outcome }
      })

    const bytesOf = (chunks: ReadonlyArray<Uint8Array>) => concat(...chunks)

    for (const type of ['image', 'history'] as const) {
      it.effect(`downloads and decrypts ${type} media`, () =>
        Effect.gen(function* () {
          const { cdn, media } = yield* start()
          const { encrypted, reference } = stored(type)
          yield* cdn.put(DIRECT_PATH, encrypted.data)
          const downloaded = yield* media.download(reference, type)
          assert.isTrue(equals(downloaded, plaintext))

          const [request] = yield* cdn.requests
          assert.strictEqual(request?.method, 'GET')
          assert.strictEqual(
            request?.url,
            `https://mmg.whatsapp.net${DIRECT_PATH}`,
          )
          assert.strictEqual(request?.headers.origin, MediaCrypto.MEDIA_ORIGIN)
        }).pipe(withStore),
      )

      it.effect(`streams and decrypts ${type} media`, () =>
        Effect.gen(function* () {
          const { cdn, media } = yield* start()
          const { encrypted, reference } = stored(type)
          yield* cdn.put(DIRECT_PATH, encrypted.data)
          const { chunks, outcome } = yield* collect(
            media.downloadStream(reference, type),
          )
          assert.isTrue(Result.isSuccess(outcome))
          assert.isTrue(equals(bytesOf(chunks), plaintext))
          const [request] = yield* cdn.requests
          assert.strictEqual(request?.headers.origin, MediaCrypto.MEDIA_ORIGIN)
        }).pipe(withStore),
      )
    }

    it.effect('downloads what upload produced', () =>
      Effect.gen(function* () {
        const { media } = yield* start()
        const uploaded = yield* media.upload(plaintext, 'video')
        const reference = {
          mediaKey: uploaded.mediaKey,
          directPath: uploaded.directPath,
          url: uploaded.url,
          fileSha256: uploaded.fileSha256,
          fileEncSha256: uploaded.fileEncSha256,
          fileLength: uploaded.fileLength,
        }
        assert.isTrue(
          equals(yield* media.download(reference, 'video'), plaintext),
        )
        const { chunks } = yield* collect(
          media.downloadStream(reference, 'video'),
        )
        assert.isTrue(equals(bytesOf(chunks), plaintext))
      }).pipe(withStore),
    )

    it.effect('downloads from the configured media host', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start({
          config: { mediaHost: 'cdn.test' },
        })
        const { encrypted, reference } = stored('image')
        yield* cdn.put(DIRECT_PATH, encrypted.data)
        yield* media.download(reference, 'image')
        const [request] = yield* cdn.requests
        assert.strictEqual(request?.url, `https://cdn.test${DIRECT_PATH}`)
      }).pipe(withStore),
    )

    it.effect('downloads from the url when there is no directPath', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const { encrypted, reference } = stored('image')
        const { directPath: _directPath, ...rest } = reference
        yield* cdn.put('/v/only-url?x=1', encrypted.data)
        const withUrl = { ...rest, url: 'https://dl.test/v/only-url?x=1' }
        assert.isTrue(
          equals(yield* media.download(withUrl, 'image'), plaintext),
        )
        const { chunks } = yield* collect(
          media.downloadStream(withUrl, 'image'),
        )
        assert.isTrue(equals(bytesOf(chunks), plaintext))
        const requests = yield* cdn.requests
        assert.deepStrictEqual(
          requests.map(request => request.url),
          ['https://dl.test/v/only-url?x=1', 'https://dl.test/v/only-url?x=1'],
        )
      }).pipe(withStore),
    )

    it.effect('prefers the directPath over the url', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start({
          config: { mediaHost: 'cdn.test' },
        })
        const { encrypted, reference } = stored('image')
        yield* cdn.put(DIRECT_PATH, encrypted.data)
        yield* media.download(
          { ...reference, url: 'https://elsewhere.test/v/other' },
          'image',
        )
        const [request] = yield* cdn.requests
        assert.strictEqual(request?.url, `https://cdn.test${DIRECT_PATH}`)
      }).pipe(withStore),
    )

    it.effect('works without hashes in the reference', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const { encrypted } = stored('image')
        yield* cdn.put(DIRECT_PATH, encrypted.data)
        const downloaded = yield* media.download(
          { mediaKey: MEDIA_KEY, directPath: DIRECT_PATH },
          'image',
        )
        assert.isTrue(equals(downloaded, plaintext))
      }).pipe(withStore),
    )

    it.effect(
      'fails with Protocol, without a request, on an unusable reference',
      () =>
        Effect.gen(function* () {
          const { cdn, media } = yield* start()
          const unusable = [
            { mediaKey: MEDIA_KEY },
            { mediaKey: MEDIA_KEY, directPath: '', url: '' },
            // A directPath that is not a path could point the download elsewhere.
            { mediaKey: MEDIA_KEY, directPath: '.evil.example/x' },
            {
              mediaKey: MEDIA_KEY,
              directPath: '@evil.example/x',
              url: 'https://ok.test/x',
            },
          ]
          for (const reference of unusable) {
            assert.strictEqual(
              yield* reasonOf(media.download(reference, 'image')),
              'Protocol',
            )
            const { outcome, chunks } = yield* collect(
              media.downloadStream(reference, 'image'),
            )
            assert.strictEqual(
              Result.isFailure(outcome) ? outcome.failure.reason : 'ok',
              'Protocol',
            )
            assert.lengthOf(chunks, 0)
          }
          assert.lengthOf(yield* cdn.requests, 0)
        }).pipe(withStore),
    )

    it.effect('fails with Crypto when fileSha256 does not match', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const { encrypted, reference } = stored('image')
        yield* cdn.put(DIRECT_PATH, encrypted.data)
        const wrong = { ...reference, fileSha256: sha256(utf8.encode('other')) }
        const error = yield* Effect.flip(media.download(wrong, 'image'))
        assert.strictEqual(error.reason, 'Crypto')
        assert.include(error.message, 'fileSha256')
        const streamed = yield* collect(media.downloadStream(wrong, 'image'))
        assert.isTrue(Result.isFailure(streamed.outcome))
        assert.strictEqual(
          Result.isFailure(streamed.outcome) && streamed.outcome.failure.reason,
          'Crypto',
        )
      }).pipe(withStore),
    )

    it.effect(
      'fails with Crypto when fileEncSha256 or fileLength do not match',
      () =>
        Effect.gen(function* () {
          const { cdn, media } = yield* start()
          const { encrypted, reference } = stored('image')
          yield* cdn.put(DIRECT_PATH, encrypted.data)
          const wrongEnc = {
            ...reference,
            fileEncSha256: sha256(utf8.encode('x')),
          }
          const wrongLength = { ...reference, fileLength: 999n }
          const wrongLengthNumber = { ...reference, fileLength: 1001 }
          for (const wrong of [wrongEnc, wrongLength, wrongLengthNumber]) {
            assert.strictEqual(
              yield* reasonOf(media.download(wrong, 'image')),
              'Crypto',
            )
          }
        }).pipe(withStore),
    )

    it.effect('fails with Crypto under the wrong media key or type', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const { encrypted, reference } = stored('image')
        yield* cdn.put(DIRECT_PATH, encrypted.data)
        assert.strictEqual(
          yield* reasonOf(
            media.download(
              { ...reference, mediaKey: filler(32, 3, 1) },
              'image',
            ),
          ),
          'Crypto',
        )
        // The HKDF label is part of the key: video keys do not open an image.
        assert.strictEqual(
          yield* reasonOf(media.download(reference, 'video')),
          'Crypto',
        )
      }).pipe(withStore),
    )

    it.effect(
      'fails with Crypto when the stored blob is corrupted or truncated',
      () =>
        Effect.gen(function* () {
          const { cdn, media } = yield* start()
          const { encrypted, reference } = stored('image')
          const { data } = encrypted
          const bad: ReadonlyArray<Uint8Array> = [
            flipByte(data, 100),
            flipByte(data, data.length - 1),
            data.subarray(0, data.length - 16),
            data.subarray(0, 10),
            new Uint8Array(0),
          ]
          for (const [index, body] of bad.entries()) {
            const path = `/v/bad-${index}`
            yield* cdn.put(path, body)
            assert.strictEqual(
              yield* reasonOf(
                media.download({ ...reference, directPath: path }, 'image'),
              ),
              'Crypto',
              `case ${index}`,
            )
          }
        }).pipe(withStore),
    )

    it.effect('fails with Expired on 404 and on 410', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const { encrypted, reference } = stored('image')
        // Never stored: 404.
        assert.strictEqual(
          yield* reasonOf(media.download(reference, 'image')),
          'Expired',
        )
        // Stored, then dropped by the CDN: 410.
        yield* cdn.put(DIRECT_PATH, encrypted.data)
        yield* media.download(reference, 'image')
        yield* cdn.expire(DIRECT_PATH)
        const error = yield* Effect.flip(media.download(reference, 'image'))
        assert.strictEqual(error.reason, 'Expired')
        assert.include(error.message, '410')
      }).pipe(withStore),
    )

    it.effect('fails with Http on other statuses', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const { encrypted, reference } = stored('image')
        for (const status of [500, 503, 403, 401, 301]) {
          const path = `/v/status-${status}`
          yield* cdn.put(path, encrypted.data, { status })
          const error = yield* Effect.flip(
            media.download({ ...reference, directPath: path }, 'image'),
          )
          assert.strictEqual(error.reason, 'Http', `${status}`)
          assert.include(error.message, String(status))
        }
      }).pipe(withStore),
    )

    it.effect('fails with Http when the CDN is unreachable', () =>
      Effect.gen(function* () {
        const { media } = yield* start({ http: unreachable })
        const { reference } = stored('image')
        const error = yield* Effect.flip(media.download(reference, 'image'))
        assert.strictEqual(error.reason, 'Http')
        assert.include(error.message, 'connection refused')
        const streamed = yield* collect(
          media.downloadStream(reference, 'image'),
        )
        assert.strictEqual(
          Result.isFailure(streamed.outcome) && streamed.outcome.failure.reason,
          'Http',
        )
        assert.lengthOf(streamed.chunks, 0)
      }).pipe(withStore),
    )

    it.effect(
      'streams chunked delivery of every size to the same plaintext',
      () =>
        Effect.gen(function* () {
          const { cdn, media } = yield* start()
          const { encrypted, reference } = stored('image')
          for (const chunkSize of [1, 7, 16, 33, 1000]) {
            const path = `/v/chunks-${chunkSize}`
            yield* cdn.put(path, encrypted.data, { chunkSize })
            const { chunks, outcome } = yield* collect(
              media.downloadStream({ ...reference, directPath: path }, 'image'),
            )
            assert.isTrue(Result.isSuccess(outcome), `chunk size ${chunkSize}`)
            assert.isTrue(
              equals(bytesOf(chunks), plaintext),
              `chunk size ${chunkSize}`,
            )
            if (chunkSize < 100) {
              assert.isAbove(chunks.length, 1, `chunk size ${chunkSize}`)
            }
          }
        }).pipe(withStore),
    )

    it.effect(
      'fails a stream at its end when the stored body is corrupted',
      () =>
        Effect.gen(function* () {
          const { cdn, media } = yield* start()
          const { encrypted, reference } = stored('image')
          const path = '/v/corrupt'
          yield* cdn.put(path, flipByte(encrypted.data, 300), { chunkSize: 64 })
          const { chunks, outcome } = yield* collect(
            media.downloadStream({ ...reference, directPath: path }, 'image'),
          )
          assert.isTrue(Result.isFailure(outcome))
          assert.strictEqual(
            Result.isFailure(outcome) && outcome.failure.reason,
            'Crypto',
          )
          // The bad mac is only found at the end, after plaintext was emitted.
          assert.isAbove(chunks.length, 0)
        }).pipe(withStore),
    )

    it.effect('fails a stream on a bad status before it emits anything', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const { encrypted, reference } = stored('image')
        yield* cdn.put('/v/broken', encrypted.data, { status: 500 })
        const gone = yield* collect(media.downloadStream(reference, 'image'))
        const broken = yield* collect(
          media.downloadStream(
            { ...reference, directPath: '/v/broken' },
            'image',
          ),
        )
        yield* cdn.expire('/v/expired')
        const expired = yield* collect(
          media.downloadStream(
            { ...reference, directPath: '/v/expired' },
            'image',
          ),
        )
        const reasons = [gone, broken, expired].map(({ outcome }) =>
          Result.isFailure(outcome) ? outcome.failure.reason : 'ok',
        )
        assert.deepStrictEqual(reasons, ['Expired', 'Http', 'Expired'])
        for (const { chunks } of [gone, broken, expired]) {
          assert.lengthOf(chunks, 0)
        }
      }).pipe(withStore),
    )

    it.effect('requests when the stream runs, once per run', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const { encrypted, reference } = stored('image')
        yield* cdn.put(DIRECT_PATH, encrypted.data)
        const stream = media.downloadStream(reference, 'image')
        assert.lengthOf(yield* cdn.requests, 0)
        yield* collect(stream)
        assert.lengthOf(yield* cdn.requests, 1)
        const second = yield* collect(stream)
        assert.lengthOf(yield* cdn.requests, 2)
        assert.isTrue(equals(bytesOf(second.chunks), plaintext))
      }).pipe(withStore),
    )

    it.effect('downloads an empty file', () =>
      Effect.gen(function* () {
        const { cdn, media } = yield* start()
        const encrypted = MediaCrypto.encryptWithKey(
          new Uint8Array(0),
          MEDIA_KEY,
          'document',
        )
        yield* cdn.put(DIRECT_PATH, encrypted.data)
        const reference = {
          mediaKey: MEDIA_KEY,
          directPath: DIRECT_PATH,
          fileSha256: encrypted.fileSha256,
          fileLength: 0n,
        }
        assert.lengthOf(yield* media.download(reference, 'document'), 0)
        const { chunks, outcome } = yield* collect(
          media.downloadStream(reference, 'document'),
        )
        assert.isTrue(Result.isSuccess(outcome))
        assert.lengthOf(bytesOf(chunks), 0)
      }).pipe(withStore),
    )
  },
)
