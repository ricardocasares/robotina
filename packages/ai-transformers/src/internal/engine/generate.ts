import { Cause, Effect, Queue } from 'effect'

import {
  InterruptableStoppingCriteria,
  StoppingCriteria,
  StoppingCriteriaList,
  Tensor,
  TextStreamer,
} from '@huggingface/transformers'
import type {
  PreTrainedModel,
  PreTrainedTokenizer,
  Processor,
} from '@huggingface/transformers'
import { StructuredOutputProcessor } from '@huggingface/transformers-structured-output'
import type { ResponseFormat as Constraint } from '@huggingface/transformers-structured-output'

import type {
  FinishReason,
  GenerateEvent,
  GenerateRequest,
  GenerationOptions,
  ResponseFormat,
} from '../../Protocol'
import { fromUnknown, transformersError } from '../../TransformersError'
import type { TransformersError } from '../../TransformersError'
import { filterDelta } from '../specialTokens'
import { constraintTokenizer } from './constraintTokenizer'
import {
  describeCause,
  isJsonSchema,
  isRecord,
  toRecord,
  tokenIds,
} from './guards'
import type { Generative } from './loader'
import { toRawImage, toSamples } from './media'
import { callShape, processorArguments } from './processorCall'
import * as StopSequences from './stopSequences'
import { processorTemplate, templateRejected } from './template'
import { toTemplateInput, toTemplateTools } from './templateMessages'
import type { TemplateInput, TemplateMessage } from './templateMessages'

/**
 * One generation: the conversation is rendered through the chat template
 * (and the processor for media), the model streams through a `TextStreamer`
 * whose deltas pass the special-token filter and the stop-sequence filter,
 * and the events go to the stream's queue. Interrupting the fiber stops the
 * model through an `InterruptableStoppingCriteria` and waits for the call to
 * return, so the sessions are idle once the interruption completes.
 *
 * @module
 */

/** Model inputs as the tokenizer or processor returns them. */
type Inputs = Record<string, unknown> & { readonly input_ids: Tensor }

type GenerateParameters = Parameters<PreTrainedModel['generate']>[0]

/** The queue `Stream.callback` hands to the producer. */
export type EventQueue = Queue.Queue<
  GenerateEvent,
  TransformersError | Cause.Done
>

/** Audio rate assumed when the feature extractor does not say. */
const defaultSamplingRate = 16000

// ---------------------------------------------------------------------------
// Input checks
// ---------------------------------------------------------------------------

const unsupported = (modelId: string, detail: string): TransformersError =>
  transformersError('UnsupportedInput', { modelId, detail })

const checkInput = (
  loaded: Generative,
  input: TemplateInput,
): Effect.Effect<void, TransformersError> => {
  const { modelId, architecture, modalities, chatTemplate } = loaded.info
  if (input.images.length > 0 && !modalities.image) {
    return Effect.fail(
      unsupported(modelId, `a ${architecture} model does not accept images`),
    )
  }
  if (input.audio.length > 0 && !modalities.audio) {
    return Effect.fail(
      unsupported(modelId, `a ${architecture} model does not accept audio`),
    )
  }
  if (!chatTemplate) {
    return Effect.fail(
      unsupported(modelId, 'the model has no chat template to render messages'),
    )
  }
  return Effect.void
}

// ---------------------------------------------------------------------------
// Tokenisation
// ---------------------------------------------------------------------------

/** Keyword arguments every template call gets: user kwargs, thinking, tools. */
const templateKwargs = (request: GenerateRequest): Record<string, unknown> => ({
  ...request.template.kwargs,
  ...(request.template.enableThinking === undefined
    ? {}
    : { enable_thinking: request.template.enableThinking }),
  ...(request.tools === undefined
    ? {}
    : { tools: toTemplateTools(request.tools) }),
})

const asInputs = (
  value: unknown,
  modelId: string,
): Effect.Effect<Inputs, TransformersError> => {
  const ids = isRecord(value) ? value['input_ids'] : undefined
  return isRecord(value) && ids instanceof Tensor
    ? Effect.succeed({ ...value, input_ids: ids })
    : Effect.fail(
        transformersError('Generation', {
          modelId,
          detail: 'tokenisation returned no input_ids',
        }),
      )
}

const tokenizeConversation = (
  loaded: Generative,
  messages: Array<TemplateMessage>,
  kwargs: Record<string, unknown>,
): Effect.Effect<Inputs, TransformersError> =>
  Effect.try({
    try: () =>
      loaded.tokenizer.apply_chat_template(messages, {
        ...kwargs,
        add_generation_prompt: true,
        tokenize: true,
        return_dict: true,
      }),
    catch: templateRejected(loaded.info.modelId),
  }).pipe(Effect.flatMap(encoding => asInputs(encoding, loaded.info.modelId)))

const renderPrompt = (
  loaded: Generative,
  processor: Processor,
  messages: Array<TemplateMessage>,
  kwargs: Record<string, unknown>,
): Effect.Effect<string, TransformersError> =>
  Effect.try({
    try: () =>
      loaded.tokenizer.apply_chat_template(messages, {
        ...kwargs,
        chat_template: processorTemplate(processor),
        add_generation_prompt: true,
        tokenize: false,
      }),
    catch: templateRejected(loaded.info.modelId),
  })

/** Text-only prompts skip the processor (several cannot run without media). */
const encodePrompt = (
  loaded: Generative,
  prompt: string,
): Effect.Effect<Inputs, TransformersError> =>
  Effect.try({
    try: () => loaded.tokenizer(prompt, { add_special_tokens: false }),
    catch: cause =>
      fromUnknown(cause, { modelId: loaded.info.modelId, stage: 'generate' }),
  }).pipe(Effect.flatMap(encoding => asInputs(encoding, loaded.info.modelId)))

const samplingRate = (processor: Processor): number => {
  const rate = toRecord(processor.feature_extractor?.config)['sampling_rate']
  return typeof rate === 'number' && rate > 0 ? rate : defaultSamplingRate
}

const callProcessor = (
  processor: Processor,
  args: ReadonlyArray<unknown>,
  modelId: string,
): Effect.Effect<Inputs, TransformersError> =>
  Effect.tryPromise({
    try: async (): Promise<unknown> => processor(...args),
    catch: cause => fromUnknown(cause, { modelId, stage: 'generate' }),
  }).pipe(Effect.flatMap(result => asInputs(result, modelId)))

const multimodalInputs = Effect.fnUntraced(function* (
  loaded: Generative,
  processor: Processor,
  input: TemplateInput,
  kwargs: Record<string, unknown>,
) {
  const modelId = loaded.info.modelId
  const prompt = yield* renderPrompt(loaded, processor, input.messages, kwargs)
  if (input.images.length === 0 && input.audio.length === 0) {
    return yield* encodePrompt(loaded, prompt)
  }
  const images = yield* Effect.forEach(input.images, part =>
    toRawImage(part, modelId),
  )
  const rate = samplingRate(processor)
  const audio = input.audio.map(part => toSamples(part, rate))
  const args = processorArguments(callShape(processor), prompt, images, audio)
  return yield* callProcessor(processor, args, modelId)
})

const prepareInputs = (
  loaded: Generative,
  input: TemplateInput,
  kwargs: Record<string, unknown>,
): Effect.Effect<Inputs, TransformersError> =>
  loaded.processor === undefined
    ? tokenizeConversation(loaded, input.messages, kwargs)
    : multimodalInputs(loaded, loaded.processor, input, kwargs)

// ---------------------------------------------------------------------------
// Structured output
// ---------------------------------------------------------------------------

const toConstraint = (
  format: ResponseFormat,
  modelId: string,
): Effect.Effect<Constraint, TransformersError> => {
  if (format.type === 'regex') {
    return Effect.succeed({ type: 'regex', regex: format.regex })
  }
  return isJsonSchema(format.schema)
    ? Effect.succeed({ type: 'json_schema', json_schema: format.schema })
    : Effect.fail(unsupported(modelId, 'the JSON schema is not a JSON object'))
}

const structuredOutput = (
  loaded: Generative,
  format: ResponseFormat | undefined,
): Effect.Effect<StructuredOutputProcessor | undefined, TransformersError> => {
  if (format === undefined) return Effect.succeed(undefined)
  const modelId = loaded.info.modelId
  return toConstraint(format, modelId).pipe(
    Effect.flatMap(constraint =>
      Effect.try({
        try: () =>
          new StructuredOutputProcessor(
            constraintTokenizer(loaded.tokenizer),
            constraint,
          ),
        catch: cause =>
          unsupported(
            modelId,
            `the response format cannot be enforced: ${describeCause(cause)}`,
          ),
      }),
    ),
  )
}

/**
 * The constraint ends output by allowing only the tokenizer's EOS token, so
 * that token must stop generation even when the model configuration names a
 * different one.
 */
const constrainedEos = (loaded: Generative): Array<number> => {
  const generation = tokenIds(
    toRecord(loaded.model.generation_config)['eos_token_id'],
  )
  const configured =
    generation.length > 0
      ? generation
      : [
          ...tokenIds(loaded.config['eos_token_id']),
          ...tokenIds(toRecord(loaded.config['text_config'])['eos_token_id']),
        ]
  return [
    ...new Set([...configured, ...tokenIds(loaded.tokenizer.eos_token_id)]),
  ]
}

// ---------------------------------------------------------------------------
// Streaming
// ---------------------------------------------------------------------------

/**
 * Collects the streamed output: filters special tokens, holds back possible
 * stop-sequence prefixes, counts tokens and decides when a stop sequence has
 * been produced. Driven synchronously by the `TextStreamer` callbacks.
 */
class Output {
  private stop: StopSequences.State
  private emitted = ''
  private tailHit = false
  private readonly generated: Array<bigint> = []
  private readonly window: number
  outputTokens = 0

  constructor(
    sequences: ReadonlyArray<string>,
    private readonly tokenizer: PreTrainedTokenizer,
    private readonly emit: (text: string) => void,
  ) {
    this.stop = StopSequences.make(sequences)
    // Enough tokens to cover the longest sequence even at one byte per token.
    this.window = StopSequences.longest(this.stop.sequences) * 4 + 4
  }

  private send(text: string): void {
    if (text.length === 0) return
    this.emitted += text
    this.emit(text)
  }

  /** `TextStreamer.callback_function`. */
  readonly onText = (raw: string): void => {
    const delta = filterDelta(raw)
    if (delta === undefined) return
    const [next, text] = StopSequences.push(this.stop, delta)
    this.stop = next
    this.send(text)
  }

  /** `TextStreamer.token_callback_function`. */
  readonly onTokens = (tokens: Array<bigint>): void => {
    this.outputTokens += tokens.length
    if (this.stop.sequences.length > 0) this.generated.push(...tokens)
  }

  /**
   * Whether a stop sequence was produced. The streamer holds back partial
   * words, so the decoded tail of the generated tokens is checked as well.
   */
  readonly shouldStop = (): boolean => {
    if (this.stopped) return true
    if (this.stop.sequences.length === 0 || this.generated.length === 0) {
      return false
    }
    const tail = this.tokenizer.decode(this.generated.slice(-this.window), {
      skip_special_tokens: false,
    })
    this.tailHit = StopSequences.contains(tail, this.stop.sequences)
    return this.tailHit
  }

  get stopped(): boolean {
    return this.stop.hit || this.tailHit
  }

  /** Emits what was held back and returns the full output. */
  finish(): string {
    const [next, text] = StopSequences.flush(this.stop)
    this.stop = next
    this.send(text)
    return this.emitted
  }
}

/** Stops generation once `shouldStop` says so (stop sequences). */
class StopSequenceCriteria extends StoppingCriteria {
  constructor(private readonly shouldStop: () => boolean) {
    super()
  }

  override _call(inputIds: Array<Array<number>>): Array<boolean> {
    const stop = this.shouldStop()
    return inputIds.map(() => stop)
  }
}

const stoppingCriteria = (
  interrupt: InterruptableStoppingCriteria,
  output: Output,
  sequences: ReadonlyArray<string>,
): StoppingCriteriaList => {
  const criteria = new StoppingCriteriaList()
  criteria.push(interrupt)
  if (sequences.some(sequence => sequence.length > 0)) {
    criteria.push(new StopSequenceCriteria(output.shouldStop))
  }
  return criteria
}

const samplingKwargs = (options: GenerationOptions) => ({
  max_new_tokens: options.maxNewTokens,
  do_sample: options.doSample,
  ...(options.temperature === undefined
    ? {}
    : { temperature: options.temperature }),
  ...(options.topP === undefined ? {} : { top_p: options.topP }),
  ...(options.topK === undefined ? {} : { top_k: options.topK }),
  ...(options.repetitionPenalty === undefined
    ? {}
    : { repetition_penalty: options.repetitionPenalty }),
})

/**
 * Runs `model.generate`. On interruption the stopping criteria is tripped
 * and the interruption waits until the call has returned, so a following
 * generation never overlaps this one.
 */
const runModel = (
  loaded: Generative,
  parameters: GenerateParameters,
  interrupt: InterruptableStoppingCriteria,
): Effect.Effect<void, TransformersError> =>
  Effect.callback<void, TransformersError>(resume => {
    const settled = Promise.resolve()
      .then(() => loaded.model.generate(parameters))
      .then(
        () => resume(Effect.void),
        cause =>
          resume(
            Effect.fail(
              fromUnknown(cause, {
                modelId: loaded.info.modelId,
                stage: 'generate',
              }),
            ),
          ),
      )
    return Effect.sync(() => interrupt.interrupt()).pipe(
      Effect.andThen(Effect.promise(() => settled)),
    )
  })

const finishReason = (output: Output, maxNewTokens: number): FinishReason => {
  if (output.stopped) return 'stop-sequence'
  return output.outputTokens >= maxNewTokens ? 'length' : 'stop'
}

/**
 * Produces the events of one generation into `queue`, ending it after
 * `Finish`. Fails with `UnsupportedInput` for media the model cannot take, a
 * missing chat template or an unenforceable response format; other failures
 * are classified by `fromUnknown`. The caller holds the model's permit.
 */
export const generate = Effect.fnUntraced(function* (
  loaded: Generative,
  request: GenerateRequest,
  queue: EventQueue,
) {
  const input = toTemplateInput(request.messages)
  yield* checkInput(loaded, input)
  const inputs = yield* prepareInputs(loaded, input, templateKwargs(request))
  const logitsProcessor = yield* structuredOutput(
    loaded,
    request.responseFormat,
  )
  const inputTokens = inputs.input_ids.dims.at(-1) ?? 0
  yield* Queue.offer(queue, { _tag: 'Start', inputTokens })

  const { stopSequences, maxNewTokens } = request.options
  const output = new Output(stopSequences, loaded.tokenizer, text => {
    Queue.offerUnsafe(queue, { _tag: 'TextDelta', text })
  })
  const interrupt = new InterruptableStoppingCriteria()
  const streamer = new TextStreamer(loaded.tokenizer, {
    skip_prompt: true,
    skip_special_tokens: false,
    callback_function: output.onText,
    token_callback_function: output.onTokens,
  })
  yield* runModel(
    loaded,
    {
      ...inputs,
      ...samplingKwargs(request.options),
      streamer,
      stopping_criteria: stoppingCriteria(interrupt, output, stopSequences),
      ...(logitsProcessor === undefined
        ? {}
        : {
            logits_processor: logitsProcessor,
            eos_token_id: constrainedEos(loaded),
          }),
    },
    interrupt,
  )

  const text = output.finish()
  yield* Queue.offer(queue, {
    _tag: 'Finish',
    reason: finishReason(output, maxNewTokens),
    inputTokens,
    outputTokens: output.outputTokens,
    text,
  })
  yield* Queue.end(queue)
})
