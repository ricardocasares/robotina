import { assert, describe, it } from '@effect/vitest'

import { defaultConfig } from '../../TransformersConfig'
import { contentLength, keyPattern, parseKey } from './cacheEntries'

describe('cacheEntries', () => {
  const pattern = keyPattern(defaultConfig)

  it('reads the model id and file out of a default key', () => {
    assert.deepStrictEqual(
      parseKey(
        pattern,
        'https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX/resolve/main/onnx/model_q4f16.onnx',
      ),
      {
        modelId: 'onnx-community/Qwen3-0.6B-ONNX',
        file: 'onnx/model_q4f16.onnx',
      },
    )
  })

  it('accepts any revision and decodes escaped segments', () => {
    assert.deepStrictEqual(
      parseKey(
        pattern,
        'https://huggingface.co/org/model/resolve/v1.2/onnx/model%20a.onnx',
      ),
      { modelId: 'org/model', file: 'onnx/model a.onnx' },
    )
  })

  it('leaves entries that are not model files alone', () => {
    assert.strictEqual(
      parseKey(
        pattern,
        'https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm',
      ),
      undefined,
    )
    assert.strictEqual(
      parseKey(undefined, 'https://huggingface.co/a/b'),
      undefined,
    )
  })

  it('follows a custom host and path template', () => {
    const custom = keyPattern({
      ...defaultConfig,
      remoteHost: 'https://models.example.com',
      remotePathTemplate: '/{model}/blob/{revision}/',
    })
    assert.deepStrictEqual(
      parseKey(
        custom,
        'https://models.example.com/org/model/blob/main/config.json',
      ),
      { modelId: 'org/model', file: 'config.json' },
    )
  })

  it('names no model when the template has no `{model}`', () => {
    assert.strictEqual(
      keyPattern({ ...defaultConfig, remotePathTemplate: 'files/' }),
      undefined,
    )
  })

  it('reads a whole-number content length and nothing else', () => {
    const response = (header: string | undefined) =>
      new Response(null, {
        headers: header === undefined ? {} : { 'content-length': header },
      })
    assert.strictEqual(contentLength(response('1024')), 1024)
    assert.strictEqual(contentLength(response('0')), 0)
    assert.strictEqual(contentLength(response('12.5')), undefined)
    assert.strictEqual(contentLength(response('-1')), undefined)
    assert.strictEqual(contentLength(response('many')), undefined)
    assert.strictEqual(contentLength(response(undefined)), undefined)
    assert.strictEqual(contentLength(undefined), undefined)
  })
})
