import { Crypto, Effect, Layer, Option, Result, Stream } from 'effect'

import { assert, describe, it } from '@effect/vitest'
import { cbc } from '@noble/ciphers/aes.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import { concat, hkdf, hmacSha256, sha256 } from './Crypto'
import * as MediaCrypto from './MediaCrypto'
import type { MediaType } from './MediaCrypto'
import * as F from './fixtures/media-crypto'
import { layerTestCrypto } from './testing/TestCrypto'

const utf8 = new TextEncoder()
const hex = bytesToHex
const fromHex = hexToBytes

type Reason = MediaCrypto.MediaCryptoError['reason']

/** Deterministic filler bytes: the formula the fixtures were generated with. */
const filler = (length: number, mul = 31, add = 7): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (i * mul + add) & 0xff)

const mediaKey = fromHex(F.mediaKey)

/** `data` cut into chunks of `size` bytes (the last one may be shorter). */
const chunked = (data: Uint8Array, size: number): ReadonlyArray<Uint8Array> => {
  const chunks: Array<Uint8Array> = []
  for (let at = 0; at < data.length; at += size) {
    chunks.push(data.subarray(at, at + size))
  }
  return chunks
}

/**
 * Chunks of pseudo-random sizes 0..40, with an empty chunk first and last so
 * every input meets empty chunks.
 */
const irregular = (data: Uint8Array): ReadonlyArray<Uint8Array> => {
  const chunks: Array<Uint8Array> = [new Uint8Array(0)]
  let at = 0
  let state = 12345
  while (at < data.length) {
    state = (state * 1103515245 + 12345) & 0x7fffffff
    const size = (state >>> 8) % 41
    chunks.push(data.subarray(at, at + size))
    at += size
  }
  chunks.push(new Uint8Array(0))
  return chunks
}

const flipByte = (bytes: Uint8Array, index: number): Uint8Array => {
  const copy = Uint8Array.from(bytes)
  const at = index < 0 ? copy.length + index : index
  copy[at] = copy[at]! ^ 0x01
  return copy
}

/** Runs the stream decryptor over `chunks` and keeps success or failure. */
const runStream = (
  chunks: Iterable<Uint8Array>,
  key: Uint8Array,
  type: MediaType,
  expected?: MediaCrypto.ExpectedHashes,
) =>
  Stream.fromIterable(chunks).pipe(
    MediaCrypto.decryptStream(key, type, expected),
    Stream.runCollect,
    Effect.map(parts => concat(...parts)),
    Effect.result,
  )

/** Everything but the bytes: `ok` or the failure reason. */
const outcomeOf = <A>(
  result: Result.Result<A, MediaCrypto.MediaCryptoError>,
): 'ok' | Reason => (Result.isFailure(result) ? result.failure.reason : 'ok')

/** A blob the way the CDN stores it, but with a plaintext we pad ourselves. */
const sealRaw = (raw: Uint8Array, key: Uint8Array, type: MediaType) => {
  const keys = MediaCrypto.deriveKeys(key, type)
  const ciphertext = cbc(keys.cipherKey, keys.iv, {
    disablePadding: true,
  }).encrypt(raw)
  const mac = hmacSha256(keys.macKey, concat(keys.iv, ciphertext)).subarray(
    0,
    10,
  )
  return concat(ciphertext, mac)
}

const vectorPlaintext = (vector: F.EncryptVector): Uint8Array =>
  fromHex(F.plaintexts[vector.plaintext])

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

describe('MediaCrypto keys', () => {
  it('uses the "WhatsApp <Label> Keys" info strings', () => {
    const labels: ReadonlyArray<readonly [MediaType, string]> = [
      ['image', 'WhatsApp Image Keys'],
      ['sticker', 'WhatsApp Image Keys'],
      ['video', 'WhatsApp Video Keys'],
      ['audio', 'WhatsApp Audio Keys'],
      ['document', 'WhatsApp Document Keys'],
      ['history', 'WhatsApp History Keys'],
      ['app-state', 'WhatsApp App State Keys'],
      ['image-thumbnail', 'WhatsApp Image Thumbnail Keys'],
      ['video-thumbnail', 'WhatsApp Video Thumbnail Keys'],
      ['document-thumbnail', 'WhatsApp Document Thumbnail Keys'],
      ['link-thumbnail', 'WhatsApp Link Thumbnail Keys'],
    ]
    for (const [type, info] of labels) {
      assert.strictEqual(MediaCrypto.hkdfInfo(type), info, type)
    }
    assert.strictEqual(
      Object.keys(MediaCrypto.MEDIA_KEY_LABELS).length,
      labels.length,
    )
  })

  it('matches the Node crypto vectors for every label', () => {
    for (const vector of F.keyVectors) {
      assert.strictEqual(MediaCrypto.hkdfInfo(vector.type), vector.info)
      const keys = MediaCrypto.deriveKeys(mediaKey, vector.type)
      assert.strictEqual(hex(keys.iv), vector.iv, `${vector.type} iv`)
      assert.strictEqual(
        hex(keys.cipherKey),
        vector.cipherKey,
        `${vector.type} cipherKey`,
      )
      assert.strictEqual(
        hex(keys.macKey),
        vector.macKey,
        `${vector.type} macKey`,
      )
    }
  })

  it('is HKDF-SHA256 with an all-zero salt, 112 bytes split 16/32/32', () => {
    for (const type of Object.keys(
      MediaCrypto.MEDIA_KEY_LABELS,
    ) as Array<MediaType>) {
      const expanded = hkdf(mediaKey, 112, {
        salt: new Uint8Array(32),
        info: utf8.encode(
          `WhatsApp ${MediaCrypto.MEDIA_KEY_LABELS[type]} Keys`,
        ),
      })
      const keys = MediaCrypto.deriveKeys(mediaKey, type)
      assert.strictEqual(hex(keys.iv), hex(expanded.subarray(0, 16)))
      assert.strictEqual(hex(keys.cipherKey), hex(expanded.subarray(16, 48)))
      assert.strictEqual(hex(keys.macKey), hex(expanded.subarray(48, 80)))
    }
  })

  it('derives different keys per label, except image and sticker', () => {
    const cipherKeyOf = (type: MediaType) =>
      hex(MediaCrypto.deriveKeys(mediaKey, type).cipherKey)
    assert.strictEqual(cipherKeyOf('image'), cipherKeyOf('sticker'))
    assert.notStrictEqual(cipherKeyOf('image'), cipherKeyOf('video'))
    assert.notStrictEqual(cipherKeyOf('image'), cipherKeyOf('image-thumbnail'))
    assert.notStrictEqual(cipherKeyOf('document'), cipherKeyOf('history'))
  })

  it('derives the media retry key', () => {
    const key = MediaCrypto.retryKey(mediaKey)
    assert.strictEqual(key.length, 32)
    assert.strictEqual(hex(key), F.retryKey)
    assert.strictEqual(
      hex(key),
      hex(
        hkdf(mediaKey, 32, {
          salt: new Uint8Array(32),
          info: utf8.encode('WhatsApp Media Retry Notification'),
        }),
      ),
    )
    assert.notStrictEqual(
      hex(MediaCrypto.retryKey(flipByte(mediaKey, 0))),
      F.retryKey,
    )
  })
})

// ---------------------------------------------------------------------------
// Encryption
// ---------------------------------------------------------------------------

describe('MediaCrypto encryption', () => {
  it('reproduces the Node crypto vectors byte for byte', () => {
    assert.strictEqual(F.encryptVectors.length, 9)
    for (const vector of F.encryptVectors) {
      const name = `${vector.type}/${vector.plaintext}`
      const plaintext = vectorPlaintext(vector)
      const encrypted = MediaCrypto.encryptWithKey(
        plaintext,
        mediaKey,
        vector.type,
      )
      assert.strictEqual(hex(encrypted.data), vector.data, name)
      assert.strictEqual(
        hex(encrypted.data.subarray(-10)),
        vector.mac,
        `${name} mac`,
      )
      assert.strictEqual(hex(encrypted.fileSha256), vector.fileSha256, name)
      assert.strictEqual(
        hex(encrypted.fileEncSha256),
        vector.fileEncSha256,
        name,
      )
      assert.strictEqual(encrypted.fileLength, plaintext.length, name)
      assert.strictEqual(hex(encrypted.mediaKey), F.mediaKey, name)
    }
  })

  it('pads to a whole number of blocks and appends a 10-byte mac', () => {
    for (let length = 0; length <= 70; length++) {
      const encrypted = MediaCrypto.encryptWithKey(
        filler(length),
        mediaKey,
        'image',
      )
      assert.strictEqual(
        encrypted.data.length,
        (Math.floor(length / 16) + 1) * 16 + 10,
        `length ${length}`,
      )
    }
  })

  it('does not modify the plaintext or the media key', () => {
    const plaintext = filler(100)
    const key = Uint8Array.from(mediaKey)
    MediaCrypto.encryptWithKey(plaintext, key, 'video')
    assert.strictEqual(hex(plaintext), hex(filler(100)))
    assert.strictEqual(hex(key), F.mediaKey)
  })

  it.effect('uses a fresh random 32-byte key and round-trips', () =>
    Effect.gen(function* () {
      const plaintext = filler(1000)
      const first = yield* MediaCrypto.encrypt(plaintext, 'image')
      const second = yield* MediaCrypto.encrypt(plaintext, 'image')
      assert.strictEqual(first.mediaKey.length, 32)
      assert.notStrictEqual(hex(first.mediaKey), hex(second.mediaKey))
      assert.notStrictEqual(hex(first.data), hex(second.data))
      assert.strictEqual(first.fileLength, 1000)
      assert.strictEqual(hex(first.fileSha256), hex(sha256(plaintext)))
      assert.strictEqual(hex(first.fileEncSha256), hex(sha256(first.data)))

      const expected = {
        fileSha256: first.fileSha256,
        fileEncSha256: first.fileEncSha256,
        fileLength: first.fileLength,
      }
      const oneShot = MediaCrypto.decrypt(
        first.data,
        first.mediaKey,
        'image',
        expected,
      )
      assert.strictEqual(hex(Result.getOrThrow(oneShot)), hex(plaintext))
      const streamed = yield* runStream(
        chunked(first.data, 100),
        first.mediaKey,
        'image',
        expected,
      )
      assert.strictEqual(hex(Result.getOrThrow(streamed)), hex(plaintext))
    }).pipe(Effect.provide(layerTestCrypto)),
  )

  it.effect('encrypts under the key the Crypto service returns', () => {
    const layer = Layer.succeed(
      Crypto.Crypto,
      Crypto.make({
        randomBytes: size => {
          assert.strictEqual(size, 32)
          return Uint8Array.from(mediaKey)
        },
        digest: () => Effect.die('digest is not used by MediaCrypto'),
      }),
    )
    return Effect.gen(function* () {
      for (const vector of F.encryptVectors) {
        const encrypted = yield* MediaCrypto.encrypt(
          vectorPlaintext(vector),
          vector.type,
        )
        assert.strictEqual(hex(encrypted.data), vector.data)
        assert.strictEqual(hex(encrypted.fileEncSha256), vector.fileEncSha256)
      }
    }).pipe(Effect.provide(layer))
  })
})

// ---------------------------------------------------------------------------
// Decryption, one shot
// ---------------------------------------------------------------------------

describe('MediaCrypto.decrypt', () => {
  it('decrypts the Node crypto vectors', () => {
    for (const vector of F.encryptVectors) {
      const decrypted = MediaCrypto.decrypt(
        fromHex(vector.data),
        mediaKey,
        vector.type,
        {
          fileSha256: fromHex(vector.fileSha256),
          fileEncSha256: fromHex(vector.fileEncSha256),
          fileLength: vectorPlaintext(vector).length,
        },
      )
      assert.strictEqual(
        hex(Result.getOrThrow(decrypted)),
        F.plaintexts[vector.plaintext],
        `${vector.type}/${vector.plaintext}`,
      )
    }
  })

  it('round-trips every length around the block boundaries', () => {
    for (let length = 0; length <= 70; length++) {
      const plaintext = filler(length)
      const encrypted = MediaCrypto.encryptWithKey(plaintext, mediaKey, 'audio')
      const decrypted = MediaCrypto.decrypt(encrypted.data, mediaKey, 'audio', {
        fileSha256: encrypted.fileSha256,
        fileEncSha256: encrypted.fileEncSha256,
        fileLength: encrypted.fileLength,
      })
      assert.strictEqual(hex(Result.getOrThrow(decrypted)), hex(plaintext))
    }
  })

  it('does not modify its input', () => {
    const data = fromHex(F.encryptVectors[8]!.data)
    const copy = Uint8Array.from(data)
    Result.getOrThrow(MediaCrypto.decrypt(data, mediaKey, 'history'))
    assert.strictEqual(hex(data), hex(copy))
  })

  it('works on a view that does not start at an aligned offset', () => {
    const vector = F.encryptVectors[2]!
    const data = fromHex(vector.data)
    for (const offset of [1, 2, 3]) {
      const view = concat(new Uint8Array(offset), data).subarray(offset)
      assert.strictEqual(
        hex(
          Result.getOrThrow(MediaCrypto.decrypt(view, mediaKey, vector.type)),
        ),
        F.plaintexts[vector.plaintext],
      )
    }
  })

  it('verifies nothing it was not told about', () => {
    const vector = F.encryptVectors[2]!
    const decrypted = MediaCrypto.decrypt(
      fromHex(vector.data),
      mediaKey,
      vector.type,
      {},
    )
    assert.strictEqual(outcomeOf(decrypted), 'ok')
  })
})

// ---------------------------------------------------------------------------
// Failure cases, shared by decrypt and decryptStream
// ---------------------------------------------------------------------------

interface FailureCase {
  readonly name: string
  readonly data: Uint8Array
  readonly reason: Reason
  readonly key?: Uint8Array
  readonly type?: MediaType
  readonly expected?: MediaCrypto.ExpectedHashes
}

const documentVector = (name: F.PlaintextName): F.EncryptVector =>
  F.encryptVectors.find(
    vector => vector.type === 'document' && vector.plaintext === name,
  )!

const longDocument = fromHex(documentVector('long').data)
const shortDocument = fromHex(documentVector('short').data)
const emptyDocument = fromHex(documentVector('empty').data)

/** Raw plaintext blocks whose last block is not valid PKCS#7. */
const brokenPaddings: ReadonlyArray<readonly [string, Uint8Array]> = [
  ['a zero padding byte', concat(filler(15), Uint8Array.of(0x00))],
  ['a padding byte above 16', concat(filler(15), Uint8Array.of(0x11))],
  [
    'padding bytes that differ',
    concat(filler(12), Uint8Array.of(0x01, 0x02, 0x03, 0x04)),
  ],
  [
    'only the last of two padding bytes',
    concat(filler(14), Uint8Array.of(0x01, 0x02)),
  ],
  [
    'a bad final block after good blocks',
    concat(filler(47), Uint8Array.of(0x00)),
  ],
]

const failureCases: ReadonlyArray<FailureCase> = [
  // Length
  { name: 'no input', data: new Uint8Array(0), reason: 'InvalidLength' },
  { name: 'one byte', data: Uint8Array.of(1), reason: 'InvalidLength' },
  {
    name: 'a mac without any ciphertext',
    data: longDocument.subarray(-10),
    reason: 'InvalidLength',
  },
  {
    name: 'one byte short of one block and a mac',
    data: shortDocument.subarray(0, 25),
    reason: 'InvalidLength',
  },
  {
    name: 'a byte too many',
    data: concat(longDocument, Uint8Array.of(0)),
    reason: 'InvalidLength',
  },
  {
    name: 'a byte too few',
    data: longDocument.subarray(1),
    reason: 'InvalidLength',
  },
  {
    name: 'a byte inserted before the mac',
    data: concat(
      longDocument.subarray(0, -10),
      Uint8Array.of(0),
      longDocument.subarray(-10),
    ),
    reason: 'InvalidLength',
  },
  // Mac
  {
    name: 'the smallest valid length with a wrong mac',
    data: new Uint8Array(26),
    reason: 'InvalidMac',
  },
  {
    name: 'the last mac byte flipped',
    data: flipByte(longDocument, -1),
    reason: 'InvalidMac',
  },
  {
    name: 'the first mac byte flipped',
    data: flipByte(longDocument, -10),
    reason: 'InvalidMac',
  },
  {
    name: 'the first ciphertext byte flipped',
    data: flipByte(longDocument, 0),
    reason: 'InvalidMac',
  },
  {
    name: 'a middle ciphertext byte flipped',
    data: flipByte(longDocument, 500),
    reason: 'InvalidMac',
  },
  {
    name: 'the last ciphertext byte flipped',
    data: flipByte(longDocument, -11),
    reason: 'InvalidMac',
  },
  {
    name: 'a short blob with a ciphertext byte flipped',
    data: flipByte(shortDocument, 3),
    reason: 'InvalidMac',
  },
  {
    name: 'an empty plaintext with the mac flipped',
    data: flipByte(emptyDocument, -3),
    reason: 'InvalidMac',
  },
  {
    name: 'the wrong media key',
    data: longDocument,
    key: flipByte(mediaKey, 31),
    reason: 'InvalidMac',
  },
  {
    name: 'the wrong media type',
    data: longDocument,
    type: 'video',
    reason: 'InvalidMac',
  },
  // Padding, behind a valid mac
  ...brokenPaddings.map(([name, raw]): FailureCase => ({
    name: `${name} behind a valid mac`,
    data: sealRaw(raw, mediaKey, 'document'),
    reason: 'InvalidPadding',
  })),
  // Hashes and length the message promised
  {
    name: 'a wrong fileSha256',
    data: longDocument,
    expected: {
      fileSha256: flipByte(fromHex(documentVector('long').fileSha256), 0),
    },
    reason: 'HashMismatch',
  },
  {
    name: 'a wrong fileEncSha256',
    data: longDocument,
    expected: {
      fileEncSha256: flipByte(
        fromHex(documentVector('long').fileEncSha256),
        31,
      ),
    },
    reason: 'HashMismatch',
  },
  {
    name: 'a fileSha256 of the wrong size',
    data: longDocument,
    expected: {
      fileSha256: fromHex(documentVector('long').fileSha256).subarray(1),
    },
    reason: 'HashMismatch',
  },
  {
    name: 'a fileLength that is one too many',
    data: longDocument,
    expected: { fileLength: 1001 },
    reason: 'HashMismatch',
  },
  {
    name: 'a fileLength that is one too few (bigint)',
    data: longDocument,
    expected: { fileLength: 999n },
    reason: 'HashMismatch',
  },
  {
    name: 'a fileLength for an empty plaintext that is not zero',
    data: emptyDocument,
    expected: { fileLength: 1 },
    reason: 'HashMismatch',
  },
  {
    name: 'the hashes of another blob',
    data: shortDocument,
    expected: {
      fileSha256: fromHex(documentVector('long').fileSha256),
      fileEncSha256: fromHex(documentVector('long').fileEncSha256),
    },
    reason: 'HashMismatch',
  },
  // The first failure wins, in the documented order
  {
    name: 'a wrong mac and a wrong fileEncSha256',
    data: flipByte(longDocument, -1),
    expected: {
      fileEncSha256: flipByte(fromHex(documentVector('long').fileEncSha256), 0),
    },
    reason: 'InvalidMac',
  },
  {
    name: 'broken padding and a wrong fileLength',
    data: sealRaw(brokenPaddings[0]![1], mediaKey, 'document'),
    expected: { fileLength: 12345 },
    reason: 'InvalidPadding',
  },
  {
    name: 'a wrong length and wrong hashes',
    data: longDocument.subarray(1),
    expected: { fileSha256: new Uint8Array(32), fileLength: 1 },
    reason: 'InvalidLength',
  },
]

const reasonsOfDecrypt = (testCase: FailureCase) =>
  outcomeOf(
    MediaCrypto.decrypt(
      testCase.data,
      testCase.key ?? mediaKey,
      testCase.type ?? 'document',
      testCase.expected,
    ),
  )

describe('MediaCrypto.decrypt failures', () => {
  for (const testCase of failureCases) {
    it(`fails with ${testCase.reason} for ${testCase.name}`, () => {
      assert.strictEqual(reasonsOfDecrypt(testCase), testCase.reason)
    })
  }

  it('accepts a correct padding block built with the derived keys', () => {
    const raw = concat(filler(15), Uint8Array.of(0x01))
    const decrypted = MediaCrypto.decrypt(
      sealRaw(raw, mediaKey, 'document'),
      mediaKey,
      'document',
    )
    assert.strictEqual(hex(Result.getOrThrow(decrypted)), hex(filler(15)))
  })

  it('accepts the expected hashes and lengths (number and bigint)', () => {
    const vector = documentVector('long')
    const hashes = {
      fileSha256: fromHex(vector.fileSha256),
      fileEncSha256: fromHex(vector.fileEncSha256),
    }
    for (const fileLength of [1000, 1000n]) {
      const decrypted = MediaCrypto.decrypt(
        longDocument,
        mediaKey,
        'document',
        { ...hashes, fileLength },
      )
      assert.strictEqual(outcomeOf(decrypted), 'ok')
    }
  })

  it('carries a message that names the problem', () => {
    const failure = (reason: Reason) => {
      const found = failureCases.find(testCase => testCase.reason === reason)!
      const result = MediaCrypto.decrypt(
        found.data,
        found.key ?? mediaKey,
        found.type ?? 'document',
        found.expected,
      )
      assert.isTrue(Result.isFailure(result))
      return Result.isFailure(result) ? result.failure : undefined
    }
    for (const reason of [
      'InvalidLength',
      'InvalidMac',
      'InvalidPadding',
      'HashMismatch',
    ] as const) {
      const error = failure(reason)!
      assert.strictEqual(error._tag, 'MediaCryptoError')
      assert.strictEqual(error.reason, reason)
      assert.isAbove(error.message.length, 0)
    }
  })
})

// ---------------------------------------------------------------------------
// Decryption, streaming
// ---------------------------------------------------------------------------

describe('MediaCrypto.decryptStream', () => {
  const chunkSizes = [1, 7, 16, 17, 1000] as const

  for (const size of chunkSizes) {
    it.effect(`decrypts the vectors in chunks of ${size} bytes`, () =>
      Effect.gen(function* () {
        for (const vector of F.encryptVectors) {
          const result = yield* runStream(
            chunked(fromHex(vector.data), size),
            mediaKey,
            vector.type,
            {
              fileSha256: fromHex(vector.fileSha256),
              fileEncSha256: fromHex(vector.fileEncSha256),
              fileLength: BigInt(vectorPlaintext(vector).length),
            },
          )
          assert.strictEqual(
            hex(Result.getOrThrow(result)),
            F.plaintexts[vector.plaintext],
            `${vector.type}/${vector.plaintext}`,
          )
        }
      }),
    )
  }

  it.effect('decrypts the vectors delivered as one chunk', () =>
    Effect.gen(function* () {
      for (const vector of F.encryptVectors) {
        const result = yield* runStream(
          [fromHex(vector.data)],
          mediaKey,
          vector.type,
        )
        assert.strictEqual(
          hex(Result.getOrThrow(result)),
          F.plaintexts[vector.plaintext],
        )
      }
    }),
  )

  it.effect(
    'decrypts input split at irregular points, empty chunks included',
    () =>
      Effect.gen(function* () {
        for (const vector of F.encryptVectors) {
          const chunks = irregular(fromHex(vector.data))
          assert.isTrue(chunks.some(chunk => chunk.length === 0))
          const result = yield* runStream(chunks, mediaKey, vector.type)
          assert.strictEqual(
            hex(Result.getOrThrow(result)),
            F.plaintexts[vector.plaintext],
          )
        }
      }),
  )

  it.effect('matches the one-shot decrypt for every plaintext length', () =>
    Effect.gen(function* () {
      for (let length = 0; length <= 70; length++) {
        const plaintext = filler(length)
        const { data } = MediaCrypto.encryptWithKey(
          plaintext,
          mediaKey,
          'video',
        )
        for (const size of [1, 16, 17, data.length]) {
          const result = yield* runStream(
            chunked(data, size),
            mediaKey,
            'video',
          )
          assert.strictEqual(
            hex(Result.getOrThrow(result)),
            hex(plaintext),
            `length ${length}, chunks of ${size}`,
          )
        }
      }
    }),
  )

  it.effect('accepts chunks that are views at unaligned offsets', () =>
    Effect.gen(function* () {
      const vector = F.encryptVectors[2]!
      const data = fromHex(vector.data)
      for (const offset of [1, 2, 3]) {
        const padded = concat(new Uint8Array(offset), data)
        const view = padded.subarray(offset)
        const whole = yield* runStream([view], mediaKey, vector.type)
        assert.strictEqual(
          hex(Result.getOrThrow(whole)),
          F.plaintexts[vector.plaintext],
        )
        const pieces = yield* runStream(
          chunked(view, 33),
          mediaKey,
          vector.type,
        )
        assert.strictEqual(
          hex(Result.getOrThrow(pieces)),
          F.plaintexts[vector.plaintext],
        )
      }
    }),
  )

  it.effect('does not modify the chunks it is given', () =>
    Effect.gen(function* () {
      const data = Uint8Array.from(longDocument)
      yield* runStream(chunked(data, 29), mediaKey, 'document')
      assert.strictEqual(hex(data), hex(longDocument))
    }),
  )

  it.effect('does not keep a reference to a chunk the source reuses', () =>
    Effect.gen(function* () {
      const size = 17
      const buffer = new Uint8Array(size)
      function* reusing() {
        for (let at = 0; at < longDocument.length; at += size) {
          const piece = longDocument.subarray(at, at + size)
          buffer.fill(0xee)
          buffer.set(piece)
          yield buffer.subarray(0, piece.length)
        }
      }
      const result = yield* Stream.fromIterable(reusing(), {
        chunkSize: 1,
      }).pipe(
        MediaCrypto.decryptStream(mediaKey, 'document'),
        Stream.runCollect,
        Effect.map(parts => concat(...parts)),
      )
      assert.strictEqual(hex(result), F.plaintexts.long)
    }),
  )

  it.effect('gives each run of the same stream its own state', () =>
    Effect.gen(function* () {
      const stream = Stream.fromIterable(chunked(longDocument, 50)).pipe(
        MediaCrypto.decryptStream(mediaKey, 'document'),
      )
      for (let run = 0; run < 3; run++) {
        const parts = yield* Stream.runCollect(stream)
        assert.strictEqual(hex(concat(...parts)), F.plaintexts.long)
      }
    }),
  )

  it.effect('never emits an empty chunk', () =>
    Effect.gen(function* () {
      for (const vector of F.encryptVectors) {
        const parts = yield* Stream.fromIterable(
          irregular(fromHex(vector.data)),
        ).pipe(
          MediaCrypto.decryptStream(mediaKey, vector.type),
          Stream.runCollect,
        )
        assert.isTrue(parts.every(part => part.length > 0))
      }
    }),
  )

  it.effect('fails with InvalidLength for an empty stream', () =>
    Effect.gen(function* () {
      const none = yield* runStream([], mediaKey, 'image')
      assert.strictEqual(outcomeOf(none), 'InvalidLength')
      const onlyEmpty = yield* runStream(
        [new Uint8Array(0), new Uint8Array(0)],
        mediaKey,
        'image',
      )
      assert.strictEqual(outcomeOf(onlyEmpty), 'InvalidLength')
    }),
  )

  it.effect('propagates an error of the source and skips verification', () =>
    Effect.gen(function* () {
      const result = yield* Stream.fromIterable(
        chunked(longDocument.subarray(0, 300), 40),
      ).pipe(
        Stream.concat(Stream.fail('network down' as const)),
        MediaCrypto.decryptStream(mediaKey, 'document'),
        Stream.runCollect,
        Effect.flip,
      )
      assert.strictEqual(result, 'network down')
    }),
  )

  describe('failures', () => {
    const chunkings: ReadonlyArray<
      readonly [string, (data: Uint8Array) => ReadonlyArray<Uint8Array>]
    > = [
      ['one byte at a time', data => chunked(data, 1)],
      ['chunks of 17 bytes', data => chunked(data, 17)],
      ['irregular chunks', irregular],
      ['a single chunk', data => [data]],
    ]

    for (const [chunking, split] of chunkings) {
      it.effect(`match decrypt, fed as ${chunking}`, () =>
        Effect.gen(function* () {
          for (const testCase of failureCases) {
            const result = yield* runStream(
              split(testCase.data),
              testCase.key ?? mediaKey,
              testCase.type ?? 'document',
              testCase.expected,
            )
            assert.strictEqual(
              outcomeOf(result),
              testCase.reason,
              testCase.name,
            )
          }
        }),
      )
    }

    it.effect('agree with decrypt on every truncation of a valid blob', () =>
      Effect.gen(function* () {
        const data = fromHex(documentVector('long').data)
        for (let length = 0; length <= 120; length++) {
          const cut = data.subarray(0, length)
          const streamed = yield* runStream(
            chunked(cut, 13),
            mediaKey,
            'document',
          )
          assert.strictEqual(
            outcomeOf(streamed),
            outcomeOf(MediaCrypto.decrypt(cut, mediaKey, 'document')),
            `truncated to ${length}`,
          )
        }
      }),
    )

    it.effect('agree with decrypt on arbitrary bytes of every length', () =>
      Effect.gen(function* () {
        for (let length = 0; length <= 100; length++) {
          const garbage = filler(length, 13, 5)
          const streamed = yield* runStream(
            chunked(garbage, 9),
            mediaKey,
            'image',
          )
          assert.strictEqual(
            outcomeOf(streamed),
            outcomeOf(MediaCrypto.decrypt(garbage, mediaKey, 'image')),
            `length ${length}`,
          )
        }
      }),
    )

    it.effect('still fail the stream after releasing earlier plaintext', () =>
      Effect.gen(function* () {
        // The first 1000 ciphertext bytes decrypt fine; only the mac is wrong.
        const tampered = flipByte(longDocument, -1)
        const seen: Array<Uint8Array> = []
        const error = yield* Stream.fromIterable(chunked(tampered, 100)).pipe(
          MediaCrypto.decryptStream(mediaKey, 'document'),
          Stream.tap(part =>
            Effect.sync(() => {
              seen.push(part)
            }),
          ),
          Stream.runDrain,
          Effect.flip,
        )
        assert.strictEqual(error.reason, 'InvalidMac')
        assert.isAbove(seen.length, 0)
        // What was released is real plaintext, but never the withheld tail.
        const released = concat(...seen)
        assert.strictEqual(
          hex(released),
          F.plaintexts.long.slice(0, released.length * 2),
        )
        assert.isBelow(released.length, 1000)
      }),
    )
  })

  describe('laziness', () => {
    const MIB = 1 << 20
    const CHUNK = 4096

    const bigPlaintext = filler(MIB, 131, 17)
    const big = MediaCrypto.encryptWithKey(bigPlaintext, mediaKey, 'video')

    /** The big blob as 4 KiB chunks, counting how many bytes were pulled. */
    const counting = () => {
      const state = { pulled: 0, chunks: 0 }
      function* source() {
        for (let at = 0; at < big.data.length; at += CHUNK) {
          const chunk = big.data.subarray(at, at + CHUNK)
          state.pulled += chunk.length
          state.chunks += 1
          yield chunk
        }
      }
      return { state, stream: Stream.fromIterable(source(), { chunkSize: 1 }) }
    }

    it.effect('decrypts 1 MiB in 4 KiB chunks', () =>
      Effect.gen(function* () {
        const { stream } = counting()
        const parts = yield* stream.pipe(
          MediaCrypto.decryptStream(mediaKey, 'video', {
            fileSha256: big.fileSha256,
            fileEncSha256: big.fileEncSha256,
            fileLength: big.fileLength,
          }),
          Stream.runCollect,
        )
        assert.strictEqual(hex(concat(...parts)), hex(bigPlaintext))
        assert.strictEqual(
          hex(
            Result.getOrThrow(MediaCrypto.decrypt(big.data, mediaKey, 'video')),
          ),
          hex(bigPlaintext),
        )
      }),
    )

    it.effect('releases the first plaintext without reading the rest', () =>
      Effect.gen(function* () {
        const { state, stream } = counting()
        const first = yield* stream.pipe(
          MediaCrypto.decryptStream(mediaKey, 'video'),
          Stream.take(1),
          Stream.runCollect,
        )
        assert.strictEqual(first.length, 1)
        // 4096 bytes in, minus the 26 held back, rounded down to blocks.
        assert.strictEqual(first[0]!.length, 4064)
        assert.strictEqual(hex(first[0]!), hex(bigPlaintext.subarray(0, 4064)))
        assert.isAtMost(state.chunks, 2)
        assert.isBelow(state.pulled, MIB / 100)
      }),
    )

    it.effect('always holds back at least the mac and the last block', () =>
      Effect.gen(function* () {
        const { state, stream } = counting()
        let released = 0
        let worstLead = Number.POSITIVE_INFINITY
        yield* stream.pipe(
          MediaCrypto.decryptStream(mediaKey, 'video'),
          Stream.tap(part =>
            Effect.sync(() => {
              released += part.length
              worstLead = Math.min(worstLead, state.pulled - released)
            }),
          ),
          Stream.runDrain,
        )
        // Output never gets closer than 26 bytes to what has been read.
        assert.isAtLeast(worstLead, 26)
        assert.strictEqual(released, MIB)
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

const abcHash = sha256(utf8.encode('abc'))
const abcToken = 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0'

describe('MediaCrypto URLs', () => {
  it('names an upload with base64url, no padding', () => {
    // Standard base64 of this hash is ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=
    assert.strictEqual(MediaCrypto.uploadToken(abcHash), abcToken)
    const plus = new Uint8Array(32)
    plus[0] = 0xf8 // base64 "+AAA...="
    assert.strictEqual(MediaCrypto.uploadToken(plus), `-${'A'.repeat(42)}`)
    // base64 "////...8="
    assert.strictEqual(
      MediaCrypto.uploadToken(new Uint8Array(32).fill(0xff)),
      `${'_'.repeat(42)}8`,
    )
    for (const hash of [abcHash, plus, new Uint8Array(32).fill(0xff)]) {
      assert.match(MediaCrypto.uploadToken(hash), /^[A-Za-z0-9_-]{43}$/)
    }
  })

  it('has an upload path for the uploadable types only', () => {
    const paths: ReadonlyArray<readonly [MediaType, string | undefined]> = [
      ['image', '/mms/image'],
      ['sticker', '/mms/image'],
      ['video', '/mms/video'],
      ['audio', '/mms/audio'],
      ['document', '/mms/document'],
      ['history', '/mms/md-app-state'],
      ['app-state', undefined],
      ['image-thumbnail', undefined],
      ['video-thumbnail', undefined],
      ['document-thumbnail', undefined],
      ['link-thumbnail', undefined],
    ]
    for (const [type, path] of paths) {
      assert.strictEqual(
        Option.getOrUndefined(MediaCrypto.uploadPath(type)),
        path,
        type,
      )
      assert.strictEqual(MediaCrypto.UPLOAD_PATHS[type], path, type)
    }
    assert.strictEqual(
      Object.keys(MediaCrypto.UPLOAD_PATHS).length,
      paths.filter(([, path]) => path !== undefined).length,
    )
  })

  it('builds the upload URL from host, path, token and auth', () => {
    assert.strictEqual(
      Option.getOrUndefined(
        MediaCrypto.uploadUrl({
          hostname: 'mmg.whatsapp.net',
          type: 'image',
          fileEncSha256: abcHash,
          auth: 'plainAuth',
        }),
      ),
      `https://mmg.whatsapp.net/mms/image/${abcToken}?auth=plainAuth&token=${abcToken}`,
    )
    assert.strictEqual(
      Option.getOrUndefined(
        MediaCrypto.uploadUrl({
          hostname: 'upload-lax3-1.fna.whatsapp.net',
          type: 'history',
          fileEncSha256: abcHash,
          auth: 'x',
        }),
      ),
      `https://upload-lax3-1.fna.whatsapp.net/mms/md-app-state/${abcToken}?auth=x&token=${abcToken}`,
    )
  })

  it('URI-encodes the auth string', () => {
    assert.strictEqual(
      Option.getOrUndefined(
        MediaCrypto.uploadUrl({
          hostname: 'mmg.test',
          type: 'document',
          fileEncSha256: abcHash,
          auth: 'ab+cd/ef==&x=1 y',
        }),
      ),
      `https://mmg.test/mms/document/${abcToken}?auth=ab%2Bcd%2Fef%3D%3D%26x%3D1%20y&token=${abcToken}`,
    )
  })

  it('has no upload URL for types that are never uploaded', () => {
    for (const type of [
      'app-state',
      'image-thumbnail',
      'video-thumbnail',
      'document-thumbnail',
      'link-thumbnail',
    ] as const) {
      assert.isTrue(
        Option.isNone(
          MediaCrypto.uploadUrl({
            hostname: 'mmg.whatsapp.net',
            type,
            fileEncSha256: abcHash,
            auth: 'a',
          }),
        ),
        type,
      )
    }
  })

  it('downloads a directPath from the default host', () => {
    assert.strictEqual(MediaCrypto.DEFAULT_MEDIA_HOST, 'mmg.whatsapp.net')
    assert.strictEqual(MediaCrypto.MEDIA_ORIGIN, 'https://web.whatsapp.com')
    assert.strictEqual(
      Option.getOrUndefined(
        MediaCrypto.downloadUrl({
          directPath: '/v/t62.7118-24/12345_abc?ccb=11-4&oh=01_x&oe=65',
        }),
      ),
      'https://mmg.whatsapp.net/v/t62.7118-24/12345_abc?ccb=11-4&oh=01_x&oe=65',
    )
  })

  it('lets the directPath win over the url, on any host', () => {
    const reference = {
      directPath: '/v/t62.7118-24/1_a',
      url: 'https://other.example/old/path',
    }
    assert.strictEqual(
      Option.getOrUndefined(MediaCrypto.downloadUrl(reference)),
      'https://mmg.whatsapp.net/v/t62.7118-24/1_a',
    )
    assert.strictEqual(
      Option.getOrUndefined(MediaCrypto.downloadUrl(reference, 'mmg.test')),
      'https://mmg.test/v/t62.7118-24/1_a',
    )
  })

  it('falls back to the url without a directPath', () => {
    const url = 'https://mmg.whatsapp.net/d/f/abc.enc'
    assert.strictEqual(
      Option.getOrUndefined(MediaCrypto.downloadUrl({ url })),
      url,
    )
    assert.strictEqual(
      Option.getOrUndefined(MediaCrypto.downloadUrl({ url, directPath: '' })),
      url,
    )
    assert.strictEqual(
      Option.getOrUndefined(
        MediaCrypto.downloadUrl({ url, directPath: undefined }, 'ignored.test'),
      ),
      url,
    )
  })

  it('has no download URL when the message names none', () => {
    assert.isTrue(Option.isNone(MediaCrypto.downloadUrl({})))
    assert.isTrue(
      Option.isNone(MediaCrypto.downloadUrl({ url: '', directPath: '' })),
    )
    assert.isTrue(
      Option.isNone(
        MediaCrypto.downloadUrl({ url: undefined, directPath: undefined }),
      ),
    )
  })

  it('refuses a directPath that is not a path, instead of changing host', () => {
    for (const directPath of [
      '.evil.example/x',
      '@evil.example/x',
      'v/t62/x',
      'https://evil.example/x',
    ]) {
      assert.isTrue(
        Option.isNone(
          MediaCrypto.downloadUrl({
            directPath,
            url: 'https://mmg.whatsapp.net/fallback',
          }),
        ),
        directPath,
      )
    }
  })
})
