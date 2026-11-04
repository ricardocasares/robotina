import { Data, Effect, Schema } from 'effect'
import { mkdir, writeFile } from 'node:fs/promises'
import { cpus, release } from 'node:os'
import { dirname } from 'node:path'

import type { Model } from '../domain/Model'
import type { PageResult, Plan } from '../domain/Plan'
import { Result, SCHEMA_VERSION } from '../domain/Result'
import * as Files from './Files'
import * as Machine from './Machine'
import { resultPath } from './Paths'

/**
 * `robotina-bench run`: what a model workspace's `bench:<kind>` script calls.
 * It plans the run from the workspace's declaration and the kind's suites,
 * takes the machine, has the page measure, and stores the result.
 *
 * Turbo decides whether this runs at all. The check here is the second layer:
 * a checkout whose committed result already answers this very task hash has
 * nothing to measure, even if its Turbo cache is empty, as in a fresh clone.
 *
 * @module
 */

export class RunError extends Data.TaggedError('RunError')<{
  readonly detail: string
}> {
  override get message(): string {
    return this.detail
  }
}

const toPlan = (model: Model, workspace: string) =>
  Effect.gen(function* () {
    if (model.kind === 'language') {
      const suites = yield* Files.readLanguageSuites()
      return { kind: 'language', model, suites } satisfies Plan
    }
    const suites = yield* Files.readDecisionSuites()
    const reference = yield* Files.readReference(workspace)
    return { kind: 'decision', model, suites, reference } satisfies Plan
  })

const answers = (workspace: string, turboHash: string) =>
  Effect.gen(function* () {
    if (!(yield* Files.hasResult(workspace))) return false
    return yield* Files.readResult(workspace).pipe(
      Effect.map(result => result.turboHash === turboHash),
      Effect.orElseSucceed(() => false),
    )
  })

const gitCommit = Effect.sync(() => {
  const head = Bun.spawnSync(['git', 'rev-parse', 'HEAD']).stdout.toString()
  const dirty =
    Bun.spawnSync(['git', 'status', '--porcelain']).stdout.length > 0
  return `${head.trim()}${dirty ? ' (dirty)' : ''}`
})

/** Has the page run the plan; the machine is held only for this. */
const measure = (plan: Plan) =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* Machine.lock
      yield* Machine.serve
      const context = yield* Machine.launch
      const page = yield* Machine.openPage(context)
      return yield* Effect.tryPromise({
        try: () =>
          page.evaluate(
            (plan): Promise<PageResult> =>
              Reflect.get(globalThis, 'runBenchmark')(plan),
            plan,
          ),
        catch: cause =>
          new RunError({
            detail: `the benchmark failed: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
      })
    }),
  )

const store = (workspace: string, result: Result) =>
  Effect.tryPromise({
    try: async () => {
      const path = resultPath(workspace)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, `${JSON.stringify(result, null, 2)}\n`)
      return path
    },
    catch: cause =>
      new RunError({
        detail: `storing the result failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      }),
  })

export const run = Effect.gen(function* () {
  const workspace = process.cwd()
  const model = yield* Files.readModel(workspace)
  const turboHash = process.env['TURBO_HASH'] ?? null
  const force = process.env['ROBOTINA_BENCH_FORCE'] !== undefined
  if (turboHash !== null && !force && (yield* answers(workspace, turboHash))) {
    yield* Effect.log(
      `${model.name}: the stored result already answers ${turboHash}`,
    )
    return
  }
  const plan = yield* toPlan(model, workspace)
  const startedAt = new Date()
  const page = yield* measure(plan)
  const commit = yield* gitCommit
  const result = yield* Schema.decodeEffect(Result)({
    schemaVersion: SCHEMA_VERSION,
    turboHash,
    model,
    environment: {
      device: page.device,
      browser: page.browser,
      platform: `${process.platform} ${release()}`,
      cpu: cpus()[0]?.model ?? 'unknown',
      commit,
      startedAt: startedAt.toISOString(),
      wallSeconds: (Date.now() - startedAt.getTime()) / 1000,
    },
    measurements: page.measurements,
  }).pipe(
    Effect.mapError(
      cause =>
        new RunError({
          detail: `the page's measurements do not read as a result: ${cause.message}`,
        }),
    ),
  )
  const path = yield* store(workspace, result)
  yield* Effect.log(`${model.name}: stored ${path}`)
})
