import type { Effect } from 'effect'

import type { Protocol } from '@robotina/ai-transformers'

import type { MeasureError } from './MeasureError'

/**
 * What the phases of a run need from a model, whichever runtime runs it. The
 * shapes are the engine's, so a suite cannot tell the runtimes apart and they
 * are compared on the same requests.
 *
 * @module
 */

export interface DecisionRuntime {
  readonly decide: (
    request: Readonly<{
      state: string
      questions: ReadonlyArray<Protocol.DecisionQuestion>
    }>,
  ) => Effect.Effect<Protocol.DecideResponse, MeasureError>
  readonly downloadBytes: Effect.Effect<number, MeasureError>
}

export interface LanguageRuntime {
  readonly generate: (
    request: Omit<Protocol.GenerateRequest, 'model' | 'template'>,
  ) => Effect.Effect<
    Readonly<{
      inputTokens: number
      outputTokens: number
      firstTextMillis: number
      totalMillis: number
      reason: string
      text: string
    }>,
    MeasureError
  >
  readonly downloadBytes: Effect.Effect<number, MeasureError>
}

/** Fails a distribution that does not sum to one: the run's numbers would mean nothing. */
export const isDistribution = (values: ReadonlyArray<number>): boolean =>
  values.every(Number.isFinite) &&
  Math.abs(values.reduce((sum, value) => sum + value, 0) - 1) < 1e-6
