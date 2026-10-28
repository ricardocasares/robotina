import { createReadStream, existsSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

const require = createRequire(import.meta.url)

/** The directory of the package that owns a resolved entry file. */
const packageDir = (entry: string): string => {
  let dir = dirname(entry)
  while (!existsSync(join(dir, 'package.json'))) dir = dirname(dir)
  return dir
}

const contentType = (file: string): string =>
  file.endsWith('.wasm')
    ? 'application/wasm'
    : file.endsWith('.mjs') || file.endsWith('.js')
      ? 'text/javascript'
      : 'application/octet-stream'

/**
 * A Vite dev-server plugin that serves the `onnxruntime-web` runtime files
 * (`ort-wasm-*.mjs`, `*.wasm`) from `node_modules` at `/ort/`, so a page can
 * set `TransformersConfig.wasmPaths` to `/ort/` and never touch the jsDelivr
 * CDN the library falls back to. The files are resolved through
 * Transformers.js so they are exactly the copy of ONNX Runtime it imports
 * (Bun's isolated linker installs transitive dependencies outside this
 * workspace's `node_modules`). Used by the harness and the browser tests.
 */
export const ortWasm = (): Plugin => {
  const transformers = packageDir(require.resolve('@huggingface/transformers'))
  const dist = join(
    packageDir(require.resolve('onnxruntime-web', { paths: [transformers] })),
    'dist',
  )
  return {
    name: 'ai-transformers:ort-wasm',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url?.split('?')[0] ?? ''
        if (!url.startsWith('/ort/')) return next()
        const file = join(dist, url.slice('/ort/'.length))
        if (!file.startsWith(dist) || !existsSync(file)) return next()
        response.setHeader('Content-Type', contentType(file))
        response.setHeader('Content-Length', statSync(file).size)
        createReadStream(file).pipe(response)
      })
    },
  }
}
