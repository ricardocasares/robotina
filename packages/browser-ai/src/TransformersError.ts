import { Schema } from 'effect'
import { AiError } from 'effect/ai'

/**
 * Why a Transformers.js operation failed. `reason` says which stage broke:
 *
 * - `ModelNotFound`: the repository or one of its files does not exist (404).
 * - `Download`: a network failure while fetching model files.
 * - `UnsupportedModel`: the architecture, dtype or device is not usable here
 *   (for example an image model given to a text-only loader, or WebGPU
 *   requested where it is unavailable).
 * - `UnsupportedInput`: the request carries content the model cannot take
 *   (an image for a text-only model, an audio format that cannot be decoded).
 * - `Device`: the WebGPU or WASM runtime failed (adapter lost, out of memory).
 * - `Load`: anything else that went wrong while building the model sessions.
 * - `Generation`: the model threw while generating or embedding.
 * - `Cache`: the Cache API refused to list, read or delete entries.
 * - `Transport`: the worker or service worker channel broke.
 * - `Unknown`: an error that could not be classified; `cause` holds it.
 *
 * `modelId` is set whenever the failure concerns one model. `detail` is a
 * human-readable message and `cause` the original defect when there is one.
 */
export class TransformersError extends Schema.TaggedError<TransformersError>()(
  'TransformersError',
  {
    reason: Schema.Literals([
      'ModelNotFound',
      'Download',
      'UnsupportedModel',
      'UnsupportedInput',
      'Device',
      'Load',
      'Generation',
      'Cache',
      'Transport',
      'Unknown',
    ]),
    modelId: Schema.optionalKey(Schema.String),
    detail: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    const model = this.modelId === undefined ? '' : ` (${this.modelId})`
    const detail = this.detail === undefined ? '' : `: ${this.detail}`
    return `${this.reason}${model}${detail}`
  }

  /** Whether retrying the same operation has a chance of succeeding. */
  get isRetryable(): boolean {
    return this.reason === 'Download' || this.reason === 'Transport'
  }

  /**
   * Translates this error into the `AiError` the `effect/ai` services expose.
   * `module` and `method` name the service and operation that failed, as in
   * `AiError.make`.
   */
  toAiError(module: string, method: string): AiError.AiError {
    return AiError.make({ module, method, reason: toAiErrorReason(this) })
  }
}

export type TransformersErrorReason = TransformersError['reason']

interface ErrorDetails {
  readonly modelId?: string | undefined
  readonly detail?: string | undefined
  readonly cause?: unknown
}

/** Builds a `TransformersError`, dropping the optional fields that are `undefined`. */
export const transformersError = (
  reason: TransformersErrorReason,
  details: ErrorDetails = {},
): TransformersError =>
  new TransformersError({
    reason,
    ...(details.modelId === undefined ? {} : { modelId: details.modelId }),
    ...(details.detail === undefined ? {} : { detail: details.detail }),
    ...(details.cause === undefined ? {} : { cause: details.cause }),
  })

/**
 * Classifies an exception thrown by Transformers.js or the browser runtime.
 * The library throws plain `Error`s whose messages are the only signal, so this
 * matches on them; anything unrecognised becomes `Unknown` with the original
 * value as `cause`.
 */
export const fromUnknown = (
  cause: unknown,
  context: {
    readonly modelId?: string | undefined
    readonly stage: 'load' | 'generate' | 'cache' | 'transport'
  },
): TransformersError => {
  const detail = describe(cause)
  const reason = classify(cause, detail, context.stage)
  return transformersError(reason, { modelId: context.modelId, detail, cause })
}

const describe = (cause: unknown): string => {
  if (cause instanceof Error) return cause.message
  if (typeof cause === 'string') return cause
  return String(cause)
}

const classify = (
  cause: unknown,
  detail: string,
  stage: 'load' | 'generate' | 'cache' | 'transport',
): TransformersErrorReason => {
  const name = cause instanceof Error ? cause.name : ''
  const text = detail.toLowerCase()
  if (
    name === 'ModelFileNotFoundError' ||
    /could not locate file|404|not found/.test(text)
  ) {
    return 'ModelNotFound'
  }
  if (
    /failed to fetch|networkerror|network error|load failed|ECONNREFUSED|ETIMEDOUT/i.test(
      detail,
    )
  ) {
    return 'Download'
  }
  if (
    /webgpu|gpu adapter|device lost|out of memory|allocation failed|wasm memory|RangeError/i.test(
      detail,
    ) ||
    name === 'RangeError'
  ) {
    return 'Device'
  }
  if (
    /unsupported model type|unknown model class|not supported|no `chat_template`|chat_template is not set|unable to load from local path/i.test(
      detail,
    )
  ) {
    return 'UnsupportedModel'
  }
  switch (stage) {
    case 'load':
      return 'Load'
    case 'generate':
      return 'Generation'
    case 'cache':
      return 'Cache'
    case 'transport':
      return 'Transport'
  }
}

const toAiErrorReason = (error: TransformersError): AiError.AiErrorReason => {
  const description = error.message
  switch (error.reason) {
    case 'ModelNotFound':
    case 'UnsupportedModel':
      return new AiError.InvalidRequestError({
        parameter: 'model',
        description,
      })
    case 'UnsupportedInput':
      return new AiError.InvalidRequestError({ description })
    case 'Download':
    case 'Device':
    case 'Load':
    case 'Generation':
    case 'Transport':
      return new AiError.InternalProviderError({ description })
    case 'Cache':
    case 'Unknown':
      return new AiError.UnknownError({ description })
  }
}
