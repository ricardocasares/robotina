# Agent Development Notes

`@robotina/whatsapp` is an Effect v4 implementation of the WhatsApp Web
multi-device client protocol. It runs unchanged in the browser, Node and Bun.
Read [`DESIGN.md`](./DESIGN.md) before writing code: it holds the module map,
the service contracts every module codes against, and the protocol facts.

Baileys (`.repos/baileys`) is research material, not a source to port. Read it
to learn the wire protocol, then write the Effect version from scratch. Never
import from `.repos/` and never copy code from `libsignal` (GPL); the Signal
protocol is specified publicly and `DESIGN.md` carries every constant needed.

## Commands

Run from this directory or scope from the root with `--filter=@robotina/whatsapp`.

- `bun run typecheck`: `tsc --noEmit`.
- `bun run test`: vitest over `src/**/*.test.ts`. Run a single file with
  `bunx vitest run src/Foo.test.ts`.
- `bun run lint`: oxlint, then the Effect type-aware rules (`effect-tsgo`).
  Warnings fail the build.
- `bun run format` (root): oxfmt. Run it before committing.

All three must pass before a module is considered done.

## Runtime constraints

- No Node built-ins (`crypto`, `zlib`, `Buffer`, `events`). Use `Uint8Array`,
  `TextEncoder`/`TextDecoder`, `DecompressionStream`, and the `@noble/*`
  packages for crypto. Randomness comes from Effect's
  `SecureRandom.SecureRandom` service (`effect/crypto`).
- Imports from the `effect` package only (`effect`, `effect/crypto`,
  `effect/socket`, `effect/sql`, `effect/encoding`, `effect/http`,
  `effect/testing`). Platform packages (`@effect/platform-*`, `@effect/sql-*`)
  are dev dependencies used in tests and by consumers, never by `src/` at
  runtime. HTTP goes through the `HttpClient.HttpClient` service of
  `effect/http`, which the consumer provides (`FetchHttpClient.layer`); tests
  use `testing/FakeMediaServer.ts`.
- `@noble/*` imports use the subpath form with the `.js` suffix the v2 exports maps require, e.g. `@noble/hashes/sha2.js`,
  `@noble/curves/ed25519`. Check the installed `.d.ts` for the exact API.

## Effect conventions

Effect v4 differs a lot from v3. Look APIs up in `.repos/effect/packages/effect/src`
rather than relying on memory. `.repos/effect/LLMS.md` and
`.repos/effect/ai-docs/src` are the canonical style guide; `MIGRATION.md`
lists the renames.

- Services: `class Foo extends Context.Service<Foo, { ... }>()('@robotina/whatsapp/Foo')`
  with `static readonly layer...` members. Service implementations return
  `Foo.of({...})`.
- Configuration with defaults: `Context.Reference`.
- Errors: `Schema.TaggedError` classes declared next to the code that raises
  them, with a `reason`/`cause` field when wrapping. Fail with
  `return yield* new FooError({...})`. Never throw from Effect code; wrap
  synchronous throwing code with `Effect.try`.
- Reusable effectful functions: `Effect.fn('Foo.bar')` (traced) or
  `Effect.fnUntraced` (hot paths, pure helpers). Don't write a function whose
  body is only `return Effect.gen(...)`.
- Prefer the pipeable form: `value.pipe(Effect.map(...), Effect.flatMap(...))`.
  Avoid deeply nested callbacks; extract a named helper instead of indenting.
- Pure protocol code (codecs, crypto primitives, key schedules) is plain
  synchronous TypeScript returning values or `Result`/`Option`. Wrap it in
  Effect only at the boundary where it can fail or needs a service.
- Domain data is modelled with `Schema`. Byte fields use `Bytes` from
  `src/Types.ts` (base64 on the encoded side) so records serialise to JSON.
- No `any`. Type assertions are allowed only when a type guard is impossible;
  never assert object literals. Prefer `satisfies`.
- Concurrency: `Deferred`, `Queue`, `PubSub`, `SubscriptionRef`, `Semaphore`
  from `effect`. No bare Promises or `setTimeout` in `src/` outside of
  `Effect.callback`/`Effect.promise` wrappers.

## Files

- One module per file in `src/`, PascalCase, exporting a namespace-like set of
  functions and types (`Jid.ts`, `BinaryCodec.ts`, `Noise.ts`). Internal
  helpers that other modules must not depend on go in `src/internal/`.
- Tests sit next to the code as `Foo.test.ts` and use `@effect/vitest`
  (`it.effect`, `layer`, `assert`). Fixtures captured from reference
  implementations live in `src/fixtures/*.ts` as plain hex strings with a
  comment saying how they were generated.
- `src/testing/` holds the simulated server and in-memory sockets that tests
  and consumers use. It is part of the public API (`@robotina/whatsapp/testing`).
- `src/index.ts` is assembled by the integrator; do not edit it from a module
  task unless told to.

## Generating fixtures

Reference encodings are produced once with a throwaway Bun script in the
scratchpad directory (never committed) that imports the vendored Baileys source
or the `libsignal`/`curve25519-js` dev dependencies, prints hex, and is then
pasted into `src/fixtures/`. Bun runs the TypeScript in
`.repos/baileys/src/WABinary` directly, so no build step is needed. Protobuf
vectors come from `protobufjs@8` loading `.repos/baileys/WAProto/WAProto.proto`;
install it in a throwaway package inside the scratchpad, not in this workspace.
Node's `crypto` and `zlib` are fine in those scripts (never in `src/`) for
media encryption and compressed history vectors.

## Commit scope

Commits touching this package use the `whatsapp` scope (`whatsapp: add noise
handshake`), narrowing to `whatsapp/<area>` when it fits (`whatsapp/signal`).
