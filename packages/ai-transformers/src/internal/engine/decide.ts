import { Effect, Result } from 'effect'

import { Tensor } from '@huggingface/transformers'

import type {
  DecideRequest,
  DecideResponse,
  DecisionOptions,
} from '../../Protocol'
import { fromUnknown, transformersError } from '../../TransformersError'
import type { TransformersError } from '../../TransformersError'
import { escape } from './decisionFamily'
import type { Family } from './decisionFamily'
import { encode, softmax } from './decisionSequence'
import type { Sequence, TokenizedQuestion } from './decisionSequence'
import { toRecord } from './guards'
import type { Decision } from './loader'

/**
 * One decision request on a resident decision model: the state and every
 * question are tokenised, laid out in the family's sequence, scored in one
 * forward pass, and each question's option logits are turned into its
 * distribution with a temperature-scaled softmax.
 *
 * @module
 */

/** A request's options once the family's defaults fill the gaps. */
interface Settings {
  readonly temperature: number
  readonly maxStateTokens: number
  readonly maxLength: number
  readonly truncation: 'cut' | 'error'
}

const settings = (
  family: Family,
  options: DecisionOptions,
): Result.Result<Settings, string> => {
  const temperature = options.temperature ?? family.temperature
  if (!(temperature > 0)) {
    return Result.fail(`the temperature must be positive, got ${temperature}`)
  }
  return Result.succeed({
    temperature,
    maxStateTokens: options.maxStateTokens ?? family.maxStateTokens,
    maxLength: options.maxLength ?? family.maxLength,
    truncation: options.truncation ?? 'cut',
  })
}

/** Why the questions cannot be asked of this model, if they cannot. */
const invalidQuestions = (
  family: Family,
  request: DecideRequest,
): string | undefined => {
  if (request.questions.length === 0) {
    return 'a decision request needs at least one question'
  }
  const index = request.questions.findIndex(
    question =>
      question.options.length < 1 ||
      question.options.length > family.maxOptions,
  )
  return index < 0
    ? undefined
    : `question ${index + 1} has ${request.questions[index]?.options.length} options; this model takes 1 to ${family.maxOptions}`
}

const unsupported = (loaded: Decision, detail: string): TransformersError =>
  transformersError('UnsupportedInput', {
    modelId: loaded.info.modelId,
    detail,
  })

const failed = (loaded: Decision, detail: string): TransformersError =>
  transformersError('Generation', { modelId: loaded.info.modelId, detail })

const thrown = (loaded: Decision) => (cause: unknown) =>
  fromUnknown(cause, { modelId: loaded.info.modelId, stage: 'generate' })

const prepare = (
  loaded: Decision,
  request: DecideRequest,
): Effect.Effect<Settings, TransformersError> => {
  const invalid = invalidQuestions(loaded.family, request)
  if (invalid !== undefined) return Effect.fail(unsupported(loaded, invalid))
  return Result.match(settings(loaded.family, request.options), {
    onSuccess: Effect.succeed,
    onFailure: detail => Effect.fail(unsupported(loaded, detail)),
  })
}

interface Tokenized {
  readonly state: ReadonlyArray<number>
  readonly questions: ReadonlyArray<TokenizedQuestion>
}

/** Token ids of caller text: escaped for the family, no special tokens added. */
const tokenize = (
  loaded: Decision,
  request: DecideRequest,
): Effect.Effect<Tokenized, TransformersError> =>
  Effect.try({
    try: () => {
      const ids = (text: string) =>
        loaded.tokenizer.encode(escape(loaded.family.name, text), {
          add_special_tokens: false,
        })
      return {
        state: ids(request.state),
        questions: request.questions.map(question => ({
          instructions: ids(question.instructions),
          options: question.options.map(ids),
        })),
      }
    },
    catch: thrown(loaded),
  })

const layout = (
  loaded: Decision,
  tokenized: Tokenized,
  settings: Settings,
): Effect.Effect<Sequence, TransformersError> =>
  Result.match(
    encode(loaded.family.layout, {
      ...tokenized,
      maxStateTokens: settings.maxStateTokens,
      maxLength: settings.maxLength,
    }),
    {
      onFailure: detail => Effect.fail(unsupported(loaded, detail)),
      onSuccess: sequence =>
        sequence.stateTruncated && settings.truncation === 'error'
          ? Effect.fail(
              unsupported(
                loaded,
                `the state has ${tokenized.state.length} tokens and only ${sequence.stateTokens} fit; shorten it or allow truncation`,
              ),
            )
          : Effect.succeed(sequence),
    },
  )

const int64Row = (values: ReadonlyArray<number>): Tensor =>
  new Tensor('int64', BigInt64Array.from(values, BigInt), [1, values.length])

const feeds = (sequence: Sequence): Record<string, Tensor> => ({
  input_ids: int64Row(sequence.inputIds),
  attention_mask: int64Row(sequence.inputIds.map(() => 1)),
  ...Object.fromEntries(
    Object.entries(sequence.extraInputs).map(([name, values]) => [
      name,
      int64Row(values),
    ]),
  ),
})

/**
 * Runs the graph. ONNX Runtime cannot cancel a session run, so the pass is
 * uninterruptible: the model's permit is only released once the session is
 * free for the next request.
 */
const forward = (
  loaded: Decision,
  sequence: Sequence,
): Effect.Effect<unknown, TransformersError> =>
  Effect.try({ try: () => feeds(sequence), catch: thrown(loaded) }).pipe(
    Effect.flatMap(inputs =>
      Effect.tryPromise({
        try: (): Promise<unknown> => loaded.model.forward(inputs),
        catch: thrown(loaded),
      }),
    ),
    Effect.uninterruptible,
  )

/** The flat `logits` output as numbers. */
const logitsOf = (
  loaded: Decision,
  output: unknown,
): Effect.Effect<ReadonlyArray<number>, TransformersError> => {
  const logits = toRecord(output)['logits']
  return logits instanceof Tensor
    ? Effect.try({
        try: () => Array.from(logits.to('float32').data, Number),
        catch: thrown(loaded),
      })
    : Effect.fail(failed(loaded, 'the model returned no logits'))
}

/** Each question's distribution from the logits at its option positions. */
const distributions = (
  loaded: Decision,
  sequence: Sequence,
  logits: ReadonlyArray<number>,
  temperature: number,
): Effect.Effect<Array<Array<number>>, TransformersError> => {
  const groups = sequence.groups.map(group =>
    group.map(position => logits[position] ?? Number.NaN),
  )
  return groups.every(group => group.every(Number.isFinite))
    ? Effect.succeed(groups.map(group => softmax(group, temperature)))
    : Effect.fail(
        failed(
          loaded,
          'the model returned missing or non-finite option scores',
        ),
      )
}

/**
 * Answers the request's questions about its state. Fails with
 * `UnsupportedInput` when there are no questions, a question has more
 * options than the model takes, the questions alone overflow the context, or
 * the state was cut under `truncation: 'error'`; with `Generation` when the
 * model fails or returns unusable scores. The caller holds the model's
 * permit.
 */
export const decide = Effect.fnUntraced(function* (
  loaded: Decision,
  request: DecideRequest,
) {
  const options = yield* prepare(loaded, request)
  const tokenized = yield* tokenize(loaded, request)
  const sequence = yield* layout(loaded, tokenized, options)
  const output = yield* forward(loaded, sequence)
  const logits = yield* logitsOf(loaded, output)
  const probabilities = yield* distributions(
    loaded,
    sequence,
    logits,
    options.temperature,
  )
  return {
    probabilities,
    inputTokens: sequence.inputIds.length,
    stateTokens: sequence.stateTokens,
    stateTruncated: sequence.stateTruncated,
  } satisfies DecideResponse
})
