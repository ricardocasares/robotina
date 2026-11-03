import { defineConfig } from 'vite'

import { foldkit } from '@foldkit/vite-plugin'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [tailwindcss(), foldkit()],
  server: {
    // `bun dev` serves the app through portless, which names it
    // `robotina.local` on the LAN, or `<branch>.robotina.local` in a git
    // worktree (`.localhost` is allowed by default).
    allowedHosts: ['.robotina.local'],
  },
  // Transformers.js loads ONNX Runtime from inside the model worker, so the
  // worker is a module with its own chunks.
  worker: { format: 'es' },
  optimizeDeps: {
    entries: ['src/entry.ts'],
    // Transformers.js and ONNX Runtime load WASM and workers of their own and
    // must not be pre-bundled, and neither must PGlite, which fetches its
    // WASM and data bundle relative to its own module; the Effect subpaths
    // the provider imports are listed so the dev server never re-optimises
    // and reloads mid-session.
    exclude: [
      '@huggingface/transformers',
      'onnxruntime-web',
      '@electric-sql/pglite',
    ],
    include: [
      'effect',
      'effect/ai',
      'effect/rpc',
      'effect/workers',
      'effect/encoding',
      '@effect/platform-browser/BrowserWorker',
      '@effect/platform-browser/BrowserWorkerRunner',
      '@effect/platform-browser/BrowserRuntime',
    ],
  },
})
