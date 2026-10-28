import { Effect } from 'effect'

import type { DataArray } from '@huggingface/transformers'

import type { EmbedRequest, EmbedResponse } from '../../Protocol'
import { fromUnknown, transformersError } from '../../TransformersError'
import type { TransformersError } from '../../TransformersError'
import { isNumberMatrix } from './guards'
import type { Embedding } from './loader'

/**
 * Sentence embeddings through the `feature-extraction` pipeline. Inputs
 * longer than the model admits are truncated by its tokenizer, as the
 * pipeline does.
 *
 * @module
 */

const sum = (data: DataArray): number => {
  let total = 0
  for (const value of data) total += Number(value)
  return total
}

/** Non-padding tokens of a batch, from the attention mask the pipeline uses. */
const countTokens = (
  loaded: Embedding,
  inputs: Array<string>,
): Effect.Effect<number, TransformersError> =>
  Effect.try({
    try: () =>
      sum(
        loaded.tokenizer(inputs, { padding: true, truncation: true })
          .attention_mask.data,
      ),
    catch: cause =>
      fromUnknown(cause, { modelId: loaded.info.modelId, stage: 'generate' }),
  })

const extract = (
  loaded: Embedding,
  request: EmbedRequest,
  inputs: Array<string>,
): Effect.Effect<Array<Array<number>>, TransformersError> =>
  Effect.tryPromise({
    try: async (): Promise<unknown> =>
      (
        await loaded.extractor(inputs, {
          pooling: request.pooling,
          normalize: request.normalize,
        })
      ).tolist(),
    catch: cause =>
      fromUnknown(cause, { modelId: loaded.info.modelId, stage: 'generate' }),
  }).pipe(
    Effect.filterOrFail(isNumberMatrix, () =>
      transformersError('Generation', {
        modelId: loaded.info.modelId,
        detail: 'the pipeline did not return one vector per input',
      }),
    ),
  )

/** Embeds every input, in order. An empty batch yields no vectors. */
export const embed = (
  loaded: Embedding,
  request: EmbedRequest,
): Effect.Effect<EmbedResponse, TransformersError> => {
  const inputs = [...request.inputs]
  if (inputs.length === 0) {
    return Effect.succeed({ embeddings: [], inputTokens: 0 })
  }
  return Effect.all({
    embeddings: extract(loaded, request, inputs),
    inputTokens: countTokens(loaded, inputs),
  })
}
