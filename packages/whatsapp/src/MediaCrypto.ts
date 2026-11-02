/**
 * Media encryption: how WhatsApp encrypts images, videos, audio, documents,
 * stickers and history-sync blobs before they go to the media CDN, and the
 * URL arithmetic that goes with it.
 *
 * Every media blob has its own random 32-byte `mediaKey`, carried inside the
 * (Signal-encrypted) message that references the blob. The key is stretched
 * with HKDF into an IV, an AES-256 key and an HMAC key, the plaintext is
 * encrypted with AES-256-CBC, and the first 10 bytes of an HMAC over
 * `iv || ciphertext` are appended. The CDN stores `ciphertext || mac` and never
 * sees the key.
 *
 * Everything here is plain synchronous code over `Uint8Array`, except
 * {@link encrypt}, which needs randomness from `SecureRandom.SecureRandom`, and
 * {@link decryptStream}, which is a `Stream` transformation. Decryption
 * returns a `Result` with a {@link MediaCryptoError}; nothing throws on
 * untrusted input.
 *
 * Verification order. {@link decrypt} and {@link decryptStream} check, in this
 * order: the length (`InvalidLength`), the mac (`InvalidMac`), the padding
 * (`InvalidPadding`), then the {@link ExpectedHashes} that were supplied
 * (`HashMismatch`: `fileEncSha256`, `fileSha256`, `fileLength`). The first
 * failure wins, so both functions report the same error for the same input.
 *
 * @module
 */
import { Effect, Option, Result, Schema, Stream } from 'effect'
import { SecureRandom } from 'effect/crypto'
import { Base64Url } from 'effect/encoding'

import { cbc } from '@noble/ciphers/aes.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js'

import {
  aesCbcDecrypt,
  aesCbcEncrypt,
  concat,
  equals,
  hkdf,
  randomBytes,
  sha256,
} from './Crypto'

// ---------------------------------------------------------------------------
// Types and constants
// ---------------------------------------------------------------------------

/**
 * The kinds of media blob WhatsApp encrypts. The type selects the HKDF label
 * ({@link MEDIA_KEY_LABELS}) and, for the types a companion uploads, the CDN
 * path ({@link UPLOAD_PATHS}).
 */
export type MediaType =
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'sticker'
  | 'history'
  | 'app-state'
  | 'image-thumbnail'
  | 'video-thumbnail'
  | 'document-thumbnail'
  | 'link-thumbnail'

/** The `Origin` header the media CDN expects on uploads and downloads. */
export const MEDIA_ORIGIN = 'https://web.whatsapp.com'

/** The CDN host that serves a `directPath` when the message names no other. */
export const DEFAULT_MEDIA_HOST = 'mmg.whatsapp.net'

/**
 * The `<Label>` of the HKDF info string `"WhatsApp <Label> Keys"`, by media
 * type. Stickers are encrypted like images and GIFs like videos.
 */
export const MEDIA_KEY_LABELS: Readonly<Record<MediaType, string>> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  document: 'Document',
  sticker: 'Image',
  history: 'History',
  'app-state': 'App State',
  'image-thumbnail': 'Image Thumbnail',
  'video-thumbnail': 'Video Thumbnail',
  'document-thumbnail': 'Document Thumbnail',
  'link-thumbnail': 'Link Thumbnail',
}

/**
 * The CDN upload path by media type. Only the types a companion device
 * uploads have one: thumbnails travel inline in the message and app-state
 * blobs are uploaded by the primary phone.
 */
export const UPLOAD_PATHS: Readonly<Partial<Record<MediaType, string>>> = {
  image: '/mms/image',
  sticker: '/mms/image',
  video: '/mms/video',
  audio: '/mms/audio',
  document: '/mms/document',
  history: '/mms/md-app-state',
}

/** Length of the random media key. */
const MEDIA_KEY_LENGTH = 32

/** Bytes HKDF produces from the media key; the last 32 are unused. */
const EXPANDED_KEY_LENGTH = 112

const IV_LENGTH = 16
const CIPHER_KEY_END = 48
const MAC_KEY_END = 80

/** AES block size, which is also the size of the CBC IV. */
const BLOCK_LENGTH = 16

/** The mac is the first 10 bytes of the HMAC-SHA256. */
const MAC_LENGTH = 10

/**
 * The smallest valid `ciphertext || mac`: CBC with PKCS#7 padding always
 * produces at least one block, even for an empty plaintext.
 */
const MIN_ENCRYPTED_LENGTH = BLOCK_LENGTH + MAC_LENGTH

const RETRY_KEY_INFO = 'WhatsApp Media Retry Notification'
const RETRY_KEY_LENGTH = 32

const EMPTY = new Uint8Array(0)

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * A media blob could not be decrypted or failed verification. `InvalidLength`
 * means the input cannot be `ciphertext || mac` (shorter than one block plus
 * the mac, or a ciphertext that is not a whole number of blocks),
 * `InvalidMac` that the mac does not authenticate the ciphertext under this
 * media key, `InvalidPadding` that the MAC-verified plaintext has broken
 * PKCS#7 padding, and `HashMismatch` that a hash or length the message
 * promised ({@link ExpectedHashes}) disagrees with what was decrypted.
 */
export class MediaCryptoError extends Schema.TaggedError<MediaCryptoError>()(
  'MediaCryptoError',
  {
    reason: Schema.Literals([
      'InvalidLength',
      'InvalidMac',
      'InvalidPadding',
      'HashMismatch',
    ]),
    message: Schema.String,
  },
) {}

const failure = (
  reason: MediaCryptoError['reason'],
  message: string,
): Result.Result<never, MediaCryptoError> =>
  Result.fail(new MediaCryptoError({ reason, message }))

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/** The three secrets a media key expands into. */
export interface MediaKeys {
  /** The AES-CBC initialisation vector (16 bytes), also the start of the MAC input. */
  readonly iv: Uint8Array
  /** The AES-256 key (32 bytes). */
  readonly cipherKey: Uint8Array
  /** The HMAC-SHA256 key (32 bytes). */
  readonly macKey: Uint8Array
}

/**
 * The HKDF `info` string for a media type, `"WhatsApp <Label> Keys"`
 * (`"WhatsApp Image Keys"`, `"WhatsApp App State Keys"`, ...).
 */
export const hkdfInfo = (type: MediaType): string =>
  `WhatsApp ${MEDIA_KEY_LABELS[type]} Keys`

/**
 * Expands a media key into the IV, cipher key and MAC key of a media blob:
 * `HKDF-SHA256(mediaKey, salt = none, info = hkdfInfo(type), 112 bytes)`
 * split as `iv = [0, 16)`, `cipherKey = [16, 48)`, `macKey = [48, 80)`.
 *
 * The key length is not checked (real media keys are 32 bytes); a wrong key
 * simply fails the mac later.
 */
export const deriveKeys = (
  mediaKey: Uint8Array,
  type: MediaType,
): MediaKeys => {
  const expanded = hkdf(mediaKey, EXPANDED_KEY_LENGTH, {
    info: hkdfInfo(type),
  })
  return {
    iv: expanded.slice(0, IV_LENGTH),
    cipherKey: expanded.slice(IV_LENGTH, CIPHER_KEY_END),
    macKey: expanded.slice(CIPHER_KEY_END, MAC_KEY_END),
  }
}

/**
 * The key that encrypts the "media retry" request and notification:
 * `HKDF-SHA256(mediaKey, salt = none, info = "WhatsApp Media Retry
 * Notification", 32 bytes)`. The phone uses it (AES-256-GCM) to answer a
 * request to re-upload expired media.
 */
export const retryKey = (mediaKey: Uint8Array): Uint8Array =>
  hkdf(mediaKey, RETRY_KEY_LENGTH, { info: RETRY_KEY_INFO })

// ---------------------------------------------------------------------------
// Encryption
// ---------------------------------------------------------------------------

/** An encrypted media blob and everything the message must say about it. */
export interface Encrypted {
  /** The key the blob is encrypted under; it goes into the message. */
  readonly mediaKey: Uint8Array
  /** `ciphertext || mac`, the body to upload. */
  readonly data: Uint8Array
  /** SHA-256 of the plaintext. */
  readonly fileSha256: Uint8Array
  /** SHA-256 of `data` (ciphertext and mac); it also names the upload. */
  readonly fileEncSha256: Uint8Array
  /** Plaintext length in bytes. */
  readonly fileLength: number
}

/**
 * The mac of a media blob: `HMAC-SHA256(macKey, iv || ciphertext)` cut to
 * its first 10 bytes. The IV is fed to the HMAC separately so the ciphertext
 * is not copied.
 */
const macOf = (keys: MediaKeys, ciphertext: Uint8Array): Uint8Array =>
  hmac
    .create(nobleSha256, keys.macKey)
    .update(keys.iv)
    .update(ciphertext)
    .digest()
    .subarray(0, MAC_LENGTH)

/**
 * Encrypts a media blob under a given media key: AES-256-CBC with PKCS#7
 * padding, then the 10-byte mac appended. This is the deterministic core of
 * {@link encrypt}; use it when the key is already chosen (tests, resumable
 * uploads).
 */
export const encryptWithKey = (
  plaintext: Uint8Array,
  mediaKey: Uint8Array,
  type: MediaType,
): Encrypted => {
  const keys = deriveKeys(mediaKey, type)
  const ciphertext = aesCbcEncrypt(keys.cipherKey, keys.iv, plaintext)
  const data = concat(ciphertext, macOf(keys, ciphertext))
  return {
    mediaKey,
    data,
    fileSha256: sha256(plaintext),
    fileEncSha256: sha256(data),
    fileLength: plaintext.length,
  }
}

/**
 * Encrypts a media blob under a fresh random 32-byte media key from the
 * `SecureRandom.SecureRandom` service. See {@link encryptWithKey} for the format.
 */
export const encrypt = Effect.fnUntraced(function* (
  plaintext: Uint8Array,
  type: MediaType,
): Effect.fn.Return<Encrypted, never, SecureRandom.SecureRandom> {
  const mediaKey = yield* randomBytes(MEDIA_KEY_LENGTH)
  return encryptWithKey(plaintext, mediaKey, type)
})

// ---------------------------------------------------------------------------
// Decryption
// ---------------------------------------------------------------------------

/**
 * What the message promises about a blob. Every field that is present is
 * verified after decryption; a disagreement is a `HashMismatch`.
 */
export interface ExpectedHashes {
  /** SHA-256 of the plaintext. */
  readonly fileSha256?: Uint8Array | undefined
  /** SHA-256 of the downloaded `ciphertext || mac`. */
  readonly fileEncSha256?: Uint8Array | undefined
  /** Plaintext length in bytes (a protobuf `uint64`, so it may be a `bigint`). */
  readonly fileLength?: number | bigint | undefined
}

/** A SHA-256 that is only computed when the message promised its value. */
interface HashCheck {
  readonly update: (bytes: Uint8Array) => void
  readonly matches: () => boolean
}

const hashCheck = (expected: Uint8Array | undefined): HashCheck | undefined => {
  if (expected === undefined) return undefined
  const hasher = nobleSha256.create()
  return {
    update: bytes => {
      hasher.update(bytes)
    },
    matches: () => equals(hasher.digest(), expected),
  }
}

/** Checks the promised hashes and length incrementally, shared by every decrypt path. */
interface Verifier {
  /** Feeds bytes of the downloaded `ciphertext || mac`, in order. */
  readonly addEncrypted: (bytes: Uint8Array) => void
  /** Feeds the decrypted (unpadded) plaintext, in order. */
  readonly addPlaintext: (bytes: Uint8Array) => void
  /** Compares everything fed so far with what the message promised. */
  readonly verify: () => Result.Result<void, MediaCryptoError>
}

const lengthMatches = (expected: number | bigint, actual: number): boolean =>
  typeof expected === 'bigint'
    ? expected === BigInt(actual)
    : expected === actual

const makeVerifier = (expected: ExpectedHashes): Verifier => {
  const encrypted = hashCheck(expected.fileEncSha256)
  const plain = hashCheck(expected.fileSha256)
  let plainLength = 0
  return {
    addEncrypted: bytes => {
      encrypted?.update(bytes)
    },
    addPlaintext: bytes => {
      plain?.update(bytes)
      plainLength += bytes.length
    },
    verify: () => {
      if (encrypted !== undefined && !encrypted.matches()) {
        return failure('HashMismatch', 'fileEncSha256 does not match the data')
      }
      if (plain !== undefined && !plain.matches()) {
        return failure('HashMismatch', 'fileSha256 does not match the media')
      }
      if (
        expected.fileLength !== undefined &&
        !lengthMatches(expected.fileLength, plainLength)
      ) {
        return failure(
          'HashMismatch',
          `fileLength ${expected.fileLength} does not match the ${plainLength} bytes decrypted`,
        )
      }
      return Result.succeed(undefined)
    },
  }
}

const invalidLength = (
  length: number,
): Result.Result<never, MediaCryptoError> =>
  failure(
    'InvalidLength',
    `${length} bytes is not ciphertext || mac: expected at least ${MIN_ENCRYPTED_LENGTH} and a whole number of ${BLOCK_LENGTH}-byte blocks before the ${MAC_LENGTH}-byte mac`,
  )

const invalidMac = (): Result.Result<never, MediaCryptoError> =>
  failure('InvalidMac', 'the mac does not authenticate the ciphertext')

const invalidPadding = (): Result.Result<never, MediaCryptoError> =>
  failure('InvalidPadding', 'the PKCS#7 padding of the plaintext is invalid')

/**
 * Decrypts a downloaded media blob in one go.
 *
 * Splits the last 10 bytes off as the mac, recomputes
 * `HMAC-SHA256(macKey, iv || ciphertext)[0..10)` and compares it in constant
 * time before touching the ciphertext, then decrypts AES-256-CBC and strips
 * the PKCS#7 padding, then verifies whichever of `expected` the message
 * carried. Any mismatch is an error, never a warning.
 */
export const decrypt = (
  data: Uint8Array,
  mediaKey: Uint8Array,
  type: MediaType,
  expected: ExpectedHashes = {},
): Result.Result<Uint8Array, MediaCryptoError> =>
  Result.gen(function* () {
    if (
      data.length < MIN_ENCRYPTED_LENGTH ||
      (data.length - MAC_LENGTH) % BLOCK_LENGTH !== 0
    ) {
      return yield* invalidLength(data.length)
    }
    const keys = deriveKeys(mediaKey, type)
    const ciphertext = data.subarray(0, data.length - MAC_LENGTH)
    const mac = data.subarray(data.length - MAC_LENGTH)
    if (!equals(macOf(keys, ciphertext), mac)) return yield* invalidMac()
    const plaintext = yield* aesCbcDecrypt(
      keys.cipherKey,
      keys.iv,
      ciphertext,
    ).pipe(Result.orElse(invalidPadding))
    const verifier = makeVerifier(expected)
    verifier.addEncrypted(data)
    verifier.addPlaintext(plaintext)
    yield* verifier.verify()
    return plaintext
  })

/**
 * An incremental decryptor: the state machine behind {@link decryptStream}.
 *
 * `ciphertext || mac` ends with the last 16-byte block and the 10-byte mac, so
 * until the input ends the decryptor cannot know which trailing bytes are
 * ciphertext. It therefore holds back the last 26 bytes (and whatever does not
 * fill a block) and decrypts only whole blocks that precede them: AES-CBC in
 * 16-byte aligned runs, each run's IV being the last ciphertext block of the
 * run before it. {@link Decryptor.finish} authenticates the whole input and
 * decrypts the held-back final block with padding.
 */
interface Decryptor {
  /** Feeds the next bytes; returns the plaintext that is safe to release (possibly empty). */
  readonly push: (chunk: Uint8Array) => Uint8Array
  /** Ends the input: verifies everything and returns the last plaintext. */
  readonly finish: () => Result.Result<Uint8Array, MediaCryptoError>
}

const makeDecryptor = (
  keys: MediaKeys,
  expected: ExpectedHashes,
): Decryptor => {
  const mac = hmac.create(nobleSha256, keys.macKey).update(keys.iv)
  const verifier = makeVerifier(expected)
  /** The IV of the next run: the last ciphertext block decrypted so far. */
  let chainIv = keys.iv
  /** Bytes received but not yet decrypted; a private copy, 26 to 41 bytes once the input is long enough. */
  let held: Uint8Array = EMPTY
  /** Total bytes received, for the length error. */
  let received = 0

  const push = (chunk: Uint8Array): Uint8Array => {
    received += chunk.length
    const buffer = held.length === 0 ? chunk : concat(held, chunk)
    // Whole blocks that end at least 26 bytes before the end of what we have.
    const ready =
      Math.floor((buffer.length - MIN_ENCRYPTED_LENGTH) / BLOCK_LENGTH) *
      BLOCK_LENGTH
    if (ready <= 0) {
      held = buffer.slice()
      return EMPTY
    }
    const run = buffer.subarray(0, ready)
    verifier.addEncrypted(run)
    mac.update(run)
    const plain = cbc(keys.cipherKey, chainIv, {
      disablePadding: true,
    }).decrypt(run)
    verifier.addPlaintext(plain)
    chainIv = run.slice(ready - BLOCK_LENGTH)
    held = buffer.slice(ready)
    return plain
  }

  const finish = (): Result.Result<Uint8Array, MediaCryptoError> =>
    Result.gen(function* () {
      // Once the input has reached 26 bytes, `held` is 26 plus the bytes that
      // do not fill a block, so exactly 26 means a final block and a mac.
      if (held.length !== MIN_ENCRYPTED_LENGTH) {
        return yield* invalidLength(received)
      }
      const finalBlock = held.subarray(0, BLOCK_LENGTH)
      const receivedMac = held.subarray(BLOCK_LENGTH)
      mac.update(finalBlock)
      if (!equals(mac.digest().subarray(0, MAC_LENGTH), receivedMac)) {
        return yield* invalidMac()
      }
      verifier.addEncrypted(held)
      const last = yield* aesCbcDecrypt(
        keys.cipherKey,
        chainIv,
        finalBlock,
      ).pipe(Result.orElse(invalidPadding))
      verifier.addPlaintext(last)
      yield* verifier.verify()
      return last
    })

  return { push, finish }
}

/**
 * Decrypts a downloaded media blob as a stream, without buffering it.
 *
 * Takes the stream of `ciphertext || mac` chunks (any chunking: one byte at a
 * time, chunks that cross 16-byte block boundaries, one huge chunk) and
 * emits the plaintext as soon as it is safe to release it. The last 10 + 16
 * bytes are held back until the input ends, because only then is it known
 * which bytes are mac and padding. The mac, the padding and the `expected`
 * hashes are verified when the input ends, and a mismatch fails the stream with
 * a {@link MediaCryptoError}.
 *
 * The plaintext emitted before that final check is **not yet authenticated**:
 * a consumer that writes it somewhere must discard it when the stream fails.
 * An empty input fails with `InvalidLength`; an error of the source stream
 * ends the stream with that error and skips verification. The result is
 * identical to {@link decrypt} on the concatenated input.
 */
export const decryptStream =
  (mediaKey: Uint8Array, type: MediaType, expected: ExpectedHashes = {}) =>
  <E, R>(
    self: Stream.Stream<Uint8Array, E, R>,
  ): Stream.Stream<Uint8Array, E | MediaCryptoError, R> =>
    Stream.suspend(() => {
      // The decryptor is mutable, so every run of the stream gets its own.
      const decryptor = makeDecryptor(deriveKeys(mediaKey, type), expected)
      const body = self.pipe(Stream.map(chunk => decryptor.push(chunk)))
      const tail = Stream.fromEffect(
        Effect.suspend(() => Effect.fromResult(decryptor.finish())),
      )
      return Stream.concat(body, tail).pipe(
        Stream.filter(plain => plain.length > 0),
      )
    })

// ---------------------------------------------------------------------------
// Upload and download URLs
// ---------------------------------------------------------------------------

/**
 * The token that names an upload: the base64url encoding (alphabet `-_`, no
 * `=` padding) of the SHA-256 of the encrypted blob, passed through
 * `encodeURIComponent`, which leaves that alphabet unchanged. It is both the
 * last path segment and the `token` query parameter of the upload URL.
 */
export const uploadToken = (fileEncSha256: Uint8Array): string =>
  encodeURIComponent(Base64Url.encode(fileEncSha256))

/**
 * The CDN path an encrypted blob of this type is uploaded to (`/mms/image`,
 * `/mms/video`, ...), or `None` for the types a companion never uploads
 * (thumbnails and app-state blobs).
 */
export const uploadPath = (type: MediaType): Option.Option<string> =>
  Option.fromUndefinedOr(UPLOAD_PATHS[type])

/**
 * The URL an encrypted blob is `POST`ed to:
 * `https://<hostname><path>/<token>?auth=<auth>&token=<token>`, where `auth`
 * comes from the `<media_conn>` reply and is URI-encoded here (it may contain
 * `+`, `/` and `=`). `None` when the media type has no upload path.
 */
export const uploadUrl = (options: {
  readonly hostname: string
  readonly type: MediaType
  readonly fileEncSha256: Uint8Array
  readonly auth: string
}): Option.Option<string> =>
  uploadPath(options.type).pipe(
    Option.map(path => {
      const token = uploadToken(options.fileEncSha256)
      return `https://${options.hostname}${path}/${token}?auth=${encodeURIComponent(options.auth)}&token=${token}`
    }),
  )

/**
 * Where to download a media blob from: `https://<host><directPath>` when the
 * message has a `directPath`, otherwise the message's own `url`. `host`
 * defaults to {@link DEFAULT_MEDIA_HOST}. Empty strings count as absent.
 *
 * A `directPath` that does not start with `/` is rejected (`None`), without
 * falling back to `url`: concatenated onto the host it would not stay a path
 * (`.evil.example/x` or `@evil.example/x` would redirect the download to
 * another host).
 */
export const downloadUrl = (
  reference: {
    readonly directPath?: string | undefined
    readonly url?: string | undefined
  },
  host: string = DEFAULT_MEDIA_HOST,
): Option.Option<string> => {
  const { directPath, url } = reference
  if (directPath !== undefined && directPath !== '') {
    return directPath.startsWith('/')
      ? Option.some(`https://${host}${directPath}`)
      : Option.none()
  }
  return url === undefined || url === '' ? Option.none() : Option.some(url)
}
