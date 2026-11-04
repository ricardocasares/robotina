import { Console, Data, Effect, Schema } from 'effect'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { Model, packageName, taskName } from '../domain/Model'
import { benchmarksRoot, repositoryRoot } from '../run/Paths'

/**
 * `robotina-bench add`, what `bun run bench:add` calls: creates a model's
 * workspace, pinned to the repository's current commit, and installs it. Its
 * own workspace is what gives the model its own Turbo hash, which is why
 * adding one leaves every other model's cached result alone.
 *
 *   bun run bench:add kev-4b --kind decision --repo onnx-community/kev-4b-ONNX
 *   bun run bench:add qwen3-0.6b --kind language \
 *     --repo onnx-community/Qwen3-0.6B-ONNX --dtype q4f16 --no-thinking
 *
 * @module
 */

export class AddError extends Data.TaggedError('AddError')<{
  readonly detail: string
}> {
  override get message(): string {
    return this.detail
  }
}

const options = {
  kind: { type: 'string' },
  repo: { type: 'string' },
  name: { type: 'string' },
  runtime: { type: 'string' },
  dtype: { type: 'string' },
  revision: { type: 'string' },
  'no-thinking': { type: 'boolean' },
} as const

const parse = (args: ReadonlyArray<string>) =>
  Effect.try({
    try: () => parseArgs({ args: [...args], options, allowPositionals: true }),
    catch: cause => new AddError({ detail: String(cause) }),
  })

const HubModel = Schema.Struct({ sha: Schema.String })

/** The commit a repository's main branch is at now. */
const headOf = (repo: string): Effect.Effect<string, AddError> =>
  Effect.tryPromise({
    try: async (): Promise<unknown> => {
      const response = await fetch(`https://huggingface.co/api/models/${repo}`)
      if (!response.ok) {
        throw new Error(`the Hub answered ${response.status}`)
      }
      return response.json()
    },
    catch: cause =>
      new AddError({ detail: `reading ${repo} failed: ${String(cause)}` }),
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(HubModel)),
    Effect.map(model => model.sha),
    Effect.mapError(
      cause => new AddError({ detail: `${repo}: ${cause.message}` }),
    ),
  )

const writeWorkspace = (
  workspace: string,
  model: Model,
): Effect.Effect<void, AddError> =>
  Effect.tryPromise({
    try: async () => {
      await mkdir(workspace, { recursive: true })
      await writeFile(
        join(workspace, 'model.json'),
        `${JSON.stringify(model, null, 2)}\n`,
      )
      await writeFile(
        join(workspace, 'package.json'),
        `${JSON.stringify(
          {
            name: packageName(model.id),
            version: '0.0.0',
            private: true,
            type: 'module',
            scripts: { [taskName(model.kind)]: 'robotina-bench run' },
            devDependencies: { '@robotina/benchmarks': 'workspace:*' },
          },
          null,
          2,
        )}\n`,
      )
    },
    catch: cause =>
      new AddError({ detail: `writing ${workspace} failed: ${String(cause)}` }),
  })

export const add = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { values, positionals } = yield* parse(args)
    const [id] = positionals
    const { kind, repo } = values
    if (id === undefined || kind === undefined || repo === undefined) {
      return yield* new AddError({
        detail:
          'usage: bun run bench:add <id> --kind decision|language --repo <hugging face repo> [--name <name>] [--runtime engine|kev-rows] [--dtype <dtype>] [--revision <commit>] [--no-thinking]',
      })
    }
    const workspace = join(benchmarksRoot, id)
    const taken = yield* Effect.promise(() =>
      stat(workspace).then(
        () => true,
        () => false,
      ),
    )
    if (taken) {
      return yield* new AddError({ detail: `${workspace} already exists` })
    }
    const revision = values.revision ?? (yield* headOf(repo))
    const model = yield* Schema.decodeUnknownEffect(Model)({
      id,
      name: values.name ?? id,
      kind,
      runtime: values.runtime ?? 'engine',
      repo,
      revision,
      ...(values.dtype === undefined ? {} : { dtype: values.dtype }),
      ...(values['no-thinking'] === true ? { enableThinking: false } : {}),
    }).pipe(
      Effect.mapError(
        cause => new AddError({ detail: `not a model: ${cause.message}` }),
      ),
    )
    yield* writeWorkspace(workspace, model)
    const install = Bun.spawnSync(['bun', 'install'], {
      cwd: repositoryRoot,
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if (!install.success) {
      return yield* new AddError({ detail: 'bun install failed' })
    }
    yield* Console.log(
      `Added ${model.name} at ${revision}.\n\nMeasure it, then read it:\n\n  bun run bench --filter=${packageName(id)}\n  bun run bench:report ${id}`,
    )
  })
