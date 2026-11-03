import {
  Array,
  Context,
  Data,
  Effect,
  Layer,
  Option,
  Ref,
  Semaphore,
} from 'effect'

import type { MessageKey } from '@robotina/whatsapp'

/**
 * The media of the messages the browser has shown, and the object URLs it
 * shows them from.
 *
 * The decrypted bytes go to the Cache API (`robotina-media`, one entry per
 * message, with the mimetype as its `Content-Type`), so media downloaded once
 * opens again offline and never costs the phone a second re-upload. The
 * object URLs live for the page: the `URL_CAPACITY` most recently used are
 * kept, so a chat opened again shows its media at once, and the rest are
 * revoked. Downloads go a few at a time, so opening a chat full of photos
 * does not ask the CDN, and the phone behind it, for all of them at once.
 */

export type Download = Readonly<{ bytes: Uint8Array; mimetype: string }>

export type ResolveOptions = Readonly<{
  /**
   * A URL the page could not show the media from. One this cache still holds
   * is dropped with the stored bytes, and the media fails with `BrokenMedia`,
   * since those bytes are what is broken (the next resolve downloads them
   * again); any other URL (revoked to make room, or made by the page before
   * a reload) is simply replaced.
   */
  maybeBrokenUrl?: Option.Option<string> | undefined
}>

export class BrokenMedia extends Data.TaggedError('BrokenMedia') {}

export type MediaCacheService = Readonly<{
  /** The object URL of the message's media: held, read back from the Cache API, or downloaded with `download` and stored. */
  resolve: <E, R>(
    key: MessageKey,
    download: Effect.Effect<Download, E, R>,
    options?: ResolveOptions,
  ) => Effect.Effect<string, E | BrokenMedia, R>
  /** The object URL of the message's media when the browser holds it (held, or in the Cache API); `None` rather than downloading it. */
  find: (key: MessageKey) => Effect.Effect<Option.Option<string>>
  /** Forgets the media of every message: the held URLs are revoked and the Cache API's entries deleted. */
  clear: Effect.Effect<void>
}>

const CACHE_NAME = 'robotina-media'

const URL_CAPACITY = 200

const CONCURRENT_DOWNLOADS = 3

/** Where the message's media is filed in the Cache API, which keys entries by URL; it is never fetched. */
const entryUrl = (key: MessageKey): string =>
  `https://media.robotina.invalid/${encodeURIComponent(key.remoteJid)}/${key.fromMe ? 'me' : 'them'}/${encodeURIComponent(key.id)}`

/** The Cache API, where the browser offers it (not in an insecure context or a test). */
const openCache: Effect.Effect<Option.Option<Cache>> = Effect.tryPromise(() =>
  globalThis.caches.open(CACHE_NAME),
).pipe(Effect.option)

const readEntry = (entry: string): Effect.Effect<Option.Option<Blob>> =>
  openCache.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: cache =>
          Effect.tryPromise(() => cache.match(entry)).pipe(
            Effect.flatMap(response =>
              response === undefined
                ? Effect.succeedNone
                : Effect.tryPromise(() => response.blob()).pipe(
                    Effect.map(Option.some),
                  ),
            ),
            Effect.orElseSucceed(() => Option.none<Blob>()),
          ),
      }),
    ),
  )

const writeEntry = (entry: string, blob: Blob): Effect.Effect<void> =>
  openCache.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.void,
        onSome: cache =>
          Effect.tryPromise(() =>
            cache.put(
              entry,
              new Response(blob, { headers: { 'Content-Type': blob.type } }),
            ),
          ).pipe(Effect.ignore),
      }),
    ),
  )

const deleteEntry = (entry: string): Effect.Effect<void> =>
  openCache.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.void,
        onSome: cache =>
          Effect.tryPromise(() => cache.delete(entry)).pipe(Effect.ignore),
      }),
    ),
  )

const blobOf = ({ bytes, mimetype }: Download): Blob =>
  new Blob([new Uint8Array(bytes)], { type: mimetype })

const revoke = (url: string): Effect.Effect<void> =>
  Effect.sync(() => URL.revokeObjectURL(url))

const revokeAll = (urls: ReadonlyArray<string>): Effect.Effect<void> =>
  Effect.forEach(urls, revoke, { discard: true })

/** An object URL and the Cache API entry of the media it shows. */
type Held = Readonly<{ entry: string; url: string }>

/** What holding a URL did: the URL to use, and the ones it made redundant. */
type Holding = Readonly<{ url: string; revoked: ReadonlyArray<string> }>

/** The held URLs, least recently used first, with `held` added or moved to the end and the oldest beyond capacity dropped. */
const withHeld = (
  entries: ReadonlyArray<Held>,
  held: Held,
): readonly [ReadonlyArray<Held>, ReadonlyArray<Held>] => {
  const next = Array.append(
    Array.filter(entries, ({ entry }) => entry !== held.entry),
    held,
  )
  const overflow = Math.max(0, next.length - URL_CAPACITY)

  return [next.slice(overflow), next.slice(0, overflow)]
}

export class MediaCache extends Context.Service<
  MediaCache,
  MediaCacheService
>()('@robotina/web/MediaCache') {
  static readonly layer: Layer.Layer<MediaCache> = Layer.effect(
    MediaCache,
    Effect.gen(function* () {
      const heldRef = yield* Ref.make<ReadonlyArray<Held>>([])
      const downloads = yield* Semaphore.make(CONCURRENT_DOWNLOADS)

      yield* Effect.addFinalizer(() =>
        Ref.get(heldRef).pipe(
          Effect.flatMap(entries =>
            revokeAll(Array.map(entries, ({ url }) => url)),
          ),
        ),
      )

      /** The URL held for the entry, which becomes the most recently used. */
      const lookup = (entry: string): Effect.Effect<Option.Option<string>> =>
        Ref.modify(
          heldRef,
          (entries): readonly [Option.Option<string>, ReadonlyArray<Held>] =>
            Option.match(
              Array.findFirst(entries, held => held.entry === entry),
              {
                onNone: () => [Option.none(), entries],
                onSome: held => [
                  Option.some(held.url),
                  withHeld(entries, held)[0],
                ],
              },
            ),
        )

      /** Drops the URL held for the entry if it is `url`, and says whether it was. */
      const dropIfHeld = (entry: string, url: string): Effect.Effect<boolean> =>
        Ref.modify(
          heldRef,
          (entries): readonly [boolean, ReadonlyArray<Held>] => {
            const isHeld = Array.some(
              entries,
              held => held.entry === entry && held.url === url,
            )

            return isHeld
              ? [true, Array.filter(entries, held => held.entry !== entry)]
              : [false, entries]
          },
        ).pipe(Effect.tap(isHeld => (isHeld ? revoke(url) : Effect.void)))

      /** Holds a URL for the blob. A fiber that held one for the same entry first wins, and the URL made here goes. */
      const hold = (entry: string, blob: Blob): Effect.Effect<string> =>
        Effect.sync(() => URL.createObjectURL(blob)).pipe(
          Effect.flatMap(created =>
            Ref.modify(
              heldRef,
              (entries): readonly [Holding, ReadonlyArray<Held>] =>
                Option.match(
                  Array.findFirst(entries, held => held.entry === entry),
                  {
                    onSome: held => [
                      { url: held.url, revoked: [created] },
                      entries,
                    ],
                    onNone: () => {
                      const [kept, dropped] = withHeld(entries, {
                        entry,
                        url: created,
                      })

                      return [
                        {
                          url: created,
                          revoked: Array.map(dropped, ({ url }) => url),
                        },
                        kept,
                      ]
                    },
                  },
                ),
            ),
          ),
          Effect.tap(({ revoked }) => revokeAll(revoked)),
          Effect.map(({ url }) => url),
        )

      const fetchAndStore = <E, R>(
        entry: string,
        download: Effect.Effect<Download, E, R>,
      ): Effect.Effect<Blob, E, R> =>
        downloads
          .withPermits(1)(download)
          .pipe(
            Effect.map(blobOf),
            Effect.tap(blob => writeEntry(entry, blob)),
          )

      const resolveFresh = <E, R>(
        entry: string,
        download: Effect.Effect<Download, E, R>,
      ): Effect.Effect<string, E, R> =>
        lookup(entry).pipe(
          Effect.flatMap(
            Option.match({
              onSome: Effect.succeed,
              onNone: () =>
                readEntry(entry).pipe(
                  Effect.flatMap(
                    Option.match({
                      onSome: Effect.succeed,
                      onNone: () => fetchAndStore(entry, download),
                    }),
                  ),
                  Effect.flatMap(blob => hold(entry, blob)),
                ),
            }),
          ),
        )

      const resolve = <E, R>(
        key: MessageKey,
        download: Effect.Effect<Download, E, R>,
        options?: ResolveOptions,
      ): Effect.Effect<string, E | BrokenMedia, R> => {
        const entry = entryUrl(key)

        return Option.match(options?.maybeBrokenUrl ?? Option.none(), {
          onNone: () => resolveFresh(entry, download),
          onSome: brokenUrl =>
            dropIfHeld(entry, brokenUrl).pipe(
              Effect.flatMap(
                (wasHeld): Effect.Effect<string, E | BrokenMedia, R> =>
                  wasHeld
                    ? deleteEntry(entry).pipe(
                        Effect.andThen(Effect.fail(new BrokenMedia())),
                      )
                    : resolveFresh(entry, download),
              ),
            ),
        })
      }

      const find = (key: MessageKey): Effect.Effect<Option.Option<string>> => {
        const entry = entryUrl(key)

        return lookup(entry).pipe(
          Effect.flatMap(
            Option.match({
              onSome: url => Effect.succeedSome(url),
              onNone: () =>
                readEntry(entry).pipe(
                  Effect.flatMap(
                    Option.match({
                      onNone: () => Effect.succeedNone,
                      onSome: blob =>
                        hold(entry, blob).pipe(Effect.map(Option.some)),
                    }),
                  ),
                ),
            }),
          ),
        )
      }

      const clear = Ref.getAndSet(heldRef, []).pipe(
        Effect.flatMap(entries =>
          revokeAll(Array.map(entries, ({ url }) => url)),
        ),
        Effect.andThen(
          Effect.tryPromise(() => globalThis.caches.delete(CACHE_NAME)).pipe(
            Effect.ignore,
          ),
        ),
      )

      return MediaCache.of({ resolve, find, clear })
    }),
  )
}
