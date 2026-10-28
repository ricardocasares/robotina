import { Result } from 'effect'

/**
 * The sequences the decision-model families read, built from token ids. The
 * engine tokenises; these functions lay the tokens out, cut the state to fit,
 * and say where each option's logit comes back.
 *
 * open-jev (DeBERTa-v3):
 *
 * ```
 * [CLS] [STATE] state [Q] instructions [OPT] option … [Q] … [SEP]
 * ```
 *
 * with `seg` (the span slot of every token: an option's tokens hold its pair
 * index, a question's instruction tokens `pairs + question index`, markers
 * `-1`) and the slots of every pair in `pair_q` and `pair_opt`. The graph
 * returns one logit per pair. The whole sequence must fit in `maxLength`.
 *
 * kev (Qwen3):
 *
 * ```
 * <state> state <q> instructions <opt> option </opt> … <decide> <q> …
 * ```
 *
 * The graph derives a block-causal mask from the delimiters, so each
 * question sees the state and itself only, and returns one logit per token:
 * an option's logit sits at its `</opt>`. The state plus any one question
 * must fit in `maxLength`.
 *
 * @module
 */

/** The marker token ids of an open-jev model. */
export interface OpenJevMarkers {
  readonly cls: number
  readonly sep: number
  readonly state: number
  readonly question: number
  readonly option: number
}

/** The delimiter token ids of a kev model. */
export interface KevDelimiters {
  readonly state: number
  readonly question: number
  readonly optionStart: number
  readonly optionEnd: number
  readonly decide: number
}

/** How a family lays out its sequence. */
export type Layout =
  | { readonly _tag: 'OpenJev'; readonly markers: OpenJevMarkers }
  | { readonly _tag: 'Kev'; readonly delimiters: KevDelimiters }

export interface TokenizedQuestion {
  readonly instructions: ReadonlyArray<number>
  readonly options: ReadonlyArray<ReadonlyArray<number>>
}

export interface SequenceInput {
  readonly state: ReadonlyArray<number>
  readonly questions: ReadonlyArray<TokenizedQuestion>
  /** State tokens kept at most. */
  readonly maxStateTokens: number
  /** The context limit the layout applies. */
  readonly maxLength: number
}

export interface Sequence {
  readonly inputIds: ReadonlyArray<number>
  /** Graph inputs besides `input_ids` and `attention_mask`, one row each. */
  readonly extraInputs: Readonly<Record<string, ReadonlyArray<number>>>
  /** Per question, the index of each option's logit in the flat `logits` output. */
  readonly groups: ReadonlyArray<ReadonlyArray<number>>
  /** State tokens in the sequence. */
  readonly stateTokens: number
  /** Whether state tokens were dropped. */
  readonly stateTruncated: boolean
}

/** The state cut to `budget` and to `maxStateTokens`. */
const fitState = (
  input: SequenceInput,
  budget: number,
): ReadonlyArray<number> =>
  input.state.slice(0, Math.max(0, Math.min(input.maxStateTokens, budget)))

const questionTokens = (question: TokenizedQuestion): number =>
  question.options.reduce(
    (total, option) => total + 1 + option.length,
    1 + question.instructions.length,
  )

const openJev = (
  markers: OpenJevMarkers,
  input: SequenceInput,
): Result.Result<Sequence, string> => {
  // [CLS], [STATE] and [SEP] around the state and the questions.
  const fixed = input.questions.reduce(
    (total, question) => total + questionTokens(question),
    3,
  )
  const budget = input.maxLength - fixed
  if (budget < 0) {
    return Result.fail(
      `the questions need ${fixed} tokens, more than the ${input.maxLength}-token context; shorten them or ask fewer per request`,
    )
  }
  const state = fitState(input, budget)
  const pairs = input.questions.reduce(
    (total, question) => total + question.options.length,
    0,
  )
  const inputIds = [markers.cls, markers.state, ...state]
  const seg = inputIds.map(() => -1)
  const pairQ: Array<number> = []
  const pairOpt: Array<number> = []
  const groups: Array<ReadonlyArray<number>> = []
  input.questions.forEach((question, index) => {
    const slot = pairs + index
    inputIds.push(markers.question, ...question.instructions)
    seg.push(-1, ...question.instructions.map(() => slot))
    const group: Array<number> = []
    for (const option of question.options) {
      const pair = pairOpt.length
      inputIds.push(markers.option, ...option)
      seg.push(-1, ...option.map(() => pair))
      pairQ.push(slot)
      pairOpt.push(pair)
      group.push(pair)
    }
    groups.push(group)
  })
  inputIds.push(markers.sep)
  seg.push(-1)
  return Result.succeed({
    inputIds,
    extraInputs: { seg, pair_q: pairQ, pair_opt: pairOpt },
    groups,
    stateTokens: state.length,
    stateTruncated: state.length < input.state.length,
  })
}

/** One kev question branch and the offsets of its `</opt>` tokens within it. */
const kevBranch = (
  delimiters: KevDelimiters,
  question: TokenizedQuestion,
): { readonly tokens: ReadonlyArray<number>; readonly ends: Array<number> } => {
  const tokens = [delimiters.question, ...question.instructions]
  const ends: Array<number> = []
  for (const option of question.options) {
    tokens.push(delimiters.optionStart, ...option, delimiters.optionEnd)
    ends.push(tokens.length - 1)
  }
  tokens.push(delimiters.decide)
  return { tokens, ends }
}

const kev = (
  delimiters: KevDelimiters,
  input: SequenceInput,
): Result.Result<Sequence, string> => {
  const branches = input.questions.map(question =>
    kevBranch(delimiters, question),
  )
  const longest = branches.reduce(
    (most, branch) => Math.max(most, branch.tokens.length),
    0,
  )
  // The <state> delimiter counts against every branch.
  const budget = input.maxLength - 1 - longest
  if (budget < 0) {
    return Result.fail(
      `a question needs ${longest + 1} tokens, more than the ${input.maxLength}-token context; shorten its instructions or options`,
    )
  }
  const state = fitState(input, budget)
  const inputIds = [delimiters.state, ...state]
  const groups: Array<ReadonlyArray<number>> = []
  for (const branch of branches) {
    const base = inputIds.length
    inputIds.push(...branch.tokens)
    groups.push(branch.ends.map(end => base + end))
  }
  return Result.succeed({
    inputIds,
    extraInputs: {},
    groups,
    stateTokens: state.length,
    stateTruncated: state.length < input.state.length,
  })
}

/**
 * Lays out the state and the questions for a family. Fails with a reason
 * when the questions alone do not fit in `maxLength`; the state is cut to
 * what is left (and to `maxStateTokens`) otherwise.
 */
export const encode = (
  layout: Layout,
  input: SequenceInput,
): Result.Result<Sequence, string> =>
  layout._tag === 'Kev'
    ? kev(layout.delimiters, input)
    : openJev(layout.markers, input)

/** Softmax of `logits / temperature`, shifted by the maximum so large logits stay finite. */
export const softmax = (
  logits: ReadonlyArray<number>,
  temperature: number,
): Array<number> => {
  const max = logits.reduce((most, logit) => Math.max(most, logit), -Infinity)
  const scaled = logits.map(logit => Math.exp((logit - max) / temperature))
  const total = scaled.reduce((sum, value) => sum + value, 0)
  return scaled.map(value => value / total)
}
