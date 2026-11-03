import { Effect, Exit, Option, Ref } from 'effect'
import { describe, expect, test } from 'vitest'

import type { MessageKey } from '@robotina/whatsapp'

import { type BrokenMedia, type Download, MediaCache } from './mediaCache'

const KEY: MessageKey = {
  remoteJid: '5491112345678@s.whatsapp.net',
  fromMe: false,
  id: 'PHOTO',
}

const PHOTO: Download = {
  bytes: new Uint8Array([1, 2, 3]),
  mimetype: 'image/png',
}

/** A cache and a download that counts how often the cache runs it. */
const withCache = <A>(
  body: (
    cache: MediaCache['Service'],
    download: Effect.Effect<Download>,
    downloads: Ref.Ref<number>,
  ) => Effect.Effect<A, BrokenMedia>,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const cache = yield* MediaCache
      const downloads = yield* Ref.make(0)
      const download = Ref.update(downloads, count => count + 1).pipe(
        Effect.as(PHOTO),
      )

      return yield* body(cache, download, downloads)
    }).pipe(Effect.provide(MediaCache.layer)),
  )

describe('MediaCache', () => {
  test('downloads a message’s media once and holds its URL', async () => {
    const { first, second, count } = await withCache(
      (cache, download, downloads) =>
        Effect.gen(function* () {
          const first = yield* cache.resolve(KEY, download)
          const second = yield* cache.resolve(KEY, download)

          return { first, second, count: yield* Ref.get(downloads) }
        }),
    )

    expect(first).toMatch(/^blob:/)
    expect(second).toBe(first)
    expect(count).toBe(1)
  })

  test('a URL it holds that cannot be shown is broken media; one it does not hold is replaced', async () => {
    const { broken, replaced } = await withCache((cache, download) =>
      Effect.gen(function* () {
        const url = yield* cache.resolve(KEY, download)
        const broken = yield* Effect.exit(
          cache.resolve(KEY, download, { maybeBrokenUrl: Option.some(url) }),
        )
        const replaced = yield* cache.resolve(KEY, download, {
          maybeBrokenUrl: Option.some('blob:made-by-an-earlier-page'),
        })

        return { broken, replaced }
      }),
    )

    expect(Exit.isFailure(broken)).toBe(true)
    expect(replaced).toMatch(/^blob:/)
  })

  test('find answers with the URL of media it holds and nothing for media it does not, and never downloads', async () => {
    const { before, held, after, count } = await withCache(
      (cache, download, downloads) =>
        Effect.gen(function* () {
          const before = yield* cache.find(KEY)
          const held = yield* cache.resolve(KEY, download)
          const after = yield* cache.find(KEY)

          return { before, held, after, count: yield* Ref.get(downloads) }
        }),
    )

    expect(before).toEqual(Option.none())
    expect(after).toEqual(Option.some(held))
    expect(count).toBe(1)
  })

  test('clear forgets every message’s media, so the next resolve downloads it again', async () => {
    const { before, after, count } = await withCache(
      (cache, download, downloads) =>
        Effect.gen(function* () {
          const before = yield* cache.resolve(KEY, download)
          yield* cache.clear
          const after = yield* cache.resolve(KEY, download)

          return { before, after, count: yield* Ref.get(downloads) }
        }),
    )

    expect(after).not.toBe(before)
    expect(count).toBe(2)
  })
})
