import { Schema } from 'effect'

/** A measurement that could not be taken; the run fails and Turbo caches nothing. */
export class MeasureError extends Schema.TaggedError<MeasureError>()(
  'MeasureError',
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail
  }
}

/** Wraps whatever was thrown, for `Effect.tryPromise` and `Effect.try`. */
export const fromUnknown =
  (context: string) =>
  (cause: unknown): MeasureError =>
    new MeasureError({
      detail: `${context}: ${cause instanceof Error ? cause.message : String(cause)}`,
    })
