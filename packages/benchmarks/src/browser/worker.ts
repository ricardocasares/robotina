import { Effect } from 'effect'

import { env } from '@huggingface/transformers'

import type {
  Measured,
  Phase,
  Plan,
  Prepared,
  WorkerMessage,
} from '../domain/Plan'
import type { ColdRun } from '../domain/Result'
import * as DecisionPhases from '../measure/DecisionPhases'
import * as LanguagePhases from '../measure/LanguagePhases'
import { MeasureError, fromUnknown } from '../measure/MeasureError'

/**
 * Runs one phase of a benchmark in a dedicated worker, where the app runs its
 * models too. The page makes a fresh worker per phase and terminates it after,
 * so nothing a phase loaded leaks into the next one's timings.
 */

// Worker globals are not in the DOM lib.
const post = (message: WorkerMessage): void => {
  Reflect.get(globalThis, 'postMessage')(message)
}

const log = (text: string): void => {
  post({ _tag: 'Log', text })
}

/** The adapter the run uses; there is no benchmark without a real GPU behind WebGPU. */
const requireAdapter = Effect.gen(function* () {
  const adapter = yield* Effect.tryPromise({
    try: () => navigator.gpu.requestAdapter(),
    catch: fromUnknown('asking for a WebGPU adapter failed'),
  })
  if (adapter === null) {
    return yield* new MeasureError({ detail: 'WebGPU has no adapter here' })
  }
  if (adapter.info.isFallbackAdapter) {
    return yield* new MeasureError({
      detail: `the WebGPU adapter is a software fallback (${adapter.info.description})`,
    })
  }
  return adapter
})

const prepare = (plan: Plan): Effect.Effect<Prepared, MeasureError> =>
  Effect.gen(function* () {
    const adapter = yield* requireAdapter
    const downloadBytes = yield* plan.kind === 'decision'
      ? DecisionPhases.prepare(plan)
      : LanguagePhases.prepare(plan)
    const onnxRuntime: unknown = Reflect.get(
      env.backends.onnx.versions ?? {},
      'web',
    )
    return {
      downloadBytes,
      device: {
        adapter: {
          vendor: adapter.info.vendor,
          architecture: adapter.info.architecture,
          description: adapter.info.description,
        },
        shaderF16: adapter.features.has('shader-f16'),
        onnxRuntime: typeof onnxRuntime === 'string' ? onnxRuntime : 'unknown',
        transformers: env.version,
      },
    }
  })

const cold = (plan: Plan): Effect.Effect<ColdRun, MeasureError> =>
  plan.kind === 'decision'
    ? DecisionPhases.cold(plan)
    : LanguagePhases.cold(plan)

const measure = (plan: Plan): Effect.Effect<Measured, MeasureError> =>
  plan.kind === 'decision'
    ? DecisionPhases.measure(plan, log)
    : LanguagePhases.measure(plan, log)

const runPhase = (
  plan: Plan,
  phase: Phase,
): Effect.Effect<WorkerMessage, MeasureError> => {
  switch (phase) {
    case 'prepare':
      return Effect.map(prepare(plan), value => ({
        _tag: 'Prepared' as const,
        value,
      }))
    case 'cold':
      return Effect.map(cold(plan), value => ({
        _tag: 'Cold' as const,
        value,
      }))
    case 'measure':
      return Effect.map(measure(plan), value => ({
        _tag: 'Measured' as const,
        value,
      }))
  }
}

// Transformers.js fetches external weights in an async promise executor, so a
// failed download never rejects the load: it only surfaces here, and the load
// would wait forever. Nothing else may reject unseen during a measurement either.
addEventListener('unhandledrejection', event => {
  if (!(event instanceof PromiseRejectionEvent)) return
  post({
    _tag: 'Failed',
    detail: `unhandled rejection: ${event.reason instanceof Error ? event.reason.message : String(event.reason)}`,
  })
})

addEventListener('message', event => {
  if (!(event instanceof MessageEvent)) return
  const { plan, phase }: { plan: Plan; phase: Phase } = event.data
  void Effect.runPromise(
    runPhase(plan, phase).pipe(
      Effect.catchCause(cause =>
        Effect.succeed<WorkerMessage>({
          _tag: 'Failed',
          detail: String(cause),
        }),
      ),
    ),
  ).then(post)
})
