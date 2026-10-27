import { Effect, Fiber, Stream, SubscriptionRef } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import * as ModelProgress from './ModelProgress'
import type { ProgressEvent } from './Protocol'
import { transformersError } from './TransformersError'
import * as FakeClient from './testing/FakeClient'

const MODEL = 'org/model'

const events: ReadonlyArray<ProgressEvent> = [
  { _tag: 'FileInitiate', modelId: MODEL, file: 'config.json' },
  { _tag: 'FileDownload', modelId: MODEL, file: 'config.json' },
  { _tag: 'FileInitiate', modelId: MODEL, file: 'onnx/model.onnx' },
  {
    _tag: 'FileProgress',
    modelId: MODEL,
    file: 'config.json',
    loaded: 100,
    total: 100,
  },
  { _tag: 'FileDone', modelId: MODEL, file: 'config.json' },
  {
    _tag: 'FileProgress',
    modelId: MODEL,
    file: 'onnx/model.onnx',
    loaded: 400,
    total: 900,
  },
]

/** Yields to the folding fiber until the map holds `size` models. */
const settled = Effect.fnUntraced(function* (
  ref: SubscriptionRef.SubscriptionRef<
    ReadonlyMap<string, ModelProgress.Snapshot>
  >,
  size: number,
) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const map = yield* SubscriptionRef.get(ref)
    if (map.size >= size) return map
    yield* Effect.yieldNow
  }
  return yield* SubscriptionRef.get(ref)
})

const fold = (events: ReadonlyArray<ProgressEvent>) =>
  events.reduce<ModelProgress.Snapshot | undefined>(
    (snapshot, event) => ModelProgress.reduce(snapshot, event),
    undefined,
  )

describe('ModelProgress.reduce', () => {
  it('sums the files and reports the ratio', () => {
    const snapshot = fold(events)
    assert.isDefined(snapshot)
    assert.strictEqual(snapshot.status, 'loading')
    assert.strictEqual(snapshot.loaded, 500)
    assert.strictEqual(snapshot.total, 1000)
    assert.strictEqual(snapshot.progress, 0.5)
    assert.deepStrictEqual(snapshot.files['config.json'], {
      loaded: 100,
      total: 100,
    })
  })

  it('reports zero progress while no size is known', () => {
    const snapshot = fold(events.slice(0, 3))
    assert.isDefined(snapshot)
    assert.strictEqual(snapshot.progress, 0)
    assert.strictEqual(Object.keys(snapshot.files).length, 2)
  })

  it('completes every file when the model is ready', () => {
    const info = FakeClient.defaultInfo({
      modelId: MODEL,
      task: 'text-generation',
    })
    const snapshot = fold([
      ...events,
      { _tag: 'ModelReady', modelId: MODEL, info },
    ])
    assert.isDefined(snapshot)
    assert.strictEqual(snapshot.status, 'ready')
    assert.strictEqual(snapshot.progress, 1)
    assert.strictEqual(snapshot.loaded, snapshot.total)
    assert.strictEqual(snapshot.info, info)
  })

  it('keeps the error of a failed load', () => {
    const error = transformersError('ModelNotFound', { modelId: MODEL })
    const snapshot = fold([
      ...events,
      { _tag: 'ModelFailed', modelId: MODEL, error },
    ])
    assert.isDefined(snapshot)
    assert.strictEqual(snapshot.status, 'failed')
    assert.strictEqual(snapshot.error, error)
    assert.strictEqual(snapshot.loaded, 500)
  })

  it('starts over when a ready model loads again', () => {
    const info = FakeClient.defaultInfo({
      modelId: MODEL,
      task: 'text-generation',
    })
    const snapshot = fold([
      ...events,
      { _tag: 'ModelReady', modelId: MODEL, info },
      { _tag: 'FileInitiate', modelId: MODEL, file: 'config.json' },
    ])
    assert.isDefined(snapshot)
    assert.strictEqual(snapshot.status, 'loading')
    assert.deepStrictEqual(Object.keys(snapshot.files), ['config.json'])
    assert.isUndefined(snapshot.info)
  })

  it('merges aggregate events', () => {
    const snapshot = fold([
      ...events,
      {
        _tag: 'ModelProgress',
        modelId: MODEL,
        loaded: 1000,
        total: 1000,
        files: { 'onnx/model.onnx': { loaded: 900, total: 900 } },
      },
    ])
    assert.isDefined(snapshot)
    assert.strictEqual(snapshot.loaded, 1000)
    assert.strictEqual(snapshot.progress, 1)
  })
})

describe('ModelProgress.snapshots', () => {
  it.effect('tracks every model the client loads', () =>
    Effect.gen(function* () {
      const fake = yield* FakeClient.make({
        generate: () => [],
        progress: events.slice(0, 1),
      })
      const ref = yield* ModelProgress.snapshots(fake.client.progress)
      yield* Effect.scoped(
        fake.client.load({ modelId: 'a', task: 'text-generation' }),
      )
      yield* Effect.scoped(
        fake.client.load({ modelId: 'b', task: 'feature-extraction' }),
      )
      const map = yield* settled(ref, 2)
      assert.deepStrictEqual([...map.keys()].sort(), ['a', 'b'])
      assert.strictEqual(map.get('a')?.status, 'ready')
      assert.strictEqual(map.get('b')?.info?.task, 'feature-extraction')
    }).pipe(Effect.scoped),
  )

  it.effect('forModel yields one snapshot per event of that model', () =>
    Effect.gen(function* () {
      const fake = yield* FakeClient.make({
        generate: () => [],
        progress: events.slice(0, 2),
      })
      const snapshotsOfA = yield* ModelProgress.forModel(
        fake.client.progress,
        'a',
      )
      const fiber = yield* snapshotsOfA.pipe(
        Stream.take(3),
        Stream.runCollect,
        Effect.forkScoped,
      )
      yield* Effect.scoped(
        fake.client.load({ modelId: 'b', task: 'text-generation' }),
      )
      yield* Effect.scoped(
        fake.client.load({ modelId: 'a', task: 'text-generation' }),
      )
      const snapshots = yield* Fiber.join(fiber)
      assert.deepStrictEqual(
        snapshots.map(snapshot => snapshot.status),
        ['loading', 'loading', 'ready'],
      )
      assert.strictEqual(snapshots[2]?.modelId, 'a')
    }).pipe(Effect.scoped),
  )
})
