/**
 * Model ids the browser tests and the harness use. Tiny random models produce
 * nonsense but exercise every code path in seconds; the others are real and
 * are only loaded by tests that assert on content.
 */

/** 15 MB decoder with random weights; text plumbing. */
export const TINY_TEXT = 'hf-internal-testing/tiny-random-LlamaForCausalLM'

/** ~90 MB (fp32; its fp16 files cannot create a session) image-audio-text model with random weights; media plumbing. */
export const TINY_MULTIMODAL =
  'onnx-internal-testing/tiny-random-Gemma3nForConditionalGeneration'

/** 570 MB (q4f16). Chat template with tools and `enable_thinking`. */
export const QWEN3 = 'onnx-community/Qwen3-0.6B-ONNX'

/** 273 MB (q4f16). Chat template with tools. */
export const SMOLLM2 = 'HuggingFaceTB/SmolLM2-360M-Instruct'

/** ~160 MB (q4f16). Vision language model. */
export const SMOLVLM = 'HuggingFaceTB/SmolVLM-256M-Instruct'

/** 3.4 GB (q4f16). Text, image and audio input; native tool calling; thinking channel. */
export const GEMMA4 = 'onnx-community/gemma-4-E2B-it-ONNX'

/** 23 MB (q8). Sentence embeddings, 384 dimensions. */
export const MINILM = 'Xenova/all-MiniLM-L6-v2'

/** Dimensions of `MINILM` embeddings. */
export const MINILM_DIMENSIONS = 384

/** 335 MB (q4f16), 375 MB (q4). kev decision model on Qwen3-0.6B-Base. */
export const KEV = 'onnx-community/kev-0.6b-ONNX'

/** 348 MB (q4f16), 875 MB (fp16, its default). open-jev decision model on DeBERTa-v3-large. */
export const OPEN_JEV = 'onnx-community/open-jev-deberta-v3-large-ONNX'

/**
 * `AI_TRANSFORMERS_TESTS=smoke` skips the tests that need the real models. Vitest
 * exposes `process.env` in browser mode through `import.meta.env`.
 */
export const smokeOnly = (): boolean =>
  import.meta.env.AI_TRANSFORMERS_TESTS === 'smoke'
