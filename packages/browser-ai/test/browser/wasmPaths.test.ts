import { Effect, Layer, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { TransformersClient } from '../../src/TransformersClient'
import * as TransformersConfig from '../../src/TransformersConfig'
import * as TransformersEngine from '../../src/TransformersEngine'
import { TINY_TEXT } from '../../src/testing/models'

/**
 * The engine with ONNX Runtime served from this origin (`/ort/`, through the
 * harness plugin) instead of the CDN the library defaults to. A directory is
 * expanded to the asyncify build; handing the runtime the directory itself
 * made it pick a build that never finished initialising. (Whether the files
 * really came from `/ort/` is not observable here: the test realm may have
 * initialised the runtime already; the service worker engine test covers the
 * case where the CDN default does not exist at all.)
 */
describe('TransformersConfig.wasmPaths', () => {
  it('loads and generates with locally served runtime files', async () => {
    const finish = await Effect.runPromise(
      Effect.gen(function* () {
        const client = yield* TransformersClient
        const events = yield* client
          .generate({
            model: {
              modelId: TINY_TEXT,
              task: 'text-generation',
              dtype: 'fp32',
            },
            messages: [{ role: 'user', content: 'hello' }],
            options: { maxNewTokens: 3, doSample: false, stopSequences: [] },
            template: {},
          })
          .pipe(Stream.runCollect)
        return events.find(event => event._tag === 'Finish')
      }).pipe(
        Effect.provide(
          TransformersEngine.layer.pipe(
            Layer.provide(TransformersConfig.layer({ wasmPaths: '/ort/' })),
          ),
        ),
        Effect.scoped,
      ),
    )
    expect(finish?._tag).toBe('Finish')
  })
})
