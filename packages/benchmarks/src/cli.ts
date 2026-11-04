#!/usr/bin/env bun
import { Effect } from 'effect'

import { BunRuntime } from '@effect/platform-bun'

import { add } from './add/Add'
import { report } from './report/Report'
import { run } from './run/Run'

/**
 * The benchmarks' command line. `run` is what a model workspace's script calls
 * under Turbo; `report` and `add` are what the root's `bench:report` and
 * `bench:add` call.
 */

const [command, ...args] = process.argv.slice(2)

const usage = Effect.fail(
  new Error('usage: robotina-bench run | report [<id>…] [--json] | add <id> …'),
)

const program: Effect.Effect<void, Error> =
  command === 'run'
    ? run
    : command === 'report'
      ? report(args)
      : command === 'add'
        ? add(args)
        : usage

BunRuntime.runMain(program)
