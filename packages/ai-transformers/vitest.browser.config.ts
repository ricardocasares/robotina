import { defineConfig } from 'vitest/config'

import { playwright } from '@vitest/browser-playwright'

import { ortWasm } from './harness/ortWasm'

/**
 * Browser tests run the real `@huggingface/transformers` runtime inside
 * Chrome (the system install, through Playwright), which has WebGPU enabled
 * even when headless. Downloads are kept across runs by the persistent
 * profile, so the Cache API holds the models after the first run.
 */
export default defineConfig({
  plugins: [ortWasm()],
  optimizeDeps: {
    exclude: ['@huggingface/transformers', 'onnxruntime-web'],
    // Pre-bundle everything the tests import, so Vite never re-optimises and
    // reloads a test file mid-run.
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
  envPrefix: ['VITE_', 'AI_TRANSFORMERS_'],
  test: {
    include: ['test/browser/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 600_000,
    hookTimeout: 600_000,
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright({
        launchOptions: { channel: 'chrome' },
        // Several agents run browser tests at once; each needs its own profile.
        persistentContext:
          process.env.AI_TRANSFORMERS_PROFILE ??
          'node_modules/.cache/vitest-chrome',
      }),
      instances: [{ browser: 'chromium' }],
    },
  },
})
