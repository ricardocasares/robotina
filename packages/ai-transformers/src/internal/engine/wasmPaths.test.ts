import { assert, describe, it } from '@effect/vitest'

import { wasmFiles } from './wasmPaths'

describe('wasmFiles', () => {
  it('names the asyncify factory and binary under the directory', () => {
    assert.deepStrictEqual(wasmFiles('/ort/', 'other'), {
      wasm: '/ort/ort-wasm-simd-threaded.asyncify.wasm',
      mjs: '/ort/ort-wasm-simd-threaded.asyncify.mjs',
    })
  })

  it('adds the missing trailing slash', () => {
    assert.strictEqual(
      wasmFiles('https://example.com/ort', 'other').wasm,
      'https://example.com/ort/ort-wasm-simd-threaded.asyncify.wasm',
    )
  })

  it('names only the binary inside a service worker', () => {
    assert.deepStrictEqual(wasmFiles('/ort/', 'service-worker'), {
      wasm: '/ort/ort-wasm-simd-threaded.asyncify.wasm',
    })
  })
})
