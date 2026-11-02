# Design

`@robotina/web` is the Robotina app: a WhatsApp assistant whose models run in
the browser through [`@robotina/ai-transformers`](../../packages/ai-transformers/DESIGN.md).
This document holds the architecture the app is built on and the contracts
each module codes against. The first slice is the settings area, where a
person picks and downloads the models the assistant runs on and sees which
ones the browser already holds, so a model downloaded once never downloads
again.

## Shape

A Foldkit application (Elm architecture on Effect). One Model, one Message
union, one `update`, one `view`; pages are Submodels the root folds in. The
conventions of [`FOLDKIT.md`](./FOLDKIT.md) apply everywhere; the ones this
app adds are:

- **Code is organised around types.** A module declares a type (a Schema, a
  tagged union, a literal union) and the functions that construct, inspect
  and transform it, as Elm modules do. The type is named like the module and
  the functions read as `Module.function(value)` at the call site:
  `DownloadState.applyProgressEvent`, `ModelCatalogue.ofKind`,
  `Connectivity.isOnline`.
- **`src/domain/` holds the domain types.** Pure modules with no Foldkit
  `Message`, no view and no I/O beyond a stream constructor: the model
  catalogue, the download state of a model, connectivity, byte formatting.
  Pages import from `domain/`; `domain/` imports nothing from pages.
- **`src/ai/` holds the engine boundary**: the worker entry, the engine
  layer, the Managed Resource tag and the engine lifecycle state.
- **Pages live under `src/page/`** as Submodels (`Model`, `Message`, `init`,
  `update`, `view`, and `subscriptions` or `OutMessage` when they have them),
  one folder per route area. A page owns its Commands.
- **The URL is the source of truth for navigation.** A tab that changes the
  content is a link; selecting it asks the parent to navigate (an
  `OutMessage`), the root pushes the URL, and the route drives the view.

## Module map and ownership

| File                                        | Owner      | Role                                                                                    |
| ------------------------------------------- | ---------- | --------------------------------------------------------------------------------------- |
| `index.html`, `src/styles.css`              | integrator | Document with the theme no-flash script; the design-system stylesheet.                  |
| `vite.config.ts`                            | integrator | Tailwind, Foldkit, the module worker and the dependency pre-bundling rules.             |
| `src/route.ts`                              | integrator | `AppRoute`, the routers, `urlToAppRoute`.                                               |
| `src/ai/engine.ts`                          | integrator | `Engine` (client, cache, runtime), its layer, `acquire`, the tag, `EngineState`.        |
| `src/ai/worker.ts`                          | integrator | The dedicated worker entry.                                                             |
| `src/ai/download.ts`                        | integrator | `DownloadBus` (progress of downloads) and `download`: one model in a worker of its own. |
| `src/domain/modelCatalogue.ts`              | integrator | `ModelKind`, `ModelEntry`, `CATALOGUE`, `toSpec`.                                       |
| `src/domain/downloadState.ts`               | integrator | `DownloadState` and its reducer over `ProgressEvent`.                                   |
| `src/domain/connectivity.ts`                | integrator | `Connectivity`, read and stream.                                                        |
| `src/domain/bytes.ts`                       | integrator | `formatBytes`.                                                                          |
| `src/domain/*.test.ts`, `src/route.test.ts` | domain     | Unit tests of the modules above; fixes to them come with a note.                        |
| `src/entry.ts`, `src/main.ts`               | root       | `Runtime.makeApplication`; `Flags` and `init`.                                          |
| `src/model.ts`, `src/message.ts`            | root       | The root Model and Message union.                                                       |
| `src/update.ts`, `src/subscription.ts`      | root       | Routing, folds, the Engine Managed Resource, lifted subscriptions.                      |
| `src/view.ts`, `src/layout/**`              | root       | The document, the shell (sidebar, top bar, sheet), the logo.                            |
| `src/page/home.ts`, `src/page/notFound.ts`  | root       | The landing page and the fallback.                                                      |
| `src/page/settings/page.ts`                 | root       | The settings area: section nav and the Models page slot.                                |
| `src/scene.test.ts`, `src/story.test.ts`    | root       | Cross-page flows: routes, engine lifecycle, connectivity.                               |
| `src/page/settings/models/**`               | models     | The Models page Submodel, its Commands, row view and tests.                             |
| `public/icon.svg`                           | integrator | The favicon.                                                                            |
| `AGENTS.md`, `DESIGN.md`                    | integrator | These notes.                                                                            |

A task touches only the files its owner column names. A contract another
module depends on (an export, a type, a Message) changes through the
integrator.

## Routes

| URL                         | Route                     | Shows                                                                        |
| --------------------------- | ------------------------- | ---------------------------------------------------------------------------- |
| `/`                         | `Home`                    | A welcome card that points at the models.                                    |
| `/settings`                 | `Settings`                | The settings landing: the root replaces the URL with the default Models tab. |
| `/settings/models/language` | `SettingsModels { kind }` | The Models page, language tab.                                               |
| `/settings/models/decision` | `SettingsModels { kind }` | The Models page, decision tab.                                               |
| anything else               | `NotFound { path }`       | The fallback with a link home.                                               |

`kind` is a `schemaSegment` over `ModelKind`, so a misspelt kind is
`NotFound`, not a page with an empty tab. `settingsModelsRouter({ kind })`
prints a tab's address; `defaultSettingsHref()` is where `Settings` lands.

## The engine

`src/ai/engine.ts` composes `ModelCache.layer` over `TransformersWorker.layer`
(a dedicated worker, `src/ai/worker.ts`) with a `TransformersConfig` that
keeps an idle model resident for five minutes. `acquire` builds that layer in a scope and probes `client.info`, so
the `Engine` value the app holds is `{ client, cache, runtime }`.

The root registers it as a Foldkit **Managed Resource** keyed on
`model.engine`:

```
EngineState = Starting | Ready { runtime } | Failed { reason }

Starting, Ready  →  requirements Some(null)  →  acquired (or kept)
Failed           →  requirements None        →  released
```

`init` starts in `Starting`, so the worker spawns at boot. `onAcquired`
dispatches `StartedEngine { runtime }` (→ `Ready`), `onAcquireError`
dispatches `FailedStartEngine { reason }` (→ `Failed`), and a retry sets
`Starting` again, which re-acquires. Commands and Subscriptions that need the
engine call `Engine.get` and carry `EngineService` in their requirements;
`Engine.get` fails with `ResourceNotAvailable` while the engine is not
`Ready`, and every Command maps that to its own `Failed*` Message.

The page bundle never imports `@robotina/ai-transformers/engine`; only the
worker does. Keep it that way: `src/ai/worker.ts` is the one file allowed to.

**Downloads do not go through the app engine.** Transformers.js cannot abort
a `from_pretrained` once it has started, and the engine keeps an unreferenced
load going for its idle time-to-live, so a download in the shared worker
could not be cancelled. `src/ai/download.ts` runs each download as a load in
a worker spawned for that one model and terminates the worker when the scope
closes; the Command that runs it is interruptible, so Cancel stops the files
mid-flight and touches nothing else. Its progress reaches the Models page
through the `DownloadBus`, an app-lifetime `resources` Layer the root
provides, merged with the engine's own progress stream. The files a cancelled
download did finish stay in the Cache API; `isCached` reports them as not
enough and the row reads `NotDownloaded`.

## The Models page

`src/page/settings/models/page.ts` is a Submodel. Its contract:

```ts
export const Model = Schema.Struct({
  tabs: Tabs.Model,
  downloads: Schema.Record(Schema.String, DownloadState), // every CATALOGUE id, from init
  // the task may add fields (storage estimate, …); Model fields are Schemas
})
export const init: () => Model // pure: every entry `Unknown`
export const Message // see below
export const OutMessage = defineTaggedUnion({
  RequestedKind: { kind: ModelKind }, // a tab was chosen: navigate
  RequestedEngineRestart: {}, // the person asked to start the engine again
})
export const update: (
  model,
  message,
) => Update.ReturnWithOutMessage<Model, Message, OutMessage, EngineService>
export const refresh: (model) => Update.Return<Model, Message, EngineService> // re-check the cache; no state reset
export const subscriptions // `progress`: the engine's ProgressEvents → ReceivedProgressEvent
export type ViewInputs = Readonly<{
  kind: ModelKind
  engine: EngineState
  connectivity: Connectivity
}>
export const view: Submodel.View<Model, Message, ViewInputs>
```

Behaviour:

- **Tabs** come from `Tabs.create<ModelKind>()` at module scope, in the
  default (filled) variant; `selectedValue` is the `kind` input, the
  `Selected` OutMessage becomes `OutMessage.RequestedKind`. The Model never
  stores the kind.
- **Rows** list `ModelCatalogue.ofKind(kind)` as `Item` rows: the name, a
  meta line (`publisher · parameters · size`, the cached size once
  downloaded), the description, capability badges, and an actions slot on
  the right (below the content at phone width) whose height never changes,
  so a state change moves nothing else:
  - `Unknown`: a skeleton where the action goes; nothing clickable.
  - `NotDownloaded`: a `Download · 273 MB` button. Offline it is disabled and
    the footer says why.
  - `Downloading`: a `Progress` bar in the actions slot, where the button
    was (indeterminate while `DownloadState.progress` is `None`, with `loaded
of total` otherwise) and a link-style `Cancel` beside the value.
  - `Downloaded`: the `Remove` button alone.
  - `Removing`: a spinner and `Removing…`.
  - `Failed`: `Retry` in the actions slot, the reason in the footer.
- **Header**: the kind's label and description, the engine line
  (`describeRuntime`, or `Starting the engine…`, or the failure with a
  `Start again` button that emits `RequestedEngineRestart`), the storage the
  downloaded models take (sum of `Downloaded` bytes; `navigator.storage.estimate()`
  for the quota when the browser has it), and an offline notice while
  `connectivity` is `Offline`: downloaded models still work, downloads wait.
- **Commands** (colocated with `update`):
  - `CheckCache` (no args): for every catalogue entry, `client.isCached(toSpec(entry))`
    and `cache.size(entry.id)` → `CompletedCheckCache { entries }` or
    `FailedCheckCache { reason }`. The result overwrites every row that is
    not `Downloading` or `Removing`; in-flight states win.
  - `Download { modelId }`, interruptible and keyed by `modelId`:
    `Effect.scoped(download(spec))` from `src/ai/download.ts`, a load in a
    worker of its own; → `CompletedDownload { modelId }` or
    `FailedDownload { modelId, reason }`. `ClickedDownload` sets the row to
    `Downloading { files: {} }` at once. A download is a full load: the files
    are fetched and the sessions built, so a device that cannot run the
    pinned dtype ends in `Failed` with the files cached (the next check shows
    them `Downloaded`).
  - `CancelDownload { modelId }`: `Download.Interrupt(...)` →
    `CompletedCancelDownload { modelId, outcome }`. `Interrupted` sets the
    row to `NotDownloaded` and re-checks the cache; `NotFound` changes
    nothing. The worker is terminated with the Command's scope, so no more
    of its events arrive.
  - `Remove { modelId }`: `cache.remove(modelId)` → `CompletedRemove` or
    `FailedRemove`. `ClickedRemove` sets `Removing` at once.
  - `EstimateStorage`: `navigator.storage.estimate()` when available.
  - `CompletedDownload` settles a row that is still `Downloading` (the
    `Load` and `Progress` streams are separate, so `ModelReady` may arrive
    after the Command's result) and, like `CompletedRemove` and every
    `ModelReady`, runs `CheckCache` again so the size is the cache's own
    figure. A `ModelReady` for a row already `Downloaded` changes nothing.
- **Progress** arrives through the `progress` subscription, which merges
  two streams: the engine's (`Engine.get` → `client.progress`) and the
  `DownloadBus`'s. Each event becomes `ReceivedProgressEvent { event, source }`.
  An engine event applies `DownloadState.applyProgressEvent` to any
  catalogue row (a model another feature loads shows up that way), except a
  `ModelReady` on a row already `Downloaded`; a download event applies only
  to a row that is `Downloading`, so an event still in flight after a cancel
  cannot revive the row. The subscription declares no dependencies; the root
  lifts it with `when: model.engine is Ready`.
- `refresh` is what the parent calls when the engine becomes ready and when
  the page is entered while it is ready: it issues `CheckCache` (and
  `EstimateStorage`) without touching the rows.

## The settings area and the root

`src/page/settings/page.ts` (root task) holds `{ models: Models.Model }`,
folds `Models.update` (forwarding its `OutMessage` unchanged), lifts its
subscriptions, exposes `refresh`, and renders the area: a heading, a vertical
`Nav` of sections (`Models` only for now, linking to the default tab, current
on every `Settings*` route) and the Models page beside it. Below the `@3xl`
container width the nav stacks above the content.

The root (`src/update.ts`) folds the settings page, navigates on
`RequestedKind` (`pushUrl(settingsModelsRouter({ kind }))`), restarts the
engine on `RequestedEngineRestart`, replaces the URL on entering `Settings`,
keeps the page's Model across visits (as the design app's `enterRoute` does),
and calls `Settings.refresh` when `StartedEngine` arrives and when a
`Settings*` route is entered while the engine is `Ready`.

The shell (`src/layout/shell.ts`) is a Submodel modelled on the design app's
sidebar block: a sidebar in the `sidebar-*` tokens with the brand and a
`Nav` of `Home` and `Settings`; a top bar with the page title and, on the
right, two status icon buttons and the theme menu; below `md` the sidebar
becomes a `Dialog` sheet opened from the top bar. The status icons each sit
in a `Tooltip` that holds the longer text: connectivity (`wifi` green while
`Online`, `wifiOff` red while `Offline`) and the engine (`cpu`, grey while
`Starting`, green while `Ready` with the runtime line, red while `Failed`
with the reason; clicking it then emits the shell's `RequestedEngineRestart`
OutMessage, which the root folds into a restart). The page content is a slot
callback (`toContent`), so page handlers dispatch the root's Messages.

Root `Flags` are the theme flags (`Theme.readFlags`) and `readConnectivity`;
`subscription.ts` keeps `connectivity` current from `streamConnectivity` and
follows the system theme as the design app does.

## The model cache

The app itself needs a network (it talks to WhatsApp), so there is no
service worker and no offline shell. What must hold is narrower: **a model
downloaded once is never downloaded again.** Transformers.js writes every
file it fetches to the Cache API cache `transformers-cache` and reads it back
before trying the network, in every context of the origin (the page and the
worker share it). `TransformersClient.isCached(spec)` asks the library
whether every file that `load(spec)` would fetch is already there, with the
device and dtype resolved exactly as a load resolves them, so a row that
shows `Downloaded` loads into memory with no request to the model host.
`ModelCache` lists, measures and removes those files; the Models page is the
UI over it. The ONNX Runtime WASM build comes from the library's CDN default
and the browser caches it the same way.

`Connectivity` tells the UI what the browser believes, so a download is not
started while the browser knows it is offline. It is advisory: `Online` means
"not known to be offline".

## Development

The dev server runs through portless in LAN mode and nowhere else, started
from the repository root:

```bash
portless proxy start --lan      # once per boot; binds 443, asks for sudo
bun dev                         # turbo run dev → https://robotina.local and the others
```

`bun dev` is the only way to start the app. Turborepo runs each workspace's
`dev` script; this one is `portless robotina vite`: portless picks the Vite
port, registers `robotina.local` with the proxy and advertises it on the
LAN, so phones on the same network reach the same origin. Never run `vite`
or this workspace's `dev` directly, and test only against
`https://robotina.local`. `vite.config.ts` lists `.robotina.local` in
`server.allowedHosts` for that; `portless.json` at the repository root names
the other dev servers (`design.local`, `ai-transformers.local`).
`portless doctor` checks the proxy. There is no `.claude/launch.json`:
open the URL in a browser once `bun dev` is running.

Checks, from this directory:

```bash
bunx tsc --noEmit && bunx oxlint src && bunx vitest run
```

To prove the cache guarantee by hand: download a model on the Models page,
reload, and confirm the row says `Downloaded`; then, with the browser offline
(`agent-browser set offline on`), load the model through the engine and watch
it reach `ModelReady` with no request to `huggingface.co`.

Format touched files from the repository root with
`bunx oxfmt --disable-nested-config <paths>`. The Effect lint rules
(`bun run lint`) patch `node_modules`, so the integrator runs them once at the
end rather than every task at once.

Browser checks use `agent-browser` (`agent-browser --session <name> open <url>`,
`snapshot`, `click`, `screenshot`, `network requests`); one session name per
task, one dev server port per task.

## Known limitations and later steps

- Every catalogue entry pins `q4f16`, which needs a WebGPU adapter with
  `shader-f16`. A later step chooses a dtype from `RuntimeInfo` (the engine
  already reports `webgpu` and `fp16`) and shows the size of that choice.
- Some embedded Chromium builds refuse Cache API entries of 256 MiB and more
  (see the provider's design notes); a model whose largest file is above that
  downloads again on every load there. Chrome itself is fine.
- Cancelling a download terminates the worker that runs it, which is the
  only abort Transformers.js allows. A download therefore builds the model's
  sessions in a throwaway worker before the app engine ever loads it, which
  costs a few seconds per download.
- `CheckCache` is all or nothing: one failing `isCached` leaves every row on
  its skeleton with a `Check again` line.
- The catalogue is static. Adding a model is adding an entry; nothing else
  changes.
- The settings area has one section. Profile, notifications and the agent's
  tools come later and slot into the section nav.
