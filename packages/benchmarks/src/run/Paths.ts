import { homedir } from 'node:os'
import { join } from 'node:path'

/** The repository's root, from this file. */
export const repositoryRoot = join(import.meta.dirname, '..', '..', '..', '..')

export const packageRoot = join(repositoryRoot, 'packages', 'benchmarks')

export const benchmarksRoot = join(repositoryRoot, 'benchmarks')

export const suitesRoot = join(packageRoot, 'suites')

export const distRoot = join(packageRoot, 'dist')

/** A model's result, from its workspace. */
export const resultPath = (workspace: string): string =>
  join(workspace, 'results', 'result.json')

/**
 * The machine's benchmark state, outside every checkout so all worktrees share
 * one download of each model: the Chrome profile whose Cache API holds the
 * files, and the lock that keeps two runs off the GPU at once.
 */
export const stateRoot = (): string =>
  process.env['ROBOTINA_BENCH_CACHE'] ??
  join(homedir(), '.cache', 'robotina-benchmarks')
