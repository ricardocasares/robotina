import type { PreTrainedTokenizer } from '@huggingface/transformers'

/**
 * The tokenizer view handed to `StructuredOutputProcessor`. The processor
 * learns the bytes of every token by decoding it alone, which is wrong for
 * SentencePiece tokenizers whose decoder strips the leading space of the
 * output (Llama 2, Mistral, TinyLlama): `▁word` decodes to `word` on its
 * own, so the grammar believes the space is not there and the constrained
 * text does not parse. This view decodes each token after a fixed anchor
 * token and keeps only what the token added, which is how the token renders
 * inside a sequence. A token that renders as nothing (some vocabularies
 * hold an empty entry) can never advance a grammar, yet the processor would
 * always allow it and a greedy decoder can loop on it forever; the view
 * reports it as a NUL byte, which no JSON grammar admits.
 *
 * Views are cached per tokenizer because the processor caches its
 * vocabulary tables per tokenizer object, and building them is expensive.
 *
 * @module
 */

interface DecodeOptions {
  readonly skip_special_tokens?: boolean
  readonly clean_up_tokenization_spaces?: boolean
}

const views = new WeakMap<PreTrainedTokenizer, object>()

const makeView = (tokenizer: PreTrainedTokenizer): object => {
  const [anchor] = tokenizer.encode('a', { add_special_tokens: false })
  const options = {
    skip_special_tokens: false,
    clean_up_tokenization_spaces: false,
  }
  const prefix = anchor === undefined ? '' : tokenizer.decode([anchor], options)
  const render = (ids: Array<number>, decodeOptions: DecodeOptions) =>
    anchor === undefined
      ? tokenizer.decode(ids, decodeOptions)
      : tokenizer.decode([anchor, ...ids], decodeOptions).slice(prefix.length)
  const decode = (
    ids: Array<number>,
    decodeOptions: DecodeOptions = options,
  ) => {
    const text = render(ids, decodeOptions)
    return text.length === 0 ? '\u0000' : text
  }
  return {
    _tokenizerJSON: Reflect.get(tokenizer, '_tokenizerJSON'),
    eos_token_id: tokenizer.eos_token_id,
    all_special_ids: tokenizer.all_special_ids,
    decode,
  }
}

/** The view of `tokenizer` to build structured-output constraints with. */
export const constraintTokenizer = (tokenizer: PreTrainedTokenizer): object => {
  const cached = views.get(tokenizer)
  if (cached !== undefined) return cached
  const view = makeView(tokenizer)
  views.set(tokenizer, view)
  return view
}
