import { defineConfig } from 'vite'

import { ortWasm } from './ortWasm'

export default defineConfig({
  root: 'harness',
  plugins: [ortWasm()],
  server: {
    // `bun dev` serves the harness through portless, which names it
    // `ai-transformers.local` on the LAN, or `<branch>.ai-transformers.local`
    // in a git worktree (`.localhost` is allowed by default).
    allowedHosts: ['.ai-transformers.local'],
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers', 'onnxruntime-web'],
    include: [
      'effect',
      'effect/ai',
      'effect/rpc',
      'effect/workers',
      'effect/encoding',
      '@effect/platform-browser/BrowserWorker',
      '@effect/platform-browser/BrowserWorkerRunner',
      '@effect/platform-browser/BrowserRuntime',
      '@huggingface/transformers-structured-output',
    ],
  },
})
