/**
 * Media on the wire: the media connection WhatsApp hands out for uploads, the
 * upload and download of encrypted blobs against the media CDN, the media
 * fields of a message, and the "media retry" exchange that asks the phone to
 * upload expired media again.
 *
 * ```
 * upload   plaintext ─encrypt─▶ POST https://<host>/mms/<kind>/<token>?auth=… ─▶ { url, direct_path }
 *                                 ▲ hosts and auth from <iq xmlns=w:m><media_conn/></iq>
 * download { directPath | url, mediaKey } ─▶ GET https://mmg.whatsapp.net<directPath> ─decrypt─▶ plaintext
 *                                              └─ 404 / 410: the media expired, ask the phone (media retry)
 * ```
 *
 * The cryptography and the URL arithmetic are `MediaCrypto.ts`; this module
 * adds what needs the network:
 *
 * - {@link Media}, the service: a cached media connection ({@link MediaService.connection}),
 *   {@link MediaService.upload}, {@link MediaService.download} and
 *   {@link MediaService.downloadStream}. It talks to WhatsApp through
 *   `Connection` (the `media_conn` query) and to the CDN through the
 *   `HttpClient` the consumer provides (`FetchHttpClient.layer`, or
 *   `testing/FakeMediaServer`).
 * - Pure message helpers: {@link mediaContent} finds the media in a message,
 *   {@link mediaMessage} builds the message for an upload and
 *   {@link mediaTypeAttr} names the `mediatype` attribute of its stanza.
 * - Pure media-retry helpers: {@link reuploadRequest} builds the receipt that
 *   asks the phone to upload again and {@link decodeReuploadNotification}
 *   reads its answer.
 *
 * Nothing here logs a request URL: upload URLs carry the `auth` token of the
 * media connection, so errors describe the failure without repeating them.
 *
 * @module
 */
import {
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Ref,
  Result,
  Schema,
  Semaphore,
  Stream,
} from 'effect'
import { SecureRandom } from 'effect/crypto'
import { HttpBody, HttpClient, HttpIncomingMessage } from 'effect/http'
import type { HttpClientError, HttpClientResponse } from 'effect/http'

import type { MessageKey } from './AuthCreds'
import { child, childBytes, children, errorOf, node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { WhatsAppConfig } from './Config'
import type { WhatsAppConfigService } from './Config'
import { Connection } from './Connection'
import type { ConnectionError, IqError } from './Connection'
import { aesGcmDecrypt, aesGcmEncrypt } from './Crypto'
import * as Jid from './Jid'
import * as MediaCrypto from './MediaCrypto'
import type { Encrypted, MediaCryptoError, MediaType } from './MediaCrypto'
import { unwrapMessage } from './Messages'
import {
  MediaRetryNotification,
  MediaRetryResultType,
  ServerErrorReceipt,
} from './proto/Message'
import type {
  AudioMessage,
  ContextInfo,
  DocumentMessage,
  ImageMessage,
  Message,
  StickerMessage,
  VideoMessage,
} from './proto/Message'

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Why media could not be fetched, stored or understood. `reason` says which
 * layer failed:
 *
 * - `Connection`: the `media_conn` query could not be sent or timed out
 *   (`cause` is the `ConnectionError`).
 * - `Iq`: the server answered the `media_conn` query with an `<error>`
 *   (`cause` is the `IqError`).
 * - `Http`: the CDN could not be reached, answered with an unexpected status
 *   or broke the body.
 * - `Upload`: no upload host accepted the blob.
 * - `Expired`: the CDN no longer has the media (HTTP 404 or 410), or the phone
 *   answered a re-upload request with `NOT_FOUND`. The phone can be asked to
 *   upload it again ({@link reuploadRequest}).
 * - `Crypto`: the blob failed verification: bad mac, bad padding, or a hash or
 *   length the message promised did not match (`cause` is the
 *   `MediaCryptoError`).
 * - `Protocol`: a stanza or reference was unusable: a malformed `media_conn`
 *   or media-retry stanza, a media reference without a usable path, or a
 *   media type that is never uploaded.
 * - `NotMedia`: the message carries no downloadable media. The service never
 *   raises it; the client does when `mediaContent` finds nothing.
 *
 * `cause` is left out when it would repeat a URL that carries credentials.
 */
export class MediaError extends Schema.TaggedError<MediaError>()('MediaError', {
  reason: Schema.Literals([
    'Connection',
    'Iq',
    'Http',
    'Upload',
    'Expired',
    'Crypto',
    'Protocol',
    'NotMedia',
  ]),
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export type MediaErrorReason = MediaError['reason']

const mediaError = (
  reason: MediaErrorReason,
  message: string,
  cause?: unknown,
): MediaError =>
  new MediaError({
    reason,
    message,
    ...(cause === undefined ? {} : { cause }),
  })

const protocolFailure = (message: string): Result.Result<never, MediaError> =>
  Result.fail(mediaError('Protocol', message))

const cryptoFailure = (error: MediaCryptoError): MediaError =>
  mediaError('Crypto', error.message, error)

// ---------------------------------------------------------------------------
// The media connection
// ---------------------------------------------------------------------------

/** One CDN host of the media connection. */
export interface MediaHost {
  readonly hostname: string
  /** The largest body the host accepts, when the server says. */
  readonly maxContentLengthBytes?: number | undefined
}

/**
 * What the server hands out for talking to the media CDN: an upload token,
 * the hosts to upload to (in order of preference) and how long that holds.
 */
export interface MediaConn {
  /** The `auth` query parameter of upload URLs. */
  readonly auth: string
  /** How long the connection stays valid, in seconds. */
  readonly ttl: number
  readonly hosts: ReadonlyArray<MediaHost>
  /** When the query was made, in milliseconds on the `Clock`. */
  readonly fetchedAt: number
}

/**
 * The query for the media connection:
 * `<iq type="set" xmlns="w:m" to="s.whatsapp.net"><media_conn/></iq>`.
 */
export const mediaConnQuery = (): BinaryNode =>
  node('iq', { type: 'set', xmlns: 'w:m', to: Jid.S_WHATSAPP_NET }, [
    node('media_conn'),
  ])

/** A non-negative integer attribute; anything else (including a sign or a fraction) is absent. */
const countOf = (value: string | undefined): Option.Option<number> =>
  value !== undefined && /^\d+$/.test(value)
    ? Option.liftPredicate(Number(value), Number.isSafeInteger)
    : Option.none()

const hostOf = ({ attrs }: BinaryNode): Option.Option<MediaHost> => {
  const { hostname } = attrs
  if (!hostname) return Option.none()
  const limit = countOf(attrs.maxContentLengthBytes)
  return Option.some({
    hostname,
    ...(Option.isSome(limit) ? { maxContentLengthBytes: limit.value } : {}),
  })
}

/**
 * Reads the reply to {@link mediaConnQuery}:
 * `<media_conn auth ttl auth_ttl max_buckets><host hostname maxContentLengthBytes/>…</media_conn>`.
 * `now` (milliseconds) becomes `fetchedAt`. Fails with `Protocol` when the
 * reply has no `<media_conn>` (`Iq` when it carries an `<error>` instead),
 * its `auth` is missing, its `ttl` is not a number of seconds, or no `<host>`
 * names a `hostname`. Hosts without a `hostname` are skipped.
 */
export const parseMediaConn = (
  reply: BinaryNode,
  now: number,
): Result.Result<MediaConn, MediaError> =>
  Result.gen(function* () {
    const found = child(reply, 'media_conn')
    if (Option.isNone(found)) {
      const failure = errorOf(reply)
      return yield* Option.isSome(failure)
        ? Result.fail(
            mediaError(
              'Iq',
              `media_conn: error ${failure.value.code} ${failure.value.text}`,
            ),
          )
        : protocolFailure('the reply has no <media_conn>')
    }
    const { auth, ttl: rawTtl } = found.value.attrs
    if (!auth) return yield* protocolFailure('media_conn has no auth')
    const ttl = countOf(rawTtl)
    if (Option.isNone(ttl)) {
      return yield* protocolFailure(`media_conn has a bad ttl (${rawTtl})`)
    }
    const hosts = children(found.value, 'host').flatMap(host =>
      Option.toArray(hostOf(host)),
    )
    if (hosts.length === 0)
      return yield* protocolFailure('media_conn has no hosts')
    return { auth, ttl: ttl.value, hosts, fetchedAt: now }
  })

// ---------------------------------------------------------------------------
// Upload and download types
// ---------------------------------------------------------------------------

/**
 * Where a blob lives and how to decrypt it: the media fields of a message,
 * which is also all a download needs. {@link mediaContent} reads one from a
 * message and `HistorySyncNotification` has the same shape.
 */
export interface MediaReference {
  /** The key the blob is encrypted under. */
  readonly mediaKey: Uint8Array
  /** The CDN path; wins over `url`. */
  readonly directPath?: string | undefined
  /** The full CDN URL, used when there is no `directPath`. */
  readonly url?: string | undefined
  /** SHA-256 of the plaintext, verified when present. */
  readonly fileSha256?: Uint8Array | undefined
  /** SHA-256 of the downloaded `ciphertext || mac`, verified when present. */
  readonly fileEncSha256?: Uint8Array | undefined
  /** Plaintext length, verified when present (a protobuf `uint64`, so maybe a `bigint`). */
  readonly fileLength?: bigint | number | undefined
}

/** An encrypted blob after the CDN accepted it. */
export interface Uploaded extends Encrypted {
  /** The full CDN URL of the blob. */
  readonly url: string
  /** The CDN path of the blob, query included. */
  readonly directPath: string
  /** When the media key was created, in unix seconds. */
  readonly mediaKeyTimestamp: number
}

/**
 * The JSON the CDN answers an upload with. Success means `url` or
 * `direct_path` is present; the other fields are informational.
 */
export const UploadResponse = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  direct_path: Schema.optionalKey(Schema.String),
  meta_hmac: Schema.optionalKey(Schema.String),
  ts: Schema.optionalKey(Schema.Number),
  fbid: Schema.optionalKey(Schema.Number),
})
export type UploadResponse = typeof UploadResponse.Type

export interface MediaService {
  /**
   * The media connection. It is cached for its `ttl` and queried again when
   * that passed or when `force` is set (an upload that failed forces it,
   * because the token may have expired). Only one query is in flight at a
   * time: a caller that arrives meanwhile waits for it and uses its result.
   */
  connection(options?: {
    readonly force?: boolean | undefined
  }): Effect.Effect<MediaConn, MediaError>
  /**
   * Encrypts `plaintext` under a fresh media key and uploads it to the first
   * host of the media connection that accepts it. A failed attempt (transport
   * error, bad status or reply, or no answer within
   * `WhatsAppConfig.mediaUploadTimeout`) refreshes the media connection and
   * moves on to the next host. Fails with `Upload` when every host failed
   * (the message names them) and with `Protocol` for media types that are
   * never uploaded (thumbnails, app-state blobs).
   */
  upload(
    plaintext: Uint8Array,
    type: MediaType,
  ): Effect.Effect<Uploaded, MediaError>
  /**
   * Downloads a blob, decrypts it and verifies the mac and whichever of
   * `fileEncSha256`, `fileSha256` and `fileLength` the reference carries.
   * Fails with `Expired` on HTTP 404 and 410, `Http` on any other failure,
   * `Crypto` when verification fails and `Protocol` when the reference has no
   * usable path.
   */
  download(
    reference: MediaReference,
    type: MediaType,
  ): Effect.Effect<Uint8Array, MediaError>
  /**
   * The same as {@link MediaService.download}, as a stream of plaintext
   * chunks. A bad status fails the stream before it emits anything. The mac
   * and the hashes can only be checked when the input ends, so the stream
   * fails at its very end when they do not match: plaintext already emitted
   * is **not yet authenticated** and must be discarded then.
   */
  downloadStream(
    reference: MediaReference,
    type: MediaType,
  ): Stream.Stream<Uint8Array, MediaError>
}

// ---------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------

interface Env {
  readonly connection: Connection['Service']
  readonly http: HttpClient.HttpClient
  readonly config: WhatsAppConfigService
  /** The media connection last fetched. */
  readonly cache: Ref.Ref<Option.Option<MediaConn>>
  /** One media-connection query at a time. */
  readonly lock: Semaphore.Semaphore
}

const fromQueryError = (error: ConnectionError | IqError): MediaError =>
  error._tag === 'IqError'
    ? mediaError('Iq', `media_conn query failed: ${error.message}`, error)
    : mediaError(
        'Connection',
        `media_conn query failed: ${error.message}`,
        error,
      )

const isFresh = (conn: MediaConn, now: number): boolean =>
  now - conn.fetchedAt < conn.ttl * 1000

const queryMediaConn = Effect.fnUntraced(function* (env: Env) {
  const now = yield* Clock.currentTimeMillis
  const reply = yield* env.connection
    .query(mediaConnQuery())
    .pipe(Effect.mapError(fromQueryError))
  const conn = yield* Effect.fromResult(parseMediaConn(reply, now))
  yield* Ref.set(env.cache, Option.some(conn))
  return conn
})

const cachedOrQueried = Effect.fnUntraced(function* (env: Env, force: boolean) {
  const cached = yield* Ref.get(env.cache)
  const now = yield* Clock.currentTimeMillis
  if (!force && Option.isSome(cached) && isFresh(cached.value, now)) {
    return cached.value
  }
  return yield* queryMediaConn(env)
})

const connectionOf = (
  env: Env,
  options?: { readonly force?: boolean | undefined },
): Effect.Effect<MediaConn, MediaError> =>
  env.lock.withPermits(1)(cachedOrQueried(env, options?.force === true))

// -- HTTP helpers ---------------------------------------------------------------

/**
 * What went wrong with a request, without the request: `HttpClientError`
 * messages repeat the URL, and an upload URL carries the `auth` token.
 */
const describeHttp = (error: HttpClientError.HttpClientError): string => {
  const { reason } = error
  const cause =
    'cause' in reason && reason.cause instanceof Error
      ? `: ${reason.cause.message}`
      : ''
  return `${reason._tag}${cause}`
}

const fromHttp =
  (reason: MediaErrorReason) =>
  (error: HttpClientError.HttpClientError): MediaError =>
    mediaError(reason, describeHttp(error))

const isSuccessStatus = (status: number): boolean =>
  status >= 200 && status < 300

// -- upload ----------------------------------------------------------------------

/** Where the CDN put an upload. */
interface Location {
  readonly url: string
  readonly directPath: string
}

/**
 * The location an upload reply names. When only one of `url` and
 * `direct_path` is present the other is derived from it (`url` is
 * `https://<hostname><direct_path>`, and `direct_path` the path and query of
 * `url`). Empty strings count as absent, and a `direct_path` must be a path.
 */
const locate = (
  hostname: string,
  reply: UploadResponse,
): Result.Result<Location, string> => {
  const { url, direct_path: directPath } = reply
  if (directPath) {
    return directPath.startsWith('/')
      ? Result.succeed({
          url: url || `https://${hostname}${directPath}`,
          directPath,
        })
      : Result.fail('direct_path is not a path')
  }
  if (url) {
    return Result.try({
      try: () => new URL(url),
      catch: () => 'url is not a URL',
    }).pipe(
      Result.map(parsed => ({
        url,
        directPath: `${parsed.pathname}${parsed.search}`,
      })),
    )
  }
  return Result.fail('the reply has neither url nor direct_path')
}

const uploadFailure = (message: string): MediaError =>
  mediaError('Upload', message)

const describeReplyError = (
  error: HttpClientError.HttpClientError | Schema.SchemaError,
): string =>
  error._tag === 'SchemaError'
    ? `unusable reply: ${error.message}`
    : describeHttp(error)

/** One attempt: upload to `host` with the token `auth`. */
const uploadTo = Effect.fnUntraced(function* (
  env: Env,
  host: MediaHost,
  auth: string,
  encrypted: Encrypted,
  type: MediaType,
) {
  const url = MediaCrypto.uploadUrl({
    hostname: host.hostname,
    type,
    fileEncSha256: encrypted.fileEncSha256,
    auth,
  })
  if (Option.isNone(url)) {
    return yield* uploadFailure(`${type} media has no upload path`)
  }
  const response = yield* env.http
    .post(url.value, {
      headers: { Origin: MediaCrypto.MEDIA_ORIGIN },
      body: HttpBody.uint8Array(encrypted.data, 'application/octet-stream'),
    })
    .pipe(Effect.mapError(error => uploadFailure(describeHttp(error))))
  if (!isSuccessStatus(response.status)) {
    return yield* uploadFailure(`HTTP ${response.status}`)
  }
  const reply = yield* HttpIncomingMessage.schemaBodyJson(UploadResponse)(
    response,
  ).pipe(Effect.mapError(error => uploadFailure(describeReplyError(error))))
  return yield* Effect.fromResult(
    locate(host.hostname, reply).pipe(Result.mapError(uploadFailure)),
  )
})

/** Tries the hosts of the media connection in order until one accepts `encrypted`. */
const uploadToAnyHost = Effect.fnUntraced(function* (
  env: Env,
  encrypted: Encrypted,
  type: MediaType,
) {
  let current = yield* connectionOf(env)
  const { hosts } = current
  const timeout = env.config.mediaUploadTimeout
  const failures: Array<string> = []
  for (const host of hosts) {
    const attempt = yield* uploadTo(
      env,
      host,
      current.auth,
      encrypted,
      type,
    ).pipe(
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () =>
          Effect.fail(
            uploadFailure(`no reply within ${Duration.toMillis(timeout)}ms`),
          ),
      }),
      Effect.result,
    )
    if (Result.isSuccess(attempt)) return attempt.success
    const failure = `${host.hostname}: ${attempt.failure.message}`
    failures.push(failure)
    yield* Effect.logDebug(`media upload failed on ${failure}`)
    // The token may be what the host objected to: carry on with a fresh one,
    // or with the old one if the server will not give out another.
    const previous = current
    current = yield* connectionOf(env, { force: true }).pipe(
      Effect.catch(error =>
        Effect.logDebug(`media_conn refresh failed: ${error.message}`).pipe(
          Effect.as(previous),
        ),
      ),
    )
  }
  return yield* mediaError(
    'Upload',
    `the upload failed on every host (${hosts.map(host => host.hostname).join(', ')}): ${failures.join('; ')}`,
  )
})

const upload = Effect.fn('Media.upload')(function* (
  env: Env,
  plaintext: Uint8Array,
  type: MediaType,
): Effect.fn.Return<Uploaded, MediaError, SecureRandom.SecureRandom> {
  if (Option.isNone(MediaCrypto.uploadPath(type))) {
    return yield* mediaError('Protocol', `${type} media is never uploaded`)
  }
  const encrypted = yield* MediaCrypto.encrypt(plaintext, type)
  const location = yield* uploadToAnyHost(env, encrypted, type)
  const now = yield* Clock.currentTimeMillis
  return {
    ...encrypted,
    ...location,
    mediaKeyTimestamp: Math.floor(now / 1000),
  }
})

// -- download --------------------------------------------------------------------

const expectedOf = (reference: MediaReference): MediaCrypto.ExpectedHashes => ({
  fileSha256: reference.fileSha256,
  fileEncSha256: reference.fileEncSha256,
  fileLength: reference.fileLength,
})

/** The status of a download: 404 and 410 mean the CDN dropped the media. */
const checkStatus = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<HttpClientResponse.HttpClientResponse, MediaError> => {
  const { status } = response
  if (isSuccessStatus(status)) return Effect.succeed(response)
  return Effect.fail(
    status === 404 || status === 410
      ? mediaError('Expired', `the media is gone (HTTP ${status})`)
      : mediaError('Http', `the download failed (HTTP ${status})`),
  )
}

const requestDownload = Effect.fnUntraced(function* (
  env: Env,
  reference: MediaReference,
) {
  const url = MediaCrypto.downloadUrl(reference, env.config.mediaHost)
  if (Option.isNone(url)) {
    return yield* mediaError(
      'Protocol',
      'the media has no usable directPath or url',
    )
  }
  const response = yield* env.http
    .get(url.value, { headers: { Origin: MediaCrypto.MEDIA_ORIGIN } })
    .pipe(Effect.mapError(fromHttp('Http')))
  return yield* checkStatus(response)
})

const download = Effect.fn('Media.download')(function* (
  env: Env,
  reference: MediaReference,
  type: MediaType,
) {
  const response = yield* requestDownload(env, reference)
  const data = yield* response.arrayBuffer.pipe(
    Effect.map(buffer => new Uint8Array(buffer)),
    Effect.mapError(fromHttp('Http')),
  )
  return yield* Effect.fromResult(
    MediaCrypto.decrypt(
      data,
      reference.mediaKey,
      type,
      expectedOf(reference),
    ).pipe(Result.mapError(cryptoFailure)),
  )
})

const streamFailure = (error: MediaError | MediaCryptoError): MediaError =>
  error._tag === 'MediaCryptoError' ? cryptoFailure(error) : error

const downloadStream = (
  env: Env,
  reference: MediaReference,
  type: MediaType,
): Stream.Stream<Uint8Array, MediaError> =>
  Stream.unwrap(
    requestDownload(env, reference).pipe(
      Effect.map(response =>
        response.stream.pipe(
          Stream.mapError(fromHttp('Http')),
          MediaCrypto.decryptStream(
            reference.mediaKey,
            type,
            expectedOf(reference),
          ),
          Stream.mapError(streamFailure),
        ),
      ),
    ),
  )

// -- layer -----------------------------------------------------------------------

const make = Effect.fn('Media.make')(function* (): Effect.fn.Return<
  Media['Service'],
  never,
  Connection | HttpClient.HttpClient | SecureRandom.SecureRandom
> {
  const crypto = yield* SecureRandom.SecureRandom
  const env: Env = {
    connection: yield* Connection,
    http: yield* HttpClient.HttpClient,
    config: yield* WhatsAppConfig,
    cache: yield* Ref.make(Option.none<MediaConn>()),
    lock: yield* Semaphore.make(1),
  }
  return Media.of({
    connection: options => connectionOf(env, options),
    upload: (plaintext, type) =>
      upload(env, plaintext, type).pipe(
        Effect.provideService(SecureRandom.SecureRandom, crypto),
      ),
    download: (reference, type) => download(env, reference, type),
    downloadStream: (reference, type) => downloadStream(env, reference, type),
  })
})

/**
 * Uploads and downloads media. Requires the `Connection` (for the media
 * connection), an `HttpClient` (for the CDN) and `SecureRandom.SecureRandom`; the media
 * host and the upload timeout come from `WhatsAppConfig`.
 *
 * ```ts
 * const media = yield* Media
 * const uploaded = yield* media.upload(photoBytes, 'image')
 * const message = mediaMessage({ kind: 'image', data: photoBytes }, uploaded)
 * ```
 */
export class Media extends Context.Service<Media, MediaService>()(
  '@robotina/whatsapp/Media',
) {
  /**
   * The media service on a `Connection`, an `HttpClient` and `SecureRandom.SecureRandom`.
   * The media connection cache lives as long as the layer; `WhatsAppConfig`
   * is read when the layer is built.
   */
  static readonly layer: Layer.Layer<
    Media,
    never,
    Connection | HttpClient.HttpClient | SecureRandom.SecureRandom
  > = Layer.effect(Media, make())
}

// ---------------------------------------------------------------------------
// Media in messages
// ---------------------------------------------------------------------------

/** The kinds of media message a user sends. */
export type MediaKind = 'image' | 'video' | 'audio' | 'document' | 'sticker'

/** The sub-messages that carry media. */
export type MediaSubMessage =
  | ImageMessage
  | VideoMessage
  | AudioMessage
  | DocumentMessage
  | StickerMessage

/** The media of a message, found by {@link mediaContent}. */
export interface MediaContent {
  readonly kind: MediaKind
  /** What to pass to `Media.download`: the kind, with stickers encrypted as images. */
  readonly type: MediaType
  /** The sub-message itself (`imageMessage`, `ptvMessage`, ...). */
  readonly content: MediaSubMessage
  /** Where it lives and how to decrypt it. */
  readonly reference: MediaReference
}

/** `T` with every key optional and none of them allowed to be `undefined`. */
type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> }

/**
 * `fields` without the entries whose value is `undefined`: protobuf messages
 * must not carry them (`exactOptionalPropertyTypes`).
 */
const defined = <T extends object>(fields: T): Defined<T> =>
  // TypeScript cannot see that the filtered entries have the shape `Defined<T>`.
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Defined<T>

const referenceOf = (
  mediaKey: Uint8Array,
  content: MediaSubMessage,
): MediaReference => ({
  mediaKey,
  ...defined({
    directPath: content.directPath,
    url: content.url,
    fileSha256: content.fileSha256,
    fileEncSha256: content.fileEncSha256,
    fileLength: content.fileLength,
  }),
})

const describeMedia = (
  kind: MediaKind,
  content: MediaSubMessage,
): Option.Option<MediaContent> => {
  const { mediaKey } = content
  return mediaKey === undefined || mediaKey.length === 0
    ? Option.none()
    : Option.some({
        kind,
        type: mediaTypeOf({ kind }),
        content,
        reference: referenceOf(mediaKey, content),
      })
}

/**
 * The media a message carries, after peeling off its wrappers
 * (`unwrapMessage`: ephemeral, view-once, document-with-caption, ...):
 * `imageMessage` is an image, `videoMessage` and `ptvMessage` (a push-to-video
 * note) are videos, plus `audioMessage`, `documentMessage` and
 * `stickerMessage`. `None` when the message has no media, **or when its media
 * has no `mediaKey`**: without the key the blob cannot be decrypted, so there
 * is nothing to download.
 */
export const mediaContent = (message: Message): Option.Option<MediaContent> => {
  const inner = unwrapMessage(message)
  if (inner.imageMessage !== undefined) {
    return describeMedia('image', inner.imageMessage)
  }
  if (inner.videoMessage !== undefined) {
    return describeMedia('video', inner.videoMessage)
  }
  if (inner.ptvMessage !== undefined) {
    return describeMedia('video', inner.ptvMessage)
  }
  if (inner.audioMessage !== undefined) {
    return describeMedia('audio', inner.audioMessage)
  }
  if (inner.documentMessage !== undefined) {
    return describeMedia('document', inner.documentMessage)
  }
  if (inner.stickerMessage !== undefined) {
    return describeMedia('sticker', inner.stickerMessage)
  }
  return Option.none()
}

/** The values of the `mediatype` attribute WhatsApp expects on the `<enc>` of a media message. */
export type MediaTypeAttr =
  | 'image'
  | 'video'
  | 'gif'
  | 'audio'
  | 'ptt'
  | 'document'
  | 'sticker'
  | 'ptv'

/**
 * The `mediatype` attribute of the `<enc>` nodes of a media message, looking
 * through wrappers: `image`, `video` (`gif` when `gifPlayback` is set),
 * `audio` (`ptt` for a voice note), `document`, `sticker`, and `ptv` for a
 * `ptvMessage`. `None` for messages without media. Unlike
 * {@link mediaContent} it does not need a `mediaKey`.
 */
export const mediaTypeAttr = (
  message: Message,
): Option.Option<MediaTypeAttr> => {
  const inner = unwrapMessage(message)
  if (inner.imageMessage !== undefined) return Option.some('image')
  if (inner.videoMessage !== undefined) {
    return Option.some(
      inner.videoMessage.gifPlayback === true ? 'gif' : 'video',
    )
  }
  if (inner.ptvMessage !== undefined) return Option.some('ptv')
  if (inner.audioMessage !== undefined) {
    return Option.some(inner.audioMessage.ptt === true ? 'ptt' : 'audio')
  }
  if (inner.documentMessage !== undefined) return Option.some('document')
  if (inner.stickerMessage !== undefined) return Option.some('sticker')
  return Option.none()
}

/**
 * What a caller says about the media it sends. The library does no image
 * processing: dimensions, durations, thumbnails and waveforms are the
 * caller's to supply.
 */
export interface MediaInput {
  readonly kind: MediaKind
  /** The plaintext bytes. */
  readonly data: Uint8Array
  /** Defaults per kind, see {@link DEFAULT_MIMETYPES}. */
  readonly mimetype?: string | undefined
  /** Image, video, document. */
  readonly caption?: string | undefined
  /** Document; defaults to `file`. */
  readonly fileName?: string | undefined
  /** Document. */
  readonly title?: string | undefined
  /** Document. */
  readonly pageCount?: number | undefined
  /** Audio, video: the duration. */
  readonly seconds?: number | undefined
  /** Audio: a voice note. */
  readonly ptt?: boolean | undefined
  /** Audio: 64 amplitude samples, each 0 to 100. */
  readonly waveform?: Uint8Array | undefined
  /** Video: loop it like a GIF. */
  readonly gifPlayback?: boolean | undefined
  /** Image, video, sticker. */
  readonly width?: number | undefined
  /** Image, video, sticker. */
  readonly height?: number | undefined
  /** Image, video, document: an inline preview. */
  readonly jpegThumbnail?: Uint8Array | undefined
  /** Sticker. */
  readonly isAnimated?: boolean | undefined
  /** Image, video, audio: the recipient can open it once. */
  readonly viewOnce?: boolean | undefined
  /** Quote, mentions, expiration. */
  readonly contextInfo?: ContextInfo | undefined
}

/** The mimetype of each kind when the caller names none. */
export const DEFAULT_MIMETYPES: Readonly<Record<MediaKind, string>> = {
  image: 'image/jpeg',
  video: 'video/mp4',
  audio: 'audio/ogg; codecs=opus',
  document: 'application/pdf',
  sticker: 'image/webp',
}

/**
 * The media type (HKDF label and CDN path) a kind is encrypted and uploaded
 * as. Kinds and types share their names; stickers are encrypted as images by
 * `MediaCrypto`.
 */
export const mediaTypeOf = (input: Pick<MediaInput, 'kind'>): MediaType =>
  input.kind

/** The fields every media sub-message gets from an upload. */
const uploadedFields = (input: MediaInput, uploaded: Uploaded) => ({
  url: uploaded.url,
  directPath: uploaded.directPath,
  mediaKey: uploaded.mediaKey,
  fileEncSha256: uploaded.fileEncSha256,
  fileSha256: uploaded.fileSha256,
  fileLength: BigInt(uploaded.fileLength),
  mediaKeyTimestamp: BigInt(uploaded.mediaKeyTimestamp),
  mimetype: input.mimetype ?? DEFAULT_MIMETYPES[input.kind],
})

/**
 * The message that sends an uploaded blob: a sub-message of the input's kind
 * (`imageMessage`, `videoMessage`, ...) holding what the upload produced
 * (`url`, `directPath`, `mediaKey`, the hashes, `fileLength`,
 * `mediaKeyTimestamp`, the mimetype) and the input fields that kind uses.
 * Fields the input leaves out are left out of the message. `viewOnce` is set
 * on the sub-message itself; it does not wrap the message in
 * `viewOnceMessage`.
 */
export const mediaMessage = (
  input: MediaInput,
  uploaded: Uploaded,
): Message => {
  const common = uploadedFields(input, uploaded)
  switch (input.kind) {
    case 'image':
      return {
        imageMessage: {
          ...common,
          ...defined({
            caption: input.caption,
            width: input.width,
            height: input.height,
            jpegThumbnail: input.jpegThumbnail,
            viewOnce: input.viewOnce,
            contextInfo: input.contextInfo,
          }),
        },
      }
    case 'video':
      return {
        videoMessage: {
          ...common,
          ...defined({
            caption: input.caption,
            seconds: input.seconds,
            gifPlayback: input.gifPlayback,
            width: input.width,
            height: input.height,
            jpegThumbnail: input.jpegThumbnail,
            viewOnce: input.viewOnce,
            contextInfo: input.contextInfo,
          }),
        },
      }
    case 'audio':
      return {
        audioMessage: {
          ...common,
          ...defined({
            seconds: input.seconds,
            ptt: input.ptt,
            waveform: input.waveform,
            viewOnce: input.viewOnce,
            contextInfo: input.contextInfo,
          }),
        },
      }
    case 'document':
      return {
        documentMessage: {
          ...common,
          fileName: input.fileName ?? 'file',
          ...defined({
            caption: input.caption,
            title: input.title,
            pageCount: input.pageCount,
            jpegThumbnail: input.jpegThumbnail,
            contextInfo: input.contextInfo,
          }),
        },
      }
    case 'sticker':
      return {
        stickerMessage: {
          ...common,
          ...defined({
            width: input.width,
            height: input.height,
            isAnimated: input.isAnimated,
            contextInfo: input.contextInfo,
          }),
        },
      }
  }
}

// ---------------------------------------------------------------------------
// Media retry
// ---------------------------------------------------------------------------

const utf8 = new TextEncoder()

/**
 * The request that asks the phone to upload expired media again, sent when a
 * download answered 404 or 410:
 *
 * ```
 * <receipt id="<message id>" to="<our user JID>" type="server-error">
 *   <encrypt><enc_p>ciphertext</enc_p><enc_iv>iv</enc_iv></encrypt>
 *   <rmr jid="<chat>" from_me="true|false" participant="<sender, in groups>"/>
 * </receipt>
 * ```
 *
 * The `<encrypt>` carries a `ServerErrorReceipt { stanzaId }` encrypted with
 * AES-256-GCM under `retryKey(mediaKey)`, the message id as additional data
 * and a 12-byte `iv` from the caller. The phone answers with a
 * `mediaretry` notification ({@link decodeReuploadNotification}). `meJid` may
 * carry a device suffix; the receipt goes to our own user.
 */
export const reuploadRequest = (options: {
  readonly key: MessageKey
  readonly mediaKey: Uint8Array
  readonly meJid: string
  /** 12 random bytes. */
  readonly iv: Uint8Array
}): BinaryNode => {
  const { key, mediaKey, meJid, iv } = options
  const ciphertext = aesGcmEncrypt(
    MediaCrypto.retryKey(mediaKey),
    iv,
    ServerErrorReceipt.encode({ stanzaId: key.id }),
    utf8.encode(key.id),
  )
  return node(
    'receipt',
    {
      id: key.id,
      to: Jid.normalizeUser(meJid) || meJid,
      type: 'server-error',
    },
    [
      node('encrypt', {}, [
        node('enc_p', {}, ciphertext),
        node('enc_iv', {}, iv),
      ]),
      node('rmr', {
        jid: key.remoteJid,
        from_me: String(key.fromMe),
        participant: key.participant || undefined,
      }),
    ],
  )
}

/** The phone's answer to a re-upload request, for one message. */
export interface ReuploadOutcome {
  /** The message the answer is about. */
  readonly key: MessageKey
  /** The new `directPath`, or why the phone could not provide one. */
  readonly result: Result.Result<{ readonly directPath: string }, MediaError>
}

/** The message key a media-retry notification is about: its `id` and `<rmr>`. */
const retryKeyOf = (
  notification: BinaryNode,
): Result.Result<MessageKey, MediaError> => {
  const { id } = notification.attrs
  if (!id) return protocolFailure('media retry notification without an id')
  const rmr = child(notification, 'rmr')
  if (Option.isNone(rmr)) {
    return protocolFailure(`media retry notification ${id} without <rmr>`)
  }
  const { jid, from_me: fromMe, participant } = rmr.value.attrs
  if (!jid) {
    return protocolFailure(`media retry notification ${id}: <rmr> without jid`)
  }
  return Result.succeed({
    remoteJid: jid,
    fromMe: fromMe === 'true',
    id,
    ...(participant ? { participant } : {}),
  })
}

const resultName = (result: number): string =>
  Object.entries(MediaRetryResultType).find(
    ([, value]) => value === result,
  )?.[0] ?? `result ${result}`

/** What a media-retry result other than `SUCCESS` means for the download. */
const retryFailure = (
  result: MediaRetryResultType,
  detail: string,
): MediaError =>
  mediaError(
    result === MediaRetryResultType.NOT_FOUND ? 'Expired' : 'Protocol',
    `the phone could not re-upload the media (${detail})`,
  )

/** Decrypts the `<encrypt>` of a notification into the phone's answer. */
const decryptRetry = (
  notification: BinaryNode,
  key: MessageKey,
  mediaKeyFor: (key: MessageKey) => Option.Option<Uint8Array>,
): Result.Result<{ readonly directPath: string }, MediaError> =>
  Result.gen(function* () {
    const failed = errorOf(notification)
    if (Option.isSome(failed)) {
      return yield* protocolFailure(
        `the phone could not re-upload the media (code ${failed.value.code})`,
      )
    }
    const encrypt = Option.getOrUndefined(child(notification, 'encrypt'))
    const ciphertext = childBytes(encrypt, 'enc_p')
    const iv = childBytes(encrypt, 'enc_iv')
    if (Option.isNone(ciphertext) || Option.isNone(iv)) {
      return yield* protocolFailure(
        'the media retry notification has no ciphertext or iv',
      )
    }
    const mediaKey = mediaKeyFor(key)
    if (Option.isNone(mediaKey)) {
      return yield* protocolFailure(`no media key for ${key.id}`)
    }
    const plaintext = yield* aesGcmDecrypt(
      MediaCrypto.retryKey(mediaKey.value),
      iv.value,
      ciphertext.value,
      utf8.encode(key.id),
    ).pipe(
      Result.mapError(error =>
        mediaError(
          'Crypto',
          `cannot decrypt the media retry notification: ${error.reason}`,
          error,
        ),
      ),
    )
    const answer = yield* MediaRetryNotification.decode(plaintext).pipe(
      Result.mapError(error =>
        mediaError(
          'Protocol',
          `bad media retry notification: ${error.message}`,
          error,
        ),
      ),
    )
    // proto3 leaves out a zero, so an absent result is GENERAL_ERROR.
    const result = answer.result ?? MediaRetryResultType.GENERAL_ERROR
    if (result !== MediaRetryResultType.SUCCESS) {
      return yield* Result.fail(retryFailure(result, resultName(result)))
    }
    if (!answer.directPath) {
      return yield* protocolFailure(
        'the phone reported SUCCESS without a directPath',
      )
    }
    return { directPath: answer.directPath }
  })

/**
 * Reads the phone's answer to a {@link reuploadRequest}:
 * `<notification type="mediaretry" id="<message id>"><rmr jid from_me participant?/>`
 * followed by either `<encrypt><enc_p/><enc_iv/></encrypt>` or an
 * `<error code/>`.
 *
 * The outer `Result` fails with `Protocol` when the stanza cannot be read at
 * all (no `id`, no `<rmr>`, no `jid` on it). Otherwise it succeeds with the
 * message key and an inner `result`:
 *
 * - `<error code>`, no `<encrypt>` children, or no media key for the message
 *   (`mediaKeyFor`) fail with `Protocol`.
 * - A notification that does not decrypt (wrong key, AES-GCM with the message
 *   id as additional data) fails with `Crypto`, and one that does not decode
 *   with `Protocol`.
 * - `result` `NOT_FOUND` fails with `Expired`; `GENERAL_ERROR` and
 *   `DECRYPTION_ERROR` fail with `Protocol`.
 * - Only `SUCCESS` with a `directPath` succeeds; download from that path.
 */
export const decodeReuploadNotification = (
  notification: BinaryNode,
  mediaKeyFor: (key: MessageKey) => Option.Option<Uint8Array>,
): Result.Result<ReuploadOutcome, MediaError> =>
  retryKeyOf(notification).pipe(
    Result.map(key => ({
      key,
      result: decryptRetry(notification, key, mediaKeyFor),
    })),
  )
