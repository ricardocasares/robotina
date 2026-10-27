import { Effect } from 'effect'

import * as Transformers from '@huggingface/transformers'
import {
  FeatureExtractor,
  ImageProcessor,
  Processor,
} from '@huggingface/transformers'
import type { PretrainedProcessorOptions } from '@huggingface/transformers'

import { fromUnknown, transformersError } from '../../TransformersError'
import type { TransformersError } from '../../TransformersError'
import { isRecord, toRecord } from './guards'

/**
 * Processors saved by Transformers ≥ 5 keep their component configurations
 * inside `processor_config.json` (`{ feature_extractor: {...},
 * image_processor: {...}, processor_class }`) instead of
 * `preprocessor_config.json`, which Transformers.js 4.3 cannot read
 * (`Unknown feature_extractor_type`). This loader reads that file through
 * the library's own hub code, builds the nested components and lets the
 * named processor class load the rest (tokenizer, chat template) as usual.
 *
 * @module
 */

/** Reads `processor_config.json` (and nothing else) through the library's hub. */
class ProcessorConfigReader extends Processor {
  static override uses_processor_config = true
}

type FeatureExtractorClass = new (
  config: Record<string, unknown>,
) => FeatureExtractor
type ImageProcessorClass = new (
  config: Record<string, unknown>,
) => ImageProcessor

const exported = (name: unknown): unknown =>
  typeof name === 'string'
    ? (Reflect.get(Transformers, name) ??
      Reflect.get(Transformers, name.replace(/Fast$/, '')))
    : undefined

const isProcessorClass = (value: unknown): value is typeof Processor =>
  typeof value === 'function' && value.prototype instanceof Processor

const isFeatureExtractorClass = (
  value: unknown,
): value is FeatureExtractorClass =>
  typeof value === 'function' && value.prototype instanceof FeatureExtractor

const isImageProcessorClass = (value: unknown): value is ImageProcessorClass =>
  typeof value === 'function' &&
  (value === ImageProcessor || value.prototype instanceof ImageProcessor)

/** A stand-in for an `Auto*` component loader that returns a ready component. */
const ready = (component: unknown) => ({
  from_pretrained: (): Promise<unknown> => Promise.resolve(component),
})

const featureExtractor = (config: unknown): FeatureExtractor | undefined => {
  if (!isRecord(config)) return undefined
  const constructor = exported(config['feature_extractor_type'])
  return isFeatureExtractorClass(constructor)
    ? new constructor(config)
    : undefined
}

const imageProcessor = (config: unknown): ImageProcessor | undefined => {
  if (!isRecord(config)) return undefined
  const constructor = exported(config['image_processor_type'])
  return isImageProcessorClass(constructor)
    ? new constructor(config)
    : new ImageProcessor(config)
}

/** A subclass of `base` that takes the nested components instead of loading them. */
const withNestedComponents = (
  base: typeof Processor,
  config: Record<string, unknown>,
): typeof Processor => {
  const extractor = featureExtractor(config['feature_extractor'])
  const images = imageProcessor(config['image_processor'])
  const Nested = class extends base {}
  Object.assign(Nested, {
    ...(extractor !== undefined && 'feature_extractor_class' in base
      ? { feature_extractor_class: ready(extractor) }
      : {}),
    ...(images !== undefined && 'image_processor_class' in base
      ? { image_processor_class: ready(images) }
      : {}),
  })
  return Nested
}

const processorClass = (
  modelId: string,
  config: Record<string, unknown>,
): Effect.Effect<typeof Processor, TransformersError> => {
  const base = exported(config['processor_class'])
  return isProcessorClass(base)
    ? Effect.succeed(withNestedComponents(base, config))
    : Effect.fail(
        transformersError('UnsupportedModel', {
          modelId,
          detail: `unknown processor_class ${String(config['processor_class'])} in processor_config.json`,
        }),
      )
}

const tryLoad = <A>(modelId: string, start: () => Promise<A>) =>
  Effect.tryPromise({
    try: start,
    catch: cause => fromUnknown(cause, { modelId, stage: 'load' }),
  })

/**
 * Loads a processor whose components are nested in `processor_config.json`.
 * Fails when that file is missing or names no known processor class.
 */
export const loadNestedProcessor = (
  modelId: string,
  options: PretrainedProcessorOptions,
): Effect.Effect<Processor, TransformersError> =>
  tryLoad(modelId, () =>
    ProcessorConfigReader.from_pretrained(modelId, options),
  ).pipe(
    Effect.flatMap(reader => processorClass(modelId, toRecord(reader.config))),
    Effect.flatMap(nested =>
      tryLoad(modelId, () => nested.from_pretrained(modelId, options)),
    ),
  )
