import { Effect, Layer, Stream } from 'effect'
import { RpcClient, RpcWorker } from 'effect/rpc'
import { afterEach, describe, expect, it } from 'vitest'

import * as BrowserWorker from '@effect/platform-browser/BrowserWorker'

import { InitialMessage, TransformersRpcs } from '../../src/Rpc'
import { defaultConfig } from '../../src/TransformersConfig'
import * as TransformersWorker from '../../src/TransformersWorker'
import { fileProgress, fixedInfo } from './fixtures/fakeClient'
import { spec, transportSuite } from './fixtures/transportSuite'

/** The workers a test spawned; the layer closes its channel but does not terminate the worker. */
const workers: Array<Worker> = []

const spawn = (): Worker => {
  const worker = new Worker(new URL('./fixtures/worker.ts', import.meta.url), {
    type: 'module',
  })
  workers.push(worker)
  return worker
}

afterEach(() => {
  for (const worker of workers.splice(0)) worker.terminate()
})

transportSuite('dedicated worker', TransformersWorker.layer(spawn))

describe('dedicated worker RPC', { timeout: 30_000 }, () => {
  const protocol = RpcClient.layerProtocolWorker({ size: 1 }).pipe(
    Layer.provide(BrowserWorker.layer(spawn)),
    Layer.provide(
      RpcWorker.layerInitialMessage(
        InitialMessage,
        Effect.succeed({ config: defaultConfig }),
      ),
    ),
  )

  it('Load emits the model events, one ModelReady, and then stays open', async () => {
    const events = await Effect.gen(function* () {
      const rpc = yield* RpcClient.make(TransformersRpcs)
      return yield* rpc
        .Load({ spec })
        .pipe(
          Stream.interruptWhen(Effect.sleep('500 millis')),
          Stream.runCollect,
        )
    }).pipe(Effect.scoped, Effect.provide(protocol), Effect.runPromise)
    expect(events).toEqual([
      ...fileProgress(spec.modelId),
      { _tag: 'ModelReady', modelId: spec.modelId, info: fixedInfo(spec) },
    ])
  })
})
