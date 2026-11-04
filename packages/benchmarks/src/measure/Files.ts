import { Effect } from 'effect'

import { fromUnknown } from './MeasureError'
import type { MeasureError } from './MeasureError'

/**
 * Model files through the Cache API, for a runtime that does not have
 * Transformers.js fetch them. They share the engine's cache and URL layout,
 * so a file is on disk once and the first load of a run is the only download.
 *
 * @module
 */

const CACHE_NAME = 'transformers-cache'

const fileUrl = (repo: string, revision: string, file: string): string =>
  `https://huggingface.co/${repo}/resolve/${revision}/${file}`

const download = async (url: string): Promise<Uint8Array<ArrayBuffer>> => {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

/** The bytes of a repository file; a file the cache lacks is downloaded and stored. */
export const bytes =
  (repo: string, revision: string) =>
  (file: string): Effect.Effect<Uint8Array, MeasureError> =>
    Effect.tryPromise({
      try: async () => {
        const url = fileUrl(repo, revision, file)
        const cache = await caches.open(CACHE_NAME)
        const cached = await cache.match(url)
        if (cached !== undefined) {
          return new Uint8Array(await cached.arrayBuffer())
        }
        const downloaded = await download(url)
        await cache.put(
          url,
          new Response(downloaded, {
            headers: { 'content-length': String(downloaded.byteLength) },
          }),
        )
        return downloaded
      },
      catch: fromUnknown(`fetching ${file} failed`),
    })
