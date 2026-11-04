import { Effect, Schema } from 'effect'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { assert, describe, it } from '@effect/vitest'

import { packageName, taskName } from '../domain/Model'
import { optionLabels } from '../domain/Suite'
import * as Files from './Files'

/**
 * What the run itself would only find out on the GPU: a model's workspace that
 * Turbo would not pick up, or a suite with a label no option can match. The
 * model workspaces carry no code, so this is their typecheck.
 */

const Manifest = Schema.Struct({
  name: Schema.String,
  scripts: Schema.Record(Schema.String, Schema.String),
  devDependencies: Schema.Record(Schema.String, Schema.String),
})

const manifestOf = (workspace: string) =>
  Schema.decodeUnknownSync(Manifest)(
    JSON.parse(readFileSync(join(workspace, 'package.json'), 'utf8')),
  )

describe('the model workspaces', () => {
  it.effect('each declares one model, named after its folder', () =>
    Effect.gen(function* () {
      const workspaces = yield* Files.workspaces()
      for (const workspace of workspaces) {
        const model = yield* Files.readModel(workspace)
        assert.strictEqual(model.id, basename(workspace))
      }
    }),
  )

  it.effect('each has the script and the dependency Turbo needs', () =>
    Effect.gen(function* () {
      const workspaces = yield* Files.workspaces()
      for (const workspace of workspaces) {
        const model = yield* Files.readModel(workspace)
        const manifest = manifestOf(workspace)
        assert.strictEqual(manifest.name, packageName(model.id))
        assert.deepStrictEqual(Object.keys(manifest.scripts), [
          taskName(model.kind),
        ])
        assert.strictEqual(
          manifest.devDependencies['@robotina/benchmarks'],
          'workspace:*',
        )
      }
    }),
  )

  it.effect('a reference case has a probability per option', () =>
    Effect.gen(function* () {
      const workspaces = yield* Files.workspaces()
      for (const workspace of workspaces) {
        const cases = yield* Files.readReference(workspace)
        for (const item of cases) {
          assert.strictEqual(item.probabilities.length, item.options.length)
        }
      }
    }),
  )
})

describe('the suites', () => {
  it.effect('every decision label is an option of its question', () =>
    Effect.gen(function* () {
      const suites = yield* Files.readDecisionSuites()
      assert.isAbove(suites.length, 0)
      for (const suite of suites) {
        for (const sample of suite.samples) {
          for (const [id, label] of Object.entries(sample.labels)) {
            const question = suite.questions[id]
            assert.isDefined(question, `${sample.id} labels a question ${id}`)
            if (question !== undefined) {
              assert.include(optionLabels(question), label, sample.id)
            }
          }
        }
      }
    }),
  )

  it.effect(
    'samples have unique ids, in decision and language tasks alike',
    () =>
      Effect.gen(function* () {
        const decisions = yield* Files.readDecisionSuites()
        for (const suite of decisions) {
          const ids = suite.samples.map(sample => sample.id)
          assert.strictEqual(new Set(ids).size, ids.length)
        }
        const languages = yield* Files.readLanguageSuites()
        assert.isAbove(languages.length, 0)
        for (const suite of languages) {
          const ids = suite.tasks.map(task => task.id)
          assert.strictEqual(new Set(ids).size, ids.length)
        }
      }),
  )
})
