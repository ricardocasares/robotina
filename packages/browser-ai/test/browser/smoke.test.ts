import { describe, expect, it } from 'vitest'

import {
  AutoModelForCausalLM,
  AutoTokenizer,
  Tensor,
  env,
} from '@huggingface/transformers'
import type { ProgressInfo } from '@huggingface/transformers'

const MODEL = 'hf-internal-testing/tiny-random-LlamaForCausalLM'

describe('transformers.js in the browser', () => {
  it('has webgpu', async () => {
    expect('gpu' in navigator).toBe(true)
    const adapter = await navigator.gpu.requestAdapter()
    expect(adapter).not.toBeNull()
  })

  it('generates tokens on webgpu and caches the files', async () => {
    const statuses: Array<string> = []
    const progress_callback = (info: ProgressInfo) => {
      statuses.push(info.status)
    }
    const tokenizer = await AutoTokenizer.from_pretrained(MODEL, {
      progress_callback,
    })
    const model = await AutoModelForCausalLM.from_pretrained(MODEL, {
      device: 'webgpu',
      dtype: 'fp32',
      progress_callback,
    })
    const inputs = tokenizer('hello')
    const output = await model.generate({ ...inputs, max_new_tokens: 3 })
    expect(output).toBeInstanceOf(Tensor)
    const [text] = tokenizer.batch_decode(output as Tensor, {
      skip_special_tokens: true,
    })
    expect(text?.length).toBeGreaterThan(0)
    expect(statuses).toContain('done')
    const cache = await caches.open(env.cacheKey)
    const keys = await cache.keys()
    expect(keys.some(key => key.url.includes(MODEL))).toBe(true)
    await model.dispose()
  })
})
