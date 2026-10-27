import { defineConfig } from 'vite'

import { ortWasm } from './ortWasm'

export default defineConfig({
  root: 'harness',
  plugins: [ortWasm()],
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
