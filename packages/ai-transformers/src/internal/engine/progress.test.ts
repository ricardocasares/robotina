import { assert, describe, it } from '@effect/vitest'

import { toProgressEvent } from './progress'

describe('progress.toProgressEvent', () => {
  const modelId = 'org/model'

  it('maps the per-file statuses', () => {
    assert.deepStrictEqual(
      toProgressEvent(modelId, {
        status: 'initiate',
        name: modelId,
        file: 'config.json',
      }),
      { _tag: 'FileInitiate', modelId, file: 'config.json' },
    )
    assert.deepStrictEqual(
      toProgressEvent(modelId, {
        status: 'download',
        name: modelId,
        file: 'config.json',
      }),
      { _tag: 'FileDownload', modelId, file: 'config.json' },
    )
    assert.deepStrictEqual(
      toProgressEvent(modelId, {
        status: 'progress',
        name: modelId,
        file: 'onnx/model.onnx',
        progress: 50,
        loaded: 5,
        total: 10,
      }),
      {
        _tag: 'FileProgress',
        modelId,
        file: 'onnx/model.onnx',
        loaded: 5,
        total: 10,
      },
    )
    assert.deepStrictEqual(
      toProgressEvent(modelId, {
        status: 'done',
        name: modelId,
        file: 'config.json',
      }),
      { _tag: 'FileDone', modelId, file: 'config.json' },
    )
  })

  it('maps the aggregate and drops ready', () => {
    assert.deepStrictEqual(
      toProgressEvent(modelId, {
        status: 'progress_total',
        name: modelId,
        progress: 25,
        loaded: 1,
        total: Number.NaN,
        files: { 'a.onnx': { loaded: 1, total: 4 } },
      }),
      {
        _tag: 'ModelProgress',
        modelId,
        loaded: 1,
        total: 0,
        files: { 'a.onnx': { loaded: 1, total: 4 } },
      },
    )
    assert.isUndefined(
      toProgressEvent(modelId, {
        status: 'ready',
        task: 'text-generation',
        model: modelId,
      }),
    )
  })
})
