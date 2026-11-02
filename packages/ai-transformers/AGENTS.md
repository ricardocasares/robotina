# Agent Development Notes

`@robotina/ai-transformers` is an Effect v4 provider for `effect/ai` that runs
language, embedding and tokenizer models in the browser with Transformers.js.
Read [`DESIGN.md`](./DESIGN.md) before writing code: it holds the module map,
the contracts every module codes against and the behaviour each module must
have. Files marked "done" there are contracts: code against them, never edit
them; ask the integrator when one needs a change.

Prior art lives in `.repos/browser-ai` (the Vercel AI SDK provider for the
same library) and the library itself in `.repos/transformers.js`. Read them to
learn how Transformers.js behaves; never copy code from them and never import
from `.repos/`. The Effect provider to imitate is
`.repos/effect/packages/ai/openai/src` (`OpenAiLanguageModel.ts`,
`OpenAiEmbeddingModel.ts`); the service contracts are in
`.repos/effect/packages/effect/src/ai`.

## Commands

Run from this directory or scope from the root with
`--filter=@robotina/ai-transformers`.

- `bun run typecheck`: `tsc --noEmit` over `src`, `test` and `harness`.
- `bun run test`: vitest in Node over `src/**/*.test.ts`. One file:
  `bunx vitest run src/Foo.test.ts`.
- `bun run test:browser`: vitest in headless Chrome (WebGPU enabled) over
  `test/browser/**/*.test.ts`. One file:
  `bunx vitest run --config vitest.browser.config.ts test/browser/foo.test.ts`.
  The first run downloads models (about 1.5 GB for the real-model tests);
  later runs hit the Cache API of the persistent Chrome profile under
  `node_modules/.cache/vitest-chrome`. `AI_TRANSFORMERS_TESTS=smoke` skips the
  real-model tests; `AI_TRANSFORMERS_PROFILE=<dir>` picks another profile so two
  runs can go at once.
- `bun run lint`: oxlint, then the Effect type-aware rules. Warnings fail.
- `bun run format` (root): oxfmt. Run it before handing work over.
- `bun dev` (from the repository root, the only way to start it): the harness
  page (`harness/`) on Vite through `portless` in LAN mode, at
  `https://ai-transformers.local`. Never start `vite` or this package's `dev`
  directly. The page
  drives every transport, model loading with progress, chat with tools,
  thinking and media, embeddings and the cache; use it to see a change
  working in a real browser, not only in tests.

All of typecheck, test, test:browser (for the files you touched) and lint must
pass before a module is done.

## Runtime constraints

- Everything in `src/` runs in the browser: window, dedicated worker and
  service worker. No Node built-ins, no `process`, no `Buffer`. Use
  `Uint8Array`, `TextEncoder`/`TextDecoder`, `fetch`, `caches`.
- Only `TransformersEngine.ts` and `src/internal/engine/*` import
  `@huggingface/transformers` or `@huggingface/transformers-structured-output`.
  Every other module stays free of the runtime so a page that uses the worker
  transport does not bundle it; work that needs the runtime (the cache
  operations of `ModelCache`, say) goes through `TransformersClient` so it
  runs where the engine runs. The engine is exported from `src/engine.ts`
  (`@robotina/ai-transformers/engine`) only: `src/index.ts` must never reach
  it, directly or through another module, and `src/index.test.ts` fails when
  it does.
- Imports from `effect` (`effect`, `effect/ai`, `effect/rpc`, `effect/workers`,
  `effect/encoding`) and `@effect/platform-browser`. Nothing else at runtime.
- Worker globals (`self`, `ServiceWorkerGlobalScope`, `postMessage`) are not
  in the DOM lib. Declare the minimal interfaces you need in
  `src/internal/globals.ts` and narrow with type guards; do not add the
  `WebWorker` lib (it conflicts with `DOM`).
- Binary payloads (`ImageBytes`, `PcmSamples`) are transferred across worker
  boundaries. Copy anything that came from user data before putting it into a
  request.

## Effect conventions

Effect v4 differs a lot from v3. Look APIs up in
`.repos/effect/packages/effect/src` rather than relying on memory; `MIGRATION.md`
there lists the renames and `.repos/effect/LLMS.md` the style.

- Services: `class Foo extends Context.Service<Foo, Shape>()('@robotina/ai-transformers/Foo')`
  with `static readonly layer…` members; implementations return `Foo.of({...})`.
  Configuration with defaults: `Context.Reference`.
- Errors: `Schema.TaggedError` classes. Below the provider modules everything
  fails with `TransformersError`; the provider modules fail with `AiError`
  through `TransformersError.toAiError`. Fail with
  `return yield* new TransformersError({...})` or `Effect.fail`. Never throw
  from Effect code; wrap throwing code in `Effect.try`/`Effect.tryPromise` with
  `TransformersError.fromUnknown` as `catch`.
- Reusable effectful functions: `Effect.fn('Foo.bar')` (traced) or
  `Effect.fnUntraced` (hot paths). Don't write a function whose body is only
  `return Effect.gen(...)`.
- Prefer the pipeable form: `value.pipe(Effect.map(...), Effect.flatMap(...))`.
  Avoid deeply nested callbacks; extract a named helper instead of indenting.
  Three levels of callback nesting is the limit.
- Pure code (parsers, state machines, reducers, codecs) is plain synchronous
  TypeScript returning values, `Option` or `Result`. Wrap it in Effect only at
  the boundary where it can fail or needs a service.
- Streams: build with `Stream.callback` (offer to the queue, `Queue.end` to
  finish, `Queue.fail` for errors), `Stream.fromPubSub`, `Stream.unwrap`,
  `Stream.scoped`. Interruption must reach the underlying work (stopping
  criteria, `AbortController`) through finalisers.
- Concurrency primitives: `Deferred`, `Queue`, `PubSub`, `SubscriptionRef`,
  `Semaphore`, `RcMap`, `Fiber`. No bare Promises outside
  `Effect.promise`/`Effect.tryPromise`/`Effect.callback`; no `setTimeout`.
- No `any`. Type assertions only where a type guard is impossible (the
  Transformers.js types are loose; narrow with `instanceof` where you can and
  isolate the rest in `src/internal/engine/`), never on object literals.
  Prefer `satisfies`.
- Public functions and services carry a doc comment that says what they do
  and when to use them, written for a reader who has not seen the design.

## Files

- One module per file in `src/`, PascalCase, exporting a namespace-like set of
  functions and types. Helpers that other modules must not depend on go in
  `src/internal/`.
- Unit tests sit next to the code as `Foo.test.ts` and use `@effect/vitest`
  (`it.effect`, `layer`, `assert`). Browser tests go in `test/browser/` and
  may use plain `vitest` plus `Effect.runPromise`. Fixtures (sample model
  outputs, WAV bytes) live in `src/fixtures/*.ts` as plain strings or arrays
  with a comment saying where they came from.
- `src/testing/` is the public test support (`@robotina/ai-transformers/testing`).
- `src/index.ts` and `src/engine.ts` are assembled by the integrator; do not
  edit them from a module task. A new module is exported from `index.ts`,
  unless it loads the runtime, then from `engine.ts`.

## Review checklist

The integrator reviews every module against this list; make it pass first.

1. Behaviour matches `DESIGN.md`; deviations are documented in the handover
   with the reason.
2. `typecheck`, `lint`, `test` pass; browser tests for the touched area pass.
3. Every failure path produces a `TransformersError` (or `AiError` in
   provider modules) with the right `reason`; nothing escapes as a defect
   unless it is a bug.
4. Interruption is handled: cancelling a generation stops the model; closing
   a scope releases model handles and listeners.
5. No Node APIs, no `.repos/` imports, no copied code from the prior art.
6. Pipeable style, flat code, named helpers, no `any`, no unexplained casts.
7. Doc comments on everything exported.

## Commit scope

Commits touching this package use the `ai-transformers` scope
(`ai-transformers: add the engine layer`), narrowing to `ai-transformers/<area>` when it
fits (`ai-transformers/worker`).
