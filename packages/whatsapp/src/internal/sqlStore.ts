import { Array as Arr, Schema } from 'effect'

/**
 * Bound parameters allowed per statement. SQLite builds before 3.32 cap a
 * statement at 999, so batches are sized to stay below that everywhere.
 */
const PARAMETER_BUDGET = 900

/**
 * Splits `items` so a statement binding `paramsPerItem` each stays in budget.
 * Every batch is non-empty, which `sql.insert` requires.
 */
export const batches = <A>(
  items: ReadonlyArray<A>,
  paramsPerItem: number,
): ReadonlyArray<Arr.NonEmptyReadonlyArray<A>> =>
  Arr.chunksOf(items, Math.max(1, Math.floor(PARAMETER_BUDGET / paramsPerItem)))

/** Rows of `SELECT data ...`; drivers return untyped rows, so validate them. */
export const DataRows = Schema.Array(Schema.Struct({ data: Schema.String }))

/** Rows of `SELECT id, data ...`. */
export const IdDataRows = Schema.Array(
  Schema.Struct({ id: Schema.String, data: Schema.String }),
)
