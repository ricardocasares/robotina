import { Effect } from 'effect'

import { Protocol } from '@robotina/ai-transformers'

import type { LanguagePlan } from '../domain/Plan'
import type {
  ColdRun,
  Generation,
  LanguageSuiteRun,
  SpeedPoint,
  TaskRun,
} from '../domain/Result'
import type { LanguageSpeed, LanguageSuite } from '../domain/Suite'
import * as EngineRuntime from './EngineRuntime'
import { MeasureError } from './MeasureError'
import type { LanguageRuntime } from './Runtime'
import { timed } from './Timing'

/**
 * The phases of a language model's run. Decoding is greedy so a task's answer
 * repeats and a change in a score means the model or the task changed.
 *
 * @module
 */

const optionsOf = (maxNewTokens: number): Protocol.GenerationOptions => ({
  ...Protocol.defaultGenerationOptions,
  maxNewTokens,
})

/** The prompt of a speed point: the exchange `repeats` times, then the question. */
const speedMessages = (
  speed: LanguageSpeed,
  repeats: number,
): ReadonlyArray<Protocol.ChatMessage> => [
  { role: 'system', content: speed.system },
  {
    role: 'user',
    content: [
      ...Array.from({ length: repeats }, () => speed.context),
      speed.question,
    ].join('\n'),
  },
]

const firstRequest = (plan: LanguagePlan) => {
  const speed = plan.suites[0]?.speed
  return speed === undefined
    ? Effect.fail(
        new MeasureError({ detail: 'there is no language suite to run' }),
      )
    : Effect.succeed({
        messages: speedMessages(speed, 0),
        options: optionsOf(8),
      })
}

/** Loads the model, which downloads what is missing; says how many bytes that is. */
export const prepare = (
  plan: LanguagePlan,
): Effect.Effect<number, MeasureError> =>
  Effect.gen(function* () {
    const runtime = yield* EngineRuntime.language(plan.model)
    return yield* runtime.downloadBytes
  }).pipe(Effect.scoped)

/** One load and one short generation, in a worker that has done nothing yet. */
export const cold = (
  plan: LanguagePlan,
): Effect.Effect<ColdRun, MeasureError> =>
  Effect.gen(function* () {
    const request = yield* firstRequest(plan)
    const load = yield* timed(EngineRuntime.language(plan.model))
    const first = yield* load.value.generate(request)
    return { loadMillis: load.millis, firstMillis: first.firstTextMillis }
  }).pipe(Effect.scoped)

const speedPoint = Effect.fnUntraced(function* (
  runtime: LanguageRuntime,
  speed: LanguageSpeed,
  contextRepeats: number,
) {
  const request = {
    messages: speedMessages(speed, contextRepeats),
    options: optionsOf(speed.maxNewTokens),
  }
  yield* runtime.generate(request)
  const generations: Array<Generation> = []
  for (let iteration = 0; iteration < speed.iterations; iteration++) {
    generations.push(yield* runtime.generate(request))
  }
  return { contextRepeats, generations } satisfies SpeedPoint
})

const runSuite = Effect.fnUntraced(function* (
  runtime: LanguageRuntime,
  suite: LanguageSuite,
  log: (text: string) => void,
) {
  const speed: Array<SpeedPoint> = []
  for (const repeats of suite.speed.contextRepeats) {
    log(`suite ${suite.id}: speed with ${repeats} exchanges of context`)
    speed.push(yield* speedPoint(runtime, suite.speed, repeats))
  }
  const tasks: Array<TaskRun> = []
  for (const task of suite.tasks) {
    log(`suite ${suite.id}: task ${task.id}`)
    const generation = yield* runtime.generate({
      messages: task.messages,
      options: optionsOf(task.maxNewTokens),
      ...(task.tools === undefined ? {} : { tools: task.tools }),
      ...(task.responseFormat === undefined
        ? {}
        : { responseFormat: task.responseFormat }),
    })
    tasks.push({ task: task.id, generation })
  }
  return { suite, speed, tasks } satisfies LanguageSuiteRun
})

/** Everything but the cold loads, on one resident model. */
export const measure = (plan: LanguagePlan, log: (text: string) => void) =>
  Effect.gen(function* () {
    const runtime = yield* EngineRuntime.language(plan.model)
    const suites: Array<LanguageSuiteRun> = []
    for (const suite of plan.suites) {
      suites.push(yield* runSuite(runtime, suite, log))
    }
    return { kind: 'language' as const, suites }
  }).pipe(Effect.scoped)
