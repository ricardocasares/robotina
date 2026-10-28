import type { Processor } from '@huggingface/transformers'

import { transformersError } from '../../TransformersError'
import type { TransformersError } from '../../TransformersError'
import { describeCause } from './guards'

/**
 * Helpers shared by everything that renders a chat template.
 *
 * @module
 */

/**
 * The template a processor ships besides its tokenizer's
 * (`chat_template.jinja`), or `null` to use the tokenizer's own. Passed as
 * `chat_template` to `tokenizer.apply_chat_template`, exactly as
 * `Processor.apply_chat_template` does.
 */
export const processorTemplate = (
  processor: Processor | undefined,
): string | null => {
  const template: unknown = processor?.chat_template
  return typeof template === 'string' && template.length > 0 ? template : null
}

/** The template raised (wrong role order, missing fields, …): the input is at fault. */
export const templateRejected =
  (modelId: string) =>
  (cause: unknown): TransformersError =>
    transformersError('UnsupportedInput', {
      modelId,
      detail: `the chat template rejected the conversation: ${describeCause(cause)}`,
      cause,
    })
