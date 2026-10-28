import { Effect, Layer, Stream } from 'effect'
import { LanguageModel } from 'effect/ai'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import * as TransformersConfig from '../../src/TransformersConfig'
import * as TransformersLanguageModel from '../../src/TransformersLanguageModel'
import * as TransformersWorker from '../../src/TransformersWorker'
import { TINY_TEXT } from '../../src/testing/models'

/**
 * The real engine inside a service worker. Transformers.js has no default
 * location for the ONNX Runtime files there and service workers forbid the
 * dynamic `import()` the runtime otherwise uses for its factory, so this is
 * the path that `wasmPaths` handling exists for.
 */

const scriptUrl = new URL('./fixtures/sw-engine.ts', import.meta.url)

const unregisterAll = async () => {
  const registrations = await navigator.serviceWorker.getRegistrations()
  await Promise.all(
    registrations.map(registration => registration.unregister()),
  )
}

const Engine = TransformersWorker.layerServiceWorker({
  register: () =>
    navigator.serviceWorker.register(scriptUrl, { type: 'module' }),
}).pipe(Layer.provide(TransformersConfig.layer({ wasmPaths: '/ort/' })))

describe('TransformersEngine in a service worker', () => {
  beforeAll(unregisterAll)
  afterAll(unregisterAll)

  it('loads a model and streams text through the service worker', async () => {
    const parts = await Effect.runPromise(
      LanguageModel.streamText({ prompt: 'hello' }).pipe(
        Stream.runCollect,
        Effect.provide(
          TransformersLanguageModel.model(TINY_TEXT, {
            dtype: 'fp32',
            generation: { maxNewTokens: 3 },
          }).pipe(Layer.provide(Engine)),
        ),
        Effect.scoped,
      ),
    )
    const types = parts.map(part => part.type)
    expect(types[0]).toBe('response-metadata')
    expect(types).toContain('text-delta')
    expect(types.at(-1)).toBe('finish')
  }, 180_000)
})
