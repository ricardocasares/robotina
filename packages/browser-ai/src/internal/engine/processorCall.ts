import {
  EmbeddingGemma2Processor,
  Florence2Processor,
  Gemma3nProcessor,
  Gemma4Processor,
  GraniteSpeechProcessor,
  Lfm2VlProcessor,
  LlavaProcessor,
  PaliGemmaProcessor,
  PixtralProcessor,
  UltravoxProcessor,
  VoxtralProcessor,
} from '@huggingface/transformers'
import type { Processor, RawImage } from '@huggingface/transformers'

/**
 * Multimodal processors disagree on their positional arguments. This table
 * maps processor families to the order they take the prompt and the media;
 * anything not listed takes `(text, images)`, the most common shape
 * (Idefics3 / SmolVLM, Gemma 3, Qwen2-VL, Phi-3 Vision, …).
 *
 * @module
 */

/** The positional shape of a processor call. */
export type CallShape =
  | 'text-images-audio'
  | 'text-audio'
  | 'images-text'
  | 'text-images'

type ProcessorClass = abstract new (...args: never) => Processor

const families: ReadonlyArray<readonly [ProcessorClass, CallShape]> = [
  [Gemma3nProcessor, 'text-images-audio'],
  [Gemma4Processor, 'text-images-audio'],
  [EmbeddingGemma2Processor, 'text-images-audio'],
  [VoxtralProcessor, 'text-audio'],
  [UltravoxProcessor, 'text-audio'],
  [GraniteSpeechProcessor, 'text-audio'],
  [LlavaProcessor, 'images-text'],
  [PaliGemmaProcessor, 'images-text'],
  [PixtralProcessor, 'images-text'],
  [Lfm2VlProcessor, 'images-text'],
  [Florence2Processor, 'images-text'],
]

/** The call shape of a loaded processor. */
export const callShape = (processor: Processor): CallShape =>
  families.find(([family]) => processor instanceof family)?.[1] ?? 'text-images'

/** A single item is passed bare, several as an array, none as `null`. */
const media = <A extends object>(
  items: ReadonlyArray<A>,
): A | Array<A> | null => {
  const [first, ...rest] = items
  if (first === undefined) return null
  return rest.length === 0 ? first : [first, ...rest]
}

/** The positional arguments for one processor call. */
export const processorArguments = (
  shape: CallShape,
  text: string,
  images: ReadonlyArray<RawImage>,
  audio: ReadonlyArray<Float32Array>,
): ReadonlyArray<unknown> => {
  switch (shape) {
    case 'text-images-audio':
      return [text, media(images), media(audio)]
    case 'text-audio':
      return [text, media(audio)]
    case 'images-text':
      return [media(images), text]
    case 'text-images':
      return [text, media(images)]
  }
}
