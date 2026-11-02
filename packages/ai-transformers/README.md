# @robotina/ai-transformers

An [Effect](https://effect.website) AI provider that runs language models,
embeddings, typed decisions and tokenizers **in the browser**, on WebGPU or
WASM, through [Transformers.js](https://github.com/huggingface/transformers.js).
Programs use the provider-neutral `effect/ai` services (`LanguageModel`,
`EmbeddingModel`, `DecisionModel`, `Tokenizer`) exactly as they would with
`@effect/ai-openai`; only the layers differ. No server is involved beyond
downloading the model files, which the browser's Cache API keeps for later
visits.

## Quick start

```ts
import { Console, Effect, Stream } from 'effect'
import { LanguageModel } from 'effect/ai'
import {
  TransformersConfig,
  TransformersLanguageModel,
} from '@robotina/ai-transformers'
import { TransformersEngine } from '@robotina/ai-transformers/engine'

const Qwen = TransformersLanguageModel.model('onnx-community/Qwen3-0.6B-ONNX', {
  dtype: 'q4f16',
  // Qwen3 thinks by default; `false` answers directly, `true` yields
  // `reasoning` parts before the text.
  enableThinking: false,
})

const program = LanguageModel.streamText({
  prompt: 'Explain WebGPU in one sentence.',
}).pipe(
  Stream.filter(part => part.type === 'text-delta'),
  Stream.runForEach(part => Console.log(part.delta)),
)

program.pipe(
  Effect.provide(Qwen),
  Effect.provide(TransformersEngine.layer),
  Effect.provide(TransformersConfig.layer({ wasmPaths: '/ort/' })),
  Effect.runPromise,
)
```

`TransformersEngine.layer` runs the model in the current thread, which keeps
the setup to one file but blocks the page during tokenisation and prefill.
The sections below set up the worker engines, which is what an app wants.

## Setup

### 1. Dependencies and bundler

Add `"@robotina/ai-transformers": "workspace:*"` and `"effect": "4.1.0"` to the
app's `package.json` dependencies and run `bun install` from the repository
root. The package ships TypeScript sources, so the app needs a bundler that
compiles them; Vite does. In `vite.config.ts` keep Transformers.js and ONNX Runtime out of
dependency pre-bundling:

```ts
export default defineConfig({
  optimizeDeps: {
    exclude: ['@huggingface/transformers', 'onnxruntime-web'],
  },
})
```

The package has two entry points. `@robotina/ai-transformers` is what a page
imports: the providers, the worker transports, progress, the model cache and
the text conventions, none of which load Transformers.js.
`@robotina/ai-transformers/engine` exports `TransformersEngine`, the module
that does, and belongs in the worker entry file. Transformers.js and ONNX
Runtime have top-level side effects a bundler cannot drop, so a page that
imports the engine entry bundles them (tens of megabytes) even when the model
runs in a worker.

### 2. The ONNX Runtime files

Transformers.js loads the ONNX Runtime WASM build from the jsDelivr CDN unless
told otherwise, and inside a service worker it has no default at all. To serve
the files from your origin, copy `ort-wasm-simd-threaded.asyncify.mjs` and
`ort-wasm-simd-threaded.asyncify.wasm` from `node_modules/onnxruntime-web/dist/`
into `public/ort/` (or use the dev-server plugin in
[`harness/ortWasm.ts`](./harness/ortWasm.ts), which serves them from
`node_modules`), then point the engine at that directory:

```ts
TransformersConfig.layer({ wasmPaths: '/ort/' })
```

Provide this layer below the engine layer. With a worker engine the page's
configuration is sent to the worker when it starts, so it is set once, on the
page.

### 3. A dedicated worker

Create the worker entry file. It is complete as shown: `run` builds the engine
with the configuration the page sends and serves it over RPC until the worker
is terminated.

```ts
// src/ai/worker.ts
import { TransformersWorkerRunner } from '@robotina/ai-transformers'
import { TransformersEngine } from '@robotina/ai-transformers/engine'

TransformersWorkerRunner.run(TransformersEngine.layer)
```

On the page, spawn it with the `new URL(…, import.meta.url)` form so the
bundler emits a worker chunk, and provide `TransformersWorker.layer` where
the quick start had `TransformersEngine.layer`:

```ts
// src/ai/engine.ts
import { Layer } from 'effect'
import {
  TransformersConfig,
  TransformersWorker,
} from '@robotina/ai-transformers'

export const Engine = TransformersWorker.layer(
  () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
).pipe(Layer.provide(TransformersConfig.layer({ wasmPaths: '/ort/' })))
```

```ts
// src/ai/main.ts
import { Effect } from 'effect'
import { LanguageModel } from 'effect/ai'
import {
  ModelProgress,
  TransformersClient,
  TransformersLanguageModel,
} from '@robotina/ai-transformers'
import { Engine } from './engine'

const Qwen = TransformersLanguageModel.model('onnx-community/Qwen3-0.6B-ONNX', {
  dtype: 'q4f16',
  enableThinking: false,
})

const program = Effect.gen(function* () {
  // Watch the download: a map of model id → { status, loaded, total, progress }.
  const client = yield* TransformersClient
  const snapshots = yield* ModelProgress.snapshots(client.progress)

  const response = yield* LanguageModel.generateText({
    prompt: 'Say hello.',
  }).pipe(Effect.provide(Qwen))
  return response.text
})

program.pipe(Effect.provide(Engine), Effect.scoped, Effect.runPromise)
```

The model downloads when `Qwen` is built (the layer holds it resident while
the program runs) and the Cache API keeps the files for the next visit. Any
number of models and the `TransformersEmbeddingModel` / `TransformersTokenizer`
layers share the one worker.

### 4. A service worker (optional)

A service worker keeps one engine for every page of the origin: the model
stays loaded across reloads and tabs and is held in GPU memory once. The
entry file registers the lifecycle listeners and serves the engine:

```ts
// src/ai/sw.ts
import { TransformersWorkerRunner } from '@robotina/ai-transformers'
import { TransformersEngine } from '@robotina/ai-transformers/engine'

TransformersWorkerRunner.runServiceWorker(TransformersEngine.layer, {
  skipWaiting: true, // an updated worker takes over without waiting for old pages
  claimClients: true, // pages that were already open are controlled too
})
```

```ts
// src/ai/engine.ts
export const Engine = TransformersWorker.layerServiceWorker({
  register: () =>
    navigator.serviceWorker.register(new URL('./sw.ts', import.meta.url), {
      type: 'module',
    }),
}).pipe(Layer.provide(TransformersConfig.layer({ wasmPaths: '/ort/' })))
```

Requirements and limits: `wasmPaths` must be set and served from your origin
(there is no CDN default in a service worker and it cannot `import()`
modules); module service workers need a Chromium-class browser; the first
page to connect fixes the engine configuration for everyone; the browser
stops a service worker after about 30 seconds without events (the page pings
it, 20 seconds by default) and after 5 minutes of continuous work, and a
stopped worker loses its models and channel, so the page rebuilds the layer
to reconnect. For a single-page assistant, prefer the dedicated worker.

### Reference

[`harness/`](./harness/) is a complete working app with all three transports:
[`main.ts`](./harness/main.ts) (page), [`worker.ts`](./harness/worker.ts),
[`sw.ts`](./harness/sw.ts) and [`vite.config.ts`](./harness/vite.config.ts).
Run it with `bun dev` from the repository root; it is served at
`https://ai-transformers.local`.

## Download progress

```ts
import { ModelProgress, TransformersClient } from '@robotina/ai-transformers'

const client = yield * TransformersClient
const snapshots = yield * ModelProgress.snapshots(client.progress)
// snapshots: SubscriptionRef<ReadonlyMap<modelId, { status, loaded, total, progress, … }>>
yield *
  TransformersLanguageModel.load({ model: 'onnx-community/Qwen3-0.6B-ONNX' })
```

Models load when a provider layer is built and stay resident while it lives.
`ModelCache` lists, measures and deletes the files the browser holds. It works
through `TransformersClient`, so it is provided over the same engine or worker
layer as the providers, and the page never loads the runtime for it:

```ts
import { Effect, Layer } from 'effect'
import { ModelCache } from '@robotina/ai-transformers'
import { Engine } from './engine'

const storage = Effect.gen(function* () {
  const cache = yield* ModelCache
  const models = yield* cache.models // ids with at least one cached file
  const bytes = yield* cache.size('onnx-community/Qwen3-0.6B-ONNX')
  yield* cache.remove('onnx-community/Qwen3-0.6B-ONNX')
  return { models, bytes }
}).pipe(Effect.provide(ModelCache.layer.pipe(Layer.provide(Engine))))
```

## Examples with Gemma 4

[Gemma 4 E2B](https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX) is a
3.4 GB (q4f16) model that takes text, images and audio, calls tools and thinks
before answering. The snippets below are the code of
`test/browser/fixtures/gemma4Examples.ts`, which `test/browser/gemma4.test.ts`
runs against the real model (about a minute once the files are cached). They
share one model layer and the engine:

```ts
import { Effect, Layer, Schema, Stream } from 'effect'
import { LanguageModel, Prompt, Tool, Toolkit } from 'effect/ai'
import { TransformersLanguageModel } from '@robotina/ai-transformers'
import { TransformersEngine } from '@robotina/ai-transformers/engine'

const Gemma = TransformersLanguageModel.model(
  'onnx-community/gemma-4-E2B-it-ONNX',
  {
    dtype: 'q4f16',
    enableThinking: false, // the chat template thinks unless told not to
    generation: { maxNewTokens: 256 },
  },
)

const withGemma = <A, E>(
  program: Effect.Effect<A, E, LanguageModel.LanguageModel>,
) =>
  program.pipe(
    Effect.provide(Layer.provide(Gemma, TransformersEngine.layer)),
    Effect.scoped,
  )
```

### Tool calling

Define tools with schemas, implement them in a layer, and pass the toolkit.
Gemma writes `<|tool_call>call:get_weather{city:…}<tool_call|>`; the provider
parses it into a `tool-call` part, the framework runs the handler and the
result comes back on the response.

```ts
const GetWeather = Tool.make('get_weather', {
  description: 'Get the current weather for a city',
  parameters: Schema.Struct({ city: Schema.String }),
  success: Schema.Struct({ city: Schema.String, temperatureC: Schema.Number }),
})
const Weather = Toolkit.make(GetWeather)
const WeatherLive = Weather.toLayer(
  Weather.of({
    get_weather: ({ city }) => Effect.succeed({ city, temperatureC: 21 }),
  }),
)

const weather = LanguageModel.generateText({
  prompt: 'What is the weather in Paris right now? Use the tool.',
  toolkit: Weather,
}).pipe(
  Effect.map(response => ({
    calls: response.toolCalls.map(call => call.params), // [{ city: 'Paris' }]
    results: response.toolResults.map(result => result.result),
    finishReason: response.finishReason, // 'tool-calls'
  })),
  Effect.provide(WeatherLive),
  withGemma,
)
```

### Thinking

With `enableThinking: true` the model reasons in a `<|channel>` block first.
The provider turns it into `reasoning` parts (`reasoning-start`,
`reasoning-delta`, `reasoning-end` when streaming) before the answer's `text`
parts, so a UI can show or hide the thoughts.

```ts
const GemmaThinking = TransformersLanguageModel.model(
  'onnx-community/gemma-4-E2B-it-ONNX',
  {
    dtype: 'q4f16',
    enableThinking: true,
    generation: { maxNewTokens: 1024 },
  },
)

const trip = LanguageModel.streamText({
  prompt:
    'A train leaves at 9:40 and arrives at 11:05. How many minutes is the trip?',
}).pipe(
  Stream.runForEach(part =>
    part.type === 'reasoning-delta'
      ? Effect.log(`thinking: ${part.delta}`)
      : part.type === 'text-delta'
        ? Effect.log(`answer: ${part.delta}`)
        : Effect.void,
  ),
  Effect.provide(Layer.provide(GemmaThinking, TransformersEngine.layer)),
  Effect.scoped,
)
```

### Images and audio

Media go in `file` parts of a user message, as bytes (`Uint8Array` or
base64) or a `URL`, before the text they refer to. Images are decoded by the
engine; audio is decoded to 16 kHz mono first (WAV anywhere, other formats
through `AudioContext` on the main thread).

```ts
const describeImage = (png: Uint8Array) =>
  LanguageModel.generateText({
    prompt: Prompt.make([
      {
        role: 'user',
        content: [
          { type: 'file', mediaType: 'image/png', data: png },
          {
            type: 'text',
            text: 'What colour is this image? Answer in one word.',
          },
        ],
      },
    ]),
  }).pipe(
    Effect.map(response => response.text),
    withGemma,
  )

const transcribe = LanguageModel.generateText({
  prompt: Prompt.make([
    {
      role: 'user',
      content: [
        {
          type: 'file',
          mediaType: 'audio/wav',
          data: new URL(
            'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav',
          ),
        },
        { type: 'text', text: 'Transcribe this audio verbatim.' },
      ],
    },
  ]),
}).pipe(
  Effect.map(response => response.text),
  withGemma,
)
```

### Structured output

`generateObject` constrains decoding to the schema (grammar-guided), so the
value always parses.

```ts
const Person = Schema.Struct({
  name: Schema.String,
  age: Schema.Number,
  city: Schema.String,
})

const person = LanguageModel.generateObject({
  prompt:
    'Extract the person: "Marie is a 34 year old engineer who lives in Lyon."',
  schema: Person,
  objectName: 'person',
}).pipe(
  Effect.map(response => response.value),
  withGemma,
)
```

## Typed decisions

`TransformersDecisionModel` provides `effect/ai`'s `DecisionModel` on
on-device decision models: kev (`kev-0.6b`, `kev-4b`) and open-jev, open
reproductions of TypeSafe's Jev. One forward pass scores every option of
every decision and nothing is generated, so answers are always among the
options. The same `Decision` definitions run against `@effect/ai-typesafe`.

```ts
import { Effect, Schema } from 'effect'
import { Decision, DecisionModel } from 'effect/ai'
import { TransformersDecisionModel } from '@robotina/ai-transformers'
import { TransformersEngine } from '@robotina/ai-transformers/engine'

const Triage = Decision.make({
  input: Schema.Struct({ subject: Schema.String, body: Schema.String }),
  decisions: {
    team: Decision.classify({
      instructions: 'Which team should handle this?',
      criteria: { billing: 'Charges and refunds', technical: 'Bugs, outages' },
    }),
    sentiment: Decision.rate({
      instructions: 'How positive is the message?',
      criteria: ['very negative', 'negative', 'neutral', 'positive'],
    }),
    refund: Decision.probability({
      instructions: 'The customer asks for a refund.',
    }),
  },
})

const program = DecisionModel.decide(Triage, {
  input: { subject: 'Double charge', body: 'I was charged twice. Refund me.' },
}).pipe(
  // answers.team.label, answers.sentiment.rating, answers.refund.probability
  Effect.map(({ answers }) => answers),
)

program.pipe(
  Effect.provide(TransformersDecisionModel.model('kev-0.6b')),
  Effect.provide(TransformersEngine.layer),
  Effect.runPromise,
)
```

The input is encoded to JSON and rendered as `key: value` text (override with
`renderState`). A state longer than the model's budget (kev 8192 tokens,
open-jev 256) is cut; set `truncation: 'error'` to fail instead.

## Features

- Streaming text, structured objects (`generateObject`, grammar-constrained
  decoding), tool calling (through the model's chat template, with a prompt
  fallback), reasoning (`<think>` blocks become `reasoning` parts), images and
  audio for multimodal models (Gemma 3n/4, SmolVLM, LFM2-VL, …).
- Embeddings with mean/CLS/last-token pooling, and a `Tokenizer` for token
  counts and prompt truncation.
- Typed decisions (`DecisionModel`: classify, rate, probability) on kev and
  open-jev, one forward pass per request.
- Main thread, dedicated worker and service worker engines behind one
  `TransformersClient` service; the config travels to the worker.

See [`DESIGN.md`](./DESIGN.md) for the architecture and
[`AGENTS.md`](./AGENTS.md) for the development workflow.

## Development

```bash
bun run typecheck      # tsc
bun run test           # unit tests (Node)
bun run test:browser   # engine, cache and transport tests in headless Chrome with WebGPU
```

The harness page is started with `bun dev` from the repository root, which
serves it through portless at `https://ai-transformers.local`.
