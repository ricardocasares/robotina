# Agent Development Notes

`@robotina/benchmarks` measures language and decision models in the browser, on
WebGPU, and keeps the results. Each model is a small workspace of its own under
`benchmarks/<id>/`; this package holds what they share: the suites, the page
that measures, the command line and the report.

WebGPU only: no WASM runs, no WASM rows, no fallback. A run with no real GPU
adapter fails rather than measuring something else.

## Read the results

No GPU, no waiting; run from the repository root:

```bash
bun run bench:report
```

```bash
bun run bench:report kev-0.8b
```

```bash
bun run bench:report kev-0.8b kev-0.6b
```

```bash
bun run bench:report --json
```

The first is every model side by side, the second one model's questions, misses
and time curves, the third two models and every answer they disagree on, the
last the same scores for a program. A result is `fresh` when the current inputs
hash to what it answered, `stale` when they changed since it ran.

The raw measurements are in `benchmarks/<id>/results/result.json`, committed with
the change that produced them. Read them only for what the report does not show.

## Run

```bash
bun run bench
```

```bash
bun run bench --filter=@robotina/bench-kev-0.8b
```

```bash
bun run bench:rerun --filter=@robotina/bench-kev-0.8b
```

`bench` measures what is out of date and restores the rest from Turbo's cache, so
it is always safe to run. `bench:rerun` measures anyway; use it after a Chrome or
macOS update, which Turbo cannot see. Runs are never part of CI: they need this
machine's GPU and the models' downloads.

A run fails rather than hangs: each phase has a time limit, a failed download is
tried twice more, and an unhandled rejection in the worker fails the phase (it is
how a failed weights download surfaces, because Transformers.js never rejects that
load). A failed run stores nothing and Turbo caches nothing, so `bench` tries it
again next time.

A run leaves the machine alone while it holds a lock (`~/.cache/robotina-benchmarks`,
or `ROBOTINA_BENCH_CACHE`), so two runs from different worktrees take turns. **Do
not build or test while one runs: everything on the machine ends up in its
timings.** The same directory holds the Chrome profile whose Cache API keeps the
models, shared by every worktree.

## Add a model

```bash
bun run bench:add kev-4b --kind decision --repo onnx-community/kev-4b-ONNX
```

```bash
bun run bench:add qwen3-0.6b --kind language --repo onnx-community/Qwen3-0.6B-ONNX --dtype q4f16 --no-thinking
```

That creates `benchmarks/<id>/` with a `package.json` and a `model.json` pinned to
the repository's current commit, and installs it. Then `bun run bench
--filter=@robotina/bench-<id>`. Nothing else changes: no other model's result is
invalidated (see below).

`runtime` in `model.json` says what runs it. `engine` is the app's own
`TransformersClient`, so the model goes through the code that would serve it:
prefer it. `kev-rows` is `src/measure/KevRowsRuntime.ts`, for kev's `kev-onnx/1`
exports, which the engine cannot load yet. A model neither can run gets a new
runtime in `src/measure` behind `DecisionRuntime` or `LanguageRuntime`, which
re-measures every model because it changes the page; that is the one exception.

An optional `reference.json` beside `model.json` holds probabilities from the
model's original checkpoint: the report says how far the browser export lands
from them, which tells an export problem from a weak model.

## What invalidates what

Turbo hashes a task per workspace, so a model's result is reused until something
it depends on changes. The chain, from `turbo.json` and `packages/benchmarks/turbo.json`:

| Change                                                                                               | Measures again  |
| ---------------------------------------------------------------------------------------------------- | --------------- |
| `benchmarks/<id>/` declaration: `model.json`, `reference.json`, `package.json`                       | that model      |
| `suites/decision/**`                                                                                 | decision models |
| `suites/language/**`                                                                                 | language models |
| `src/measure`, `src/browser`, `src/domain`, `src/run`, `vite.config.ts`, this `package.json`         | every model     |
| `packages/ai-transformers/src` (tests aside) and its `package.json`, a lockfile change to their deps | every model     |
| **Adding a model**, `src/report`, `src/add`, tests, docs                                             | **nothing**     |

Keep it that way: code that only reads results goes in `src/report`, which is
outside the hash, and scoring happens there, from the raw measurements. So a new
metric or a fixed formula applies to every stored result at once, with no run.

The page's `build` has `dependsOn: []` on purpose: `^build` would hash all of
`packages/ai-transformers`, its tests and docs included, and re-measure every model
over them. It lists what it reads from there in `inputs` instead.

Turbo's cache is shared by every worktree of this repository. A fresh clone has no
cache but has the committed results: a run whose stored result already answers its
task hash stops right there and Turbo caches that. To check isolation after touching
this setup, compare before and after, keeping any backup copies outside the repository
(a stray file under an input folder moves the hash too):

```bash
bunx turbo run bench:decision bench:language --dry=json
```

Every `hash` must stay put when a model is added. A task's hash includes its
dependencies' hashes, its `inputs` and its workspace's `package.json`, so never add
a model's script or its files to a workspace another model shares.

## Layout

| Path                   | What                                                                  |
| ---------------------- | --------------------------------------------------------------------- |
| `suites/<kind>/*.json` | What models are asked and what is right. Every model runs its kind's  |
| `src/domain`           | Schemas of `model.json`, the suites and `result.json`; the plan       |
| `src/browser`          | The page and the worker, built to `dist/` and served statically       |
| `src/measure`          | The phases of a run and the runtimes, inside the worker               |
| `src/run`              | The command's side of a run: lock, server, Chrome, storing the result |
| `src/report`           | Scoring and rendering; outside the hash                               |
| `src/add`              | `bench:add`; outside the hash                                         |

How a run goes: `prepare` downloads the files and reports the adapter, three `cold`
phases each load the model in a fresh worker and ask once, and `measure` warms up
in one more fresh worker and then does the rest. A download never counts as a
load that way. Decision models answer each suite twice, then get timed against
state length and question count; the two rounds are what `Drift` compares, and
the reason the sweeps exist is that a short message does not predict a long state.
Language models get timed against prompt length, then answer the tasks greedily.

## Commands

From this directory, or scoped from the root with `--filter=@robotina/benchmarks`:

- `bun run typecheck`: `tsc --noEmit`.
- `bun run test`: vitest in Node over `src/**/*.test.ts`. It also checks every
  model workspace and suite, since those carry no code of their own.
- `bun run lint`: oxlint, then the Effect type-aware rules. Warnings fail.
- `bun run build`: the page, with Vite. Turbo builds it before a run.

## Conventions

The Effect conventions of [`../ai-transformers/AGENTS.md`](../ai-transformers/AGENTS.md)
apply. `src/measure` and `src/browser` run in the browser, so no Node built-ins
there; `src/run`, `src/report` and `src/add` run on Bun. Only the page and worker
reach the runtime (`@robotina/ai-transformers/engine`, `onnxruntime-web/webgpu`).
A suite is data, not code: a new sample or question is JSON and the test above
checks it.

Commits touching this package and the model workspaces use the `benchmarks` scope
(`benchmarks: add kev 4B`), `benchmarks/<id>` when it is one model's result.
