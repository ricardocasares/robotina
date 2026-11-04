import { Effect, Schema } from 'effect'
import { Decision } from 'effect/ai'

import { DecisionQuestions } from '@robotina/ai-transformers'
import type { Protocol } from '@robotina/ai-transformers'

import type { DecisionPlan } from '../domain/Plan'
import type {
  ColdRun,
  DecisionPass,
  DecisionSuiteRun,
  QuestionPoint,
  ReferenceRun,
  StatePoint,
} from '../domain/Result'
import type { DecisionSample, DecisionSuite, Question } from '../domain/Suite'
import * as EngineRuntime from './EngineRuntime'
import * as KevRowsRuntime from './KevRowsRuntime'
import { MeasureError } from './MeasureError'
import { isDistribution } from './Runtime'
import type { DecisionRuntime } from './Runtime'
import { repeatTimed, timed } from './Timing'

/**
 * The phases of a decision model's run. A suite's question becomes the same
 * `effect/ai` decision and the same question text the app sends, and the state
 * is rendered by the same function.
 *
 * @module
 */

/** Rounds over each suite; two are enough to tell whether answers repeat. */
const ROUNDS = 2

/** Passes after the load that nothing is timed on. */
const WARMUP_PASSES = 3

const toDecision = (question: Question): DecisionQuestions.ScoredDecision => {
  switch (question.kind) {
    case 'classify':
      return Decision.classify({
        instructions: question.instructions,
        criteria: question.criteria,
      })
    case 'rate':
      return Decision.rate({
        instructions: question.instructions,
        criteria: question.criteria,
      })
    case 'probability':
      return Decision.probability({
        instructions: question.instructions,
        ...(question.criteria === undefined
          ? {}
          : { criteria: question.criteria }),
      })
  }
}

const toQuestions = (
  suite: DecisionSuite,
): ReadonlyArray<readonly [string, Protocol.DecisionQuestion]> =>
  Object.entries(suite.questions).map(
    ([id, question]) =>
      [id, DecisionQuestions.toQuestion(toDecision(question))] as const,
  )

const acquire = (model: DecisionPlan['model']) =>
  model.runtime === 'engine'
    ? EngineRuntime.decision(model)
    : KevRowsRuntime.decision(model)

/** Fails on a malformed answer: a number that looks fine but means nothing is worse than a failed run. */
const checked = (runtime: DecisionRuntime) =>
  Effect.fnUntraced(function* (
    request: Parameters<DecisionRuntime['decide']>[0],
  ) {
    const response = yield* runtime.decide(request)
    const malformed = response.probabilities.findIndex(
      distribution => !isDistribution(distribution),
    )
    if (malformed >= 0) {
      return yield* new MeasureError({
        detail: `question ${malformed + 1} came back as ${JSON.stringify(response.probabilities[malformed])}`,
      })
    }
    return response
  })

const firstRequest = (plan: DecisionPlan) => {
  const suite = plan.suites[0]
  const sample = suite?.samples[0]
  return suite === undefined || sample === undefined
    ? Effect.fail(
        new MeasureError({ detail: 'there is no decision suite to run' }),
      )
    : Effect.succeed({
        state: DecisionQuestions.render(sample.state),
        questions: toQuestions(suite).map(([, question]) => question),
      })
}

/** Loads the model, which downloads what is missing; says how many bytes that is. */
export const prepare = (
  plan: DecisionPlan,
): Effect.Effect<number, MeasureError> =>
  Effect.gen(function* () {
    const runtime = yield* acquire(plan.model)
    return yield* runtime.downloadBytes
  }).pipe(Effect.scoped)

/** One load and one pass, in a worker that has done nothing yet. */
export const cold = (
  plan: DecisionPlan,
): Effect.Effect<ColdRun, MeasureError> =>
  Effect.gen(function* () {
    const request = yield* firstRequest(plan)
    const load = yield* timed(acquire(plan.model))
    const first = yield* timed(load.value.decide(request))
    return { loadMillis: load.millis, firstMillis: first.millis }
  }).pipe(Effect.scoped)

const passOf = Effect.fnUntraced(function* (
  decide: ReturnType<typeof checked>,
  questions: ReadonlyArray<readonly [string, Protocol.DecisionQuestion]>,
  sample: DecisionSample,
) {
  const run = yield* timed(
    decide({
      state: DecisionQuestions.render(sample.state),
      questions: questions.map(([, question]) => question),
    }),
  )
  return {
    sample: sample.id,
    millis: run.millis,
    inputTokens: run.value.inputTokens,
    stateTokens: run.value.stateTokens,
    stateTruncated: run.value.stateTruncated,
    probabilities: Object.fromEntries(
      questions.map(
        ([id], index) => [id, run.value.probabilities[index] ?? []] as const,
      ),
    ),
  } satisfies DecisionPass
})

const isMessageState = Schema.is(
  Schema.Struct({
    message: Schema.Struct({
      from: Schema.String,
      text: Schema.String,
      sentAt: Schema.String,
    }),
  }),
)

/**
 * A state of `lines` earlier lines, in the shape the app sends, cycling through
 * the suite's own messages; `undefined` when no sample has a `message`.
 */
const stateOfLines = (
  suite: DecisionSuite,
  lines: number,
): string | undefined => {
  const messages = suite.samples.flatMap(({ state }) =>
    isMessageState(state) ? [state.message] : [],
  )
  const [judged] = messages
  if (judged === undefined) return undefined
  return DecisionQuestions.render({
    chat: { name: judged.from, kind: 'Person' },
    earlier: Array.from({ length: lines }, (_, index) => {
      const line = messages[index % messages.length] ?? judged
      return { from: line.from, text: line.text }
    }),
    message: judged,
  })
}

const stateSweep = Effect.fnUntraced(function* (
  decide: ReturnType<typeof checked>,
  suite: DecisionSuite,
  log: (text: string) => void,
) {
  const questions = toQuestions(suite).map(([, question]) => question)
  const points: Array<StatePoint> = []
  for (const lines of suite.sweeps.stateLines) {
    const state = stateOfLines(suite, lines)
    if (state === undefined) {
      return yield* new MeasureError({
        detail: `suite ${suite.id} has no sample with a message to grow a state from`,
      })
    }
    const run = yield* repeatTimed(
      decide({ state, questions }),
      suite.sweeps.iterations,
    )
    log(`  state of ${lines} lines: ${run.value.stateTokens} tokens`)
    points.push({
      lines,
      stateTokens: run.value.stateTokens,
      inputTokens: run.value.inputTokens,
      stateTruncated: run.value.stateTruncated,
      millis: run.millis,
    })
  }
  return points
})

const questionSweep = Effect.fnUntraced(function* (
  decide: ReturnType<typeof checked>,
  suite: DecisionSuite,
) {
  const questions = toQuestions(suite).map(([, question]) => question)
  const state = DecisionQuestions.render(suite.samples[0]?.state ?? '')
  const points: Array<QuestionPoint> = []
  for (const count of suite.sweeps.questionCounts) {
    const run = yield* repeatTimed(
      decide({ state, questions: questions.slice(0, count) }),
      suite.sweeps.iterations,
    )
    points.push({
      questions: count,
      inputTokens: run.value.inputTokens,
      millis: run.millis,
    })
  }
  return points
})

const runSuite = Effect.fnUntraced(function* (
  decide: ReturnType<typeof checked>,
  suite: DecisionSuite,
  log: (text: string) => void,
) {
  const questions = toQuestions(suite)
  const rounds: Array<ReadonlyArray<DecisionPass>> = []
  for (let round = 0; round < ROUNDS; round++) {
    log(`suite ${suite.id}: round ${round + 1} of ${ROUNDS}`)
    const passes: Array<DecisionPass> = []
    for (const sample of suite.samples) {
      passes.push(yield* passOf(decide, questions, sample))
    }
    rounds.push(passes)
  }
  log(`suite ${suite.id}: state length sweep`)
  const states = yield* stateSweep(decide, suite, log)
  log(`suite ${suite.id}: question count sweep`)
  const counts = yield* questionSweep(decide, suite)
  return {
    suite,
    rounds,
    stateSweep: states,
    questionSweep: counts,
  } satisfies DecisionSuiteRun
})

const runReference = Effect.fnUntraced(function* (
  decide: ReturnType<typeof checked>,
  plan: DecisionPlan,
) {
  const runs: Array<ReferenceRun> = []
  for (const {
    name,
    state,
    instructions,
    options,
    probabilities,
  } of plan.reference) {
    const response = yield* decide({
      state,
      questions: [{ instructions, options }],
    })
    runs.push({
      name,
      expected: probabilities,
      actual: response.probabilities[0] ?? [],
    })
  }
  return runs
})

/** Everything but the cold loads, on one resident model. */
export const measure = (plan: DecisionPlan, log: (text: string) => void) =>
  Effect.gen(function* () {
    const runtime = yield* acquire(plan.model)
    const decide = checked(runtime)
    const request = yield* firstRequest(plan)
    for (let pass = 0; pass < WARMUP_PASSES; pass++) {
      yield* decide(request)
    }
    const suites: Array<DecisionSuiteRun> = []
    for (const suite of plan.suites) {
      suites.push(yield* runSuite(decide, suite, log))
    }
    const reference = yield* runReference(decide, plan)
    return { kind: 'decision' as const, suites, reference }
  }).pipe(Effect.scoped)
