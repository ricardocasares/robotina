/**
 * Type guards for the loosely typed values Transformers.js hands back (model
 * configurations, chat templates, tensor lists). Narrowing here keeps the
 * engine free of type assertions.
 *
 * @module
 */

/** A non-null object viewed as a string-keyed record. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Views a value as a record, `{}` when it is not one. */
export const toRecord = (value: unknown): Record<string, unknown> =>
  isRecord(value) ? value : {}

/** The first of `keys` holding an integer in `record`, or in its `text_config`. */
export const integerAt = (
  record: Record<string, unknown>,
  keys: ReadonlyArray<string>,
): number | undefined => {
  for (const source of [record, toRecord(record['text_config'])]) {
    for (const key of keys) {
      const value = source[key]
      if (typeof value === 'number' && Number.isInteger(value)) return value
    }
  }
  return undefined
}

/** A token id or a list of them, as configurations write `eos_token_id`. */
export const tokenIds = (value: unknown): ReadonlyArray<number> => {
  const values = Array.isArray(value) ? value : [value]
  return values.filter(
    (id): id is number => typeof id === 'number' && Number.isInteger(id),
  )
}

/** A nested list of numbers as `Tensor.tolist()` returns for a 2-D tensor. */
export const isNumberMatrix = (value: unknown): value is Array<Array<number>> =>
  Array.isArray(value) &&
  value.every(
    row =>
      Array.isArray(row) &&
      row.every(item => typeof item === 'number' && Number.isFinite(item)),
  )

/** A value Transformers.js accepts as a JSON value (mutable containers). */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | Array<JsonValue>
  | { [key: string]: JsonValue }

/** Whether `value` is plain JSON data. */
export const isJsonValue = (value: unknown): value is JsonValue => {
  if (value === null) return true
  switch (typeof value) {
    case 'boolean':
    case 'string':
      return true
    case 'number':
      return Number.isFinite(value)
    case 'object':
      return Array.isArray(value)
        ? value.every(isJsonValue)
        : Object.values(value).every(isJsonValue)
    default:
      return false
  }
}

/** A JSON Schema document: `true`, `false` or an object of JSON values. */
export const isJsonSchema = (
  value: unknown,
): value is boolean | { [key: string]: JsonValue } =>
  typeof value === 'boolean' || (isRecord(value) && isJsonValue(value))

/** A short description of a thrown value, for error details. */
export const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause)
