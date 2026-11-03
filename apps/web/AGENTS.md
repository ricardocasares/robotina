# Agent Development Notes

This is a Foldkit app. Read [`FOLDKIT.md`](./FOLDKIT.md) before writing any code in this project. It covers the architecture, the APIs, and the conventions the project is built on.

Foldkit owns `FOLDKIT.md` and replaces it whole on upgrade. This file is yours. Anything you want an agent to know about this project goes below, where an upgrade won't touch it.

`FOLDKIT.md` reads the line below to decide whether it has already offered to vendor the Foldkit source. Leave it in place.

subtree_prompted: true

## Project Notes

This app lives at `apps/web` in a Bun + Turborepo monorepo (see the root `AGENTS.md`). Paths in `FOLDKIT.md` (`./node_modules/...`, `src/`) are relative to this directory, except the Foldkit subtree.

The Foldkit subtree is vendored at the repo root in `.repos/foldkit`, not in `./repos/foldkit`. Wherever `FOLDKIT.md` says `repos/foldkit`, read `.repos/foldkit` at the root. The Effect v4 source is vendored next to it in `.repos/effect`. Both are read-only references that must never be imported. Read [`.repos/AGENTS.md`](../../.repos/AGENTS.md) for the rules and the re-pinning commands, which replace the `git subtree` commands in `FOLDKIT.md`.

Read [`DESIGN.md`](./DESIGN.md) before touching the app: it holds the
architecture, the module map with its owners, and the contracts between
modules (routes, the engine resource, the Models page). A contract changes
through the integrator, never from a task.

### How the code is organised

- **Around types, as in Elm.** A module declares one type and the functions
  that build, inspect and change it; the call site reads
  `DownloadState.applyProgressEvent(state, event)`. Import such a module as
  a namespace (`import * as DownloadState from '../domain/downloadState'`)
  or pick the type and its functions by name; do not scatter helpers for a
  type across files.
- **`src/domain/`** holds the domain types: pure, no Foldkit `Message`, no
  view, no I/O beyond a stream constructor. Pages import from it; it imports
  nothing from pages.
- **`src/ai/`** is the engine boundary (the worker entry, the layer, the
  Managed Resource tag). `src/ai/worker.ts` is the only file that may import
  `@robotina/ai-transformers/engine`.
- **`src/page/`** holds the pages as Submodels, one folder per route area; a
  page owns its Commands and tests (`story.test.ts`, `scene.test.ts`).
- **Components come from `@robotina/ui`** (read [its notes](../../packages/ui/AGENTS.md)
  for what each module renders). Never style with raw colours; use the
  tokens. Icons come from `Icon`; a glyph that is missing is a question for
  the integrator, not a private SVG.
- **The URL is the source of truth for navigation.** A tab or section that
  changes the content is a link; a Submodel asks its parent to navigate
  through an `OutMessage`.
- **A parent never builds a child's Message** (the `foldkit/no-child-message-construction-in-root`
  lint rule). A fact the parent learns and the child must apply (a QR code
  arrived, the route named a chat, a new connection attempt started) is a
  capability the child exports (`receiveQrCode`, `enterRoute`,
  `informConnecting`): a function from the child Model to an update record,
  which the parent folds with `Update.foldChildStep`.

### Verifying your work

```bash
cd apps/web && bunx tsc --noEmit && bunx oxlint src && bunx vitest run
```

Format only the files you touched, from the repository root:
`bunx oxfmt --disable-nested-config apps/web/src/<file>.ts`. Do not run
`bun run lint` or `bun run format` at the root while other tasks share the
checkout: the Effect lint step patches `node_modules` and the root format
touches the whole tree; the integrator runs both once at the end.

Start the dev server with `bun dev` from the repository root, which runs
Vite through portless in LAN mode and serves `https://robotina.local` (and
the design site at `https://design.local`). In a git worktree the origin is
`https://<branch>.robotina.local` instead; `portless get robotina` prints
the one for your checkout. That is the only way to run the app: never start
`vite` directly or run `dev` inside `apps/web`, and test only against that
origin (the proxy must be running: `portless proxy start --lan`). Drive a
browser with `agent-browser --session <your-task> open <origin>`, then
`snapshot`, `click`, `screenshot`, `network requests`.

WhatsApp's site sends no CORS headers, so a page cannot read the current
WhatsApp Web version from its service worker the way the CLI does.
`src/whatsapp/session.ts` provides `WebVersion.layerVersionList`, which reads
WPPConnect's version list from jsDelivr (CORS-enabled) on each connection
attempt and falls back to the library default when it cannot.

### Ownership

Touch only the files `DESIGN.md` assigns to your task. Never commit, branch,
stash or otherwise run git.
