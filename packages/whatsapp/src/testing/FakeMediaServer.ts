import { Duration, Effect, Layer, Ref, Stream } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import type { HttpClientRequest } from 'effect/http'

import { concat } from '../Crypto'

/**
 * An in-memory media CDN for tests, served as an `HttpClient` layer so the
 * code under test needs no network: provide `server.layer` where it asks for
 * `HttpClient.HttpClient`.
 *
 * ```ts
 * const cdn = yield* FakeMediaServer.make({ hosts: ['mmg.test'] })
 * const media = yield* Layer.build(
 *   Media.layer.pipe(Layer.provide(cdn.layer), Layer.provide(connection)),
 * )
 * ```
 *
 * It speaks the two requests WhatsApp's media CDN knows:
 *
 * - `POST https://<host>/mms/<kind>/<token>?auth=<auth>&token=<token>` stores
 *   the body under a generated `direct_path` and answers
 *   `{ "url": "https://<host><direct_path>", "direct_path": "<direct_path>" }`.
 *   Only the configured `hosts` accept uploads.
 * - `GET https://<host><direct_path>` serves the stored body, from any host.
 *   An unknown path answers 404, an expired one 410.
 *
 * Anything else answers 404. Every request is recorded; the accepted uploads
 * are recorded in more detail. Tests shape the server's behaviour with
 * {@link FakeMediaServer.put | put}, {@link FakeMediaServer.expire | expire},
 * {@link FakeMediaServer.failNextUpload | failNextUpload} and
 * {@link FakeMediaServer.delayUploads | delayUploads}.
 *
 * @module
 */

export interface FakeMediaServerOptions {
  /** The hosts that accept uploads. Defaults to `['mmg.test']`. */
  readonly hosts?: ReadonlyArray<string>
}

/** An upload the server accepted. */
export interface FakeUpload {
  /** The full request URL, query included. */
  readonly url: string
  /** The host the upload went to. */
  readonly hostname: string
  /** The upload path without the token, e.g. `/mms/image`. */
  readonly path: string
  /** The last path segment, which is also the `token` query parameter. */
  readonly token: string
  /** The `auth` query parameter. */
  readonly auth: string | undefined
  /** The request headers, names in lower case (`origin`, `content-type`, ...). */
  readonly headers: Readonly<Record<string, string>>
  /** The uploaded bytes (`ciphertext || mac`). */
  readonly body: Uint8Array
  /** The `direct_path` the server stored the body under. */
  readonly directPath: string
}

export interface PutOptions {
  /**
   * Deliver the body in chunks of this many bytes, so a stream sees several
   * chunks. By default the body arrives in one piece.
   */
  readonly chunkSize?: number
  /** Answer with this status instead of 200, for example 500. */
  readonly status?: number
}

export interface FakeMediaServer {
  /** Provides the fake as `HttpClient.HttpClient`. */
  readonly layer: Layer.Layer<HttpClient.HttpClient>
  /** The accepted uploads, oldest first. */
  readonly uploads: Effect.Effect<ReadonlyArray<FakeUpload>>
  /** Every request received, accepted or not, oldest first. */
  readonly requests: Effect.Effect<
    ReadonlyArray<HttpClientRequest.HttpClientRequest>
  >
  /**
   * Makes `body` downloadable at `directPath` (a path with its query, as in
   * a message's `directPath`). Replaces what was stored there, including an
   * expiry.
   */
  put(
    directPath: string,
    body: Uint8Array,
    options?: PutOptions,
  ): Effect.Effect<void>
  /** Makes `directPath` answer 410, like media the CDN already dropped. */
  expire(directPath: string): Effect.Effect<void>
  /** Makes the next upload to `hostname` answer 500; calls add up. */
  failNextUpload(hostname: string): Effect.Effect<void>
  /**
   * Makes every upload to `hostname` wait this long before it is answered
   * (on the test clock). Pass `Duration.zero` to stop.
   */
  delayUploads(hostname: string, duration: Duration.Input): Effect.Effect<void>
}

/** What `put` stored. */
interface Blob {
  readonly body: Uint8Array<ArrayBuffer>
  readonly status: number
  readonly chunkSize: number | undefined
}

interface State {
  readonly hosts: ReadonlyArray<string>
  readonly blobs: Ref.Ref<ReadonlyMap<string, Blob>>
  readonly uploads: Ref.Ref<ReadonlyArray<FakeUpload>>
  readonly requests: Ref.Ref<ReadonlyArray<HttpClientRequest.HttpClientRequest>>
  /** Uploads still to fail, by host. */
  readonly failures: Ref.Ref<ReadonlyMap<string, number>>
  readonly delays: Ref.Ref<ReadonlyMap<string, Duration.Duration>>
  /** Uploads accepted so far; numbers the generated direct paths. */
  readonly accepted: Ref.Ref<number>
}

const UPLOAD_PATH = /^(\/mms\/[^/]+)\/([^/]+)$/

const GONE = 410

const withEntry = <V>(
  map: ReadonlyMap<string, V>,
  key: string,
  value: V,
): ReadonlyMap<string, V> => new Map(map).set(key, value)

const append =
  <A>(item: A) =>
  (items: ReadonlyArray<A>): ReadonlyArray<A> => [...items, item]

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

const respond = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body: BodyInit | null = null,
  headers: Record<string, string> = {},
): HttpClientResponse.HttpClientResponse =>
  HttpClientResponse.fromWeb(request, new Response(body, { status, headers }))

const notFound = (request: HttpClientRequest.HttpClientRequest) =>
  respond(request, 404, 'not found')

const chunked = (
  body: Uint8Array<ArrayBuffer>,
  chunkSize: number,
): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({
    start: controller => {
      for (let offset = 0; offset < body.length; offset += chunkSize) {
        controller.enqueue(body.slice(offset, offset + chunkSize))
      }
      controller.close()
    },
  })

const serve = (
  request: HttpClientRequest.HttpClientRequest,
  blob: Blob,
): HttpClientResponse.HttpClientResponse => {
  if (blob.status !== 200) return respond(request, blob.status, 'unavailable')
  const headers = { 'content-type': 'application/octet-stream' }
  return respond(
    request,
    200,
    blob.chunkSize === undefined
      ? blob.body.slice()
      : chunked(blob.body, blob.chunkSize),
    headers,
  )
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** The request body as bytes; bodies that are not bytes read as empty. */
const bytesOf = (
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<Uint8Array<ArrayBuffer>> => {
  const { body } = request
  switch (body._tag) {
    case 'Uint8Array':
      return Effect.succeed(body.body.slice())
    case 'Stream':
      return body.stream.pipe(
        Stream.orDie,
        Stream.runCollect,
        Effect.map(chunks => concat(...chunks).slice()),
      )
    default:
      return Effect.succeed(new Uint8Array(0))
  }
}

/** Takes one pending failure of `host`, if there is one. */
const takeFailure = (state: State, host: string): Effect.Effect<boolean> =>
  Ref.modify(state.failures, pending => {
    const count = pending.get(host) ?? 0
    return count === 0
      ? ([false, pending] as const)
      : ([true, withEntry(pending, host, count - 1)] as const)
  })

const delayFor = (state: State, host: string): Effect.Effect<void> =>
  Ref.get(state.delays).pipe(
    Effect.flatMap(delays => {
      const delay = delays.get(host)
      return delay === undefined ? Effect.void : Effect.sleep(delay)
    }),
  )

const upload = Effect.fnUntraced(function* (
  state: State,
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
) {
  const match = UPLOAD_PATH.exec(url.pathname)
  const [, path, token] = match ?? []
  if (path === undefined || token === undefined) return notFound(request)
  if (!state.hosts.includes(url.host)) return notFound(request)

  const failing = yield* takeFailure(state, url.host)
  yield* delayFor(state, url.host)
  if (failing) return respond(request, 500, 'upload failed')

  const body = yield* bytesOf(request)
  const number = yield* Ref.updateAndGet(state.accepted, count => count + 1)
  const directPath = `/v/t62.7118-24/${number}_${token}?ccb=11-4&oh=test`
  yield* Ref.update(state.blobs, blobs =>
    withEntry(blobs, directPath, { body, status: 200, chunkSize: undefined }),
  )
  const entry: FakeUpload = {
    url: url.href,
    hostname: url.host,
    path,
    token,
    auth: url.searchParams.get('auth') ?? undefined,
    headers: Object.fromEntries(Object.entries(request.headers)),
    body: body.slice(),
    directPath,
  }
  yield* Ref.update(state.uploads, append(entry))
  return respond(
    request,
    200,
    JSON.stringify({
      url: `https://${url.host}${directPath}`,
      direct_path: directPath,
    }),
    { 'content-type': 'application/json' },
  )
})

const download = Effect.fnUntraced(function* (
  state: State,
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
) {
  const blob = (yield* Ref.get(state.blobs)).get(`${url.pathname}${url.search}`)
  return blob === undefined ? notFound(request) : serve(request, blob)
})

const handle = (
  state: State,
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
): Effect.Effect<HttpClientResponse.HttpClientResponse> =>
  Ref.update(state.requests, append(request)).pipe(
    Effect.andThen(
      request.method === 'POST'
        ? upload(state, request, url)
        : request.method === 'GET'
          ? download(state, request, url)
          : Effect.succeed(notFound(request)),
    ),
  )

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

/** Starts a fake media CDN. */
export const make = Effect.fn('FakeMediaServer.make')(function* (
  options: FakeMediaServerOptions = {},
): Effect.fn.Return<FakeMediaServer> {
  const state: State = {
    hosts: options.hosts ?? ['mmg.test'],
    blobs: yield* Ref.make<ReadonlyMap<string, Blob>>(new Map()),
    uploads: yield* Ref.make<ReadonlyArray<FakeUpload>>([]),
    requests: yield* Ref.make<
      ReadonlyArray<HttpClientRequest.HttpClientRequest>
    >([]),
    failures: yield* Ref.make<ReadonlyMap<string, number>>(new Map()),
    delays: yield* Ref.make<ReadonlyMap<string, Duration.Duration>>(new Map()),
    accepted: yield* Ref.make(0),
  }
  const client = HttpClient.make((request, url) => handle(state, request, url))

  return {
    layer: Layer.succeed(HttpClient.HttpClient, client),
    uploads: Ref.get(state.uploads),
    requests: Ref.get(state.requests),
    put: (directPath, body, putOptions) =>
      Ref.update(state.blobs, blobs =>
        withEntry(blobs, directPath, {
          body: body.slice(),
          status: putOptions?.status ?? 200,
          chunkSize: putOptions?.chunkSize,
        }),
      ),
    expire: directPath =>
      Ref.update(state.blobs, blobs =>
        withEntry(blobs, directPath, {
          body: new Uint8Array(0),
          status: GONE,
          chunkSize: undefined,
        }),
      ),
    failNextUpload: hostname =>
      Ref.update(state.failures, pending =>
        withEntry(pending, hostname, (pending.get(hostname) ?? 0) + 1),
      ),
    delayUploads: (hostname, duration) =>
      Ref.update(state.delays, delays =>
        withEntry(delays, hostname, Duration.fromInputUnsafe(duration)),
      ),
  }
})
