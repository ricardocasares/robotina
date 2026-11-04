import { Console, Data, Effect, Schema } from 'effect'
import { basename } from 'node:path'

import { packageName, taskName } from '../domain/Model'
import type { Result } from '../domain/Result'
import * as Files from '../run/Files'
import { repositoryRoot } from '../run/Paths'
import * as Render from './Render'
import { scoreDecision, scoreLanguage } from './Score'
import type { DecisionScore, LanguageScore } from './Score'

/**
 * `robotina-bench report`, what `bun run bench:report` calls. It reads every
 * stored result, scores it and says whether it still answers its inputs, with
 * no GPU and no waiting.
 *
 *   bun run bench:report              every model, side by side
 *   bun run bench:report kev-0.8b     one model: questions, misses, curves
 *   bun run bench:report a b          two models and where they disagree
 *   bun run bench:report --json       the same scores for a program to read
 *
 * @module
 */

export class ReportError extends Data.TaggedError('ReportError')<{
  readonly detail: string
}> {
  override get message(): string {
    return this.detail
  }
}

/** `fresh` when the current inputs hash to what the result answered. */
export type Status = 'fresh' | 'stale' | 'unknown'

export type ModelReport = Readonly<{
  id: string
  name: string
  repo: string
  revision: string
  runtime: string
  status: Status
  /** The GPU and browser it ran on: times only compare within one. */
  machine: string
  startedAt: string
  wallSeconds: number
  environment: Result['environment']
  score: DecisionScore | LanguageScore
}>

const DryRun = Schema.Struct({
  tasks: Schema.Array(
    Schema.Struct({ taskId: Schema.String, hash: Schema.String }),
  ),
})

/**
 * What Turbo would hash each model's task to now. A report that cannot ask
 * still reports, with `unknown` freshness.
 */
const currentHashes: Effect.Effect<ReadonlyMap<string, string>> = Effect.sync(
  () =>
    Bun.spawnSync(
      [
        'bunx',
        'turbo',
        'run',
        'bench:decision',
        'bench:language',
        '--dry=json',
      ],
      { cwd: repositoryRoot },
    ).stdout.toString(),
).pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(DryRun))),
  Effect.map(
    dry => new Map(dry.tasks.map(task => [task.taskId, task.hash] as const)),
  ),
  Effect.orElseSucceed(() => new Map<string, string>()),
)

const toReport = (result: Result, hash: string | undefined): ModelReport => {
  const { environment, model, measurements } = result
  return {
    id: model.id,
    name: model.name,
    repo: model.repo,
    revision: model.revision,
    runtime: model.runtime,
    status:
      hash === undefined
        ? 'unknown'
        : hash === result.turboHash
          ? 'fresh'
          : 'stale',
    machine: `${environment.device.adapter.vendor} ${environment.device.adapter.architecture}, ${environment.cpu}, ${environment.browser}`,
    startedAt: environment.startedAt,
    wallSeconds: environment.wallSeconds,
    environment,
    score:
      measurements.kind === 'decision'
        ? scoreDecision(measurements)
        : scoreLanguage(measurements),
  }
}

/** Every workspace's report, and the ones that have no result or a result that cannot be read. */
const collect = Effect.gen(function* () {
  const workspaces = yield* Files.workspaces()
  const hashes = yield* currentHashes
  const reports: Array<ModelReport> = []
  const missing: Array<string> = []
  const unreadable: Array<string> = []
  for (const workspace of workspaces) {
    const id = basename(workspace)
    if (!(yield* Files.hasResult(workspace))) {
      missing.push(id)
      continue
    }
    const result = yield* Effect.result(Files.readResult(workspace))
    if (result._tag === 'Failure') {
      unreadable.push(id)
      continue
    }
    const { model } = result.success
    const taskId = `${packageName(model.id)}#${taskName(model.kind)}`
    reports.push(toReport(result.success, hashes.get(taskId)))
  }
  return { reports, missing, unreadable }
})

const findReport = (reports: ReadonlyArray<ModelReport>, id: string) => {
  const report = reports.find(item => item.id === id)
  return report === undefined
    ? Effect.fail(
        new ReportError({
          detail: `no result for ${id}; these have one: ${reports.map(item => item.id).join(', ')}`,
        }),
      )
    : Effect.succeed(report)
}

export const report = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const json = args.includes('--json')
    const ids = args.filter(arg => !arg.startsWith('--'))
    const { reports, missing, unreadable } = yield* collect
    if (json) {
      const selected =
        ids.length === 0
          ? reports
          : yield* Effect.forEach(ids, id => findReport(reports, id))
      return yield* Console.log(
        JSON.stringify({ reports: selected, missing, unreadable }, null, 2),
      )
    }
    const [first, second] = ids
    if (first === undefined) {
      return yield* Console.log(Render.overview(reports, missing, unreadable))
    }
    const left = yield* findReport(reports, first)
    if (second === undefined) return yield* Console.log(Render.detail(left))
    const right = yield* findReport(reports, second)
    return yield* Console.log(Render.comparison(left, right))
  })
