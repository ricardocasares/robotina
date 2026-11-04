import { Effect, Schema, Scope } from 'effect'
import * as ort from 'onnxruntime-web/webgpu'

import { PreTrainedTokenizer } from '@huggingface/transformers'

import type { DecisionKevRowsModel } from '../domain/Model'
import * as Files from './Files'
import * as KevRowsSequence from './KevRowsSequence'
import { MeasureError, fromUnknown } from './MeasureError'
import type { DecisionRuntime } from './Runtime'

/**
 * A kev export in the `kev-onnx/1` row form on ONNX Runtime's native WebGPU
 * provider, for the models the app's engine cannot run yet: kev 0.8B is a
 * Qwen3.5 backbone whose Gated DeltaNet layers keep a convolution and a
 * recurrent state beside the attention cache, with the pointer head outside
 * the graph. There is no WASM fallback: a session WebGPU cannot create fails
 * the run. `onnxruntime-web/webgpu` is the build Transformers.js itself loads,
 * so both runtimes measure one ONNX Runtime.
 *
 * @module
 */

const decodeConfig = Schema.decodeUnknownEffect(KevRowsSequence.KevConfig)

const int64 = (
  values: ArrayLike<number>,
  shape: ReadonlyArray<number>,
): ort.Tensor =>
  new ort.Tensor(
    'int64',
    BigInt64Array.from({ length: values.length }, (_, index) =>
      BigInt(values[index] ?? 0),
    ),
    shape,
  )

/** `input_ids`, `attention_mask` and the three identical position axes of `ids`, continuing `start` cached tokens. */
const tokenFeeds = (
  ids: ReadonlyArray<number>,
  start: number,
): Record<string, ort.Tensor> => {
  const positions = ids.map((_, index) => start + index)
  return {
    input_ids: int64(ids, [1, ids.length]),
    attention_mask: int64(
      Array.from({ length: start + ids.length }, () => 1),
      [1, start + ids.length],
    ),
    position_ids: int64(
      [...positions, ...positions, ...positions],
      [3, 1, ids.length],
    ),
  }
}

/** GPU outputs hold a buffer until disposed; CPU tensors have nothing to free. */
const dispose = (tensor: ort.Tensor | undefined): void => {
  if (tensor?.location === 'gpu-buffer') tensor.dispose()
}

const run = (
  session: ort.InferenceSession,
  feeds: Record<string, ort.Tensor>,
): Effect.Effect<ort.InferenceSession.OnnxValueMapType, MeasureError> =>
  Effect.tryPromise({
    try: () => session.run(feeds),
    catch: fromUnknown('the session failed'),
  }).pipe(
    // ONNX Runtime cannot cancel a run; the session must finish it before anything else.
    Effect.uninterruptible,
  )

const hiddenOf = (
  outputs: ort.InferenceSession.OnnxValueMapType,
): Effect.Effect<Float32Array, MeasureError> => {
  const hidden = outputs['hidden_states']
  if (hidden === undefined) {
    return Effect.fail(
      new MeasureError({ detail: 'the graph returned no hidden_states' }),
    )
  }
  return Effect.tryPromise({
    try: () => hidden.getData(),
    catch: fromUnknown('reading the hidden states failed'),
  }).pipe(
    Effect.flatMap(data =>
      data instanceof Float32Array
        ? Effect.succeed(data)
        : Effect.fail(
            new MeasureError({
              detail: 'the hidden states are not 32-bit floats',
            }),
          ),
    ),
  )
}

/** Reads the state once, then scores every question on its cache. */
const score = Effect.fnUntraced(function* (
  session: ort.InferenceSession,
  config: KevRowsSequence.KevConfig,
  head: KevRowsSequence.Head,
  empty: Record<string, ort.Tensor>,
  names: ReadonlyArray<readonly [string, string]>,
  rows: KevRowsSequence.Rows,
) {
  const stateOutputs = yield* run(session, {
    ...tokenFeeds(rows.state, 0),
    ...empty,
  })
  return yield* Effect.gen(function* () {
    const past: Record<string, ort.Tensor> = {}
    for (const [present, name] of names) {
      const tensor = stateOutputs[present]
      if (tensor === undefined) {
        return yield* new MeasureError({
          detail: `the graph returned no ${present}`,
        })
      }
      past[name] = tensor
    }
    const distributions: Array<ReadonlyArray<number>> = []
    for (const row of rows.rows) {
      const outputs = yield* run(session, {
        ...tokenFeeds(row.ids, rows.state.length),
        ...past,
      })
      const hidden = yield* hiddenOf(outputs).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            for (const tensor of Object.values(outputs)) dispose(tensor)
          }),
        ),
      )
      distributions.push(
        KevRowsSequence.toDistribution(config, head, hidden, row),
      )
    }
    return distributions
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        for (const tensor of Object.values(stateOutputs)) dispose(tensor)
      }),
    ),
  )
})

const createSession = (
  config: KevRowsSequence.KevConfig,
  names: ReadonlyArray<readonly [string, string]>,
  model: Uint8Array,
  data: Uint8Array,
): Effect.Effect<ort.InferenceSession, MeasureError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: () => {
        ort.env.wasm.wasmPaths = {
          wasm: '/ort/ort-wasm-simd-threaded.asyncify.wasm',
          mjs: '/ort/ort-wasm-simd-threaded.asyncify.mjs',
        }
        return ort.InferenceSession.create(model, {
          executionProviders: ['webgpu'],
          externalData: [
            { path: config.onnx.data.split('/').at(-1) ?? '', data },
          ],
          graphOptimizationLevel: 'all',
          logSeverityLevel: 3,
          // The state's cache stays on the GPU between the state pass and the rows.
          preferredOutputLocation: Object.fromEntries(
            names.map(([present]) => [present, 'gpu-buffer'] as const),
          ),
        })
      },
      catch: fromUnknown('creating the WebGPU session failed'),
    }),
    session => Effect.promise(() => session.release()),
  )

const toEmptyCache = (
  config: KevRowsSequence.KevConfig,
): Record<string, ort.Tensor> =>
  Object.fromEntries(
    KevRowsSequence.emptyCacheShapes(config).map(
      ([name, shape]) =>
        [
          name,
          new ort.Tensor(
            'float32',
            new Float32Array(shape.reduce((total, size) => total * size, 1)),
            shape,
          ),
        ] as const,
    ),
  )

/**
 * Loads the export: `kev.json`, then the graph, its weights, the head and the
 * tokenizer through the Cache API, then the session on WebGPU. It lives in the
 * current scope.
 */
export const decision = (
  model: DecisionKevRowsModel,
): Effect.Effect<DecisionRuntime, MeasureError, Scope.Scope> =>
  Effect.gen(function* () {
    const fetchFile = Files.bytes(model.repo, model.revision)
    const decoder = new TextDecoder()
    const parseJson = (bytes: Uint8Array): unknown =>
      JSON.parse(decoder.decode(bytes))
    const configBytes = yield* fetchFile('kev.json')
    const config = yield* decodeConfig(parseJson(configBytes)).pipe(
      Effect.mapError(fromUnknown('kev.json does not read as kev-onnx/1')),
    )
    const [graph, data, headBytes, tokenizerJson, tokenizerConfig] =
      yield* Effect.all([
        fetchFile(config.onnx.model),
        fetchFile(config.onnx.data),
        fetchFile(config.head_file),
        fetchFile('tokenizer.json'),
        fetchFile('tokenizer_config.json'),
      ])
    if (headBytes.byteLength !== KevRowsSequence.headByteLength(config)) {
      return yield* new MeasureError({
        detail: `${config.head_file} does not match kev.json`,
      })
    }
    const head = KevRowsSequence.toHead(config, headBytes)
    const tokenizer = yield* Effect.try({
      try: () =>
        new PreTrainedTokenizer(
          parseJson(tokenizerJson),
          parseJson(tokenizerConfig),
        ),
      catch: fromUnknown('the tokenizer failed to load'),
    })
    const encode: KevRowsSequence.Encode = text =>
      tokenizer.encode(text, { add_special_tokens: false })
    const names = KevRowsSequence.cacheNames(config)
    const session = yield* createSession(config, names, graph, data)
    const empty = toEmptyCache(config)
    const downloadBytes =
      configBytes.byteLength +
      graph.byteLength +
      data.byteLength +
      headBytes.byteLength +
      tokenizerJson.byteLength +
      tokenizerConfig.byteLength
    return {
      downloadBytes: Effect.succeed(downloadBytes),
      decide: request =>
        Effect.gen(function* () {
          const rows = yield* Effect.try({
            try: () => KevRowsSequence.toRows(config, encode, request),
            catch: fromUnknown('tokenizing the request failed'),
          })
          const probabilities = yield* score(
            session,
            config,
            head,
            empty,
            names,
            rows,
          )
          return {
            probabilities,
            inputTokens:
              rows.state.length +
              rows.rows.reduce((total, row) => total + row.ids.length, 0),
            stateTokens: rows.state.length,
            stateTruncated: rows.stateTruncated,
          }
        }),
    } satisfies DecisionRuntime
  })
