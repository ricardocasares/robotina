import { Effect } from 'effect'

import type { TokenizeRequest, TokenizeResponse } from '../../Protocol'
import { fromUnknown, transformersError } from '../../TransformersError'
import type { TransformersError } from '../../TransformersError'
import type { Loaded } from './loader'
import { processorTemplate, templateRejected } from './template'
import { toTemplateInput, toTemplateTools } from './templateMessages'

/**
 * Token ids of raw text or of a conversation rendered through the model's
 * chat template (with the generation prompt, as `generate` renders it). Media
 * parts count as their template placeholders.
 *
 * @module
 */

const flatten = (value: unknown): Array<number> =>
  Array.isArray(value)
    ? value.flatMap(flatten)
    : typeof value === 'number' || typeof value === 'bigint'
      ? [Number(value)]
      : []

const encodeText = (
  loaded: Loaded,
  text: string,
): Effect.Effect<TokenizeResponse, TransformersError> =>
  Effect.try({
    try: () => ({ ids: loaded.tokenizer.encode(text) }),
    catch: cause =>
      fromUnknown(cause, { modelId: loaded.info.modelId, stage: 'generate' }),
  })

const encodeMessages = (
  loaded: Loaded,
  input: Extract<TokenizeRequest['input'], { _tag: 'Messages' }>,
): Effect.Effect<TokenizeResponse, TransformersError> => {
  const modelId = loaded.info.modelId
  if (!loaded.info.chatTemplate) {
    return Effect.fail(
      transformersError('UnsupportedInput', {
        modelId,
        detail: 'the model has no chat template to render messages',
      }),
    )
  }
  const processor = loaded._tag === 'Generative' ? loaded.processor : undefined
  return Effect.try({
    try: () =>
      loaded.tokenizer.apply_chat_template(
        toTemplateInput(input.messages).messages,
        {
          chat_template: processorTemplate(processor),
          add_generation_prompt: true,
          tokenize: true,
          return_tensor: false,
          return_dict: false,
          ...(input.tools === undefined
            ? {}
            : { tools: toTemplateTools(input.tools) }),
        },
      ),
    catch: templateRejected(modelId),
  }).pipe(Effect.map(ids => ({ ids: flatten(ids) })))
}

/** Tokenises text with the model's tokenizer, or messages with its template. */
export const tokenize = (
  loaded: Loaded,
  request: TokenizeRequest,
): Effect.Effect<TokenizeResponse, TransformersError> =>
  request.input._tag === 'Text'
    ? encodeText(loaded, request.input.text)
    : encodeMessages(loaded, request.input)
