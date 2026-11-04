import { Data, Effect, Schedule, Scope } from 'effect'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import type { BrowserContext, Page } from 'playwright'

import { distRoot, stateRoot } from './Paths'

/**
 * The machine a run takes over: the lock that keeps it alone on the GPU, the
 * static server for the page, and Chrome.
 *
 * @module
 */

export class MachineError extends Data.TaggedError('MachineError')<{
  readonly detail: string
}> {
  override get message(): string {
    return this.detail
  }
}

const failure = (context: string) => (cause: unknown) =>
  new MachineError({
    detail: `${context}: ${cause instanceof Error ? cause.message : String(cause)}`,
  })

// LOCK

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Takes the lock if it is free or its owner has died. */
const tryLock = (lock: string): Promise<boolean> =>
  mkdir(lock).then(
    async () => {
      await writeFile(join(lock, 'pid'), String(process.pid))
      return true
    },
    async () => {
      const owner = await readFile(join(lock, 'pid'), 'utf8').catch(() => '')
      if (owner === '' || isAlive(Number(owner))) return false
      await rm(lock, { recursive: true, force: true })
      return tryLock(lock)
    },
  )

/**
 * Holds the machine's benchmark lock for the current scope. Two timed runs on
 * one GPU would measure each other, and Chrome takes one profile at a time, so
 * a run waits its turn even when it comes from another worktree or from a
 * `turbo run` without `--concurrency=1`.
 */
export const lock: Effect.Effect<void, MachineError, Scope.Scope> =
  Effect.acquireRelease(
    Effect.gen(function* () {
      const path = join(stateRoot(), 'lock')
      yield* Effect.tryPromise({
        try: () => mkdir(stateRoot(), { recursive: true }),
        catch: failure('creating the benchmark state directory failed'),
      })
      const attempt = Effect.tryPromise({
        try: () => tryLock(path),
        catch: failure('taking the benchmark lock failed'),
      })
      const taken = yield* attempt
      if (taken) return path
      yield* Effect.log('another benchmark holds the GPU; waiting for it')
      yield* attempt.pipe(
        Effect.repeat({
          schedule: Schedule.spaced('2 seconds'),
          until: free => free,
        }),
      )
      return path
    }),
    path => Effect.promise(() => rm(path, { recursive: true, force: true })),
  ).pipe(Effect.asVoid)

// SERVER

/**
 * A model's files live in the Cache API, which belongs to an origin, so the
 * port is fixed; the lock keeps it free.
 */
const PORT = 47318

export const ORIGIN = `http://localhost:${PORT}`

const respond = async (request: Request): Promise<Response> => {
  const { pathname } = new URL(request.url)
  const file = Bun.file(
    join(distRoot, pathname === '/' ? 'index.html' : pathname),
  )
  return (await file.exists())
    ? new Response(file)
    : new Response('Not found', { status: 404 })
}

/** Serves the built page for the current scope. */
export const serve: Effect.Effect<void, MachineError, Scope.Scope> =
  Effect.acquireRelease(
    Effect.try({
      try: () => Bun.serve({ port: PORT, fetch: respond }),
      catch: failure(`serving the page on port ${PORT} failed`),
    }),
    server => Effect.promise(() => server.stop(true)),
  ).pipe(Effect.asVoid)

// CHROME

/** The system Chrome on the machine's persistent profile, for the current scope. */
export const launch: Effect.Effect<BrowserContext, MachineError, Scope.Scope> =
  Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        chromium.launchPersistentContext(join(stateRoot(), 'chrome-profile'), {
          channel: 'chrome',
          headless: true,
        }),
      catch: failure('starting Chrome failed'),
    }),
    context => Effect.promise(() => context.close()),
  )

/** A page at the benchmark's origin, its console forwarded to the terminal. */
export const openPage = (
  context: BrowserContext,
): Effect.Effect<Page, MachineError> =>
  Effect.tryPromise({
    try: async () => {
      const page = context.pages()[0] ?? (await context.newPage())
      page.setDefaultTimeout(0)
      page.on('console', message => console.log(message.text()))
      page.on('pageerror', error =>
        console.error(`uncaught in the page: ${error.message}`),
      )
      context.on('requestfailed', request =>
        console.error(
          `request failed: ${request.url()}: ${request.failure()?.errorText ?? 'unknown'}`,
        ),
      )
      await page.goto(ORIGIN)
      return page
    },
    catch: failure('opening the benchmark page failed'),
  })
