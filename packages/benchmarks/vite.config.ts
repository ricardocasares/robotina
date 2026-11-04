import { copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { defineConfig } from 'vite'

const require = createRequire(import.meta.url)

const ORT_FILES = [
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
]

/**
 * Serves ONNX Runtime from the bundle's own `/ort/`, so a run never reaches a
 * CDN and always loads the build this package's lockfile pins. The runtimes
 * name these two files, the build Transformers.js selects.
 */
const ortRuntime = (): Plugin => ({
  name: 'benchmarks:ort-runtime',
  async writeBundle(options) {
    const source = dirname(require.resolve('onnxruntime-web'))
    const target = join(options.dir ?? 'dist', 'ort')
    await mkdir(target, { recursive: true })
    await Promise.all(
      ORT_FILES.map(file => copyFile(join(source, file), join(target, file))),
    )
  },
})

/**
 * The page and the worker that run the measurements, built once and served
 * as static files: a run has no dev server re-optimising anything under it,
 * and its Turbo hash covers this build's inputs.
 */
export default defineConfig({
  root: 'src/browser',
  plugins: [ortRuntime()],
  worker: { format: 'es' },
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'esnext',
    minify: false,
  },
})
