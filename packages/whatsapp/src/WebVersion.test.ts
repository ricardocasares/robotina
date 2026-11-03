import { Duration, Effect, Fiber, Layer, Option } from 'effect'
import {
  HttpClient,
  HttpClientError,
  type HttpClientRequest,
  HttpClientResponse,
} from 'effect/http'
import { TestClock } from 'effect/testing'

import { assert, describe, it } from '@effect/vitest'

import { WhatsAppConfig, defaultConfig } from './Config'
import {
  SERVICE_WORKER_URL,
  VERSION_LIST_URL,
  WebVersionError,
  fetchLatest,
  latestOr,
  layer,
  layerVersionList,
  parseDotted,
  parseServiceWorker,
} from './WebVersion'

/** The shape of the live script: the revision sits in a quoted object key. */
const SCRIPT =
  'self.__x={"client_revision":1052855845,"other":1};importScripts()'

/** The shape of WPPConnect's list, cut to its last entry. */
const LIST = JSON.stringify({
  currentBeta: null,
  currentVersion: '2.3000.1052828872-alpha',
  versions: [
    {
      version: '2.3000.1052828872-alpha',
      beta: false,
      released: '2026-11-03T06:29:23.787Z',
      expire: '2027-01-03T06:29:23.787Z',
    },
  ],
  currentAlpha: '2.3000.1052828872-alpha',
})

/** An `HttpClient` that answers every request the same way, recording them. */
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

const silent = stubClient(() => Effect.never)

/** An `HttpClient` that answers every request, keeping the requests in `seen`. */
const recording = (
  body: string,
  seen: Array<HttpClientRequest.HttpClientRequest>,
) =>
  stubClient(request => {
    seen.push(request)
    return Effect.succeed(
      HttpClientResponse.fromWeb(request, new Response(body)),
    )
  })

const failureOf = <A, R>(effect: Effect.Effect<A, WebVersionError, R>) =>
  Effect.flip(effect)

describe('parseServiceWorker', () => {
  it('reads the revision of a quoted key', () => {
    assert.deepStrictEqual(
      parseServiceWorker(SCRIPT),
      Option.some([2, 3000, 1052855845]),
    )
  })

  it('reads the revision of a key escaped inside a string', () => {
    assert.deepStrictEqual(
      parseServiceWorker(String.raw`a="{\"client_revision\":1052855845}"`),
      Option.some([2, 3000, 1052855845]),
    )
  })

  it('tolerates whitespace after the colon', () => {
    assert.deepStrictEqual(
      parseServiceWorker('{"client_revision":   7}'),
      Option.some([2, 3000, 7]),
    )
  })

  it('finds nothing in a script without the key', () => {
    assert.isTrue(Option.isNone(parseServiceWorker('self.__x={"revision":1}')))
  })

  it('finds nothing when the revision is not a number', () => {
    assert.isTrue(
      Option.isNone(parseServiceWorker('{"client_revision":"abc"}')),
    )
  })

  it('rejects a revision of zero', () => {
    assert.isTrue(Option.isNone(parseServiceWorker('{"client_revision":0}')))
  })
})

describe('parseDotted', () => {
  it('reads a version the list tags as alpha', () => {
    assert.deepStrictEqual(
      parseDotted('2.3000.1052828872-alpha'),
      Option.some([2, 3000, 1052828872]),
    )
  })

  it('reads a version without a tag', () => {
    assert.deepStrictEqual(
      parseDotted('2.3000.1052828872'),
      Option.some([2, 3000, 1052828872]),
    )
  })

  it('finds nothing in a version with two parts', () => {
    assert.isTrue(Option.isNone(parseDotted('2.3000')))
  })

  it('finds nothing in a version with text in a part', () => {
    assert.isTrue(Option.isNone(parseDotted('2.3000.next')))
  })

  it('rejects a revision of zero', () => {
    assert.isTrue(Option.isNone(parseDotted('2.3000.0')))
  })
})

describe('fetchLatest', () => {
  it.effect('answers the version the service worker names', () =>
    Effect.gen(function* () {
      const version = yield* fetchLatest()
      assert.deepStrictEqual(version, [2, 3000, 1052855845])
    }).pipe(Effect.provide(replyWith(200, SCRIPT))),
  )

  it.effect('asks the service worker with the headers a browser sends', () =>
    Effect.gen(function* () {
      const seen: Array<HttpClientRequest.HttpClientRequest> = []
      yield* fetchLatest().pipe(Effect.provide(recording(SCRIPT, seen)))
      assert.strictEqual(seen.length, 1)
      assert.strictEqual(seen[0]?.url, SERVICE_WORKER_URL)
      assert.strictEqual(seen[0]?.method, 'GET')
      assert.strictEqual(seen[0]?.headers['sec-fetch-site'], 'none')
      assert.include(seen[0]?.headers['user-agent'] ?? '', 'Chrome/')
    }),
  )

  it.effect('fails with Status on a reply that is not 2xx', () =>
    Effect.gen(function* () {
      const error = yield* failureOf(fetchLatest())
      assert.strictEqual(error.reason, 'Status')
      assert.include(error.message, '503')
    }).pipe(Effect.provide(replyWith(503, SCRIPT))),
  )

  it.effect('fails with NoVersion on a script that names none', () =>
    Effect.gen(function* () {
      const error = yield* failureOf(fetchLatest())
      assert.strictEqual(error.reason, 'NoVersion')
    }).pipe(Effect.provide(replyWith(200, '<html>blocked</html>'))),
  )

  it.effect('fails with Http when the request does not go through', () =>
    Effect.gen(function* () {
      const error = yield* failureOf(fetchLatest())
      assert.strictEqual(error.reason, 'Http')
    }).pipe(Effect.provide(unreachable)),
  )

  it.effect('fails with Timeout when the site never answers', () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(failureOf(fetchLatest()))
      yield* TestClock.adjust(Duration.seconds(10))
      const error = yield* Fiber.join(fiber)
      assert.strictEqual(error.reason, 'Timeout')
    }).pipe(Effect.provide(silent)),
  )
})

describe('fetchLatest from the version list', () => {
  it.effect('answers the current version the list names', () =>
    Effect.gen(function* () {
      const version = yield* fetchLatest('VersionList')
      assert.deepStrictEqual(version, [2, 3000, 1052828872])
    }).pipe(Effect.provide(replyWith(200, LIST))),
  )

  it.effect('asks jsDelivr without headers that need a preflight', () =>
    Effect.gen(function* () {
      const seen: Array<HttpClientRequest.HttpClientRequest> = []
      yield* fetchLatest('VersionList').pipe(
        Effect.provide(recording(LIST, seen)),
      )
      assert.strictEqual(seen.length, 1)
      assert.strictEqual(seen[0]?.url, VERSION_LIST_URL)
      assert.strictEqual(seen[0]?.method, 'GET')
      assert.deepStrictEqual(Object.keys(seen[0]?.headers ?? {}), [])
    }),
  )

  it.effect('fails with Status on a reply that is not 2xx', () =>
    Effect.gen(function* () {
      const error = yield* failureOf(fetchLatest('VersionList'))
      assert.strictEqual(error.reason, 'Status')
    }).pipe(Effect.provide(replyWith(404, 'Not found'))),
  )

  it.effect('fails with NoVersion on a reply that is not JSON', () =>
    Effect.gen(function* () {
      const error = yield* failureOf(fetchLatest('VersionList'))
      assert.strictEqual(error.reason, 'NoVersion')
    }).pipe(Effect.provide(replyWith(200, '<html>blocked</html>'))),
  )

  it.effect('fails with NoVersion on a list without a current version', () =>
    Effect.gen(function* () {
      const error = yield* failureOf(fetchLatest('VersionList'))
      assert.strictEqual(error.reason, 'NoVersion')
    }).pipe(Effect.provide(replyWith(200, '{"currentVersion":null}'))),
  )

  it.effect('fails with NoVersion on a current version it cannot read', () =>
    Effect.gen(function* () {
      const error = yield* failureOf(fetchLatest('VersionList'))
      assert.strictEqual(error.reason, 'NoVersion')
      assert.include(error.message, 'soon')
    }).pipe(Effect.provide(replyWith(200, '{"currentVersion":"soon"}'))),
  )

  it.effect('fails with Timeout when jsDelivr never answers', () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        failureOf(fetchLatest('VersionList')),
      )
      yield* TestClock.adjust(Duration.seconds(10))
      const error = yield* Fiber.join(fiber)
      assert.strictEqual(error.reason, 'Timeout')
    }).pipe(Effect.provide(silent)),
  )
})

describe('latestOr', () => {
  const fallback = [2, 3000, 1] as const

  it.effect('prefers the version the site names', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* latestOr(fallback), [2, 3000, 1052855845])
    }).pipe(Effect.provide(replyWith(200, SCRIPT))),
  )

  it.effect('falls back when the site cannot be read', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* latestOr(fallback), fallback)
    }).pipe(Effect.provide(unreachable)),
  )

  it.effect('falls back on a script without a revision', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* latestOr(fallback), fallback)
    }).pipe(Effect.provide(replyWith(200, 'nothing here'))),
  )

  it.effect('reads the version list when asked to', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* latestOr(fallback, 'VersionList'),
        [2, 3000, 1052828872],
      )
    }).pipe(Effect.provide(replyWith(200, LIST))),
  )

  it.effect('falls back when the version list cannot be read', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* latestOr(fallback, 'VersionList'), fallback)
    }).pipe(Effect.provide(unreachable)),
  )
})

describe('layer', () => {
  const configured = (
    via: Layer.Layer<HttpClient.HttpClient>,
    versionLayer = layer,
  ) =>
    Effect.gen(function* () {
      return yield* WhatsAppConfig
    }).pipe(
      Effect.provide(
        versionLayer.pipe(
          Layer.provide(via),
          Layer.provide(
            Layer.succeed(WhatsAppConfig, {
              ...defaultConfig,
              version: [2, 3000, 1],
              countryCode: 'BR',
            }),
          ),
        ),
      ),
    )

  it.effect('sets the latest version and keeps the rest of the config', () =>
    Effect.gen(function* () {
      const config = yield* configured(replyWith(200, SCRIPT))
      assert.deepStrictEqual(config.version, [2, 3000, 1052855845])
      assert.strictEqual(config.countryCode, 'BR')
    }),
  )

  it.effect('keeps the configured version when the site cannot be read', () =>
    Effect.gen(function* () {
      const config = yield* configured(unreachable)
      assert.deepStrictEqual(config.version, [2, 3000, 1])
      assert.strictEqual(config.countryCode, 'BR')
    }),
  )

  it.effect('layerVersionList sets the version the list names', () =>
    Effect.gen(function* () {
      const config = yield* configured(replyWith(200, LIST), layerVersionList)
      assert.deepStrictEqual(config.version, [2, 3000, 1052828872])
      assert.strictEqual(config.countryCode, 'BR')
    }),
  )

  it.effect('layerVersionList keeps the configured version on failure', () =>
    Effect.gen(function* () {
      const config = yield* configured(unreachable, layerVersionList)
      assert.deepStrictEqual(config.version, [2, 3000, 1])
    }),
  )
})
