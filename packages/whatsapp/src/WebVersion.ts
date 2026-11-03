import { Effect, Layer, Option, Schema } from 'effect'
import { HttpClient } from 'effect/http'
import type { HttpClientError } from 'effect/http'

import { WhatsAppConfig } from './Config'
import type { Version } from './Config'

/**
 * The WhatsApp Web version to advertise, read from a live {@link Source}.
 * The server turns away clients whose version it no longer serves, so a
 * version baked into the code goes stale.
 *
 * - {@link fetchLatest} reads it and fails with a {@link WebVersionError}.
 * - {@link latestOr} falls back to a given version, with a warning.
 * - {@link layer} and {@link layerVersionList} provide `WhatsAppConfig` with
 *   that version filled in.
 *
 * @module
 */

/**
 * Where the version is read from.
 *
 * - `ServiceWorker`: WhatsApp Web's own service worker, which names the
 *   revision it was built from, the way Baileys' `fetchLatestWaWebVersion`
 *   reads it. It is the authority, but the site sends no CORS headers, so it
 *   only works outside a browser page (Node, Bun, a build script).
 * - `VersionList`: the list of WhatsApp Web versions WPPConnect publishes
 *   (`wppconnect-team/wa-version`), served by jsDelivr with CORS headers, so
 *   a browser page can read it. jsDelivr's caching lets it trail the site by
 *   up to a week, well inside the two months the list gives each version.
 */
export type Source = 'ServiceWorker' | 'VersionList'

/** WhatsApp Web's service worker. */
export const SERVICE_WORKER_URL = 'https://web.whatsapp.com/sw.js'

/** WPPConnect's version list on jsDelivr. */
export const VERSION_LIST_URL =
  'https://cdn.jsdelivr.net/gh/wppconnect-team/wa-version@main/versions.json'

/** The first two parts of every WhatsApp Web version; only the revision moves. */
const WEB_VERSION_PREFIX = [2, 3000] as const

/**
 * Headers the site wants from a script; without a browser's own it may serve
 * something else.
 */
const SERVICE_WORKER_HEADERS = {
  'sec-fetch-site': 'none',
  'user-agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
} as const

/** How long a source gets to answer before the fallback applies. */
const TIMEOUT = '10 seconds'

/**
 * The version could not be read. `Http` is a failed request, `Status` a
 * reply other than 2xx, `NoVersion` a reply that names no usable version
 * and `Timeout` no answer in time.
 */
export class WebVersionError extends Schema.TaggedError<WebVersionError>()(
  'WebVersionError',
  {
    reason: Schema.Literals(['Http', 'Status', 'NoVersion', 'Timeout']),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `${this.reason}: ${this.detail}`
  }
}

const webVersionError = (
  reason: WebVersionError['reason'],
  detail: string,
): WebVersionError => new WebVersionError({ reason, detail })

const fromHttp = (error: HttpClientError.HttpClientError): WebVersionError =>
  webVersionError('Http', error.reason._tag)

const isUsable = (part: number): boolean => Number.isSafeInteger(part)

/** `"client_revision":1052855845`, quoted or escaped inside a string literal. */
const REVISION = /\\?"client_revision\\?":\s*(\d+)/

/** The version a service worker script names, if it names a revision. */
export const parseServiceWorker = (script: string): Option.Option<Version> =>
  Option.fromNullishOr(REVISION.exec(script)?.[1]).pipe(
    Option.map(Number),
    Option.filter(revision => isUsable(revision) && revision > 0),
    Option.map(revision => [...WEB_VERSION_PREFIX, revision] as const),
  )

/** `2.3000.1052828872`, with the `-alpha` or `-beta` tag the list adds. */
const DOTTED = /^(\d+)\.(\d+)\.(\d+)(?:-[\w.]+)?$/

/** The version a dotted string names, as the version list writes them. */
export const parseDotted = (dotted: string): Option.Option<Version> =>
  Option.fromNullishOr(DOTTED.exec(dotted.trim())).pipe(
    Option.map(
      ([, primary, secondary, tertiary]) =>
        [Number(primary), Number(secondary), Number(tertiary)] as const,
    ),
    Option.filter(version => version.every(isUsable) && version[2] > 0),
  )

/** The part of the version list read here: the newest stable version. */
const VersionList = Schema.Struct({ currentVersion: Schema.String })

/**
 * A 2xx reply to `GET url`. Trace headers stay off: the hosts gain nothing
 * from them, and jsDelivr's preflight would refuse them in a browser.
 */
const get = Effect.fnUntraced(function* (
  url: string,
  headers?: Record<string, string>,
) {
  const http = yield* HttpClient.HttpClient
  const response = yield* http
    .get(url, { headers })
    .pipe(
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.mapError(fromHttp),
    )
  if (response.status < 200 || response.status >= 300) {
    return yield* webVersionError('Status', `HTTP ${response.status}`)
  }
  return response
})

const found = (
  version: Option.Option<Version>,
  detail: string,
): Effect.Effect<Version, WebVersionError> =>
  Option.match(version, {
    onNone: () => Effect.fail(webVersionError('NoVersion', detail)),
    onSome: Effect.succeed,
  })

const fromServiceWorker = Effect.fnUntraced(function* () {
  const response = yield* get(SERVICE_WORKER_URL, SERVICE_WORKER_HEADERS)
  const script = yield* response.text.pipe(Effect.mapError(fromHttp))
  return yield* found(
    parseServiceWorker(script),
    'the script names no client_revision',
  )
})

/** The part of the list read here, from the reply's JSON text. */
const decodeVersionList = Schema.decodeEffect(
  Schema.fromJsonString(VersionList),
)

const fromVersionList = Effect.fnUntraced(function* () {
  const response = yield* get(VERSION_LIST_URL)
  const text = yield* response.text.pipe(Effect.mapError(fromHttp))
  const list = yield* decodeVersionList(text).pipe(
    Effect.mapError(error =>
      webVersionError('NoVersion', `unusable list: ${error.message}`),
    ),
  )
  return yield* found(
    parseDotted(list.currentVersion),
    `the list names ${JSON.stringify(list.currentVersion)}`,
  )
})

/** Reads the latest WhatsApp Web version from `source`. */
export const fetchLatest = Effect.fn('WebVersion.fetchLatest')(function* (
  source: Source = 'ServiceWorker',
) {
  const read =
    source === 'ServiceWorker' ? fromServiceWorker() : fromVersionList()
  return yield* read.pipe(
    Effect.timeout(TIMEOUT),
    Effect.mapError(error =>
      error._tag === 'TimeoutError'
        ? webVersionError('Timeout', `no answer within ${TIMEOUT}`)
        : error,
    ),
  )
})

/**
 * The latest version, or `fallback` when it cannot be read (logged as a
 * warning), so a source that is down never stops the client from connecting.
 */
export const latestOr = Effect.fn('WebVersion.latestOr')(function* (
  fallback: Version,
  source: Source = 'ServiceWorker',
) {
  return yield* fetchLatest(source).pipe(
    Effect.catch(error =>
      Effect.logWarning(
        `could not fetch the latest WhatsApp Web version (${source}), using ${fallback.join('.')}: ${error.message}`,
      ).pipe(Effect.as(fallback)),
    ),
  )
})

const layerFrom = (
  source: Source,
): Layer.Layer<never, never, HttpClient.HttpClient> =>
  Layer.effect(
    WhatsAppConfig,
    Effect.gen(function* () {
      const config = yield* WhatsAppConfig
      const version = yield* latestOr(config.version, source)
      return { ...config, version }
    }),
  )

/**
 * `WhatsAppConfig` with the version the service worker names in place of the
 * one already configured, which stays as the fallback. Everything else it
 * holds is kept, so provide it on top of any configuration. For Node, Bun and
 * scripts; a browser page uses {@link layerVersionList}.
 *
 * ```ts
 * WhatsAppClient.layerWebSocket.pipe(
 *   Layer.provide(WebVersion.layer),
 *   Layer.provide(FetchHttpClient.layer),
 * )
 * ```
 */
export const layer: Layer.Layer<never, never, HttpClient.HttpClient> =
  layerFrom('ServiceWorker')

/**
 * {@link layer} reading the version list instead, which a browser page can
 * reach.
 */
export const layerVersionList: Layer.Layer<
  never,
  never,
  HttpClient.HttpClient
> = layerFrom('VersionList')
