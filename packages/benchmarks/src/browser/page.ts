import { Effect } from 'effect'

import { COLD_RUNS } from '../domain/Plan'
import type {
  Measured,
  PageResult,
  Phase,
  Plan,
  Prepared,
  WorkerMessage,
} from '../domain/Plan'
import type { ColdRun, Measurements } from '../domain/Result'
import { MeasureError, fromUnknown } from '../measure/MeasureError'

/**
 * The page the command line opens: it runs a plan's phases, each in a fresh
 * worker, and gives the measurements back. Nothing is drawn; the logs reach the
 * terminal through the console.
 */

/** Runs one phase and answers with what its worker sent, terminating it after. */
const runInWorker = (
  plan: Plan,
  phase: Phase,
): Effect.Effect<WorkerMessage, MeasureError> =>
  Effect.callback<WorkerMessage, MeasureError>(resume => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.addEventListener('message', event => {
      const message: WorkerMessage = event.data
      if (message._tag === 'Log') {
        console.log(message.text)
        return
      }
      worker.terminate()
      resume(
        message._tag === 'Failed'
          ? Effect.fail(new MeasureError({ detail: message.detail }))
          : Effect.succeed(message),
      )
    })
    worker.addEventListener('error', event => {
      worker.terminate()
      resume(
        Effect.fail(fromUnknown(`the ${phase} worker broke`)(event.message)),
      )
    })
    worker.postMessage({ plan, phase })
    return Effect.sync(() => worker.terminate())
  })

const unexpected = (phase: Phase): MeasureError =>
  new MeasureError({ detail: `the ${phase} worker answered out of turn` })

/**
 * Limits a phase. One that goes quiet for good must fail the run, which Turbo
 * then does not cache, instead of holding the machine and its lock forever.
 */
const limited =
  (phase: Phase, limit: '15 minutes' | '2 hours' | '4 hours') =>
  <A>(effect: Effect.Effect<A, MeasureError>): Effect.Effect<A, MeasureError> =>
    Effect.timeoutOrElse(effect, {
      duration: limit,
      orElse: () =>
        Effect.fail(
          new MeasureError({
            detail: `the ${phase} phase passed its limit of ${limit}`,
          }),
        ),
    })

/**
 * The download is the one phase worth another try: a connection can drop, what
 * finished stays in the cache, and it times nothing.
 */
const DOWNLOAD_RETRIES = 2

const prepare = (plan: Plan): Effect.Effect<Prepared, MeasureError> =>
  Effect.flatMap(runInWorker(plan, 'prepare'), message =>
    message._tag === 'Prepared'
      ? Effect.succeed(message.value)
      : Effect.fail(unexpected('prepare')),
  ).pipe(
    limited('prepare', '2 hours'),
    Effect.tapError(error =>
      Effect.sync(() => console.log(`preparing failed: ${error.message}`)),
    ),
    Effect.retry({ times: DOWNLOAD_RETRIES }),
  )

const cold = (plan: Plan): Effect.Effect<ColdRun, MeasureError> =>
  Effect.flatMap(runInWorker(plan, 'cold'), message =>
    message._tag === 'Cold'
      ? Effect.succeed(message.value)
      : Effect.fail(unexpected('cold')),
  ).pipe(limited('cold', '15 minutes'))

const measure = (plan: Plan): Effect.Effect<Measured, MeasureError> =>
  Effect.flatMap(runInWorker(plan, 'measure'), message =>
    message._tag === 'Measured'
      ? Effect.succeed(message.value)
      : Effect.fail(unexpected('measure')),
  ).pipe(limited('measure', '4 hours'))

const browserVersion = Effect.promise(async () => {
  const brands = await Reflect.get(
    navigator,
    'userAgentData',
  )?.getHighEntropyValues?.(['fullVersionList'])
  const list: ReadonlyArray<{ brand: string; version: string }> =
    brands?.fullVersionList ?? []
  const chrome = list.find(item => item.brand === 'Google Chrome')
  return chrome === undefined ? navigator.userAgent : `Chrome ${chrome.version}`
})

const run = (plan: Plan): Effect.Effect<PageResult, MeasureError> =>
  Effect.gen(function* () {
    console.log(`preparing ${plan.model.name}, downloading what is missing`)
    const prepared = yield* prepare(plan)
    console.log(
      `${(prepared.downloadBytes / 1e6).toFixed(0)} MB on ${prepared.device.adapter.vendor} ${prepared.device.adapter.architecture}`,
    )
    const coldRuns: Array<ColdRun> = []
    for (let index = 0; index < COLD_RUNS; index++) {
      const coldRun = yield* cold(plan)
      console.log(
        `cold load ${index + 1} of ${COLD_RUNS}: ${coldRun.loadMillis.toFixed(0)} ms, then ${coldRun.firstMillis.toFixed(0)} ms for the first answer`,
      )
      coldRuns.push(coldRun)
    }
    const measured = yield* measure(plan)
    const measurements: Measurements = {
      ...measured,
      downloadBytes: prepared.downloadBytes,
      cold: coldRuns,
    }
    return {
      device: prepared.device,
      browser: yield* browserVersion,
      measurements,
    }
  })

Reflect.set(globalThis, 'runBenchmark', (plan: Plan) =>
  Effect.runPromise(run(plan)),
)
