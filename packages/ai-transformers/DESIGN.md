# Design

`@robotina/ai-transformers` implements the `effect/ai` provider contract for
language models that run inside the browser through
[Transformers.js](https://github.com/huggingface/transformers.js) (ONNX Runtime
on WebGPU or WASM). Programs use it exactly like `@effect/ai-openai` (and,
for typed decisions, like `@effect/ai-typesafe`):

```ts
import { Effect } from 'effect'
import { LanguageModel } from 'effect/ai'
import { TransformersLanguageModel } from '@robotina/ai-transformers'
import { TransformersEngine } from '@robotina/ai-transformers/engine'

const Qwen = TransformersLanguageModel.model('onnx-community/Qwen3-0.6B-ONNX', {
  dtype: 'q4f16',
  enableThinking: true,
})

const program = Effect.gen(function* () {
  const model = yield* LanguageModel.LanguageModel
  const response = yield* model.generateText({ prompt: 'Say hello.' })
  return response.text
})

program.pipe(Effect.provide(Qwen), Effect.provide(TransformersEngine.layer))
```

What differs from an HTTP provider:

- Models are **downloaded** before use (hundreds of MB), so loading is a
  first-class, observable operation: `TransformersClient.progress` streams
  per-file and aggregate progress, `ModelProgress` folds it into snapshots for
  UIs, and `ModelCache` manages the files the browser's Cache API holds.
- Inference is **compute-bound** and runs where the engine runs: the main
  thread, a dedicated `Worker`, or a `ServiceWorker`. The provider modules only
  talk to `TransformersClient`, so the transport is a layer choice.
- Tool calls, reasoning and structured output are **text conventions** of
  each model's chat template, not API fields. The provider renders tools
  through the template, parses the model's output into `effect/ai` parts, and
  constrains decoding with a grammar when a JSON object is requested.

No server is involved at runtime except the model host (`huggingface.co` by
default, or any static server through `TransformersConfig.remoteHost`).

## Architecture

```
 program ── yield* LanguageModel / EmbeddingModel / DecisionModel / Tokenizer
    │
    ▼
 TransformersLanguageModel ─┐   Prompt → ChatMessage[]   (ChatMessages)
 TransformersEmbeddingModel ├─▶ TransformersClient       tools → ToolDefinition[] (ToolCalls)
 TransformersDecisionModel ─┤        │                    output → parts (ToolCalls, Reasoning)
 TransformersTokenizer ─────┘        │                    decisions ⇄ questions (DecisionQuestions)
                                     │
            ┌────────────────────────┼─────────────────────────────┐
            ▼                        ▼                             ▼
   TransformersEngine.layer   TransformersWorker.layer    TransformersWorker.layerServiceWorker
   (in-process engine)        (RpcClient over Worker)     (RpcClient over MessagePort)
                                     │                             │
                                     ▼                             ▼
                              TransformersWorkerRunner.run    TransformersWorkerRunner.runServiceWorker
                              (RpcServer + TransformersEngine.layer inside the worker)
```

`Protocol.ts` is the wire format shared by every box: plain `Schema` data,
with transferable binaries, so a request is the same object in-process and
across `postMessage`.

The package has two entry points, and the line between them is the runtime.
`src/index.ts` (`@robotina/ai-transformers`) exports everything a page needs:
the client, configuration, errors, protocol, worker transports, providers,
progress, the model cache and the text conventions. `src/engine.ts`
(`@robotina/ai-transformers/engine`) exports `TransformersEngine`, the one
public module that imports `@huggingface/transformers`. Transformers.js and
ONNX Runtime have top-level side effects a bundler cannot tree-shake, so a
root entry that reached it would put the runtime (tens of megabytes) into
every page bundle, including pages whose model runs in a worker.
`src/index.test.ts` walks the root entry's import graph and fails when it
reaches the runtime. Anything a page needs that takes the runtime (cache
inspection, which asks Transformers.js which files a model has) is an
operation of `TransformersClient`, so it runs where the engine runs and
crosses the worker boundary as an RPC like everything else.

## Module map and ownership

| File                                  | Owner | Role                                                                        |
| ------------------------------------- | ----- | --------------------------------------------------------------------------- |
| `src/TransformersConfig.ts`           | done  | `Context.Reference` with the Transformers.js `env` settings and defaults.   |
| `src/TransformersError.ts`            | done  | `TransformersError` and the `AiError` mapping.                              |
| `src/Protocol.ts`                     | done  | Wire schemas: `ModelSpec`, `ChatMessage`, `GenerateRequest`, events, …      |
| `src/TransformersClient.ts`           | done  | The engine service interface.                                               |
| `src/Rpc.ts`                          | done  | The same operations as an `RpcGroup` plus the worker initial message.       |
| `src/ChatMessages.ts`                 | done  | `effect/ai` `Prompt` → `ChatMessage[]`, media conversion.                   |
| `src/ToolCalls.ts`                    | done  | Tool definitions, tool-call parsing, streaming detector, prompt fallback.   |
| `src/Reasoning.ts`                    | done  | `<think>` segmentation, batch and streaming.                                |
| `src/DecisionQuestions.ts`            | done  | `effect/ai` decisions → questions, distributions → answers.                 |
| `src/internal/specialTokens.ts`       | done  | Drops special tokens from streamed text, keeps the markers above.           |
| `src/internal/audio.ts`               | done  | WAV decoding, resampling, `AudioContext` decoding.                          |
| `src/TransformersEngine.ts`           | done  | `TransformersClient` backed by Transformers.js, in the current thread.      |
| `src/internal/parts.ts`               | done  | Pure assembler: engine events → `effect/ai` response and stream parts.      |
| `src/internal/markers.ts`             | done  | Longest-prefix hold-back shared by the streaming parsers.                   |
| `src/internal/engine/*.ts`            | done  | Env setup, loaders, generation, embeddings, tokenization, decisions, cache. |
| `src/ModelCache.ts`                   | done  | Model cache service over the client's cache operations (page side).         |
| `src/TransformersLanguageModel.ts`    | done  | `LanguageModel` provider: `make`, `layer`, `model`, `Config`, overrides.    |
| `src/TransformersEmbeddingModel.ts`   | done  | `EmbeddingModel` provider.                                                  |
| `src/TransformersDecisionModel.ts`    | done  | `DecisionModel` provider on kev and open-jev decision models.               |
| `src/TransformersTokenizer.ts`        | done  | `Tokenizer` provider.                                                       |
| `src/ModelProgress.ts`                | done  | Progress reducer and `SubscriptionRef` snapshots.                           |
| `src/testing/FakeClient.ts`           | done  | Scripted `TransformersClient` for unit tests.                               |
| `src/internal/modelSpec.ts`           | done  | `toSpec`: provider config → `ModelSpec` without undefined keys.             |
| `src/internal/residency.ts`           | done  | `hold`: keeps a model resident for a scope in a background fiber.           |
| `src/TransformersWorker.ts`           | done  | `TransformersClient` over a worker or service worker (page side).           |
| `src/TransformersWorkerRunner.ts`     | done  | Worker and service worker entry points (engine side).                       |
| `src/internal/serviceWorkerRunner.ts` | done  | `WorkerRunnerPlatform` for `ServiceWorkerGlobalScope`.                      |
| `src/engine.ts`                       | done  | Engine entry: `TransformersEngine`, the module that loads the runtime.      |
| `src/index.ts`                        | done  | Root entry (page side); never reaches a module that loads the runtime.      |
| `harness/`                            | done  | Vite page to drive everything by hand.                                      |

The owner column records who wrote each module during the initial build; the
integrator reviewed and owns all of them now.

## Contracts

### `TransformersConfig`

A `Context.Reference` (default value, no layer needed). `TransformersEngine`
reads it once when its layer is built and writes the fields onto
Transformers.js `env` (`remoteHost`, `remotePathTemplate`, `allowRemoteModels`,
`allowLocalModels`, `localModelPath`, `useBrowserCache`, `cacheKey`,
`backends.onnx.wasm.wasmPaths`, `backends.onnx.wasm.numThreads`, `logLevel`).
`device` and `dtype` fill a `ModelSpec` that leaves them out.
`modelIdleTimeToLiveMillis` is the `RcMap` idle TTL for resident models.

Worker transports send the resolved config to the worker as the RPC initial
message (`Rpc.InitialMessage`), and the runner provides it to the engine, so a
program configures the engine the same way whichever transport it uses.

### `TransformersError`

The only error the client raises. `reason` classifies it; `fromUnknown`
classifies exceptions thrown by Transformers.js; `toAiError(module, method)`
maps it for the `effect/ai` services. Provider modules fail with `AiError`
only; everything below them fails with `TransformersError`.

### `Protocol`

- `ModelSpec`: what to load. `modelKey(spec)` is the identity the engine
  dedupes on. `task` picks the loader family (`text-generation` loads a
  tokenizer or processor plus a generative model; `feature-extraction` loads
  the `feature-extraction` pipeline; `decision` loads a tokenizer and a
  decision model's scoring graph).
- `ModelInfo`: what loading learnt; it drives prompt conversion
  (`modalities`) and the tool strategy (`toolsInChatTemplate`).
- `ProgressEvent`: normalised `progress_callback` events. Transformers.js
  statuses map as `initiate → FileInitiate`, `download → FileDownload`,
  `progress → FileProgress`, `done → FileDone`, `progress_total →
ModelProgress`; `ready` is not forwarded, the engine emits `ModelReady`
  with the `ModelInfo` after its own post-load checks, and `ModelFailed` on
  failure.
- `ChatMessage`: the Hugging Face chat-template message shape with camelCase
  keys. The engine renames `toolCalls → tool_calls` (wrapped as
  `{ id, type: 'function', function: { name, arguments } }`), `toolCallId →
tool_call_id`, and turns `ImagePart`/`AudioPart` into the `{ type: 'image' }`
  / `{ type: 'audio' }` placeholders the template expects while collecting the
  media in order for the processor.
- `GenerateRequest` / `GenerateEvent`: see Engine. `Finish.text` is the
  concatenation of the emitted `TextDelta`s, so stream and non-stream paths
  parse the same string.
- `DecideRequest` / `DecideResponse`: a state text and questions, each an
  instruction and the option texts the model scores; back come one
  distribution per question (option order, sums to 1), the sequence length
  and whether the state was cut. `DecisionOptions` overrides the model's
  temperature and context budget and picks `cut` or `error` for a state that
  does not fit. The engine knows nothing of `effect/ai` decisions:
  `DecisionQuestions` builds the texts on the provider side.
- `PcmSamples` and `ImageBytes` are transferable: a worker transport moves the
  buffer and the sender's copy is detached afterwards. Conversion code must
  therefore copy bytes it received from user data (`Uint8Array.from`).
- `CachedFile`: one model file in the Cache API, with the `modelId` and
  repository `file` parsed back out of its `url` and its `size` from the
  cached `content-length` (`undefined` when unknown).

### `TransformersClient`

See the interface doc comments. Semantics the implementations must share:

- `load` is scoped. The sessions stay resident while any handle is open and
  for `modelIdleTimeToLiveMillis` after the last one closes. Repeated loads
  of the same `modelKey` share one load; a failed load fails every waiter and
  is not cached. Every successful `load` publishes a `ModelReady` for its
  model before returning, after any file events it caused, so a subscriber
  that saw the load start can tell when it has seen all of its events.
- `generate`, `embed`, `tokenize` and `decide` acquire a handle for their own
  duration, so a program need not call `load` first. `generate` and `decide`
  are serialised per model (one at a time per `modelKey`).
- `progress` is a scoped subscription to the broadcast of every event,
  including loads that other operations triggered implicitly. The
  subscription exists when the effect completes (`PubSub.subscribe` +
  `Stream.fromSubscription`), so `const events = yield* client.progress`
  followed by a load observes that load from its first event. A plain
  `Stream.fromPubSub` would subscribe only when the stream is run, which is
  too late for a load started right after forking the consumer.
- `isCached`, `cachedFiles` and `removeCached` work on the Cache API cache
  named `TransformersConfig.cacheKey`, in the context the engine runs in.
  `isCached(spec)` resolves device and dtype as `load` would and asks
  Transformers.js whether every file of that selection is cached.
  `cachedFiles(modelId?)` lists the model files (with sizes) of one model or
  of all of them, never the ONNX Runtime binaries that share the cache;
  `removeCached(modelId?)` deletes the same selection. A resident model is
  unaffected by a removal; its next load downloads again. A missing Cache API
  fails every one of them with `Cache`.

### `Rpc`

`TransformersRpcs` mirrors the client one to one. `Load` and `Progress` are
long-lived streams: `Load` emits that model's events, then `ModelReady`, then
stays open until the client interrupts it, which releases the handle on the
server. `Progress` emits all events until interrupted. `IsCached`,
`CachedFiles` and `RemoveCached` are plain request-response calls whose
`modelId` payload is `undefined` for "every model".

## Pure text layer (A)

No Effect services, no I/O except `internal/audio.ts`. Every function is
total: unparseable input is returned as text, never thrown.

### `ChatMessages`

```ts
export interface ConversionOptions {
  /** From `ModelInfo.modalities`; media for an unsupported modality fails with `UnsupportedInput`. */
  readonly modalities: { readonly image: boolean; readonly audio: boolean }
  /** Target sample rate for audio parts (the processor's `sampling_rate`, 16000 when unknown). */
  readonly audioSampleRate: number
}

export const fromPrompt: (
  prompt: Prompt.Prompt,
  options: ConversionOptions,
) => Effect.Effect<ReadonlyArray<ChatMessage>, TransformersError>
```

Rules, in order of the `effect/ai` message roles:

- `system`: `{ role: 'system', content }`. Several system messages stay
  separate (templates that only accept one are the model's problem, and the
  first message is what most templates read).
- `user`: text parts are joined with `\n` into one `TextPart`; file parts
  become `ImagePart` (media type `image/*`) or `AudioPart` (`audio/*`).
  `content` is a string when the message is text only, otherwise the parts in
  their original order with adjacent text parts merged. `data` of a file part
  is base64 (decode with `Base64.decode` from `effect/encoding`), a
  `Uint8Array` (copy it), or a `URL` (images pass the URL through; audio URLs
  are fetched with `fetch`, failures are `Download` errors). Any other media
  type, or a modality the model lacks, fails with `UnsupportedInput` naming
  the media type.
- `assistant`: text parts joined into `content`; `reasoning` parts are
  dropped (models are not fed their own thoughts back); `tool-call` parts
  become `toolCalls` with `arguments` as the decoded params (parse a string
  with `JSON.parse`, keep an object as is); `tool-result` and
  `tool-approval-request` parts are skipped; file parts fail with
  `UnsupportedInput`.
- `tool`: each `tool-result` part becomes its own
  `{ role: 'tool', toolCallId, name, content }` where `content` is the result
  if it is a string and `JSON.stringify(result)` otherwise, and a failed result
  is wrapped as `{ "error": true, "result": … }`. `tool-approval-response`
  parts are skipped.

Audio decoding uses `internal/audio.ts`:

```ts
/** Pure. PCM 8/16/24/32-bit integer and 32-bit float WAV, any channel count (downmixed to mono). */
export const decodeWav: (
  bytes: Uint8Array,
) => Result.Result<{ samples: Float32Array; sampleRate: number }, string>
/** Pure linear interpolation; identity when rates match. */
export const resample: (
  samples: Float32Array,
  from: number,
  to: number,
) => Float32Array
/**
 * WAV goes through `decodeWav` + `resample`. Other formats use
 * `AudioContext({ sampleRate })` + `decodeAudioData` when `AudioContext` exists
 * (stereo is downmixed like Transformers.js `load_audio`: `sqrt(2) * (l + r) / 2`),
 * and fail with `UnsupportedInput` when it does not (workers).
 */
export const decode: (
  bytes: Uint8Array,
  mediaType: string,
  sampleRate: number,
) => Effect.Effect<Float32Array, TransformersError>
```

### `ToolCalls`

```ts
export interface ParsedToolCall {
  readonly name: string
  /** Decoded arguments object; `{}` when the model gave none. */
  readonly arguments: unknown
  /** The exact text that produced this call, so it can be removed from the output. */
  readonly raw: string
}

export interface Parsed {
  /** The output with every parsed call removed and surrounding blank lines collapsed. */
  readonly text: string
  readonly toolCalls: ReadonlyArray<ParsedToolCall>
}

/** Converts `effect/ai` tools with `Tool.getJsonSchema` and `Tool.getDescription`. Provider-defined tools are rejected (none exist here) with `UnsupportedInput`. */
export const toDefinitions: (tools: ReadonlyArray<Tool.Any>) => Effect.Effect<ReadonlyArray<ToolDefinition>, TransformersError>

/** Parses a finished response. */
export const parse: (text: string) => Parsed

/** Streaming parser. `push` returns text that is safe to emit now and calls completed by this chunk; `flush` returns what is left. */
export interface DetectorState { … }
export const emptyState: DetectorState
export const push: (state: DetectorState, chunk: string) => readonly [DetectorState, Parsed]
export const flush: (state: DetectorState) => Parsed

/**
 * System-prompt text that teaches a model without template support how to
 * call tools (JSON `{ "name", "arguments" }` inside `<tool_call>` tags), and
 * that states the tool choice (`required`: must call one; `{ tool }`: must
 * call that one; `{ oneOf }`: only those). Returns `undefined` when nothing
 * needs saying (template support and `auto`).
 */
export const instructions: (options: {
  readonly tools: ReadonlyArray<ToolDefinition>
  readonly toolChoice: LanguageModel.ToolChoice<string>
  readonly nativeTools: boolean
}) => string | undefined
```

Recognised call syntaxes, each yielding one or more calls:

| Syntax                                                                            | Models                       |
| --------------------------------------------------------------------------------- | ---------------------------- |
| `<tool_call>{…}</tool_call>` with an object or an array of objects                | Qwen, SmolLM2, Hermes, Gemma |
| `<\|tool_call_start\|>…<\|tool_call_end\|>` with JSON or `[fn(a=1, b="x")]`       | LFM2 / LFM2.5                |
| ` ```tool_call ` / ` ```json ` fences holding call objects                        | prompted fallback, Gemma     |
| `[TOOL_CALLS][…]`                                                                 | Mistral                      |
| `<\|tool_call>call:name{key:value,…}<tool_call\|>` with `<\|\"\|>`-quoted strings | Gemma 4                      |
| A whole response that is one JSON object or array of call objects                 | Llama 3.x                    |

A call object has `name` and `arguments` or `parameters` (string arguments
are `JSON.parse`d when possible). Python-style calls accept quoted strings,
numbers, `True`/`False`/`None`, lists and dicts. The detector holds back text
that could be the start of a marker (longest-prefix overlap) and emits the
rest; it buffers from a marker until its end marker and then parses the
block, emitting the block verbatim as text when it does not parse.

### `Reasoning`

```ts
export interface Delimiters { readonly open: string; readonly close: string }
/** `<think>…</think>` and `<|channel>…<channel|>`. */
export const defaultDelimiters: ReadonlyArray<Delimiters>
export interface Segment { readonly _tag: 'Text' | 'Reasoning'; readonly text: string }
export const split: (text: string, delimiters?: ReadonlyArray<Delimiters>) => ReadonlyArray<Segment>
export interface State { … }
export const emptyState: (delimiters?: ReadonlyArray<Delimiters>) => State
export const push: (state: State, chunk: string) => readonly [State, ReadonlyArray<Segment>]
export const flush: (state: State) => ReadonlyArray<Segment>
```

An unclosed open delimiter at the end of the output makes everything after it
reasoning. Consecutive segments of one kind may be merged. Leading newlines
after a close delimiter are trimmed from the following text.

### `DecisionQuestions`

```ts
/** JSON as kev renders TypeSafe states: `key: value` and `- item` lines, nesting indented two spaces. */
export const render: (value: Schema.Json, indent?: number) => string
/** Every decision kind but `Locate`, which the provider does not opt in to. */
export type ScoredDecision = Exclude<Decision.Any, Decision.Locate>
export const toQuestion: (decision: ScoredDecision) => DecisionQuestion
export const toQuestions: (
  decisions: Record<string, ScoredDecision>,
) => Array<DecisionQuestion>
export const toAnswer: (
  decision: ScoredDecision,
  probabilities: ReadonlyArray<number>,
) => DecisionModel.ProviderAnswer
export const toAnswers: (
  decisions: Record<string, ScoredDecision>,
  probabilities: ReadonlyArray<ReadonlyArray<number>>,
) => Record<string, DecisionModel.ProviderAnswer>
export const choiceConfidence, scoreConfidence, expectedLevel, optionText
```

The conventions are those of kev's TypeSafe-compatible server
(`kev/api.py` in `github.com/jaredpalmer/kev`), the closest thing to a
reference for running `DecisionModel` requests on these models:

- State: `null` is empty, scalars are written as they are (booleans as
  Python prints them, `True`/`False`), arrays become `- item` lines, objects
  `key: value` lines with nested containers on the following lines.
  Instructions and descriptions, which may be structured JSON, render the
  same way.
- `Classify`: one option per criterion, `label` or `label: description`.
  `Rate`: each level's description, lowest first. `Probability`: `no` and
  `yes` (the options both families were trained with), each followed by
  `: description` when the decision has `criteria`.
- `Locate` is not supported: the provider does not set `supportsLocate`, so
  `DecisionModel` rejects locate decisions before they reach it.
- Answers: `Classify` takes the most likely label (the first on ties);
  `Rate` reports the expected level `Σ i·p(i)`, clamped to the scale against
  rounding; `Probability` is `p(yes)`. Confidences follow TypeSafe's reference
  adapter: `(p_max - 1/K) / (1 - 1/K)` for choices and
  `max(0, 1 - E|level - mode| / D)` for scores, `D` being the mean distance of
  a uniform distribution's levels from the middle.
- A distribution of the wrong length yields `NaN` probabilities, so
  `DecisionModel`'s validation reports the engine's mistake as
  `InvalidOutputError` rather than this module throwing.

### `internal/specialTokens`

```ts
/** `undefined` when the whole delta is a special token that must not reach the output. */
export const filterDelta: (delta: string) => string | undefined
```

Drops `<|…|>` tokens (`<|im_end|>`, `<|eot_id|>`, `<end_of_turn>`, `<eos>`,
`</s>`) and keeps `<think>`, `</think>`, `<tool_call>`, `</tool_call>`,
`<|tool_call_start|>`, `<|tool_call_end|>`, `<|tool_call>`, `<tool_call|>`,
`<|channel>`, `<channel|>`.

## Engine (B)

`TransformersEngine.layer: Layer.Layer<TransformersClient>` is, with its
`internal/engine` helpers, the only module that imports
`@huggingface/transformers` and `@huggingface/transformers-structured-output`.
Building the layer applies `TransformersConfig` to `env`, creates the progress
`PubSub` and the `RcMap` of resident models, and never fails: every failure is
a `TransformersError` on the operation that caused it.

### Loading

`RcMap.make({ lookup: load, idleTimeToLive })` keyed by `modelKey(spec)`. The
lookup, for `task: 'text-generation'`:

1. `AutoConfig.from_pretrained(modelId, { revision })` → resolve the
   architecture: `vision_config` present → `image-text-to-text`;
   `audio_config` present without vision → `audio-text-to-text`; otherwise
   `causal-lm`. `spec.architecture` overrides.
2. `causal-lm`: `AutoTokenizer.from_pretrained` and
   `AutoModelForCausalLM.from_pretrained`. The others: `AutoProcessor` and
   `AutoModelForImageTextToText` / `AutoModelForAudioTextToText`. All loads
   share one `progress_callback` that maps events to `ProgressEvent`s and
   publishes them.
3. Resolve `device` and `dtype` from the spec, then the config; `auto`
   device means `webgpu` when `navigator.gpu.requestAdapter()` returns an
   adapter and `wasm` otherwise (the adapter check happens once per layer
   and is what `info.webgpu` reports).
4. Build `ModelInfo`: `modelType` from the config, `chatTemplate` from
   `tokenizer.chat_template`, `toolsInChatTemplate` when the template source
   mentions `tools`, `modalities` from the processor components
   (`image_processor`, `feature_extractor`), `hiddenSize` and
   `contextLength` from the usual config keys when present.
5. Publish `ModelReady`. On any failure publish `ModelFailed` and fail with
   `fromUnknown(cause, { modelId, stage: 'load' })`.

For `task: 'feature-extraction'`: `pipeline('feature-extraction', modelId, {
device, dtype, progress_callback })`; `hiddenSize` from the model config.

Disposal (RcMap release): `model.dispose()` / `pipeline.dispose()`.

### Generation

`generate(request)` is `Stream.callback` over the loaded handle, holding the
model's `Semaphore(1)` permit for the whole stream:

1. Messages → template messages (renames above; media placeholders). When a
   `causal-lm` receives media, fail with `UnsupportedInput`.
2. Tokenise: text models call
   `tokenizer.apply_chat_template(messages, { add_generation_prompt: true, tokenize: true, return_dict: true, tools, enable_thinking, ...kwargs })`;
   multimodal models render with `processor.apply_chat_template(messages, { add_generation_prompt: true, tokenize: false, tools, … })`
   and then call the processor with the text and the decoded media
   (`RawImage.fromBlob(new Blob([bytes], { type }))` or `RawImage.fromURL`;
   audio as `Float32Array`, resampled when the feature extractor's
   `sampling_rate` differs). Processor call shapes differ per family; use a
   table keyed on the processor class name (`(text, images, audio)` for Gemma
   3n/4 and EmbeddingGemma; `(text, audio)` for Voxtral, Ultravox, Granite
   Speech; `(images, text)` for LLaVA, PaliGemma, Pixtral, LFM2-VL,
   Florence-2; `(text, images)` otherwise). Fail `UnsupportedInput` when the
   template has no `chat_template`.
3. Emit `Start` with `input_ids.dims.at(-1)`.
4. `model.generate({ ...inputs, max_new_tokens, do_sample, temperature, top_p, top_k, repetition_penalty, streamer, stopping_criteria, logits_processor })`
   with a `TextStreamer(tokenizer, { skip_prompt: true, skip_special_tokens: false, callback_function, token_callback_function })`.
   Each streamed string goes through `specialTokens.filterDelta`; survivors
   are offered to the queue as `TextDelta` and appended to the output.
   `token_callback_function` counts output tokens. A `StoppingCriteriaList`
   holds an `InterruptableStoppingCriteria` (interrupted by the stream's
   finaliser so consumer interruption stops the model) and, when
   `stopSequences` is non-empty, a criteria that decodes the tail and stops
   when the output ends with a stop sequence (the sequence is cut from
   `Finish.text` and never emitted as a delta: hold back as many trailing
   characters as the longest stop sequence until the end).
5. `responseFormat` builds a `StructuredOutputProcessor(tokenizer, { type: 'json_schema', json_schema })`
   (or `regex`) as `logits_processor`. A constructor failure (unsupported
   schema feature) fails the request with `UnsupportedInput` so the provider
   can fall back to prompting.
6. `Finish`: reason `length` when `outputTokens >= maxNewTokens`,
   `stop-sequence` when a stop sequence hit, else `stop`. Then
   `Queue.end`. Exceptions become `fromUnknown(cause, { modelId, stage: 'generate' })`.

Image decoding needs `createImageBitmap` and `OffscreenCanvas` (present in
windows, dedicated workers and service workers in Chromium). Audio arrives
already decoded.

### Embeddings and tokenization

`embed`: `pipeline(inputs, { pooling, normalize })` → `tolist()`;
`inputTokens` is the sum of the attention mask of `tokenizer(inputs, {
padding: true, truncation: true })`. Inputs longer than the model's maximum
are truncated by the tokenizer (that is what the pipeline does).

`tokenize`: `Text` → `tokenizer.encode(text)`; `Messages` →
`apply_chat_template(messages, { tokenize: true, return_tensor: false, add_generation_prompt: true, tools })`
flattened to `number[]`. A `feature-extraction` model tokenises with the
pipeline's tokenizer.

### Decisions

`decide(request)` acquires a handle and holds the model's `Semaphore(1)`
permit for the request. Loading (`task: 'decision'`):

1. `AutoConfig.from_pretrained`; a `kev` section selects kev, an `open_jev`
   section open-jev, neither fails with `UnsupportedModel` before any weights
   download (`internal/engine/decisionFamily.ts`).
2. `AutoTokenizer` and the graph: `AutoModel` for open-jev (DeBERTa);
   `PreTrainedModel` for kev, because Transformers.js maps `qwen3` to a
   text-generation class that expects a KV-cache graph, while the base class
   feeds every graph input by name (it logs "assuming encoder-only
   architecture", which is expected).
3. dtype: an `auto` dtype stays `auto` (the configuration's `q4f16` for kev,
   `fp16` for open-jev) only on a WebGPU adapter with `shader-f16`, and
   becomes `q4` elsewhere: kev ships only `q4` and `q4f16`, and Transformers.js
   would pick the fp16 variant even where fp16 cannot run.
4. Marker ids: kev's from `delimiter_ids` (else the `delimiters` names through
   the tokenizer); open-jev's `[CLS] [SEP] [STATE] [Q] [OPT]` through the
   tokenizer, each required to be one token. Defaults come from the section:
   open-jev temperature 1.05, 256 state tokens, 512 in all; kev temperature 1,
   8192 state tokens, 8192 per question branch, 255 options.
5. `ModelInfo.architecture` is the family.

A request (`internal/engine/decide.ts`, layouts in `decisionSequence.ts`):

1. Validate: at least one question, 1 to `maxOptions` options each, a
   positive temperature (`UnsupportedInput` otherwise).
2. Tokenise state, instructions and options with `add_special_tokens: false`;
   kev text first has `<|name|>` turned into `<¦name¦>` so it cannot forge a
   delimiter (kev's graph finds its structure by delimiter id).
3. Lay out the sequence. open-jev:
   `[CLS] [STATE] state [Q] instructions [OPT] option … [SEP]` plus `seg`,
   `pair_q`, `pair_opt`; the graph returns one logit per (question, option)
   pair and the whole sequence must fit `maxLength`. kev:
   `<state> state <q> instructions <opt> option </opt> … <decide>` per
   question; the graph returns one logit per token, read at each `</opt>`, and
   the state plus the longest branch must fit `maxLength`. Questions that do
   not fit fail with `UnsupportedInput`; the state is cut to what is left
   (and to `maxStateTokens`), or fails under `truncation: 'error'`.
4. `model.forward` with int64 tensors, uninterruptible because ONNX Runtime
   cannot cancel a session run (the permit is released only once the session
   is free). Missing or non-finite option logits fail with `Generation`.
5. Softmax of `logits / temperature` within each question.

### Cache

The cache operations of the client (`internal/engine/cache.ts`, key parsing
in `internal/engine/cacheEntries.ts`):

- `isCached(spec)` delegates to
  `ModelRegistry.is_cached(modelId, { dtype, device, revision, subfolder, model_file_name })`
  with `device` and `dtype` resolved by `placement` (the spec, then the
  configuration, `auto` device by the WebGPU probe) exactly as a load resolves
  them, since they select the ONNX files.
- `cachedFiles(modelId?)` and `removeCached(modelId?)` read the Cache API
  cache named `TransformersConfig.cacheKey`: keys are
  `${remoteHost}${remotePathTemplate}${file}` with the template substituted,
  so the model id is parsed back out of each key (what `{model}` matched up
  to the literal that follows it, `/resolve/` by default), keys that do not
  match the template (the ONNX Runtime binaries) are skipped, sizes come from
  the `content-length` header of each cached response (`undefined` when it is
  missing or not a whole number), and removal deletes the selected keys.
- Missing `caches` (Node, insecure contexts) fails every operation with
  `Cache`.

### `ModelCache`

```ts
export type { CachedFile } from './Protocol'
export class ModelCache extends Context.Service<
  ModelCache,
  {
    readonly isCached: (
      spec: ModelSpec,
    ) => Effect.Effect<boolean, TransformersError>
    readonly models: Effect.Effect<ReadonlyArray<string>, TransformersError>
    readonly files: (
      modelId: string,
    ) => Effect.Effect<ReadonlyArray<CachedFile>, TransformersError>
    readonly size: (modelId: string) => Effect.Effect<number, TransformersError>
    readonly remove: (modelId: string) => Effect.Effect<void, TransformersError>
    readonly clear: Effect.Effect<void, TransformersError>
  }
>()('@robotina/ai-transformers/ModelCache') {
  static readonly layer: Layer.Layer<ModelCache, never, TransformersClient>
}
```

A page-side service over the client's cache operations, on the root entry:
`isCached` and `remove` pass through, `files(modelId)` is
`cachedFiles(modelId)`, `clear` is `removeCached()`, `models` is the sorted
set of `modelId`s in `cachedFiles()`, and `size` sums the known sizes of
`files`. Everything crosses to the engine, listing and deletion included,
although they only need the configuration and the Cache API the page has
too: one implementation beside the engine whose configuration named the
cache and wrote the files, no URL-layout knowledge on the page, and the
scripted `FakeClient` stands in for the whole service in unit tests. The
Cache API belongs to the origin, so what a worker's engine lists and deletes
is what the page would see.

## Provider modules (C)

### `TransformersLanguageModel`

```ts
export interface ConfigService {
  readonly device?: Device
  readonly dtype?: Dtype | Record<string, Dtype>
  readonly revision?: string
  readonly subfolder?: string
  readonly modelFileName?: string
  readonly useExternalDataFormat?: boolean | number
  readonly architecture?: Architecture
  readonly generation?: Partial<GenerationOptions>
  /** `enable_thinking` for the template; reasoning parts are parsed either way. */
  readonly enableThinking?: boolean
  readonly templateKwargs?: Record<string, Json>
  readonly reasoningDelimiters?: ReadonlyArray<Reasoning.Delimiters>
  /** `auto` uses the template when `ModelInfo.toolsInChatTemplate`, prompting otherwise. */
  readonly toolCalling?: 'auto' | 'native' | 'prompt'
  /** Stop generating as soon as a complete tool call is parsed. Default `false`. */
  readonly interruptAfterToolCalls?: boolean
  /** Grammar-constrain JSON output. Default `true`; falls back to prompting when the schema is unsupported. */
  readonly constrainedOutput?: boolean
}
export class Config extends Context.Service<Config, ConfigService>()('@robotina/ai-transformers/TransformersLanguageModel/Config') {}

export const make: (options: { readonly model: string; readonly config?: ConfigService }) => Effect.Effect<LanguageModel.LanguageModel, never, TransformersClient | Scope.Scope>
export const layer: (options: { readonly model: string; readonly config?: ConfigService }) => Layer.Layer<LanguageModel.LanguageModel, never, TransformersClient>
export const model: (model: string, config?: ConfigService) => Model.Model<'transformers', LanguageModel.LanguageModel, TransformersClient>
export const withConfigOverride: dual, as in `@effect/ai-openai`
/** Loads the model now, for pre-downloading with progress; the handle lives in the scope. */
export const load: (options: { readonly model: string; readonly config?: ConfigService }) => Effect.Effect<ModelInfo, TransformersError, TransformersClient | Scope.Scope>
```

`make` resolves the `ModelSpec` from `model` + config (constructor config,
then the `Config` service in context at request time, as OpenAI does), then
forks a scoped fiber that holds `client.load(spec)` open for the layer's
lifetime so the model stays resident (its failure is logged at debug level
and otherwise ignored; the request that needs the model gets the real
error). It then returns `LanguageModel.make({ generateText, streamText })`.

Per request (`ProviderOptions`):

1. `Effect.scoped`: `info = yield* client.load(spec)` (instant when
   resident) to know modalities and template support.
2. `tools`: `options.tools` → `ToolCalls.toDefinitions` unless `toolChoice`
   is `none`; `{ oneOf }` filters; `nativeTools = toolCalling === 'native' || (auto && info.toolsInChatTemplate)`.
   `ToolCalls.instructions(...)` text, when present, is appended to the first
   system message (or becomes one) **before** `ChatMessages.fromPrompt`.
3. `responseFormat.type === 'json'`: the JSON Schema for the grammar comes
   from `Tool.getJsonSchemaFromSchema(schema, { transformer: OpenAiStructuredOutput.toCodecOpenAI })`,
   the strict profile (`additionalProperties: false`, every property
   required, optional ones nullable), with the `anyOf` that Effect emits for
   numbers (number or the strings `Infinity`/`-Infinity`/`NaN`) reduced to the
   number branch; `LanguageModel.make` gets the same `codecTransformer` so
   decoding matches. A loose schema lets a grammar-constrained small model
   invent keys and write numbers as strings (verified with Qwen3). The schema
   becomes `ResponseFormat` `json_schema` when `constrainedOutput`; a system
   line also asks for a JSON object matching the schema. If the engine fails
   with `UnsupportedInput` for the schema, retry once without the constraint.
4. Messages: `ChatMessages.fromPrompt(prompt, { modalities: info.modalities, audioSampleRate: 16000 })`.
5. `client.generate({ model: spec, messages, tools: nativeTools ? tools : undefined, responseFormat, options: generation, template: { enableThinking, kwargs } })`.
6. Parts. Non-stream: collect events; `Finish.text` → `Reasoning.split` →
   `ToolCalls.parse` on the text segments → encoded parts in this order:
   `response-metadata` (`id` from `IdGenerator`, `modelId`, `timestamp` now),
   `reasoning` (one per segment, if any), `text` (when non-empty after
   removing calls), one `tool-call` per parsed call (`id` from
   `IdGenerator`, `providerExecuted: false`, `params` = arguments), `finish`
   with `reason` `tool-calls` when calls were parsed, else `length` for
   `length`, else `stop`, and `usage` `{ inputTokens: { total }, outputTokens: { total } }`.
   In JSON mode the text part is the first JSON object or array found in the
   text (fences stripped) so `LanguageModel.generateObject` can decode it.
   Stream: feed each `TextDelta` through `Reasoning.push` and then
   `ToolCalls.push`; emit `reasoning-start`/`reasoning-delta`/`reasoning-end`
   and `text-start`/`text-delta`/`text-end` as segments begin and end, and
   for each parsed call `tool-params-start`, one `tool-params-delta` with the
   JSON arguments, `tool-params-end`, `tool-call`. `interruptAfterToolCalls`
   ends the engine stream after the first call. Close with `finish`.
7. Errors: `TransformersError` → `error.toAiError('TransformersLanguageModel', method)`.

### `TransformersEmbeddingModel`

```ts
export interface ConfigService {
  readonly device?, dtype?, revision?, subfolder?, modelFileName?, useExternalDataFormat?   // as above
  readonly pooling?: Pooling      // default 'mean'
  readonly normalize?: boolean    // default true
  readonly maxBatchSize?: number  // default 32; larger `embedMany` inputs are chunked
}
export class Config …
export const make / layer / withConfigOverride
export const model: (model: string, config?: ConfigService) => Model.Model<'transformers', EmbeddingModel.EmbeddingModel, TransformersClient>
export const modelWithDimensions: (model: string, dimensions: number, config?: ConfigService) => Model.Model<'transformers', EmbeddingModel.EmbeddingModel | EmbeddingModel.Dimensions, TransformersClient>
export const load: as for language models
```

`EmbeddingModel.make({ embedMany })` with `client.embed` chunked by
`maxBatchSize`, concatenated in order; `usage.inputTokens` summed.

### `TransformersDecisionModel`

```ts
export const models: { 'kev-0.6b': …, 'kev-4b': …, 'open-jev': … }   // aliases → repositories
export interface ConfigService extends Omit<SpecConfig, 'architecture'> {
  readonly temperature?: number
  readonly maxStateTokens?: number
  readonly maxLength?: number
  readonly truncation?: 'cut' | 'error'
  /** State text for the JSON-encoded input; `DecisionQuestions.render` by default. */
  readonly renderState?: (state: Schema.Json) => string
}
export class Config …
export const make / layer / load / withConfigOverride
export const model: (model: Model | string, config?: ConfigService) => Model.Model<'transformers', DecisionModel.DecisionModel, TransformersClient>
export const resolveModel: (model: Model | string) => string
```

`DecisionModel.make({ decide })` (no `probabilityPrecision`: the engine's
softmax sums to 1 far inside the core's tolerance). Per request: merge the
`Config` service over the constructor config, `client.decide` with
`renderState(state)`, `DecisionQuestions.toQuestions(decisions)` and the
options, then `DecisionQuestions.toAnswers`; `usage` is the sequence length as
`inputTokens` and `outputTokens: 0`. The span gets
`transformers.decision.state_tokens` and `…state_truncated`, since a cut state
is otherwise silent. Residency, alias resolution and errors work as for the
other providers.

### `TransformersTokenizer`

```ts
export const make / layer: (options: { readonly model: string; readonly config?: { device?, dtype?, revision?, … } }) => Layer.Layer<Tokenizer.Tokenizer, never, TransformersClient>
```

`Tokenizer.make({ tokenize })` where `tokenize(prompt)` converts with
`ChatMessages.fromPrompt` (media not allowed: `modalities` false) and calls
`client.tokenize` with `Messages` when the model has a chat template and the
joined text otherwise.

### `ModelProgress`

```ts
export interface Snapshot {
  readonly modelId: string
  readonly status: 'loading' | 'ready' | 'failed'
  readonly files: Readonly<Record<string, FileProgress>>
  readonly loaded: number
  readonly total: number
  /** `loaded / total` in `[0, 1]`, `0` while `total` is unknown, `1` once ready. */
  readonly progress: number
  readonly info?: ModelInfo
  readonly error?: TransformersError
}
export const reduce: (
  snapshot: Snapshot | undefined,
  event: ProgressEvent,
) => Snapshot
/** Folds a progress stream into a map of snapshots; the fold runs in the scope. */
export const snapshots: (
  progress: Stream.Stream<ProgressEvent>,
) => Effect.Effect<
  SubscriptionRef.SubscriptionRef<ReadonlyMap<string, Snapshot>>,
  never,
  Scope.Scope
>
export const forModel: (
  progress: Stream.Stream<ProgressEvent>,
  modelId: string,
) => Stream.Stream<Snapshot>
```

### `testing/FakeClient`

A `TransformersClient` layer built from a script, for unit tests of the
provider modules and the transports:

```ts
export interface Script {
  readonly info?: ModelInfo | ((spec: ModelSpec) => ModelInfo)
  /** Progress events emitted by `load`, before `ModelReady`. */
  readonly progress?: ReadonlyArray<ProgressEvent>
  /** Called per `generate`; returns the deltas to emit, or a `TransformersError` to fail with. */
  readonly generate: (
    request: GenerateRequest,
  ) => ReadonlyArray<string> | TransformersError
  readonly embed?: (request: EmbedRequest) => EmbedResponse | TransformersError
  readonly tokenize?: (
    request: TokenizeRequest,
  ) => TokenizeResponse | TransformersError
  readonly decide?: (
    request: DecideRequest,
  ) => DecideResponse | TransformersError
  /** The cached files at first; `isCached` is true for a model with a file in the list. */
  readonly cached?: ReadonlyArray<CachedFile>
}
export const layer: (script: Script) => Layer.Layer<TransformersClient>
/** Also records every request so tests can assert on what the provider sent. */
export const make: (script: Script) => Effect.Effect<{
  readonly client: TransformersClientService
  readonly requests: Ref.Ref<
    ReadonlyArray<
      GenerateRequest | EmbedRequest | TokenizeRequest | DecideRequest
    >
  >
  /** What `removeCached` has left of `cached`. */
  readonly cached: Ref.Ref<ReadonlyArray<CachedFile>>
}>
```

`generate` emits `Start`, the deltas, and a `Finish` with `stop`, token counts
equal to message and delta counts, and `text` the joined deltas. `cachedFiles`
and `removeCached` filter and shrink the `cached` list by model id.

## Transports (D)

### Page side: `TransformersWorker`

```ts
/** A `TransformersClient` served by the worker `spawn` returns. The current `TransformersConfig` is sent to the worker when it spawns. Setup failures are `Transport` errors. */
export const layer: (
  spawn: () => Worker | SharedWorker | MessagePort,
) => Layer.Layer<TransformersClient, TransformersError>

export interface ServiceWorkerOptions {
  /** Obtains the registration, e.g. `navigator.serviceWorker.register(new URL('./sw.ts', import.meta.url), { type: 'module' })`. */
  readonly register: () => Promise<ServiceWorkerRegistration>
  /** How often the page pings the worker so Chromium does not stop it while work is in flight. Default 20 seconds. */
  readonly keepAliveInterval?: Duration.Input
}
export const layerServiceWorker: (
  options: ServiceWorkerOptions,
) => Layer.Layer<TransformersClient, TransformersError>
```

`layer` composes `RpcClient.make(TransformersRpcs)` over the worker protocol
(`RpcClient.makeProtocolWorker({ size: 1, concurrency: MAX_SAFE_INTEGER })`:
the pool otherwise serves one request per worker at a time, and `Progress`
and `Load` never end), `BrowserWorker.layer(spawn)` and
`RpcWorker.layerInitialMessage(Rpc.InitialMessage, …config)`, then adapts the
RPC client to `TransformersClientService`:

- `info` → `Info()`.
- `progress`: on layer build, fork `Progress()` into a local `PubSub` (the
  stream is re-run after a pause when it ends); `progress` is
  `PubSub.subscribe(local).pipe(Effect.map(Stream.fromSubscription))`.
- `load(spec)`: fork `Load({ spec })` in the caller's scope; the effect
  completes with the `ModelReady` info (or the stream's failure) and the fiber
  keeps the stream, hence the handle, open until the scope closes.
- `generate`, `embed`, `tokenize`, `decide`, `isCached`, `cachedFiles`,
  `removeCached`: pass through.
- `RpcClientError`s become `TransformersError` with reason `Transport`;
  `TransformersError`s from the engine travel through the RPC error schema
  unchanged.

`layerServiceWorker` obtains the registration with `register()`, waits for
the worker (`active ?? installing ?? waiting`) to reach `activated`, creates a
`MessageChannel`, posts `{ type: '@robotina/ai-transformers/connect' }` with
`port2` to the worker, and uses `port1` with `layer`. While the layer lives it
posts `{ type: '@robotina/ai-transformers/ping' }` every `keepAliveInterval`.
Registration and activation failures are `Transport` errors. A worker the
browser terminates loses its models and the channel; the page rebuilds the
layer to reconnect.

### Worker side: `TransformersWorkerRunner`

```ts
/** Serves `TransformersRpcs` on the worker global, delegating to the `TransformersClient` it is built with. */
export const layer: Layer.Layer<never, WorkerError, TransformersClient>
export const layerServiceWorker: Layer.Layer<
  never,
  WorkerError,
  TransformersClient
>
/** Provides `TransformersConfig` from the page's initial message; build the engine on top of it. */
export const layerConfig: Layer.Layer<never, WorkerError>
export const layerServiceWorkerConfig: Layer.Layer<never, WorkerError>
/** The body of a worker entry file: `TransformersWorkerRunner.run(TransformersEngine.layer)`. */
export const run: (engine: Layer.Layer<TransformersClient>) => void
export const runServiceWorker: (
  engine: Layer.Layer<TransformersClient>,
  options?: { readonly skipWaiting?: boolean; readonly claimClients?: boolean },
) => void
```

`layer` = `RpcServer.layer(TransformersRpcs, { disableFatalDefects: true })`
(a handler defect fails its request, not every in-flight call) + the
handlers from `TransformersRpcs.toLayer` (each delegates to
`TransformersClient`) + `RpcServer.layerProtocolWorkerRunner` +
`BrowserWorkerRunner.layer`. `run` provides the engine, itself provided with
`layerConfig`, and launches with `BrowserRuntime.runMain`.

The `Load` handler is a `Stream.callback`: it subscribes with
`yield* client.progress` before calling `client.load`, forwards the model's
events into the stream, and completes the ready phase when the engine's own
`ModelReady` for that load has been forwarded. This is why the engine
publishes `ModelReady` on every successful `load`, cache hits included: the
order of `ModelReady` after the last progress event then follows from the
subscription's FIFO order and not from timing. The load handle lives in the
stream's scope, so a client interrupt releases it.

`internal/serviceWorkerRunner.ts` provides `WorkerRunnerPlatform` for a
`ServiceWorkerGlobalScope`, modelled on `BrowserWorkerRunner.make`: a
module-level `message` listener (service workers only honour listeners
registered during the first script evaluation) parks connect ports until the
runner starts, each port speaks the wire protocol (`[0]` ready, `[0, message]`
request, `[1, message]` reply, `[1]` close), pings are ignored, and the
connect event is held with `waitUntil` for at most four minutes (Chromium
stops a worker whose single event runs for five). A service worker serves
several pages: the configuration of the first page that connects wins.
Transformers.js skips its CDN default for WASM paths inside a service worker,
so `TransformersConfig.wasmPaths` must be set by the page.

## Testing

Two vitest configurations:

- `bun run test` (`vitest.config.ts`, Node): `src/**/*.test.ts`. Pure modules
  and the provider modules against `testing/FakeClient`, plus
  `src/index.test.ts`, which walks the root entry's imports and fails if they
  reach the runtime. Fast, runs in CI.
- `bun run test:browser` (`vitest.browser.config.ts`): `test/browser/**/*.test.ts`
  in the system Chrome through Playwright, headless, WebGPU on. A persistent
  profile under `node_modules/.cache/vitest-chrome` keeps downloaded models
  across runs. Not run in CI (needs Chrome and the model downloads).

Models used by browser tests (`src/testing/models.ts` exports the ids):

| Purpose                                                                 | Model                                                                                                              | Size    |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------- |
| Plumbing: load, stream, cache, worker                                   | `hf-internal-testing/tiny-random-LlamaForCausalLM` (fp32)                                                          | 15 MB   |
| Image and audio plumbing                                                | `onnx-internal-testing/tiny-random-Gemma3nForConditionalGeneration` (fp32; its fp16 files cannot create a session) | 90 MB   |
| Real text, tools, thinking, JSON                                        | `onnx-community/Qwen3-0.6B-ONNX` (q4f16)                                                                           | 570 MB  |
| Real text and tools, small                                              | `HuggingFaceTB/SmolLM2-360M-Instruct` (q4f16)                                                                      | 273 MB  |
| Real vision                                                             | `HuggingFaceTB/SmolVLM-256M-Instruct` (q4f16)                                                                      | ~160 MB |
| Embeddings                                                              | `Xenova/all-MiniLM-L6-v2` (q8)                                                                                     | 23 MB   |
| Decisions, kev family                                                   | `onnx-community/kev-0.6b-ONNX` (q4f16)                                                                             | 335 MB  |
| Decisions, open-jev family                                              | `onnx-community/open-jev-deberta-v3-large-ONNX` (q4f16)                                                            | 348 MB  |
| Current multimodal model: text, tools, thinking, image and audio in one | `onnx-community/gemma-4-E2B-it-ONNX` (q4f16)                                                                       | 3.4 GB  |

Tiny random models produce nonsense text but exercise every code path
(tokenisation, media, streaming, caching, progress) in seconds; assertions on
them check structure, counts and events, never content. Tests on real models
assert loosely (contains a word, valid JSON, a tool was called with the
expected name) and are grouped so they can be skipped with
`AI_TRANSFORMERS_TESTS=smoke`.

Browser test files and what each proves:

| File                                      | Proves                                                                                                                                                                                                                              |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoke.test.ts`                           | WebGPU is on and Transformers.js itself runs and caches in the test browser.                                                                                                                                                        |
| `engine.test.ts`                          | Loading, progress, generation, interruption, stop sequences, grammar, tokenize, embed.                                                                                                                                              |
| `engine.multimodal.test.ts`               | Image and audio inputs through the processor; media rejected on text models.                                                                                                                                                        |
| `modelCache.test.ts`                      | Cache listing, sizes, removal, over the in-process engine and over a dedicated worker running it (`fixtures/worker-engine.ts`).                                                                                                     |
| `worker.test.ts`, `serviceWorker.test.ts` | The RPC transports against a scripted client, including interruption and pings.                                                                                                                                                     |
| `serviceWorkerEngine.test.ts`             | The real engine inside a service worker with locally served ONNX Runtime files.                                                                                                                                                     |
| `wasmPaths.test.ts`                       | The engine with `wasmPaths` pointing at this origin.                                                                                                                                                                                |
| `embeddingProvider.test.ts`               | `EmbeddingModel` end to end on MiniLM: dimensions, similarity, request batching.                                                                                                                                                    |
| `decisionModel.test.ts`                   | `decide` on kev: well-formed distributions, packed questions equal lone ones, truncation; `DecisionModel` end to end on kev and open-jev; a non-decision repository is rejected before its weights download.                        |
| `languageModel.test.ts`                   | `LanguageModel` end to end on Qwen3: text, streaming, thinking, native and prompted tools, constrained JSON.                                                                                                                        |
| `vision.test.ts`                          | SmolVLM describes an image; the tiny multimodal model takes image and audio.                                                                                                                                                        |
| `gemma4.test.ts`                          | The README's Gemma 4 examples (`fixtures/gemma4Examples.ts`): plain text, native `<\|tool_call>` tool calling with resolution, `<\|channel>` thinking as reasoning parts, an image, audio from a URL transcribed, constrained JSON. |

## Harness

`harness/` is a Vite page (served by `bun dev` from the repository root
through `portless` at `https://ai-transformers.local`) with: a
transport switch (main thread, worker, service worker), model picker with
download progress, streaming chat with tool and thinking display, image and
audio attachments, an embeddings similarity panel, a decisions panel (one
`DecisionModel` request per click, decisions typed one per line), and a cache
manager. It is how the engine is debugged by hand and is not part of the
published API. The panels build a provider per click, so the harness sets
`modelIdleTimeToLiveMillis` (five minutes) to keep a released model resident
for the next click instead of loading it again.

`harness/ortWasm.ts` is a Vite dev-server plugin that serves the ONNX Runtime
files at `/ort/` from the copy Transformers.js imports, so the page (and the
browser tests, which use the same plugin) set `wasmPaths: '/ort/'` and never
reach the jsDelivr CDN. The harness found two things the automated tests had
not: a `wasmPaths` directory must be expanded to the asyncify file pair (the
engine does this now; handing ONNX Runtime the directory let it pick a build
that never initialised), and the cross-origin isolation headers that enable
multi-threaded WASM are not needed for WebGPU and were dropped.

## Known limitations

- Transformers.js 4.3.1 chains ONNX session creation on one promise
  (`webInitChain` in `createInferenceSession`): after a session fails to be
  created (an unsupported dtype, a corrupt file), every later session creation
  in the same JavaScript realm fails too. The engine cannot work around it;
  reload the page or worker after such a failure. A 404 on a model file does
  not reach session creation and does not trigger this.
- Repositories saved with Transformers (Python) 5 keep component configs
  inside `processor_config.json`; Transformers.js 4.3.1 cannot read that
  layout, so `internal/engine/nestedProcessor.ts` rebuilds the processor from
  the nested configs when the library fails on it.
- The structured-output engine decodes tokens one at a time, which drops the
  leading space of SentencePiece tokens; `internal/engine/constraintTokenizer.ts`
  gives it a tokenizer view that decodes after an anchor token.

- Audio in compressed formats (MP3, OGG, WebM) is decoded with `AudioContext`,
  which exists on the main thread only; WAV works everywhere. Programs that
  run entirely inside a worker must pass WAV or raw PCM.
- Service workers are stopped by the browser after 30 s without events and
  five minutes of continuous work. The keep-alive pings cover the former; a
  generation longer than five minutes in a service worker will be cut off.
- `toolChoice: 'required'` and `{ tool }` are instructions to the model, not
  guarantees; a `required` choice that produced no call ends with `stop`.
  Prompted tool calling (templates without `tools`) needs a model that follows
  instructions; SmolLM2-360M parrots the tool catalogue instead.
- Qwen3 templates think by default: leave `enableThinking` unset and a short
  `maxNewTokens` is spent on reasoning before any answer appears. Set
  `enableThinking: false` for direct answers. With thinking on, greedy
  decoding (the default `doSample: false`) tends to loop inside the reasoning
  until the token limit; Qwen's recommended sampling (`doSample: true`,
  `temperature: 0.6`, `topP: 0.95`, `topK: 20`) is what the tests use.
- Models load one at a time per key and generate one request at a time; the
  engine does not batch.
- Decision models are English only and small: kev-0.6b is about 0.80 accurate
  in its training domains and about 0.62 outside them, open-jev 0.85 and
  0.69 (their model cards). Treat probabilities as advisory out of domain.
  open-jev was trained on three domains with plain-text states and bare
  `no`/`yes` options, so JSON states and `Probability` criteria are further
  out of its distribution than they are for kev, which serves the TypeSafe
  request shape. Phrasing matters for the small kev: on the angry ticket of
  `decisionModel.test.ts` it puts "The customer praises the service." at
  p(yes) ≈ 0.5 but "Does the customer praise the service?" at 0.14 (open-jev:
  0.04 and 0.02). Prefer questions for `Probability` instructions with kev.
- A decision forward pass cannot be cancelled: interrupting `decide` waits
  for the pass to finish. A long kev-4b pass on WASM can take a while.
- Some embedded Chromium builds refuse Cache API entries of 256 MiB and more
  (the Claude desktop app's browser pane, Chrome 152: `cache.put` fails with
  "UnknownError: Unexpected internal error" from about 256 MiB, while Chrome
  itself stores 400 MiB). Transformers.js only logs a warning and goes on,
  so there any single model file above that size (kev-0.6b's 335 MB
  `model_q4f16.onnx_data`, open-jev's weights, large single-file decoders)
  is downloaded again on every load. Transformers.js reports reading a file
  back from the cache with the same `download` and `progress` events as a
  download, so the progress UI cannot tell the two apart either.
