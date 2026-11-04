import { Data, Effect, Schema } from 'effect'
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { Model } from '../domain/Model'
import { Result } from '../domain/Result'
import { DecisionSuite, LanguageSuite, ReferenceFile } from '../domain/Suite'
import type { ReferenceCase } from '../domain/Suite'
import { benchmarksRoot, resultPath, suitesRoot } from './Paths'

/**
 * Reading what is on disk: model declarations, suites and results, each
 * checked against its schema.
 *
 * @module
 */

/** A file that is missing, unreadable or not what it should be. */
export class FileError extends Data.TaggedError('FileError')<{
  readonly path: string
  readonly detail: string
}> {
  override get message(): string {
    return `${this.path}: ${this.detail}`
  }
}

const failure = (path: string) => (cause: unknown) =>
  new FileError({
    path,
    detail: cause instanceof Error ? cause.message : String(cause),
  })

const exists = (path: string): Effect.Effect<boolean> =>
  Effect.promise(() =>
    stat(path).then(
      () => true,
      () => false,
    ),
  )

const readJson = <S extends Schema.Decoder<unknown>>(
  schema: S,
  path: string,
): Effect.Effect<S['Type'], FileError, S['DecodingServices']> =>
  Effect.tryPromise({
    try: async (): Promise<unknown> => JSON.parse(await readFile(path, 'utf8')),
    catch: failure(path),
  }).pipe(
    Effect.flatMap(json =>
      Schema.decodeUnknownEffect(schema)(json).pipe(
        Effect.mapError(failure(path)),
      ),
    ),
  )

export const readModel = (workspace: string) =>
  readJson(Model, join(workspace, 'model.json'))

/** The cases next to a model's declaration; a model without the file has none. */
export const readReference = (
  workspace: string,
): Effect.Effect<ReadonlyArray<ReferenceCase>, FileError> => {
  const path = join(workspace, 'reference.json')
  return Effect.flatMap(exists(path), found =>
    found
      ? Effect.map(readJson(ReferenceFile, path), file => file.cases)
      : Effect.succeed([]),
  )
}

const jsonFilesIn = (
  directory: string,
): Effect.Effect<ReadonlyArray<string>, FileError> =>
  Effect.tryPromise({
    try: () => readdir(directory),
    catch: failure(directory),
  }).pipe(
    Effect.map(names =>
      names
        .filter(name => name.endsWith('.json'))
        .sort()
        .map(name => join(directory, name)),
    ),
  )

export const readDecisionSuites = () =>
  jsonFilesIn(join(suitesRoot, 'decision')).pipe(
    Effect.flatMap(paths =>
      Effect.forEach(paths, path => readJson(DecisionSuite, path)),
    ),
  )

export const readLanguageSuites = () =>
  jsonFilesIn(join(suitesRoot, 'language')).pipe(
    Effect.flatMap(paths =>
      Effect.forEach(paths, path => readJson(LanguageSuite, path)),
    ),
  )

/** Every workspace under `benchmarks/`. */
export const workspaces = (): Effect.Effect<ReadonlyArray<string>, FileError> =>
  Effect.tryPromise({
    try: async () => {
      const entries = await readdir(benchmarksRoot, { withFileTypes: true })
      return entries
        .filter(entry => entry.isDirectory())
        .map(entry => join(benchmarksRoot, entry.name))
        .sort()
    },
    catch: failure(benchmarksRoot),
  })

/** A workspace's stored result, if it has one that this version can read. */
export const readResult = (workspace: string) =>
  readJson(Result, resultPath(workspace))

export const hasResult = (workspace: string): Effect.Effect<boolean> =>
  exists(resultPath(workspace))
