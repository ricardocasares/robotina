import { Schema } from 'effect'

/**
 * The row form of a kev ONNX export (`kev-onnx/1`), pure: what `kev.json`
 * says, how a state and its questions become token rows, and how a row's
 * hidden states become a distribution. The state is read once and every
 * question continues it as its own row:
 *
 * ```
 * <state> state
 *               <q> instructions <opt> option </opt> … <decide>
 * ```
 *
 * The graph ends at the hidden states. The pointer head lives beside it in
 * `head.bin`: two projections score each `</opt>` against `<decide>`, and a
 * softmax over the calibrated logits gives the probabilities.
 *
 * @module
 */

export const KevConfig = Schema.Struct({
  temperature: Schema.Finite,
  hidden_size: Schema.Int,
  head_dim: Schema.Int,
  head_file: Schema.String,
  onnx: Schema.Struct({ model: Schema.String, data: Schema.String }),
  tokens: Schema.Struct({
    state: Schema.Int,
    question: Schema.Int,
    option: Schema.Int,
    option_end: Schema.Int,
    decide: Schema.Int,
  }),
  max_state_tokens: Schema.Int,
  max_row_tokens: Schema.Int,
  cache: Schema.Struct({
    layer_types: Schema.Array(
      Schema.Literals(['linear_attention', 'full_attention']),
    ),
    num_key_value_heads: Schema.Int,
    attention_head_dim: Schema.Int,
    conv_dim: Schema.Int,
    conv_kernel: Schema.Int,
    linear_heads: Schema.Int,
    linear_key_dim: Schema.Int,
    linear_value_dim: Schema.Int,
  }),
})
export type KevConfig = typeof KevConfig.Type

/** Token ids of caller text, with no special tokens added. */
export type Encode = (text: string) => ReadonlyArray<number>

export type Row = Readonly<{
  ids: ReadonlyArray<number>
  /** Where each `</opt>` sits in `ids`. */
  options: ReadonlyArray<number>
  /** Where `<decide>` sits in `ids`. */
  decide: number
}>

export type Rows = Readonly<{
  state: ReadonlyArray<number>
  rows: ReadonlyArray<Row>
  stateTruncated: boolean
}>

/**
 * Caller text with every `<|name|>` turned into `<¦name¦>`, so text can never
 * produce a delimiter token.
 */
export const escape = (text: string): string =>
  text.replace(/<\|([A-Za-z0-9_]+)\|>/g, '<¦$1¦>')

const toRow = (
  config: KevConfig,
  encode: Encode,
  question: Readonly<{
    instructions: string
    options: ReadonlyArray<string>
  }>,
): Row => {
  const { tokens } = config
  const ids = [tokens.question, ...encode(escape(question.instructions))]
  const options: Array<number> = []
  for (const option of question.options) {
    ids.push(tokens.option, ...encode(escape(option)), tokens.option_end)
    options.push(ids.length - 1)
  }
  ids.push(tokens.decide)
  return { ids, options, decide: ids.length - 1 }
}

/**
 * Lays a request out. A state that does not fit is cut from the end, as the
 * engine's `cut` truncation does: to `max_state_tokens`, and so that it fits
 * with the longest question in `max_row_tokens`.
 */
export const toRows = (
  config: KevConfig,
  encode: Encode,
  request: Readonly<{
    state: string
    questions: ReadonlyArray<{
      readonly instructions: string
      readonly options: ReadonlyArray<string>
    }>
  }>,
): Rows => {
  const rows = request.questions.map(question =>
    toRow(config, encode, question),
  )
  const longest = rows.reduce((max, row) => Math.max(max, row.ids.length), 0)
  const room = Math.min(
    config.max_state_tokens,
    config.max_row_tokens - longest,
  )
  const state = [config.tokens.state, ...encode(escape(request.state))]
  return {
    state: state.slice(0, room),
    rows,
    stateTruncated: state.length > room,
  }
}

/** The head's matrices, laid out in `head.bin` as `q.weight q.bias k.weight k.bias`. */
export type Head = Readonly<{
  queryWeight: Float32Array
  queryBias: Float32Array
  keyWeight: Float32Array
  keyBias: Float32Array
}>

export const headByteLength = (config: KevConfig): number =>
  2 * (config.head_dim * config.hidden_size + config.head_dim) * 4

export const toHead = (config: KevConfig, bytes: Uint8Array): Head => {
  const size = config.head_dim * config.hidden_size
  const floats = new Float32Array(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength / 4,
  )
  return {
    queryWeight: floats.subarray(0, size),
    queryBias: floats.subarray(size, size + config.head_dim),
    keyWeight: floats.subarray(
      size + config.head_dim,
      2 * size + config.head_dim,
    ),
    keyBias: floats.subarray(2 * size + config.head_dim),
  }
}

const project = (
  config: KevConfig,
  weight: Float32Array,
  bias: Float32Array,
  hidden: Float32Array,
  position: number,
): Float64Array => {
  const { head_dim: dimensions, hidden_size: size } = config
  const offset = position * size
  const out = new Float64Array(dimensions)
  for (let row = 0; row < dimensions; row++) {
    const start = row * size
    let sum = bias[row] ?? 0
    for (let column = 0; column < size; column++) {
      sum += (weight[start + column] ?? 0) * (hidden[offset + column] ?? 0)
    }
    out[row] = sum
  }
  return out
}

const dot = (left: Float64Array, right: Float64Array): number => {
  let sum = 0
  for (let index = 0; index < left.length; index++) {
    sum += (left[index] ?? 0) * (right[index] ?? 0)
  }
  return sum
}

const softmax = (logits: ReadonlyArray<number>): ReadonlyArray<number> => {
  const max = Math.max(...logits)
  const exponentials = logits.map(logit => Math.exp(logit - max))
  const total = exponentials.reduce((sum, value) => sum + value, 0)
  return exponentials.map(value => value / total)
}

/** The distribution over a row's options, from its hidden states (`tokens × hidden_size`). */
export const toDistribution = (
  config: KevConfig,
  head: Head,
  hidden: Float32Array,
  row: Row,
): ReadonlyArray<number> => {
  const query = project(
    config,
    head.queryWeight,
    head.queryBias,
    hidden,
    row.decide,
  )
  const scale = 1 / Math.sqrt(config.head_dim) / config.temperature
  return softmax(
    row.options.map(
      position =>
        dot(
          project(config, head.keyWeight, head.keyBias, hidden, position),
          query,
        ) * scale,
    ),
  )
}

/**
 * Pairs each `present.*` output of the graph with the `past.*` input that
 * reads it: a key and a value for a full-attention layer, a convolution and a
 * recurrent state for a linear-attention one.
 */
export const cacheNames = (
  config: KevConfig,
): ReadonlyArray<readonly [present: string, past: string]> =>
  config.cache.layer_types.flatMap(
    (type, layer): ReadonlyArray<readonly [string, string]> =>
      type === 'full_attention'
        ? [
            [`present.${layer}.key`, `past_key_values.${layer}.key`],
            [`present.${layer}.value`, `past_key_values.${layer}.value`],
          ]
        : [
            [`present.${layer}.conv`, `past.${layer}.conv`],
            [`present.${layer}.recurrent`, `past.${layer}.recurrent`],
          ],
  )

/** The shape of each `past.*` input for an empty prefix. */
export const emptyCacheShapes = (
  config: KevConfig,
): ReadonlyArray<readonly [past: string, shape: ReadonlyArray<number>]> => {
  const { cache } = config
  return cache.layer_types.flatMap(
    (type, layer): ReadonlyArray<readonly [string, ReadonlyArray<number>]> => {
      if (type === 'full_attention') {
        const shape = [
          1,
          cache.num_key_value_heads,
          0,
          cache.attention_head_dim,
        ]
        return [
          [`past_key_values.${layer}.key`, shape],
          [`past_key_values.${layer}.value`, shape],
        ]
      }
      return [
        [`past.${layer}.conv`, [1, cache.conv_dim, cache.conv_kernel]],
        [
          `past.${layer}.recurrent`,
          [1, cache.linear_heads, cache.linear_key_dim, cache.linear_value_dim],
        ],
      ]
    },
  )
}
