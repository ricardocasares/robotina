import { Duration, Effect, Fiber, Stream } from 'effect'
import { HttpBody, HttpClient } from 'effect/http'
import type { HttpClientResponse } from 'effect/http'
import { TestClock } from 'effect/testing'

import { assert, describe, it } from '@effect/vitest'

import { concat } from '../Crypto'
import { make } from './FakeMediaServer'
import type { FakeMediaServer } from './FakeMediaServer'

const utf8 = new TextEncoder()
const text = new TextDecoder()

const UPLOAD_URL = 'https://mmg.test/mms/image/TOKEN?auth=AUTH&token=TOKEN'

const post = (url: string, body: Uint8Array) =>
  HttpClient.post(url, {
    headers: { Origin: 'https://web.whatsapp.com' },
    body: HttpBody.uint8Array(body, 'application/octet-stream'),
  })

/** Runs `use` against a fresh fake with its layer provided as the client. */
const withServer = <A, E>(
  use: (server: FakeMediaServer) => Effect.Effect<A, E, HttpClient.HttpClient>,
  options?: Parameters<typeof make>[0],
) =>
  Effect.gen(function* () {
    const server = yield* make(options)
    return yield* use(server).pipe(Effect.provide(server.layer))
  })

const bodyOf = (response: HttpClientResponse.HttpClientResponse) =>
  response.arrayBuffer.pipe(Effect.map(buffer => new Uint8Array(buffer)))

describe('FakeMediaServer', () => {
  it.effect('stores an upload and serves it back', () =>
    withServer(server =>
      Effect.gen(function* () {
        const data = Uint8Array.of(1, 2, 3, 4, 5)
        const uploaded = yield* post(UPLOAD_URL, data)
        assert.strictEqual(uploaded.status, 200)
        const reply = (yield* uploaded.json) as {
          url: string
          direct_path: string
        }
        assert.strictEqual(
          reply.direct_path,
          '/v/t62.7118-24/1_TOKEN?ccb=11-4&oh=test',
        )
        assert.strictEqual(reply.url, `https://mmg.test${reply.direct_path}`)

        const downloaded = yield* HttpClient.get(reply.url)
        assert.strictEqual(downloaded.status, 200)
        assert.deepStrictEqual(yield* bodyOf(downloaded), data)

        // Downloads are served from any host.
        const elsewhere = yield* HttpClient.get(
          `https://mmg.whatsapp.net${reply.direct_path}`,
        )
        assert.deepStrictEqual(yield* bodyOf(elsewhere), data)

        const [upload] = yield* server.uploads
        assert.strictEqual(upload?.url, UPLOAD_URL)
        assert.strictEqual(upload?.hostname, 'mmg.test')
        assert.strictEqual(upload?.path, '/mms/image')
        assert.strictEqual(upload?.token, 'TOKEN')
        assert.strictEqual(upload?.auth, 'AUTH')
        assert.strictEqual(upload?.directPath, reply.direct_path)
        assert.deepStrictEqual(upload?.body, data)
        assert.strictEqual(upload?.headers.origin, 'https://web.whatsapp.com')
        assert.strictEqual(
          upload?.headers['content-type'],
          'application/octet-stream',
        )
      }),
    ),
  )

  it.effect('numbers the uploads', () =>
    withServer(server =>
      Effect.gen(function* () {
        for (const token of ['A', 'B']) {
          yield* post(
            `https://mmg.test/mms/video/${token}?auth=x&token=${token}`,
            utf8.encode(token),
          )
        }
        const uploads = yield* server.uploads
        assert.deepStrictEqual(
          uploads.map(upload => upload.directPath),
          [
            '/v/t62.7118-24/1_A?ccb=11-4&oh=test',
            '/v/t62.7118-24/2_B?ccb=11-4&oh=test',
          ],
        )
        assert.deepStrictEqual(
          uploads.map(upload => upload.path),
          ['/mms/video', '/mms/video'],
        )
      }),
    ),
  )

  it.effect('reads a streamed request body', () =>
    withServer(server =>
      Effect.gen(function* () {
        const chunks = [
          Uint8Array.of(1, 2),
          Uint8Array.of(3),
          Uint8Array.of(4, 5, 6),
        ]
        const response = yield* HttpClient.post(UPLOAD_URL, {
          body: HttpBody.stream(Stream.fromIterable(chunks)),
        })
        assert.strictEqual(response.status, 200)
        const [upload] = yield* server.uploads
        assert.deepStrictEqual(upload?.body, concat(...chunks))
      }),
    ),
  )

  it.effect('answers 404 for unknown paths, hosts and methods', () =>
    withServer(server =>
      Effect.gen(function* () {
        const statuses = [
          (yield* HttpClient.get('https://mmg.test/v/unknown')).status,
          (yield* post(
            'https://other.test/mms/image/T?auth=a&token=T',
            Uint8Array.of(1),
          )).status,
          (yield* post('https://mmg.test/elsewhere', Uint8Array.of(1))).status,
          (yield* post('https://mmg.test/mms/image', Uint8Array.of(1))).status,
          (yield* HttpClient.head('https://mmg.test/v/unknown')).status,
        ]
        assert.deepStrictEqual(statuses, [404, 404, 404, 404, 404])
        assert.lengthOf(yield* server.uploads, 0)
        assert.lengthOf(yield* server.requests, 5)
      }),
    ),
  )

  it.effect('only accepts uploads on its hosts', () =>
    withServer(
      server =>
        Effect.gen(function* () {
          const a = yield* post(
            'https://a.test/mms/image/T?auth=x&token=T',
            Uint8Array.of(1),
          )
          const b = yield* post(
            'https://b.test/mms/image/T?auth=x&token=T',
            Uint8Array.of(1),
          )
          const c = yield* post(
            'https://mmg.test/mms/image/T?auth=x&token=T',
            Uint8Array.of(1),
          )
          assert.deepStrictEqual(
            [a.status, b.status, c.status],
            [200, 200, 404],
          )
          assert.lengthOf(yield* server.uploads, 2)
        }),
      { hosts: ['a.test', 'b.test'] },
    ),
  )

  it.effect('serves seeded blobs, expired ones with 410', () =>
    withServer(server =>
      Effect.gen(function* () {
        yield* server.put('/v/seeded?a=1', Uint8Array.of(9, 8, 7))
        const ok = yield* HttpClient.get('https://mmg.test/v/seeded?a=1')
        assert.strictEqual(ok.status, 200)
        assert.deepStrictEqual(yield* bodyOf(ok), Uint8Array.of(9, 8, 7))
        // The query is part of the path.
        assert.strictEqual(
          (yield* HttpClient.get('https://mmg.test/v/seeded?a=2')).status,
          404,
        )

        yield* server.expire('/v/seeded?a=1')
        assert.strictEqual(
          (yield* HttpClient.get('https://mmg.test/v/seeded?a=1')).status,
          410,
        )
        // Putting again revives it; expiring something unknown is fine too.
        yield* server.put('/v/seeded?a=1', Uint8Array.of(1))
        assert.strictEqual(
          (yield* HttpClient.get('https://mmg.test/v/seeded?a=1')).status,
          200,
        )
        yield* server.expire('/v/never-stored')
        assert.strictEqual(
          (yield* HttpClient.get('https://mmg.test/v/never-stored')).status,
          410,
        )
      }),
    ),
  )

  it.effect('does not alias the bytes it was given', () =>
    withServer(server =>
      Effect.gen(function* () {
        const body = Uint8Array.of(1, 2, 3)
        yield* server.put('/v/x', body)
        body[0] = 99
        const response = yield* HttpClient.get('https://mmg.test/v/x')
        assert.deepStrictEqual(yield* bodyOf(response), Uint8Array.of(1, 2, 3))
      }),
    ),
  )

  it.effect('seeds any status and delivers in chunks', () =>
    withServer(server =>
      Effect.gen(function* () {
        yield* server.put('/v/teapot', Uint8Array.of(1), { status: 418 })
        assert.strictEqual(
          (yield* HttpClient.get('https://mmg.test/v/teapot')).status,
          418,
        )

        yield* server.put(
          '/v/chunky',
          Uint8Array.from({ length: 10 }, (_, i) => i),
          {
            chunkSize: 4,
          },
        )
        const response = yield* HttpClient.get('https://mmg.test/v/chunky')
        const chunks = yield* Stream.runCollect(response.stream)
        assert.deepStrictEqual(
          chunks.map(chunk => chunk.length),
          [4, 4, 2],
        )
        assert.deepStrictEqual(
          concat(...chunks),
          Uint8Array.from({ length: 10 }, (_, i) => i),
        )
      }),
    ),
  )

  it.effect('fails the next upload to a host with 500, once per call', () =>
    withServer(
      server =>
        Effect.gen(function* () {
          yield* server.failNextUpload('a.test')
          yield* server.failNextUpload('a.test')
          const statuses: Array<number> = []
          for (const host of ['a.test', 'b.test', 'a.test', 'a.test']) {
            const response = yield* post(
              `https://${host}/mms/image/T?auth=x&token=T`,
              Uint8Array.of(1),
            )
            statuses.push(response.status)
          }
          assert.deepStrictEqual(statuses, [500, 200, 500, 200])
          // Only the accepted uploads are recorded as uploads.
          assert.deepStrictEqual(
            (yield* server.uploads).map(upload => upload.hostname),
            ['b.test', 'a.test'],
          )
          assert.lengthOf(yield* server.requests, 4)
        }),
      { hosts: ['a.test', 'b.test'] },
    ),
  )

  it.effect('delays uploads to a host on the test clock', () =>
    withServer(server =>
      Effect.gen(function* () {
        yield* server.delayUploads('mmg.test', Duration.seconds(30))
        const upload = yield* Effect.forkChild(
          post(UPLOAD_URL, Uint8Array.of(1)),
        )
        while ((yield* server.requests).length < 1) yield* Effect.yieldNow
        yield* TestClock.adjust(Duration.seconds(29))
        assert.isUndefined(upload.pollUnsafe())
        yield* TestClock.adjust(Duration.seconds(1))
        const response = yield* Fiber.join(upload)
        assert.strictEqual(response.status, 200)

        // A zero delay switches it off.
        yield* server.delayUploads('mmg.test', Duration.zero)
        const quick = yield* post(UPLOAD_URL, Uint8Array.of(2))
        assert.strictEqual(quick.status, 200)
      }),
    ),
  )

  it.effect('records every request, in order', () =>
    withServer(server =>
      Effect.gen(function* () {
        yield* post(UPLOAD_URL, Uint8Array.of(1))
        yield* HttpClient.get('https://mmg.test/v/missing')
        const requests = yield* server.requests
        assert.deepStrictEqual(
          requests.map(request => [request.method, request.url]),
          [
            ['POST', UPLOAD_URL],
            ['GET', 'https://mmg.test/v/missing'],
          ],
        )
      }),
    ),
  )

  it.effect('answers uploads with JSON the media service can read', () =>
    withServer(() =>
      Effect.gen(function* () {
        const response = yield* post(UPLOAD_URL, utf8.encode('payload'))
        assert.strictEqual(response.headers['content-type'], 'application/json')
        const reply = JSON.parse(text.decode(yield* bodyOf(response)))
        assert.deepStrictEqual(Object.keys(reply).sort(), [
          'direct_path',
          'url',
        ])
        const downloaded = yield* HttpClient.get(reply.url)
        assert.strictEqual(text.decode(yield* bodyOf(downloaded)), 'payload')
      }),
    ),
  )
})
