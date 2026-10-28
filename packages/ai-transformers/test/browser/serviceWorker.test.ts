import { Duration, Effect, Layer, Scope, Stream } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { TransformersClient } from '../../src/TransformersClient'
import * as TransformersConfig from '../../src/TransformersConfig'
import * as TransformersWorker from '../../src/TransformersWorker'
import {
  awaitStats,
  cacheKey,
  generateRequest,
  runOn,
  spec,
  stats,
  transportSuite,
} from './fixtures/transportSuite'

let registrations = 0

/** Registers the fixture service worker; repeated calls return the same registration. */
const register = (): Promise<ServiceWorkerRegistration> => {
  registrations += 1
  return navigator.serviceWorker.register(
    new URL('./fixtures/sw.ts', import.meta.url),
    { type: 'module' },
  )
}

const unregisterAll = async (): Promise<void> => {
  const all = await navigator.serviceWorker.getRegistrations()
  await Promise.all(all.map(registration => registration.unregister()))
}

beforeAll(unregisterAll)
afterAll(unregisterAll)

const transport = TransformersWorker.layerServiceWorker({ register })

transportSuite('service worker', transport)

describe('service worker lifecycle', { timeout: 30_000 }, () => {
  it('reuses the registration across connections', async () => {
    const run = runOn(transport)
    await run(TransformersClient.use(client => client.info))
    await run(TransformersClient.use(client => client.info))
    const all = await navigator.serviceWorker.getRegistrations()
    expect(registrations).toBeGreaterThan(1)
    expect(all).toHaveLength(1)
  })

  it('pings the worker while the layer lives', async () => {
    const pinging = TransformersWorker.layerServiceWorker({
      register,
      keepAliveInterval: Duration.millis(100),
    })
    const pings = await runOn(pinging)(
      Effect.gen(function* () {
        const before = yield* stats
        yield* Effect.sleep('600 millis')
        return yield* awaitStats(reading => reading.extra >= before.extra + 3)
      }),
    )
    expect(pings.extra).toBeGreaterThanOrEqual(3)
  })

  it('releases the handles of a page that went away', async () => {
    const run = runOn(transport)
    const baseline = await run(stats)
    // The load scope outlives the layer: only the disconnect can release the handle.
    const loadScope = Scope.makeUnsafe()
    await run(
      TransformersClient.use(client =>
        client.load(spec).pipe(Scope.provide(loadScope)),
      ),
    )
    const after = await run(
      awaitStats(reading => reading.handles === baseline.handles),
    )
    expect(after.handles).toBe(baseline.handles)
  })

  it('serves several pages at once', async () => {
    const [first, second] = await Promise.all([
      runOn(transport)(
        TransformersClient.use(client =>
          Stream.runCollect(client.generate(generateRequest('a b c'))),
        ),
      ),
      runOn(transport)(
        TransformersClient.use(client =>
          Stream.runCollect(client.generate(generateRequest('d e f'))),
        ),
      ),
    ])
    expect(first.at(-1)).toMatchObject({ _tag: 'Finish', text: 'a b c' })
    expect(second.at(-1)).toMatchObject({ _tag: 'Finish', text: 'd e f' })
  })

  it('fails the layer with a Transport error when registration fails', async () => {
    const broken = TransformersWorker.layerServiceWorker({
      register: () => Promise.reject(new Error('no service workers here')),
    }).pipe(Layer.provide(TransformersConfig.layer({ cacheKey })))
    const error = await Layer.build(broken).pipe(
      Effect.scoped,
      Effect.flip,
      Effect.runPromise,
    )
    expect(error.reason).toBe('Transport')
    expect(error.detail).toContain('Registering the service worker failed')
  })

  it('wrote nothing to its console while pages came and went', async () => {
    const reading = await runOn(transport)(stats)
    expect(reading.logged).toBe(0)
  })
})
