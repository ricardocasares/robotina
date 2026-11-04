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

| File                                        | Owner       | Role                                                                                         |
| ------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------- |
| `index.html`, `src/styles.css`              | integrator  | Document with the theme no-flash script; the design-system stylesheet.                       |
| `vite.config.ts`                            | integrator  | Tailwind, Foldkit, the module worker and the dependency pre-bundling rules.                  |
| `src/route.ts`                              | integrator  | `AppRoute`, the routers, `urlToAppRoute`.                                                    |
| `src/ai/engine.ts`                          | integrator  | `Engine` (client, cache, runtime), its layer, `acquire`, the tag, `EngineState`.             |
| `src/ai/worker.ts`                          | integrator  | The dedicated worker entry.                                                                  |
| `src/ai/download.ts`                        | integrator  | `DownloadBus` (progress of downloads) and `download`: one model in a worker of its own.      |
| `src/domain/modelCatalogue.ts`              | integrator  | `ModelKind`, `ModelEntry`, `CATALOGUE`, `toSpec`.                                            |
| `src/domain/downloadState.ts`               | integrator  | `DownloadState` and its reducer over `ProgressEvent`.                                        |
| `src/domain/connectivity.ts`                | integrator  | `Connectivity`, read and stream.                                                             |
| `src/domain/bytes.ts`                       | integrator  | `formatBytes`.                                                                               |
| `src/domain/*.test.ts`, `src/route.test.ts` | domain      | Unit tests of the modules above; fixes to them come with a note.                             |
| `src/entry.ts`, `src/main.ts`               | root        | `Runtime.makeApplication`; `Flags` and `init`.                                               |
| `src/model.ts`, `src/message.ts`            | root        | The root Model and Message union.                                                            |
| `src/update.ts`, `src/subscription.ts`      | root        | Routing, folds, the Engine Managed Resource, lifted subscriptions.                           |
| `src/view.ts`, `src/layout/**`              | root        | The document, the shell (sidebar, top bar, sheet), the logo, the empty state.                |
| `src/page/notFound.ts`                      | root        | The fallback.                                                                                |
| `src/page/dashboard/**`                     | dashboard   | The dashboard at `/`: one card per enabled classifier in a grid, and its tests.              |
| `src/page/settings/page.ts`                 | root        | The settings area: section nav and the Models and WhatsApp page slots.                       |
| `src/page/otherTab.ts`                      | root        | The notice a tab shows instead of the app while Robotina runs in another tab.                |
| `src/scene.test.ts`, `src/story.test.ts`    | root        | Cross-page flows: routes, engine lifecycle, connectivity.                                    |
| `src/page/settings/models/**`               | models      | The Models page Submodel, its Commands, row view and tests.                                  |
| `src/domain/session.ts`                     | integrator  | `Link`, `ConnectionSnapshot`, `SessionState` and its transitions.                            |
| `src/domain/chatJid.ts`                     | integrator  | `ChatJid`: a well-formed chat address, decoded once at the boundary.                         |
| `src/domain/contact.ts`                     | directory   | `Contact`: what the phone knows about a person, and the name to show.                        |
| `src/domain/chat.ts`                        | directory   | `Chat`, `Mute`, `LastMessage` and the reducers over history and app state.                   |
| `src/domain/directory.ts`                   | directory   | `Directory`: every chat and contact, name resolution, the event reducers.                    |
| `src/domain/phoneNumber.ts`                 | directory   | `PhoneNumber`: digits from a JID, formatted for display.                                     |
| `src/domain/chatFilter.ts`                  | directory   | `ChatFilter`: the chips over the list and the predicate each one applies.                    |
| `src/domain/chatMessage.ts`                 | thread      | `ChatMessage`, `MessageContent`, `DeliveryStatus`: a stored message decoded for the UI.      |
| `src/domain/thread.ts`                      | thread      | `Thread`: the loaded messages of one chat and where older ones come from.                    |
| `src/domain/messageTime.ts`                 | thread      | Clock, list and day labels for message timestamps.                                           |
| `src/domain/mediaSize.ts`                   | thread      | `MediaSize`: an image's recorded size and the box the thread draws it in.                    |
| `src/domain/waveform.ts`                    | thread      | `Waveform`: a voice note's loudness samples and the bar heights drawn from them.             |
| `src/domain/mediaState.ts`                  | thread      | `MediaState`: where the media of one message stands in the open thread.                      |
| `src/domain/playback.ts`                    | thread      | `Playback`: the thread's one note player (audio, video notes) and its transitions.           |
| `src/domain/ownership.ts`                   | integrator  | `Ownership`: whether Robotina runs in this tab, and the tab lock's requirements.             |
| `src/whatsapp/tabLock.ts`                   | integrator  | The two Web Locks: the `TabLock` resource, `evictOtherTab`, `databaseLock`.                  |
| `src/whatsapp/database.ts`                  | integrator  | The PGlite database, the `Database` resource, `DatabaseState`.                               |
| `src/whatsapp/session.ts`                   | integrator  | The WhatsApp client as the `Session` resource; the browser layers.                           |
| `src/whatsapp/events.ts`                    | integrator  | `WhatsAppEvent` → root and chat-page Messages.                                               |
| `src/whatsapp/chatStore.ts`                 | store       | `ChatStore`: the `Directory` held in memory and persisted in SQL.                            |
| `src/whatsapp/projector.ts`                 | store       | Folds the client's events into the `ChatStore`.                                              |
| `src/whatsapp/mediaCache.ts`                | integrator  | `MediaCache`: decrypted media in the Cache API and the object URLs it is shown from.         |
| `src/domain/classifier.ts`                  | integrator  | `Classifier`, `Kind`: a question in one of three shapes, as an `effect/ai` `Decision`.       |
| `src/domain/verdict.ts`                     | integrator  | `Verdict`, `Answer`: what the model answered for one message and one classifier.             |
| `src/domain/classificationInput.ts`         | integrator  | `Input`: the JSON state the model reads; eligibility, context and the budget cut.            |
| `src/domain/classificationState.ts`         | integrator  | `ClassificationState`: where the worker stands, for the shell's icon.                        |
| `src/classification/store.ts`               | integrator  | `ClassificationStore`: classifiers, the work queue and the verdicts, in SQL or memory.       |
| `src/classification/worker.ts`              | integrator  | The worker: drains the queue through the decision model on the engine; its state stream.     |
| `src/classification/fixture.ts`             | integrator  | The spike's three classifiers, for the tests.                                                |
| `src/domain/appSettings.ts`                 | integrator  | `AppSettings`: the app's own settings (the decision model, the business description).        |
| `src/settings/store.ts`                     | integrator  | `SettingsStore`: the settings held in memory and persisted in SQL.                           |
| `src/domain/testGeneration.ts`              | integrator  | `TestGeneration`: the generator's brief, its output and the candidates to review.            |
| `src/domain/classifierDraft.ts`             | integrator  | `Draft`: the editor's form state, its issues and warnings, and the `Classifier` it saves as. |
| `src/domain/classifierSample.ts`            | integrator  | `Sample`: a try-it message with context, and the `Input` the model reads for it.             |
| `src/domain/classifierFilter.ts`            | integrator  | `ClassifierFilter`, `Target`: what the chat list asks of a message's verdict.                |
| `src/domain/messageSearch.ts`               | list        | `Criteria`, `Hit`, `Results`: what the chat list looks for across messages, and finds.       |
| `src/whatsapp/messageSearch.ts`             | list        | `search`: runs `Criteria` over the message and classification stores.                        |
| `src/page/classifiers/page.ts`              | classifiers | The Classifiers section: the list, the status line, the stale notice, the editor slot.       |
| `src/page/classifiers/editor.ts`            | editor      | The classifier editor: the Define form, the try-it panel, save and delete.                   |
| `src/page/classifiers/answers.ts`           | classifiers | The range `Select` and a classifier's card of answers, for history and the dashboard.        |
| `src/page/chat/page.ts`                     | integrator  | The chat area: link page or list + thread, the forwarded events, the clock.                  |
| `src/page/chat/link/**`                     | link        | The link page: QR code, countdown, pairing code, refresh.                                    |
| `src/page/chat/list/**`                     | list        | The chat list: search, filter chips, rows.                                                   |
| `src/page/chat/thread/**`                   | thread      | The conversation: header, messages and their media, loading older ones, the composer.        |
| `src/domain/account.ts`                     | data        | `AccountDetails`: what the credentials say about the account and this device.                |
| `src/domain/directorySummary.ts`            | data        | `DirectorySummary`: counts over the `Directory` for the WhatsApp settings page.              |
| `src/page/settings/whatsapp/**`             | whatsapp    | The WhatsApp settings page: link, account details, unlink with confirmation.                 |
| `public/icon.svg`                           | integrator  | The favicon.                                                                                 |
| `AGENTS.md`, `DESIGN.md`                    | integrator  | These notes.                                                                                 |

A task touches only the files its owner column names. A contract another
module depends on (an export, a type, a Message) changes through the
integrator.

## Routes

| URL                         | Route                            | Shows                                                                                                                              |
| --------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `/`                         | `Home`                           | The dashboard: how the classifiers answered a range of messages, in a grid of cards.                                               |
| `/settings`                 | `Settings`                       | The settings landing: the root replaces the URL with the default Models tab.                                                       |
| `/settings/models/language` | `SettingsModels { kind }`        | The Models page, language tab.                                                                                                     |
| `/settings/models/decision` | `SettingsModels { kind }`        | The Models page, decision tab.                                                                                                     |
| `/settings/whatsapp`        | `SettingsWhatsApp`               | The WhatsApp settings page: link the account, or its details and unlink.                                                           |
| `/classifiers`              | `Classifiers`                    | The Classifiers area: the list, where things stand, Advanced.                                                                      |
| `/classifiers/new`          | `ClassifierNew`                  | The editor for a fresh classifier.                                                                                                 |
| `/classifiers/<id>`         | `ClassifierEdit { id }`          | The editor for a stored classifier.                                                                                                |
| `/classifiers/tests`        | `ClassifierTests { classifier }` | Every classifier's tests; `?classifier=<id>` opens filtered to one.                                                                |
| `/classifiers/history`      | `ClassifierHistory`              | Every enabled classifier over the stored messages.                                                                                 |
| `/chat`                     | `Chat { classifier, target }`    | The chat area: the link page, or the chat list with no chat open; `?classifier=<id>&target=<key>` filters the list to that answer. |
| `/chat/<jid>`               | `ChatThread { jid, message }`    | The chat area with that chat open beside the list; `?message=<id>` (an `idOf`) goes to that message.                               |
| anything else               | `NotFound { path }`              | The fallback with a link home.                                                                                                     |

`kind` is a `schemaSegment` over `ModelKind`, so a misspelt kind is
`NotFound`, not a page with an empty tab. `settingsModelsRouter({ kind })`
prints a tab's address; `defaultSettingsHref()` is where `Settings` lands;
`settingsWhatsAppRouter()` prints the WhatsApp section's.
`classifiersRouter()`, `classifierNewRouter()`, `classifierEditRouter({ id })`,
`classifierTestsHref(maybeId)` and `classifierHistoryRouter()` print the
Classifiers area's; `new`, `tests` and `history` are parsed before an id, so no
classifier is ever addressed by them. `SettingsRoute` is
`AppRoute.subset(['Settings', 'SettingsModels', 'SettingsWhatsApp'])` and
`ClassifiersRoute` the five Classifiers routes.
`jid` is a `schemaSegment` over `ChatJid` (`src/domain/chat.ts`), so only a
well-formed WhatsApp JID (`5491112345678@s.whatsapp.net`, `1234@lid`,
`1234-5678@g.us`, `...@broadcast`) is a route; `chatRouter()` and
`chatThreadHref(jid, maybeMessageId)` print the addresses. Which chat is open lives in
the URL and nowhere else.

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

`src/page/settings/page.ts` (root task) holds `{ models: Models.Model,
whatsapp: WhatsApp.Model }`, folds the two pages (forwarding their OutMessages
as its own union: `RequestedKind`, `RequestedEngineRestart`, `RequestedUnlink`,
`RequestedReconnect`), lifts the Models subscriptions, exposes `refresh` (the
Models page) and `refreshWhatsApp`, and renders the area: a heading, a vertical
`Nav` of sections (`Models`, current on `Settings` and `SettingsModels`, linking
to the default tab; `WhatsApp`, current on `SettingsWhatsApp`) and the current
section's page beside it. Below the `@3xl` container width the nav stacks above
the content. Its `ViewInputs` are `{ route: SettingsRoute, engine, connectivity,
whatsapp: Omit<WhatsApp.ViewInputs, 'toLinkPage'>, toLinkPage }`: Foldkit allows
a function only at the top level of `viewInputs`, where it is scoped to the
boundary that passed it, so the link page keeps dispatching the root's Messages.

The root (`src/update.ts`) folds the settings page, navigates on
`RequestedKind` (`pushUrl(settingsModelsRouter({ kind }))`) and on
`RequestedNavigate`, restarts the engine on `RequestedEngineRestart`,
replaces the URL on entering `Settings`, keeps the page's Model across
visits (as the design app's `enterRoute` does), and calls `Settings.refresh`
when `StartedEngine` arrives and when a `Settings*` route is entered while
the engine is `Ready`. It folds the Classifiers area the same way:
`Classifiers.enterRoute` on entering any of its addresses, `Classifiers.refresh`
when the database or the engine becomes ready while one is shown, and a push of
the address on `RequestedNavigate`.

The shell (`src/layout/shell.ts`) is a Submodel modelled on the design app's
sidebar block: a sidebar in the `sidebar-*` tokens with the brand and a
`Nav` of `Dashboard`, `Chat`, `Classifiers` and `Settings`, the inbox's unread total as a badge
on the right of `Chat` (`ChatArea.unreadCount`; the collapsed rail puts the
count in the link's label instead); a top bar with the page title and, on
the right, two status icon buttons and the theme menu; below `md` the sidebar
becomes a `Dialog` sheet opened from the top bar. The status icons each sit
in a `Tooltip` that holds the longer text: connectivity (`wifi` green while
`Online`, `wifiOff` red while `Offline`) and the engine (`cpu`, grey while
`Starting`, green while `Ready` with the runtime line, red while `Failed`
with the reason; clicking it then emits the shell's `RequestedEngineRestart`
OutMessage, which the root folds into a restart). The page content is a slot
callback (`toContent`), so page handlers dispatch the root's Messages.
Whether the sidebar is collapsed survives a reload: `Shell.init` takes it
from the shell's flags and each toggle runs `SaveCollapsed`, which writes it
to localStorage under `robotina:sidebar`.

Root `Flags` are the theme flags (`Theme.readFlags`), the shell flags
(`Shell.readFlags`) and `readConnectivity`;
`subscription.ts` keeps `connectivity` current from `streamConnectivity` and
follows the system theme as the design app does.

## The chat area

The second slice links the browser to a WhatsApp account and shows its
chats: the link page (a QR code and a pairing code) while the browser is not
linked, and otherwise the chat list beside the open conversation, the way
WhatsApp Web lays it out. Everything the account sends lands in this browser
and nowhere else: the `@robotina/whatsapp` client runs in the page, its
stores sit in a PGlite database persisted in IndexedDB, and the chats and
contacts the app keeps for itself sit in the same database.

### Shape

Three layers, each a module around a type:

- **Domain** (`src/domain/`): `Chat`, `Contact`, `Directory`, `ChatMessage`,
  `Thread`, `SessionState`. Pure Schemas with the functions that build,
  inspect and change them. They know the package's event types
  (`HistoryChunk`, `StoredMessage`, `AppState.Action`) as inputs and nothing
  about Foldkit.
- **Boundary** (`src/whatsapp/`): the database and the client as two Foldkit
  Managed Resources, the `ChatStore` that holds the `Directory`, the
  projector that folds the client's events into it, and the mapping from
  `WhatsAppEvent` to Messages.
- **Pages** (`src/page/chat/`): the area Submodel and its three children,
  link, list and thread.

Two rules make the illegal states unrepresentable:

- **A JID that reaches a page is well formed.** `ChatJid` is a refined string
  Schema (`user@server` with a known server). Routes, `Chat.jid` and
  `MessageKey`-derived values are typed with it; a string from the network
  becomes a `ChatJid` through `ChatJid.decode` (an `Option`) exactly once, at
  the boundary.
- **A state carries only what exists in it.** The session is a tagged union
  whose `Connected` variant is the only one with a `me`, whose `Pairing`
  variant is the only one the link page shows a QR code in, and so on. The
  link page's QR is `Waiting | Showing`, never a `string | undefined` with a
  separate countdown that may disagree with it. A thread's "older messages"
  is one union, never `isLoading` next to `hasMore`.

### Dependencies

`uqr` encodes the QR matrix (pure, 80 KB, renders through our own `h.svg`).
`@effect/sql-pglite` and `@electric-sql/pglite` are the database; the Vite
config excludes PGlite from dependency pre-bundling because it loads its own
WASM and data bundle. The browser layers come from `@effect/platform-browser`
(`BrowserSocket.layerWebSocketConstructor`, `BrowserCrypto.layerSecureRandom`)
and `effect/http` (`FetchHttpClient.layer`, for the media CDN). The CDN
answers a page's `GET`s as long as the request carries no tracing headers
(`src/whatsapp/session.ts` turns propagation off), so media downloads in the
browser without a proxy.

### Domain types

Every Schema below serialises to JSON (`Option` fields included), so a value
can sit in a Message, in the `ChatStore` rows and in the devtools.

```ts
// src/domain/chatJid.ts
export const ChatJid // Schema.String refined to `user@server`, server one of
//   s.whatsapp.net | lid | g.us | broadcast | newsletter | bot | hosted | hosted.lid, branded
export type ChatJid = typeof ChatJid.Type
export const decode: (raw: string) => Option<ChatJid> // normalises first: strips the device and agent (`Jid.normalizeUser`), maps c.us
export const userOf: (jid: ChatJid) => string
export const ChatKind = Schema.Literals([
  'Person',
  'Group',
  'Broadcast',
  'Newsletter',
  'Bot',
])
export const kindOf: (jid: ChatJid) => ChatKind
export const isLid: (jid: ChatJid) => boolean
export const isPhoneNumber: (jid: ChatJid) => boolean // `s.whatsapp.net`
```

```ts
// src/domain/chat.ts
export const Mute = defineTaggedUnion({
  NotMuted: {},
  Muted: { maybeUntil: Schema.Option(Schema.Int) },
}) // seconds; None = forever
export const isMuted: (mute: Mute, nowSeconds: number) => boolean
export const LastMessage = Schema.Struct({
  key: MessageKey,
  timestamp: Schema.Int,
  isFromMe: Schema.Boolean,
  maybeSender: Schema.Option(ChatJid),
  status: DeliveryStatus,
  content: MessageContent,
})
export const Chat = Schema.Struct({
  jid: ChatJid,
  kind: ChatKind,
  maybeName: Schema.Option(Schema.String), // a group's subject; for a person, what the chunk called it (the Directory prefers the Contact)
  unreadCount: Schema.Int,
  isArchived: Schema.Boolean,
  maybePinnedAt: Schema.Option(Schema.Int), // seconds; Some = pinned
  mute: Mute,
  isReadOnly: Schema.Boolean,
  maybeLastMessage: Schema.Option(LastMessage),
  lastActivityAt: Schema.Int, // seconds: the chunk's conversationTimestamp, then every newer message
})
export const fromHistory: (chat: HistoryChat) => Option<Chat> // None when the id is not a ChatJid or the chat is the status broadcast
export const fresh: (jid: ChatJid, message: ChatMessage) => Chat // a chat first seen through a message
export const applyMessage: (
  chat: Chat,
  message: ChatMessage,
  countsAsUnread: boolean,
) => Chat // newer messages replace the preview and bump lastActivityAt; older ones change nothing
export const applyStatus: (
  chat: Chat,
  key: MessageKey,
  status: DeliveryStatus,
) => Chat // the preview's status, when the key matches
export const applyAction: (chat: Chat, action: AppState.Action) => Option<Chat> // Archive, Pin, Mute, MarkRead, ClearChat (drops the preview), DeleteChat (None); others unchanged
export const markRead: (chat: Chat) => Chat
export const byRecency: Order<Chat> // pinned first (newest pin first), then lastActivityAt descending, then jid
```

```ts
// src/domain/contact.ts
export const Contact = Schema.Struct({
  jid: ChatJid, // the phone-number JID when known, else the LID
  maybeLid: Schema.Option(ChatJid),
  maybePhoneNumber: Schema.Option(PhoneNumber),
  maybeSavedName: Schema.Option(Schema.String), // the name in the phone's address book
  maybePushName: Schema.Option(Schema.String), // the name the person chose for themselves (`notify`)
  maybeVerifiedName: Schema.Option(Schema.String), // a business's verified name
})
export const displayName: (contact: Contact) => string // saved name, else push name, else verified name, else the formatted phone number, else the JID's user part
export const fromHistory: (contact: HistoryContact) => Option<Contact>
export const fromAction: (
  action: Extract<AppState.Action, { _tag: 'Contact' }>,
) => Option<Contact> // name (else firstName) is the saved name
export const withPushName: (contact: Contact, pushName: string) => Contact
export const merge: (existing: Contact, incoming: Contact) => Contact // every Some of `incoming` wins; Nones keep what existed
```

```ts
// src/domain/phoneNumber.ts
export const PhoneNumber // Schema.String refined to digits only, 5 to 15 of them (E.164 without the plus)
export const fromJid: (jid: ChatJid) => Option<PhoneNumber> // the user part of a `s.whatsapp.net` JID
export const format: (phoneNumber: PhoneNumber) => string // `+5491112345678`
```

```ts
// src/domain/directory.ts
export const Directory = Schema.Struct({
  chats: Schema.Record(Schema.String, Chat), // by ChatJid
  contacts: Schema.Record(Schema.String, Contact), // by the Contact's jid
  lidToPn: Schema.Record(Schema.String, ChatJid), // LID jid → phone-number jid
  maybeMe: Schema.Option(Me),
})
export const empty: () => Directory
export const applyHistoryChunk: (
  directory: Directory,
  chunk: HistoryChunk,
) => Directory
// chats: fromHistory, merged over existing ones (the phone's unreadCount, archived, pinned, mute win);
// contacts: fromHistory merged; lidMappings and each chat's lidJid/pnJid into lidToPn;
// messages: ChatMessage.fromStored, then applyMessage with countsAsUnread false (the phone's unreadCount is authoritative),
//   a message's pushName becomes the sender's push name, a chat first seen through a message is `fresh`
export const applyMessages: (
  directory: Directory,
  messages: ReadonlyArray<ChatMessage>,
) => Directory
// live messages: applyMessage with countsAsUnread = !isFromMe; new chats are `fresh`; push names as above
export const applyStatus: (
  directory: Directory,
  key: MessageKey,
  status: DeliveryStatus,
) => Directory
export const applyActions: (
  directory: Directory,
  actions: ReadonlyArray<AppState.Action>,
) => Directory
// Archive/Pin/Mute/MarkRead/ClearChat/DeleteChat → Chat.applyAction (a chat the directory lacks is ignored);
// Contact → Contact.fromAction merged; LidMapping → lidToPn; PushName → maybeMe.name; the rest ignored
export const markRead: (directory: Directory, jid: ChatJid) => Directory
export const withMe: (directory: Directory, maybeMe: Option<Me>) => Directory
export const resolveContact: (
  directory: Directory,
  jid: ChatJid,
) => Option<Contact> // a LID is first mapped through lidToPn; the LID itself is tried after
export const chatName: (directory: Directory, chat: Chat) => string
// Group/Broadcast/Newsletter: chat.maybeName, else 'Group' / 'Broadcast' / 'Channel';
// Person/Bot: Contact.displayName of the resolved contact, else chat.maybeName, else the formatted number, else the user part
export const senderName: (
  directory: Directory,
  jid: ChatJid,
  maybePushName: Option<string>,
) => string // a resolved contact's displayName, else the message's own push name, else the number
export const sortedChats: (directory: Directory) => ReadonlyArray<Chat> // Chat.byRecency
export const unreadTotal: (directory: Directory, nowSeconds: number) => number // the unread of the inbox chats that are not muted; the shell's badge
export const canonicalJid: (directory: Directory, jid: ChatJid) => ChatJid // a LID whose phone number is known is the phone-number chat; anything else is itself
export const aliasesOf: (
  directory: Directory,
  jid: ChatJid,
) => ReadonlyArray<ChatJid> // the LIDs filed under a phone-number chat
export const foldDuplicateChats: (directory: Directory) => Directory // every chat filed under a LID whose number is known, folded into the number chat (the projector runs it once at session start)
```

```ts
// src/domain/chatMessage.ts
export const DeliveryStatus = Schema.Literals([
  'Error',
  'Pending',
  'Sent',
  'Delivered',
  'Read',
  'Played',
])
export const statusFromCode: (status: number) => DeliveryStatus // WebMessageInfo.Status; unknown codes are 'Pending'
export const MessageContent = defineTaggedUnion({
  Text: { text: Schema.String },
  Image: {
    maybeCaption: Schema.Option(Schema.String),
    maybeSize: Schema.Option(MediaSize), // width and height from the message; None in rows stored before the field
    maybeThumbnail: Schema.Option(Schema.String), // the sender's inline preview (jpegThumbnail) as a data URL; None without one, in the chat list's preview and in rows stored before the field
  },
  Video: {
    maybeCaption: Schema.Option(Schema.String),
    isGif: Schema.Boolean,
    isVideoNote: Schema.Boolean, // a ptvMessage, shown round; false in rows stored before the field
    maybeSize: Schema.Option(MediaSize), // as for Image; None in rows stored before the field
    maybeSeconds: Schema.Option(Schema.Int), // the length; None in rows stored before the field
    maybeThumbnail: Schema.Option(Schema.String), // as for Image
  },
  Audio: {
    isVoiceNote: Schema.Boolean,
    maybeSeconds: Schema.Option(Schema.Int),
    waveform: Waveform, // the voice note's 64 samples (0–100); [] for audio files and rows stored before the field
  },
  Document: { maybeFileName: Schema.Option(Schema.String) },
  Sticker: {},
  Reaction: { emoji: Schema.String, targetKey: MessageKey },
  AlternateVersion: {}, // another version of a message the thread shows: the HD copy of a photo or video (HD_*_DUAL_UPLOAD), the video of a motion photo (MOTION_PHOTO)
  Deleted: {}, // a protocolMessage REVOKE
  System: { stubType: Schema.Int, parameters: Schema.Array(Schema.String) }, // group events, missed calls, e2e notices
  Unsupported: { kind: Schema.String }, // the proto field name, or 'undecodable'
})
export const ChatMessage = Schema.Struct({
  key: MessageKey,
  chatJid: ChatJid,
  timestamp: Schema.Int, // seconds
  isFromMe: Schema.Boolean,
  maybeSender: Schema.Option(ChatJid), // the participant in a group, the chat itself for an incoming 1:1 message, None when from me
  maybePushName: Schema.Option(Schema.String),
  status: DeliveryStatus,
  content: MessageContent,
})
export const fromStored: (stored: StoredMessage) => Option<ChatMessage> // None when remoteJid is not a ChatJid; decoding goes through Proto.Message.decode and Messages.unwrapMessage
export const isBubble: (content: MessageContent) => boolean // Reaction, AlternateVersion and Unsupported protocol traffic are not shown as rows (nor as the chat list's preview); System is a centred row
export const previewText: (content: MessageContent) => string // 'Photo', 'Photo · caption', 'Video', 'GIF', 'Video message', 'Voice message', 'Audio', 'Document · name', 'Sticker', 'This message was deleted', the text itself, …
export const withoutThumbnail: (content: MessageContent) => MessageContent // the content the chat list keeps as a chat's preview: the thumbnail of a photo or video dropped, so stored chats do not carry images the list never shows
export const sameKey: (a: MessageKey, b: MessageKey) => boolean
export const idOf: (key: MessageKey) => string // 'me-<id>' | 'them-<id>': the thread files rows and media under it
export const showsMedia: (content: MessageContent) => boolean // Image, Sticker, Audio, Video: the thread downloads their media to show it
export const downloadsOnRequest: (content: MessageContent) => boolean // a Video that is not a GIF: the thread waits for the reader to ask before downloading it
```

```ts
// src/domain/thread.ts
export const OlderMessages = defineTaggedUnion({
  Unknown: {}, // nothing loaded yet
  Available: {}, // the last page from the store was full, so the store may hold more
  Loading: {}, // a page is being read from the store
  StoreDry: {}, // the store has nothing older and the phone has not been asked yet
  AskingPhone: { before: Schema.Int }, // the phone was asked for messages before this timestamp
  Exhausted: {}, // the phone sent nothing older
  Failed: { reason: Schema.String },
})
export const Thread = Schema.Struct({
  chatJid: ChatJid, // the canonical address
  aliases: Schema.Array(ChatJid), // the other addresses the chat's messages are stored under (its LIDs)
  messages: Schema.Array(ChatMessage), // oldest first, unique by key id
  older: OlderMessages,
})
export const PAGE_SIZE = 50
export const init: (
  chatJid: ChatJid,
  aliases?: ReadonlyArray<ChatJid>,
) => Thread // messages empty, older Unknown
export const jidsOf: (thread: Thread) => ReadonlyArray<ChatJid> // the chat's address and its aliases
export const belongs: (thread: Thread, jid: ChatJid) => boolean
export const maybeOldest: (thread: Thread) => Option<ChatMessage>
export const canLoadOlder: (thread: Thread) => boolean // Unknown or Available
export const startLoading: (thread: Thread) => Thread // older = Loading (only from Unknown or Available)
export const prependPage: (
  thread: Thread,
  page: ReadonlyArray<ChatMessage>,
) => Thread
export const askPhone: (thread: Thread, before: number) => Thread // older = AskingPhone { before }
export const fail: (thread: Thread, reason: string) => Thread
export const appendLive: (
  thread: Thread,
  messages: ReadonlyArray<ChatMessage>,
) => Thread // only this chat's, deduped, kept in timestamp order
export const applyStatus: (
  thread: Thread,
  key: MessageKey,
  status: DeliveryStatus,
) => Thread
export const ThreadRow = defineTaggedUnion({
  Day: { id, label },
  Message: { message: ChatMessage },
})
export const rows: (
  thread: Thread,
  dayLabel: (seconds: number) => string,
) => ReadonlyArray<ThreadRow> // a Day row before the first message of each local day (messageTime.dayKey); non-bubbles skipped
```

`prependPage` takes the page as the store lists it (newest first), merges
it in front of the loaded messages without duplicates, and decides `older`
from the page and the state it arrived in:

- a full page (`PAGE_SIZE` messages) → `Available`;
- a short page while `older` was `Loading` → `StoreDry`: the store has
  nothing older, and the phone has not been asked for this range;
- a short page while `older` was `AskingPhone` (the re-read after the
  phone's chunk) → `Available` when the page brought a message the thread
  did not have, else `Exhausted`.

`StoreDry` is the seventh variant of `OlderMessages`: the thread page turns
it into a `RequestHistory` Command and `askPhone`.

```ts
// src/domain/messageTime.ts
export type Options = Readonly<{ locale?: string; timeZone?: string }> // defaults: the browser's
export const clock: (seconds: number, options?: Options) => string // '14:05'
export const listLabel: (
  seconds: number,
  nowSeconds: number,
  options?: Options,
) => string // today → clock; yesterday → 'Yesterday'; within 6 days → weekday; else a short date
export const dayLabel: (
  seconds: number,
  nowSeconds: number,
  options?: Options,
) => string // 'Today', 'Yesterday', weekday within 6 days, else a long date
export const dayKey: (seconds: number, options?: Options) => string // 'YYYY-MM-DD' in the zone, for grouping
export const longDate: (seconds: number, options?: Options) => string // '14 March 2025': dayLabel's fallback, and the WhatsApp page's dates
```

```ts
// src/domain/mediaSize.ts
export const MediaSize = Schema.Struct({
  width: Schema.Int,
  height: Schema.Int,
})
export const fromDimensions: (
  maybeWidth?: number,
  maybeHeight?: number,
) => Option<MediaSize> // None when either is missing or zero
export type Bounds = Readonly<{ maxWidth; maxHeight; minWidth; minHeight }>
export const fit: (size: MediaSize, bounds: Bounds) => MediaSize // scaled down (never up) within the maximum, then raised to the minimum; the image covers the box
```

```ts
// src/domain/waveform.ts
export const Waveform = Schema.Array(Schema.Int)
export const fromBytes: (bytes?: Uint8Array) => Waveform
export const levels: (
  waveform: Waveform,
  count: number,
) => ReadonlyArray<number> // count bars in [0, 1], the loudest full height; all zeros when empty or silent
```

```ts
// src/domain/mediaState.ts
export const MediaState = defineTaggedUnion({
  Loading: {},
  Ready: { url: Schema.String }, // an object URL from the MediaCache
  NotDownloaded: {}, // a video not held here; downloaded when the reader asks
  AwaitingConnection: {}, // not held here and the session is down; downloaded once it connects
  Failed: { reason: Schema.String },
})
export const maybeUrl,
  isLoading,
  isFailed,
  isNotDownloaded,
  isAwaitingConnection
```

```ts
// src/domain/playback.ts
export const Playback = defineTaggedUnion({
  Idle: {},
  Starting: { messageId, startSeconds }, // asked for; its element has not begun playing
  Playing: { messageId, positionSeconds, maybeDurationSeconds },
  Paused: { messageId, positionSeconds, maybeDurationSeconds },
})
export const start, playing, paused, progressed, seek, ended, stop // each event about another note leaves the player as it is
export const maybeActiveId, isActive, isPlaying, positionSecondsOf // isPlaying: Starting or Playing
export const formatSeconds: (seconds: number) => string // '0:07', '1:23', '1:02:03'
```

```ts
// src/domain/chatFilter.ts
export const ChatFilter = Schema.Literals([
  'All',
  'Unread',
  'Groups',
  'Archived',
])
export const CHAT_FILTERS: ReadonlyArray<ChatFilter>
export const label: (filter: ChatFilter) => string
export const matches: (filter: ChatFilter, chat: Chat) => boolean // All: not archived; Unread: not archived and unreadCount > 0; Groups: not archived and kind Group; Archived: archived
export const matchesQuery: (
  query: string,
  name: string,
  maybePreview: Option<string>,
) => boolean // trimmed, case-insensitive substring over the name and the preview
```

```ts
// src/domain/session.ts (integrator)
export const Link = defineTaggedUnion({ Unlinked: {}, Linked: { me: Me } })
export const ConnectionSnapshot = defineTaggedUnion({
  Connecting: {},
  Handshaking: {},
  Pairing: {},
  Open: { me: Me },
  Closed: { code: Schema.Int, reason: Schema.String },
})
export const fromConnectionState: (state: ConnectionState) => ConnectionSnapshot
export const SessionState = defineTaggedUnion({
  Idle: {}, // the database is not ready, so no connection is wanted
  Connecting: { attempt: Schema.Int }, // the resource is being acquired: dialing and the Noise handshake
  Pairing: { attempt: Schema.Int }, // acquired; not linked; the server is handing out QR refs
  Opening: { attempt: Schema.Int }, // acquired; linked; waiting for the login to succeed
  Connected: { attempt: Schema.Int, me: Me },
  Reconnecting: {
    attempt: Schema.Int,
    code: Schema.Int,
    reason: Schema.String,
  }, // closed; a wait runs before the next attempt
  Expired: { attempt: Schema.Int }, // the QR refs ran out (408 while pairing); the person refreshes
  Replaced: { attempt: Schema.Int }, // 440: another client took the session; the person reconnects
  LoggedOut: {}, // 401/403/419: the credentials are being cleared; then Connecting again
  Failed: { attempt: Schema.Int, reason: Schema.String }, // acquiring failed (no socket, a bad handshake); the person retries
  Unlinking: { attempt: Schema.Int }, // the person unlinked: the client tells WhatsApp to remove this device over the connection it keeps
  Forgetting: {}, // no connection; the credentials, messages and chats are being wiped; then Connecting again, unlinked
})
export const start: (attempt: number) => SessionState // Connecting
export const next: (state: SessionState) => SessionState // Connecting with attempt + 1 (from any state; Idle → attempt 1)
export const applyAcquired: (
  state: SessionState,
  snapshot: ConnectionSnapshot,
  link: Link,
) => SessionState
export const applyConnection: (
  state: SessionState,
  snapshot: ConnectionSnapshot,
) => SessionState
// Pairing/Handshaking/Connecting while linked → Opening, unlinked → Pairing; Open → Connected;
// Closed: 515 → Connecting(attempt + 1); logged-out codes → LoggedOut; 440 → Replaced;
//   408 while Pairing → Expired; anything else → Reconnecting
export const applyAcquireFailure: (
  state: SessionState,
  reason: string,
) => SessionState
export const maybeRequirements: (
  state: SessionState,
) => Option<{ attempt: number }> // Some for Connecting, Pairing, Opening, Connected, Unlinking
export const isAcquired: (state: SessionState) => boolean // Pairing, Opening, Connected, Unlinking
export const isUnlinking: (state: SessionState) => boolean // Unlinking, Forgetting
export const startUnlink: (state: SessionState) => SessionState // Pairing/Opening/Connected → Unlinking { attempt }; an unlink under way unchanged; anything else → Forgetting
export const attemptOf: (state: SessionState) => Option<number>
export const RECONNECT_DELAY: Duration // 3 seconds
```

### The database and the session

Two Managed Resources in `src/managedResource.ts`, both built through one
module-level `Layer.MemoMap` (`src/whatsapp/database.ts` exports it), which
reference-counts what it builds: the database layer is built once and
survives every reconnection, because the `database` resource holds it.

- **`database`** (`Database` tag, `src/whatsapp/database.ts`; the value also
  holds `classification`, the `ClassificationStore`, and `settings`, the
  `SettingsStore`): requirements
  `Option<null>`, `Some` while this tab owns Robotina (see
  [One tab at a time](#one-tab-at-a-time)), so it is acquired once the tab
  lock is granted and released when another tab takes over. `acquire` builds
  `PgliteClient.layer({ dataDir: 'idb://robotina' })` over `databaseLock`
  (strict durability: PGlite's relaxed mode loses writes on a reload, which
  for credentials means pairing again) with `AuthStore.layerSql`,
  `MessageStore.layerSql` and `ChatStore.layerSql` on top, through the memo
  map in the resource scope, then reads the credentials: the value is
  `{ auth, messages, chats, link }` where `link` is `Linked { me }` when the
  credentials are `registered` with a `me`, else `Unlinked`. `DatabaseState`
  in the root Model: `Starting | Ready { link } | Failed { reason }`.
  `onAcquired` → `StartedDatabase { link }`, which also moves the session
  from `Idle` to `Connecting(1)` and tells the chat area
  (`Chat.informDatabaseReady`), so a thread opened at boot reads its page.
- **`session`** (`Session` tag, `src/whatsapp/session.ts`): requirements
  `Option<{ attempt }>` from `SessionState.maybeRequirements` while this tab
  owns Robotina (`None` otherwise), so a new
  attempt releases the old connection (the layer scope closes the socket) and
  dials again. `acquire` builds `WhatsAppClient.layerWebSocket` over the
  memoised database layer, `BrowserSocket.layerWebSocketConstructor`,
  `FetchHttpClient.layer` and `BrowserCrypto.layerSecureRandom`, forks the
  projector in the resource scope, and returns `{ client, snapshot }` with the
  connection's state at that moment. `onAcquired` →
  `StartedSession { snapshot }` → `SessionState.applyAcquired`.
  `onAcquireError` → `FailedStartSession { reason }`.

The root (`src/update.ts`) owns the lifecycle policy:

- `ChangedConnection { snapshot }` → `SessionState.applyConnection`. A
  `Reconnecting` result also issues `WaitBeforeReconnect { attempt }`
  (`RECONNECT_DELAY`), whose `CompletedWaitBeforeReconnect` moves to
  `Connecting(attempt + 1)` if the state is still that `Reconnecting`.
  A `LoggedOut` result issues `ResetCredentials` (`auth.clear`), whose
  completion sets `database.link` to `Unlinked` and starts the next attempt.
  An `Open { me }` snapshot also sets `database.link` to `Linked { me }`.
- `SucceededPairing { me }` → `database.link = Linked { me }`; the server
  then closes with 515 and the normal path reconnects.
- The chat page's `RequestedRefresh` and `RequestedReconnect` OutMessages
  → `SessionState.next`.
- `StartedSession`'s snapshot and every `ChangedConnection` are also folded
  into the chat page (`Chat.informSession`), so the link page
  resets its QR state when a new attempt starts and requests the pairing
  code again once the new connection is pairing.

### Unlinking

The person unlinks from the WhatsApp settings page, which asks first (a
confirmation `Dialog`) and then emits `RequestedUnlink`. The root owns the
rest, and only acts while the database is `Ready` with a `Linked` link:

- `SessionState.startUnlink`. A session that holds a client goes to
  `Unlinking { attempt }`: the `session` resource stays acquired for that
  attempt (requirements unchanged), `applyConnection` ignores the `Closed`
  that follows, and the `Logout { attempt }` Command runs: `Session.get` →
  `client.logout` (the `remove-companion-device` IQ, best effort, then the
  socket closes) → `shutdown`, which lets the projector fold the last
  events (bounded by `PROJECTOR_DRAIN_TIMEOUT`, 10 s) and then closes the
  client's own scope, ending every fiber the client runs (history
  downloads, app-state syncs), so nothing of this connection writes to the
  stores after the wipe. → `CompletedLogout
{ attempt }` or `FailedLogout { attempt, reason }`; both go on to
  `Forgetting` while the session is still that `Unlinking` (WhatsApp may
  not have heard, but the person asked to forget the account), and a late
  answer changes nothing. Any other state has no connection to
  tell WhatsApp over and goes straight to `Forgetting`; the confirmation
  dialog says so beforehand.
- `Forgetting` wants no connection, so the resource is released. Entering it
  issues `ForgetAccount`: `Database.get` → `auth.clear`, `messages.clear`,
  `chats.clear`, then `MediaCache.clear` (the held URLs revoked, the
  `robotina-media` cache deleted) → `CompletedForgetAccount` or
  `FailedForgetAccount { reason }`.
- `CompletedForgetAccount` sets the link `Unlinked`, tells the chat area
  (`ChatArea.informAccountForgotten`: no open thread, an empty directory,
  no sync progress) and starts the next attempt, which pairs and shows a
  QR code on both the WhatsApp page and `/chat`.
- `FailedForgetAccount` is `Failed { attempt: 0, reason }` with the link
  still `Linked`; unlinking again starts from `Forgetting`, and every wipe
  is idempotent.

The `session` value is `{ client, snapshot, shutdown }`. The client layer
and the projector are built in a scope forked from the resource scope;
`shutdown` closes it early, and the resource's release closes whatever is
left. The memo map counts the client scope as one more holder of the
database layer, so closing it leaves the database open.

A logout the phone asks for (`LoggedOut`) still only clears the
credentials, as before; the chats and messages stay until the next unlink.

### One tab at a time

Every tab used to open its own PGlite on `idb://robotina` (each keeps its
own memory and flushes it over the others') and its own WhatsApp
connection (which replaces the others', or pairs again as another device).
Now Robotina runs in one tab at a time, kept so by two Web Locks
(`src/whatsapp/tabLock.ts`):

- **`robotina-tab`** names the tab Robotina runs in. The **`tabLock`**
  Managed Resource (`TabLock` tag) asks for it with `ifAvailable`: granted
  → `GrantedTabLock { since }` (when it was granted); held by another tab
  → `DeniedTabLock`; no Web Locks or a rejected request →
  `FailedRequestTabLock { reason }`. It holds the lock until released, and
  its value's `lost` completes when another tab steals the lock.
  `evictOtherTab` steals it with `steal: true` and lets go at once.
- **`robotina-database`** is held for as long as PGlite is open:
  `databaseLock` is a layer under the PGlite client in the memoised database
  layer, built first and so released last, after PGlite closes. Nobody
  steals it. The WhatsApp client is built over that layer, so a tab opens
  the database and connects only while it holds this lock: a tab that takes
  over waits until the evicted tab has closed both, and so does a page whose
  restored Model wrongly says it runs Robotina. The same lock also orders a
  PGlite this page reopens after the memo map dropped the last one, because
  the memo map forgets an entry before its finalizers finish.

The root Model keeps `ownership: Ownership` (`src/domain/ownership.ts`):

```ts
Claiming | Owned { since } | Elsewhere | TakingOver | Failed { reason }
```

- The tab lock is wanted in `Claiming`, `Owned` and `Elsewhere`
  (`maybeLockRequirements`): `Elsewhere` keeps asking so that a Model
  restored after a dev reload (Foldkit restores every tab from the same
  preserved Model) checks the lock again. `TakingOver` and `Failed` want none.
- The database and the session are wanted only while `Owned`. `DeniedTabLock`,
  `FailedRequestTabLock` and `LostTabLock` (while `Owned`) put the database
  back to `Starting` and the session to `Idle`, so both resources are released
  and nothing reconnects; `GrantedTabLock` from any other state does the same
  before the database opens again, so a late Message from before cannot leave
  the session half started. A restored `Owned` granted again keeps what it
  restored.
- `ClickedUseHere` (only from `Elsewhere`: a second eviction would steal this
  tab's own lock) → `TakingOver` and `EvictOtherTab`, whose
  `CompletedEvictOtherTab` → `Claiming`, which asks for the lock again;
  `FailedEvictOtherTab { reason }` → `Failed`.
- The **`tabLock`** subscription, while `Owned`: `TabLock.get`, then `lost` →
  `LostTabLock`. Its dependency is `since`, so the grant a restored Model
  receives restarts the watch.

The view (`src/view.ts`) renders the app while `Claiming` or `Owned` and,
otherwise, `src/page/otherTab.ts` without the shell: the mark, "Robotina is
open in another tab", why this tab is idle, and a `Use here` button (disabled,
with a spinner, while `TakingOver`); `Failed` shows the reason and asks for a
reload. The document title is `Open in another tab | Robotina` (`Cannot run
here | Robotina` while `Failed`).

### Subscriptions

`src/subscription.ts` lifts three sources (`src/whatsapp/events.ts` does the
mapping):

- **`tabLock`**, while `Owned`: the takeover watch above.

- **`connection`**, while `SessionState.isAcquired`: `Session.get`, then
  `client.state.changes` (which emits the current state first) mapped through
  `ConnectionSnapshot.fromConnectionState` → `ChangedConnection`, merged with
  `client.events` filtered to `QrCode` → `ReceivedQrCode { qr }` and
  `PairingSuccess` → `SucceededPairing { me }`. The dependency is the
  attempt, so a new connection restarts the stream.
- **The chat page's own** (`Chat.subscriptions`, lifted from `chat`):
  `directory`, while the database is `Ready`: `Database.get`, then
  `chats.directory.changes` → `ChangedDirectory { directory }`; `events`,
  while the session is acquired: `client.events` → `ReceivedMessages
{ messages }` (`MessagesUpsert`, each `ChatMessage.fromStored`),
  `ChangedMessageStatus { key, status }`, `ReceivedHistoryChunk { chatJids,
isOnDemand, maybeProgress }`; `clock`, always: `Stream.tick(30 s)` read
  through `Clock` → `Ticked { nowSeconds }`.

A Command that needs the stores calls `Database.get`; one that needs the
connection calls `Session.get`. Both fail with `ResourceNotAvailable`
outside the acquired window and every Command maps that to its own
`Failed*` Message.

### The chat store and the projector

`src/whatsapp/chatStore.ts`:

```ts
export class ChatStoreError extends Schema.TaggedError<ChatStoreError>()('ChatStoreError', { reason: Schema.String, cause: Schema.optionalKey(Schema.Defect()) })
export class ChatStore extends Context.Service<ChatStore, {
  readonly directory: SubscriptionRef<Directory> // the current snapshot; `.changes` for the UI
  update(change: (directory: Directory) => Directory): Effect<Directory, ChatStoreError> // one at a time: applies, persists what changed, publishes
  readonly clear: Effect<void, ChatStoreError>
}>()('@robotina/web/ChatStore') {
  static readonly layerMemory: Layer<ChatStore>
  static readonly layerSql: Layer<ChatStore, ChatStoreError, SqlClient.SqlClient> // creates the tables, loads the directory while building
}
```

Tables, dialect-neutral like the package's: `app_chats(jid TEXT PRIMARY KEY,
data TEXT)`, `app_contacts(jid TEXT PRIMARY KEY, data TEXT)`,
`app_lid_mappings(lid TEXT PRIMARY KEY, pn TEXT)`, `app_me(id TEXT PRIMARY
KEY, data TEXT)` with one row. `data` is the record's JSON
(`Schema.fromJsonString`). `update` persists only what changed: the
reducers build records with `Record.set`, so an entry whose reference is
unchanged was untouched, and the rest is upserted or deleted in one
transaction. A memory layer has the same behaviour without the SQL.

`src/whatsapp/projector.ts` exports `run(client, chats): Effect<void>`,
which consumes `client.events` until the stream ends and folds each event
into the store: `HistorySync` → `applyHistoryChunk`; `MessagesUpsert` →
`applyMessages` (every `fromStored` that decodes); `MessageStatusUpdate` →
`applyStatus`; `AppStateSync` → `applyActions` over the changes' actions;
`PairingSuccess` → `withMe`. A store failure is logged and the next event is
processed. Before the first event it folds the duplicate chats a directory
kept before their numbers were known (`foldDuplicateChats`) and looks up, in
the client's `lid-mapping` keys (`${lidUser}_reverse` → the number), the
number of every chat still filed under a LID, applying what it finds as
`LidMapping` actions; it looks again after each `HistorySync` and
`MessagesUpsert`. The session resource forks it in its scope, so it lives
as long as the connection.

### The chat area (`src/page/chat/page.ts`)

A Submodel the root holds from boot (`chat`) and keeps across visits, so the
directory is in hand on every route (the shell's unread badge reads it) and
the link page follows the session before the area is first shown:

```ts
export const Model = Schema.Struct({
  link: Link.Model,
  list: List.Model,
  maybeThread: Schema.Option(Thread.Model), // the open chat's, replaced when the jid changes
  directory: Directory, // the last snapshot from the store
  nowSeconds: Schema.Int,
  maybeSyncProgress: Schema.Option(Schema.Int), // the last initial-sync chunk's percentage, cleared at 100
})
export const Message = defineMessageUnion({
  GotLinkMessage, GotListMessage, GotThreadMessage,
  ChangedDirectory: { directory }, ReceivedMessages: { messages }, ChangedMessageStatus: { key, status },
  ReceivedHistoryChunk: { chatJids, isOnDemand, maybeProgress }, Ticked: { nowSeconds }, CompletedMarkChatRead: { jid }, FailedMarkChatRead: { jid, reason },
})
export const OutMessage = defineTaggedUnion({ RequestedRefresh: {}, RequestedReconnect: {} })
export const init: () => Model
export const update: (model, message) => Update.ReturnWithOutMessage<Model, Message, OutMessage, DatabaseService | SessionService>
export const receiveQrCode: (model: Model, qr: string) => Update.Return<…> // → Link.receiveQrCode; a parent never builds a child's Message
export const enterRoute: (model: Model, route: ChatRoute, isDatabaseReady: boolean) => Update.Return<…> // opens the thread for ChatThread { jid, message } under Directory.canonicalJid with its aliases (Thread.boot when the database is ready, Thread.init otherwise), marks it read (MarkChatRead → ChatStore.update(Directory.markRead)), sends the thread to the message when the address names one (an open thread too), closes it for Chat
export const informDatabaseReady: (model: Model) => Update.Return<…> // a thread opened before the database was ready reads its first page (Thread.ensureLoaded) and is marked read in the store
export const informSession: (model: Model, session: SessionState) => Update.Return<…> // Connecting → Link.informConnecting; Pairing → Link.informPairing
export const unreadCount: (model: Model) => number // Directory.unreadTotal over the snapshot and the clock, for the shell's badge
export const subscriptions // directory, events, clock (above)
export type ViewInputs = Readonly<{ route: ChatRoute; database: DatabaseState; session: SessionState }>
export const view: Submodel.View<Model, Message, ViewInputs>
```

`ChatRoute` is `AppRoute.subset(['Chat', 'ChatThread'])`. The view:

- `database` `Starting`: a centred `Spinner` with "Opening your chats…";
  `Failed`: an `Alert` with the reason.
- `database.link` `Unlinked` (and the session not `Connected`): the link
  page, centred.
- `Linked`: a two-pane layout filling the main area (`h-full`): the list
  column (`w-full md:w-80 lg:w-96`, a right border) and the thread beside
  it. On `Chat` the thread pane shows an `Empty` ("Select a chat to start
  reading"); below `md` only one pane shows, the list on `Chat` and the
  thread on `ChatThread`. A thin status line above the list says
  "Connecting…", "Reconnecting…", "Open elsewhere. Reconnect?" (a button →
  `RequestedReconnect`), or nothing while `Connected`. While
  `maybeSyncProgress` is `Some`, the list shows "Syncing your chats" with a
  `Progress` bar.

### The link page (`src/page/chat/link/page.ts`)

```ts
export const QrDisplay = defineTaggedUnion({
  Waiting: {}, // no code for this connection yet
  Showing: {
    data: Schema.String,
    index: Schema.Int,
    secondsRemaining: Schema.Int,
    lifetimeSeconds: Schema.Int,
  },
})
export const PairingCode = defineTaggedUnion({
  Idle: {},
  Requesting: { phoneNumber: Schema.String },
  Issued: { phoneNumber: Schema.String, code: Schema.String },
  Renewing: { phoneNumber: Schema.String }, // a refresh is under way; the code is requested again once the connection pairs
  Failed: { phoneNumber: Schema.String, reason: Schema.String },
})
export const Model = Schema.Struct({
  qr: QrDisplay,
  phoneNumber: Field(Schema.String),
  pairingCode: PairingCode,
  copyStatus: CopyStatus,
  isPhonePanelOpen: Schema.Boolean,
})
export const Message = defineMessageUnion({
  Ticked: {},
  ClickedRefresh: {},
  UpdatedPhoneNumber: { value },
  ClickedGetCode: {},
  SucceededRequestPairingCode: { phoneNumber, code },
  FailedRequestPairingCode: { phoneNumber, reason },
  ClickedCopyCode: {},
  SucceededCopyPairingCode: {},
  FailedCopyPairingCode: {},
  ToggledPhonePanel: { isOpen },
})
export const OutMessage = defineTaggedUnion({ RequestedRefresh: {} })
export const update: (
  model,
  message,
) => Update.ReturnWithOutMessage<Model, Message, OutMessage, SessionService>
export const receiveQrCode: (
  model: Model,
  qr: string,
) => Update.Return<Model, Message, SessionService> // the root hands every code over
export const informConnecting: (
  model: Model,
) => Update.Return<Model, Message, SessionService> // qr → Waiting; Requesting/Issued/Failed → Renewing (the number is kept)
export const informPairing: (
  model: Model,
) => Update.Return<Model, Message, SessionService> // Renewing → Requesting with the RequestPairingCode Command
export const subscriptions // countdown: Stream.tick(1 s) → Ticked, only while qr is Showing
export type ViewInputs = Readonly<{ session: SessionState }>
export const view: Submodel.View<Model, Message, ViewInputs>
```

Behaviour:

- The first QR of a connection lives `QR_LIFETIME_FIRST_SECONDS` (60, the
  package's `qrTimeout`), the later ones `QR_LIFETIME_NEXT_SECONDS` (20).
  `receiveQrCode` sets `Showing` with the next index and the matching
  lifetime; `Ticked` counts down and stops at 0 (the next code is on its
  way; the bar shows empty and the caption "Getting a new code…").
- `ClickedRefresh` emits `RequestedRefresh`; the root starts a new attempt
  and calls `informConnecting`, so the QR shows `Waiting` with a `Spinner`
  until the new connection's first code.
- `ClickedGetCode` validates the number (digits only, 7 to 15, after
  stripping `+`, spaces, dashes and parentheses) and issues
  `RequestPairingCode { phoneNumber }` (`Session.get` →
  `client.requestPairingCode`), which the server only answers while the
  connection is pairing; outside that window the Command fails and the
  state is `Failed` with "Not ready to pair yet. Refresh and try again."
- The view is one `Empty` centred in the pane (`Empty.media` holds the QR as
  an `h.svg` of `uqr`'s matrix, `role="img"`, labelled; `Empty.title` "Link
  Robotina to your WhatsApp"; `Empty.description` the three steps in one
  sentence), then a `Progress` bar ("The code refreshes in · 42s") and a
  `Refresh` button (`Icon.refreshCw`), then a `Disclosure` "Link with phone
  number instead" holding the `InputGroup` (type `tel`, a `+` addon), a
  `Get code` button, and the issued code as eight `Kbd` boxes with a dash in
  the middle and a `Copy` button. `Expired`, `Failed`, `Replaced` and
  `Reconnecting` sessions replace the QR with an explanation and the one
  button that applies (`Refresh`, `Try again`, `Reconnect`).

### The chat list (`src/page/chat/list/page.ts`)

```ts
export const Model = Schema.Struct({ query: Schema.String, filter: ChatFilter })
export const Message = defineMessageUnion({
  UpdatedQuery: { value },
  ClickedClearQuery: {},
  SelectedFilter: { filter: ChatFilter },
  CompletedFocusSearch: {},
})
export const update: (model, message) => Update.Return<Model, Message>
export const focusSearch: (model: Model) => Update.Return<Model, Message> // the FocusSearch Command (Dom.focus)
export type ViewInputs = Readonly<{
  directory: Directory
  maybeSelectedJid: Option<ChatJid>
  nowSeconds: number
  maybeSyncProgress: Option<number>
}>
export const view: Submodel.View<Model, Message, ViewInputs>
```

The column: a header ("Chats"), the search `InputGroup` (a `search` icon,
a clear button while the query is not empty), the filter chips (a
`Toggle.group` of `Toggle`s, outline, size `sm`, `aria-pressed` on the
active one), the sync progress when some, and the rows as an `Item.group`
inside a scrolling region (`VirtualList.className` for the look, plain
scrolling for now: a row per chat, keyed by jid). A row is an `h.a` to
`chatThreadHref(jid)` styled with `Item.className({ size: 'sm', isLink:
true })`, `aria-current="page"` and `data-selected` when it is the open
chat: the `Avatar` (initials of the name; `Icon.users` for a group), the
name (bold while unread), the preview (`You: ` prefix when from me, the
status ticks before it for a sent message, `previewText`), the time
(`listLabel`) and a `Badge` with the unread count (secondary while muted),
`Icon.bellOff` while muted, `Icon.pin` while pinned. Chats are
`Directory.sortedChats` filtered by `ChatFilter.matches`; an empty result
says "No chats match" or, with an empty directory, "Your chats will appear
here once the phone has sent them".

A query or a classifier filter turns the list into results over the whole
store; see "Searching the messages".

### The thread (`src/page/chat/thread/page.ts`)

```ts
export const SendState = defineTaggedUnion({
  Idle: {},
  Sending: {},
  Failed: { reason: Schema.String },
})
export const Model = Schema.Struct({
  thread: Thread,
  list: VirtualList.Model,
  draft: Schema.String,
  send: SendState,
  media: Schema.Record(Schema.String, MediaState), // by `idOf(key)`
  playback: Playback,
})
export const Message = defineMessageUnion({
  GotListMessage: { message: VirtualList.Message },
  CompletedLoadMessages: {
    chatJid,
    maybeBefore: Schema.Option(Schema.Int),
    messages: Schema.Array(ChatMessage),
  },
  FailedLoadMessages: { chatJid, reason },
  CompletedRequestHistory: { chatJid, before: Schema.Int },
  FailedRequestHistory: { chatJid, reason },
  ClickedRetryOlder: {},
  UpdatedDraft: { value },
  PressedComposerEnter: {},
  ClickedSend: {},
  SucceededSendText: { message: ChatMessage },
  FailedSendText: { reason },
  SucceededDownloadMedia: { messageId, url },
  FailedDownloadMedia: { messageId, reason },
  CompletedFindMedia: { messageId, maybeUrl }, // a video the browser holds, or None
  ClickedDownloadMedia: { messageId },
  ClickedRetryMedia: { messageId },
  FailedShowMedia: { messageId, url }, // an <img>, a <video> or the <audio> could not load the URL
  ClickedPlayNote: { messageId },
  ClickedPauseNote: { messageId },
  UpdatedNotePosition: { messageId, positionSeconds },
  StartedNotePlayback: { messageId }, // the PlayNote Mount relays the element's events
  PausedNotePlayback: { messageId, positionSeconds },
  ProgressedNotePlayback: { messageId, positionSeconds, maybeDurationSeconds },
  EndedNotePlayback: { messageId },
  FailedNotePlayback: { messageId, reason },
  CompletedPauseNote: {},
  CompletedResumeNote: {},
  CompletedSeekNote: {},
})
export const init: (chatJid: ChatJid, aliases?: ReadonlyArray<ChatJid>) => Model
export const boot: (chatJid: ChatJid, aliases?: ReadonlyArray<ChatJid>) => Update.Return<Model, Message, Requirements> // init + LoadMessages for the first page
export const ensureLoaded: (model: Model) => Update.Return<…> // the first page for a thread still Unknown; nothing otherwise
export const update: (
  model,
  message,
) => Update.Return<Model, Message, DatabaseService | SessionService>
// The chat area hands the client's events over through these, never by building a thread Message:
export const receiveMessages: (model, messages: ReadonlyArray<ChatMessage>) => Update.Return<…>
export const applyStatus: (model, key: MessageKey, status: DeliveryStatus) => Update.Return<…>
export const receiveHistoryChunk: (model, chatJids: ReadonlyArray<ChatJid>, isOnDemand: boolean) => Update.Return<…>
export type ViewInputs = Readonly<{
  chat: Chat
  directory: Directory
  session: SessionState
  nowSeconds: number
}>
export const view: Submodel.View<Model, Message, ViewInputs>
```

Behaviour:

- `LoadMessages { chatJid, chatJids, maybeBefore }`: `Database.get` →
  `messages.list(jid, { limit: PAGE_SIZE, before })` for every address in
  `Thread.jidsOf` (the chat and its LIDs), merged newest first and cut to
  one page → every `fromStored` → `CompletedLoadMessages`. `RequestHistory`
  names the chat by the oldest message's own `remoteJid`. The first page scrolls the list to
  the end (`initialScroll: End`, `followEnd` so a live message keeps the view
  at the bottom when it already was).
- Scrolling up: the page watches the `VirtualList.Message.ObservedContainerScroll`
  it folds; when `scrollTop < LOAD_OLDER_THRESHOLD_PX` (120) and
  `Thread.canLoadOlder`, it issues `LoadMessages` with `before` the oldest
  loaded timestamp and marks the thread `Loading`. A full page → `Available`.
  A short page → `RequestHistory { chatJid, oldestMessage }`
  (`Session.get` → `client.requestHistory({ chatJid, oldestMessage, count:
PAGE_SIZE })`) and `AskingPhone`, with `WaitForHistoryAnswer` (30 s)
  running beside it. When an on-demand `ReceivedHistoryChunk` names this
  chat, `LoadMessages` runs again with the same `before`; a page that
  brings nothing new → `Exhausted`. A failed request, or a wait that ends
  before the phone answers → `Failed` with a `Try again` link in the top
  row. A request refused because the connection is down leaves the thread
  `StoreDry`; the area's `informSession(Connected)` → `informConnected`
  asks again. After a prepend, `VirtualList.informItemsChanged`
  keeps the row that was in view where it is.
- `receiveMessages` appends the chat's messages (`appendLive`);
  `applyStatus` updates the ticks.
- The composer: a `Textarea` (one row, grows to four) and a send `Button`
  (`Icon.send`); Enter sends, Shift+Enter breaks the line. `SendText` →
  `client.sendText(chatJid, text)` → `SucceededSendText { message }`
  (`fromStored` of the returned message, appended) or `FailedSendText`.
  While `session` is not `Connected` the composer is disabled with the
  reason as its description.
- The view: a header (the back link to `chatRouter()` below `md`, the
  `Avatar`, the name from `Directory.chatName`, a second line with the
  formatted number for a person, "Group" for a group), the `VirtualList` of
  `Thread.rows` (`Day` rows centred, `Message` rows as bubbles: mine on the
  right in `bg-primary`, theirs on the left in `bg-muted`, the sender's
  `senderName` above a group message, the clock and the status ticks for
  mine; photos, videos, GIFs, stickers and audio as below, documents as an
  icon and `previewText`; `System` rows centred and muted), a top row that says
  "Loading…", "Asking your phone for older messages…" or the failure, and
  the composer.

#### Media

Photos, videos, GIFs, video notes, stickers and audio show their media;
documents stay a line of text.

- **Downloading.** Every message that enters the thread (a page, a live
  message) and `showsMedia` gets `MediaState.Loading` and a
  `DownloadMedia { messageId, key, maybeBrokenUrl }`, newest first since the
  list opens at the end. A video (`downloadsOnRequest`), which can weigh
  tens of megabytes, gets `FindMedia { messageId, key }` instead: the
  `MediaCache` answers with a URL it holds or reads back from the Cache API,
  and downloads nothing → `CompletedFindMedia { maybeUrl }`, `Ready` or
  `NotDownloaded`. `ClickedDownloadMedia` on a `NotDownloaded` video is
  `DownloadMedia`; `informConnected` leaves those videos alone. The Command asks the `MediaCache` (an app-lifetime
  `resources` Layer) for an object URL: one it holds, else the bytes from the
  Cache API (`robotina-media`, one entry per message, the mimetype as its
  `Content-Type`), else `Database.get` → `messages.get(key)` → the media's
  mimetype → `Session.get` → `client.downloadMedia(stored)` (which asks the
  phone to upload media the CDN dropped), stored and then held. At most three
  downloads run at once; the 200 most recently used URLs are held and the
  rest revoked. Before downloading it refuses what the browser cannot show:
  a sticker that is not an image (an animated Lottie sticker), and audio or
  video whose mimetype `canPlayType` rejects ('Cannot be played in this
  browser'). → `SucceededDownloadMedia` (Ready)
  or `FailedDownloadMedia`: `Not connected` becomes `AwaitingConnection`,
  which `informConnected` downloads again; anything else is `Failed` with a
  short reason ('No longer on your phone', 'Your phone did not answer',
  'Could not download', 'Cannot be shown here', 'Not available') and a
  `Try again` button. A result for media that is no longer `Loading` changes
  nothing.
- **A URL that does not load.** An `<img>` or `<video>` error, or the audio
  element's, is `FailedShowMedia { messageId, url }`: the media downloads again with
  that URL as `maybeBrokenUrl`. A URL the cache still holds means the bytes
  are broken: the cache drops them and the media fails with 'Cannot be shown
  here'. Any other URL (revoked to make room, or made by the page before a
  dev reload) is simply replaced.
- **Photos** fill their bubble (`p-1`) in a box `MediaSize.fit` computes from
  the message's size (at most 260 × 320, at least 120 × 96; 260 × 195 when
  the message has none), so the row does not grow when the image arrives;
  the image covers the box and links to itself in a new tab. The caption
  sits under it. While loading, a `Skeleton` with the photo icon; waiting
  and failed states say so in the box.
- **Thumbnails.** A photo or a video whose message carries an inline
  thumbnail shows it behind its box until the media shows: covering the
  box, blurred since it is tiny, with a spinner while loading, and the
  waiting and failed notices on a card so they read on any picture. A
  video not downloaded yet is its thumbnail under the Download button.
- **Videos and GIFs** fill their bubble in the same box as a photo, with the
  caption under it. A GIF (`isGif`, an MP4 the sender's phone plays as a
  GIF) is a `<video>` that plays on its own, looping and muted, and covers
  the box. A video shows the browser's controls (`preload="metadata"`, so
  its first frame), contained in the box. Until the media shows, a pill in
  the corner says "GIF" or the video's length, and a `NotDownloaded` video
  has a round Download button in the middle of the box.
- **Stickers** stand on the page without a bubble, 128 px square, with the
  clock and ticks on a small pill under them.
- **Video notes** (`isVideoNote`) stand on the page the same way, as a
  224 px circle with the video covering it, and download on request like a
  video. A pill at the foot of the circle shows the length, or the position
  while the note is on. A downloaded note shows its first frame and a round
  Play button; it plays through the thread's note player (below), in its
  own circle, so a voice note and a video note never play together. While
  it plays, a click on the circle pauses it, and so does the Pause button
  that shows on hover and on focus.
- **Audio** is a player in the bubble: a round play/pause button (a spinner
  while loading, a retry button when failed), the waveform as 36 bars
  (`Waveform.levels`; a plain track for audio without one) with the played
  part in the strong colour, and a transparent range input over it that
  seeks and gives the player a keyboard. Under it, the position while the
  note is on and its length otherwise, or the reason it cannot play.
- **Playing.** `playback` names the one note on, audio or a video note,
  and one element is its player (id `chat-note-player`, which `PauseNote`,
  `ResumeNote` and `SeekNote` find it by). For audio it is the thread's one
  `<audio>` element, outside the list so a note plays on while its row
  scrolls out of the virtual window, keyed by the active note and present
  while `playback` names audio whose media is `Ready`. For a video note it
  is the `<video>` in its circle, keyed apart from the still one, so the
  note that comes on gets a fresh element; it stops when its row leaves the
  virtual window and goes on from where it was when the row comes back.
  `ClickedPlayNote` starts a note (`Starting`, from 0) in place of
  any other, or resumes the paused one (`ResumeNote`); `ClickedPauseNote`
  is `PauseNote`; `UpdatedNotePosition` seeks the active note
  (`SeekNote`) or starts another from there. The `PlayNote` Mount
  (`Mount.defineStream`) listens to the element, puts it at `startSeconds`
  and plays it when `isPlaying` (`Playback.isPlaying` when it entered the
  page; never in a render time travel installs), and relays
  `playing`, `pause`, `timeupdate`/`durationchange`, `ended` and `error`;
  those Messages, not the clicks, move `playback`. The end leaves the note
  paused at 0; a play the browser refuses leaves the player `Idle`.

### Names

The phone decides what a person is called: the address book name reaches
the browser as a `Contact` action in the app state and as `name` on a
history contact, and `Contact.displayName` prefers it. A person who is not
in the address book is shown by the name they chose for themselves (the
push name, `notify` in history and `pushName` on a message), then by a
verified business name, then by the number. LID chats are resolved to the
phone-number contact through `Directory.lidToPn`, fed by the history's
mappings and the app state's `LidMapping` and `Contact` actions.

## Classification

The plan and the spike behind it are in [`CLASSIFICATION.md`](./CLASSIFICATION.md);
this section holds what the first slice built and the contracts it added.
Robotina scores every incoming message with text against the enabled
classifiers (questions the person writes in the Classifiers area), with the kev 0.6B decision model on the shared engine, and
files one `Verdict` per message and classifier.

- **Domain** (`src/domain/`): `Classifier` (`id`, `name`, `question`,
  `kind: Choice { options } | Score { levels } | YesNo { maybeYes, maybeNo }`,
  `isEnabled`, `showsInChat`, `version`, `updatedAt`) with `toDecision`
  (classify, rate, probability) and `toDecisions` (the enabled ones keyed by
  id); `Verdict` (`chatJid`, `messageId` = `ChatMessage.idOf`, `timestamp`,
  `classifierId`, `version`, `modelId`, `answer`, `decidedAt`) with
  `Answer = Choice | Score | YesNo`, `labelOf`, `strengthOf` (the
  probability of the answer shown) and `fromOutcome` (a settled decision's
  outcome as the kind expects it); `ClassificationInput` (`Input = { chat:
{ name, kind }, earlier: [{ from, text }], message: { from, text, sentAt } }`,
  `isEligible`: incoming, person or group chat, with text; `textOf`: text,
  captions, file names; `build`; `trim` to a budget, oldest context first);
  `ClassificationState = Off { reason } | Idle | Working { pending } | Failed { reason }`.
- **The store** (`src/classification/store.ts`): `ClassificationStore`, the
  fourth store of the database resource (`Database.classification`), over
  `app_classifiers(id, data)`, `app_classification_queue(chat_jid,
message_id, key, timestamp, attempts, maybe_error)` and
  `app_verdicts(chat_jid, message_id, classifier_id, version, timestamp,
label, strength, data)`. `classifiers` is a `SubscriptionRef`;
  `enqueue` adds jobs (`ON CONFLICT DO NOTHING`) and wakes `awaitWork`;
  `dequeue(limit)` hands out the oldest jobs under `MAX_ATTEMPTS` (3);
  `settle(job, verdicts)` writes the verdicts and deletes the job in one
  transaction and publishes them on `verdicts`; `fail(job, reason)` counts
  an attempt; `verdictsOf(messageIds)`; `clear` forgets jobs and verdicts
  (the account wipe calls it) but keeps the classifiers. `FIXTURE_CLASSIFIERS`
  (the spike's three) are what the tests save; nothing is seeded.
- **The projector** enqueues the eligible messages of every `MessagesUpsert`
  after folding it into the directory (`Projector.run` takes the store).
- **The worker** (`src/classification/worker.ts`) is a root subscription,
  not a Managed Resource: `Worker.start(engine, database)` is a stream of
  `ClassificationState` the root runs while the tab owns Robotina and the
  engine and the database are `Ready` (`ChangedClassification { state }` →
  `model.classification`). It waits (checking every `IDLE_WAIT`, 10 s)
  until `client.isCached` says kev 0.6B is downloaded, builds
  `TransformersDecisionModel.layer` over the engine's client (the model
  stays resident for the stream's life), then loops: no enabled
  classifier → `Off`; else report `Working { pending }` or `Idle`, take a
  batch of `BATCH_SIZE` (8) jobs, and for each read the message and up to
  `CONTEXT_MESSAGES` (12) bubbles before it, build and trim the `Input`
  (`CHARACTER_BUDGET`, 8,000 characters), `DecisionModel.decideSettled`
  over `toDecisions`, and `settle`; a failure marks the job and moves on.
  An empty batch waits on `awaitWork`. The queue is the worker's whole
  state, so a tab closed mid-run loses nothing and a restart is harmless.
- **The shell** shows a third status icon (`Icon.scale`, grey off, brand
  idle, pulsing while working, red failed) with `ClassificationState.describe`
  in its tooltip, announced with the other two.
- **The thread** keeps `verdicts: Record<messageId, Array<Verdict>>`: a
  page's verdicts ride with it (`LoadMessages` reads `verdictsOf` the
  incoming messages and `CompletedLoadMessages` carries `verdicts`), and
  the chat area's `verdicts` subscription (the store's stream, while the
  database is ready) reaches the open thread through `receiveVerdicts`.
  The chat area also keeps `classifiers` (its `classifiers` subscription)
  and passes them to the thread's `ViewInputs`; a bubble shows one `Badge`
  per classifier with `showsInChat` that has a verdict (`Área: ventas 86%`,
  the distribution as the title), and `Row.estimatedHeightPx` takes
  whether a row has chips.

### The Classifiers section

The second slice (`CLASSIFICATION.md`, milestone 2) replaces the fixture
with the person's own questions: the store starts empty, and the settings
area gains a **Classifiers** section at `/settings/classifiers` with the
list and the editor. What it added to the modules above:

- **`Classifier`** gains `KindTag` (`'Choice' | 'Score' | 'YesNo'`, the
  `_tag` of a `Kind`) with `KIND_TAGS`, `tagOf`, `tagLabel` (`One of a
list`, `A level on a scale`, `Yes or no`) and `tagDescription` (one
  sentence each); `MIN_OPTIONS` (2) and `MAX_LEVELS` (5);
  `isCatchAllLabel` (`other`, `otro`, `none`, `ninguno`, …);
  `isSameDefinition(a, b)` (question and kind equal, so a verdict of one is
  valid for the other); `byName`. `toDecisions` no longer filters: it takes
  whatever it is given, and the worker passes `enabledOf` the classifiers.
- **`Verdict`** gains `Bar = { label, probability }` and `distribution(answer,
kind)`: the whole distribution in the kind's order (the options as
  listed, the levels lowest first, `yes` then `no`), unknown labels
  appended; `maybeConfidence` (a choice's or a scale's) and `maybeRating`
  (a scale's expected level).
- **`ClassifierDraft`** (`src/domain/classifierDraft.ts`): what the editor
  holds.

  ```ts
  export const ListKind = Schema.Literals(['Choice', 'Score']) // the kinds that list options
  export const OptionDraft = Schema.Struct({ label, description }) // both plain strings
  export const Draft = Schema.Struct({
    name,
    question,
    kind: KindTag, // the kind being edited; every kind's fields are kept
    options: Schema.Array(OptionDraft), // a choice's
    levels: Schema.Array(OptionDraft), // a scale's, lowest first
    yes,
    no, // what a yes and a no look like
    isEnabled,
    showsInChat,
  })
  export const Direction = Schema.Literals(['Up', 'Down'])
  export const empty: () => Draft // Choice, 2 empty options, 3 empty levels, enabled, shown in chat
  export const fromClassifier: (classifier) => Draft
  export const listOf: (draft, kind: ListKind) => ReadonlyArray<OptionDraft>
  export const maybeListKind: (draft) => Option<ListKind> // None for YesNo
  export const canAddOption: (draft, kind) => boolean // a scale stops at MAX_LEVELS
  export const canRemoveOption: (draft, kind) => boolean // never below MIN_OPTIONS
  export const setName, setQuestion, selectKind, setLabel(draft, kind, index, value), setDescription(draft, kind, index, value),
    addOption(draft, kind), removeOption(draft, kind, index), moveOption(draft, kind, index, direction), setYes, setNo, setEnabled, setShowsInChat
  export const Issue = defineTaggedUnion({ MissingName, MissingQuestion, TooFewOptions { kind, minimum }, TooManyLevels { maximum }, MissingLabel { kind, index }, DuplicateLabel { kind, index, label } })
  export const issues: (draft) => ReadonlyArray<Issue> // for the selected kind only; labels compared trimmed and case-insensitively
  export const isValid: (draft) => boolean
  export const describeIssue: (issue) => string
  export const Warning = defineTaggedUnion({ CatchAllLabel { kind, index, label } })
  export const warnings, describeWarning
  export const toKind: (draft) => Kind // trimmed; empty descriptions become None
  export const toClassifier: (draft, id, maybeExisting: Option<Classifier>, nowSeconds) => Classifier // version 1 when new; existing.version + 1 when the question or the kind changed, else kept
  export const changesDefinition: (draft, existing) => boolean // whether saving bumps the version
  ```

- **`ClassifierSample`** (`src/domain/classifierSample.ts`): `Sample = {
text, context }` (the message to judge and the earlier messages, one per
  line as `from: text`); `empty`, `hasText`, `CONTACT` (`Contact`, the
  sample's sender) and `CHAT_NAME`; `parseContext` (blank lines skipped, a
  line without a sender is the contact's, `You:` / `yo:` / `me:` is `YOU`);
  `toInput(sample, sentAt)`, the `Input` the model reads, so the panel
  shows what the worker would score.
- **The store** gains `saveClassifier(classifier)` (upsert by id),
  `deleteClassifier(id)` (the row and its verdicts), `staleCounts` (id →
  verdicts from a version before the classifier's; ids without any
  absent) and `requeueStale(id)` (queues the messages whose verdict for
  that classifier is stale; how many). `app_verdicts` gains a `key` column
  (the job's `MessageKey` as JSON, added with `ALTER TABLE … IF NOT
EXISTS`), so a stale verdict can name its message again; a row from
  before the column is re-keyed from its chat and message id. The fixture
  is no longer seeded: an empty table stays empty.
- **The worker** exports `isModelCached(engine, modelId)`, `decideOnce(engine,
modelId, input, classifiers)` (loads the model for the call and scores the
  classifiers given, enabled or not: the try-it panel's way to run an
  unsaved definition) and `MODEL_NOT_DOWNLOADED`, the `Off` reason the
  Classifiers page recognises.

#### The page (`src/page/classifiers/page.ts`, classifiers task)

```ts
export const Target = defineTaggedUnion({ New: {}, Existing: { id } }) // what the route asks the editor to open
export const Loaded = defineTaggedUnion({
  Idle: {},
  Loading: {},
  Loaded: { classifiers: Schema.Array(Classifier), staleCounts: Schema.Record(Schema.String, Schema.Int) },
  Failed: { reason },
})
export const Notice = defineTaggedUnion({ Queued: { id, count }, Failed: { reason } })
export const Model = Schema.Struct({
  loaded: Loaded,
  maybeTarget: Schema.Option(Target), // from the route
  maybeEditor: Schema.Option(Editor.Model), // built from the target once the list is loaded
  busy: Schema.Array(ClassifierId), // an enable toggle or a re-run in flight
  maybeNotice: Schema.Option(Notice),
})
export const Message = defineMessageUnion({
  GotEditorMessage: { message: Editor.Message },
  ToggledEnabled: { id, isEnabled },
  ClickedRerun: { id },
  ClickedRetryLoad: {},
  ClickedDismissNotice: {},
  CompletedLoadClassifiers: { classifiers, staleCounts },
  FailedLoadClassifiers: { reason },
  CompletedUpdateClassifier: { classifier },
  FailedUpdateClassifier: { id, reason },
  CompletedRequeueStale: { id, count },
  FailedRequeueStale: { id, reason },
})
export const OutMessage = defineTaggedUnion({ RequestedNavigate: { href } })
export const init: () => Model
export const update: (model, message) => Update.ReturnWithOutMessage<Model, Message, OutMessage, DatabaseService | EngineService>
export const enterRoute: (model, route: ClassifiersRoute) => Update.Return<…> // sets the target, syncs the editor, issues LoadClassifiers
export const refresh: (model) => Update.Return<…> // LoadClassifiers again; the root calls it when the database becomes ready while the section is shown
export const classifiersOf: (model) => ReadonlyArray<Classifier>
export type ViewInputs = Readonly<{ route: ClassifiersRoute; classification: ClassificationState; engine: EngineState }>
export const view: Submodel.View<Model, Message, ViewInputs>
```

- **Commands**: `LoadClassifiers` (`Database.get` →
  `SubscriptionRef.get(classification.classifiers)` and
  `classification.staleCounts` → `CompletedLoadClassifiers` or
  `FailedLoadClassifiers`; `ResourceNotAvailable` reads "The database is
  not open yet."); `UpdateClassifier { classifier }` (`saveClassifier` →
  `CompletedUpdateClassifier` or `FailedUpdateClassifier`; the enable
  toggle, which never bumps the version); `RequeueStale { id }`
  (`requeueStale` → `CompletedRequeueStale { id, count }` or
  `FailedRequeueStale`).
- **The editor is synced from the target and the list**: after
  `enterRoute` and after `CompletedLoadClassifiers`, a target `New` builds
  `Editor.init(Source.New())` unless an editor for `New` is already open;
  a target `Existing { id }` builds `Editor.init(Source.Existing {
classifier })` from the loaded list unless an editor for that id is
  already open (so a reload of the list never discards edits); an id the
  list does not hold leaves `maybeEditor` `None` and the view says the
  classifier no longer exists, with a link to the list; no target closes
  the editor. The editor's `Saved { classifier }` replaces or adds the
  classifier in `loaded`, emits `RequestedNavigate` to the list and issues
  `LoadClassifiers` again, so the stale count of a classifier whose
  version was bumped shows at once. `Deleted { id }` removes it from
  `loaded` and navigates to the list.
- **`ToggledEnabled`** updates the classifier in `loaded` at once, adds the
  id to `busy` and issues `UpdateClassifier`; the result (or a failure,
  which restores the previous value and shows a `Failed` notice) takes it
  out of `busy`. **`ClickedRerun`** adds the id to `busy` and issues
  `RequeueStale`; `CompletedRequeueStale` sets the classifier's stale
  count to 0 and shows `Notice.Queued`.
- **The view**, on `SettingsClassifiers`: a heading ("Classifiers") and a
  description, the status line (`ClassificationState`: `Off` with the
  reason, and when the reason is `MODEL_NOT_DOWNLOADED` a link to
  `/settings/models/decision` reading "Download kev 0.6B"; `Idle`; `Working
· 42 pending`; `Failed` with the reason), a `New classifier` link styled as
  a button (`settingsClassifierNewRouter()`), the notice when some
  (`Alert`, with a dismiss button), and the list: `Loaded` → an
  `Item.group` of rows, one per classifier sorted `byName`, each an `Item`
  whose content links to `settingsClassifierRouter({ id })` (the name as
  the title, the question as the description), a `Badge` with
  `kindLabel`, the `Switch` (`Enabled`, disabled while busy) in the
  actions slot, and, when `staleCounts` has the id, an `Item.footer` with
  "312 messages scored with the previous version" and a `Re-run` button
  (a spinner while busy); an empty list is an `EmptyState` ("No classifiers
  yet", the `Define your first classifier` link and `Load the Dunder Mifflin
examples`), which Run tests and Test in chats draw too through their
  `toNoClassifiers` view input, so a failed load shows above it and a list that
  goes from empty to something builds those pages again; `Loading`/`Idle` → a
  `Skeleton` list; `Failed` → an `Alert` with `Try again`
  (`ClickedRetryLoad`). On `SettingsClassifierNew` and
  `SettingsClassifier`: a back link to the list (`Icon.arrowLeft`,
  "Classifiers"), a heading ("New classifier" or the name), and the editor
  slot (`h.submodel` over `Editor.view` with `{ engine, listHref }`), or
  the not-found notice, or a `Skeleton` while the list loads.

#### The editor (`src/page/classifiers/editor.ts`, editor task)

```ts
export const Source = defineTaggedUnion({
  New: {},
  Existing: { classifier: Classifier },
})
export const FieldId = Schema.Literals([
  'name',
  'question',
  'options',
  'levels',
  'yes',
  'no',
])
export const SaveState = defineTaggedUnion({ Idle, Saving, Failed: { reason } })
export const DeleteState = defineTaggedUnion({
  Idle,
  Deleting,
  Failed: { reason },
})
export const TryFailure = defineTaggedUnion({
  ModelNotDownloaded: {},
  EngineUnavailable: {},
  Other: { reason },
})
export const TryState = defineTaggedUnion({
  Idle: {},
  Running: {},
  Done: { input: Input, answer: Answer },
  Unanswered: { input: Input }, // the model read the state but could not score the question
  Failed: { failure: TryFailure },
})
export const Model = Schema.Struct({
  source: Source,
  draft: Draft,
  touched: Schema.Array(FieldId), // a field's issues show once it was edited, or after a Save click
  kindRadio: RadioGroup.Model,
  sample: Sample,
  isContextOpen: Schema.Boolean, // the "Earlier messages" disclosure
  isStateOpen: Schema.Boolean, // the "What the model read" disclosure
  tryState: TryState,
  save: SaveState,
  confirmDelete: Dialog.Model,
  deletion: DeleteState,
})
export const KIND_RADIO_ID, CONFIRM_DELETE_DIALOG_ID
export const init: (source: Source) => Model
export const maybeId: (model) => Option<ClassifierId>
export const Message = defineMessageUnion({
  UpdatedName: { value },
  UpdatedQuestion: { value },
  GotKindRadioMessage: { message: RadioGroup.Message },
  SelectedKind: { kind: KindTag },
  UpdatedLabel: { kind: ListKind, index, value },
  UpdatedDescription: { kind, index, value },
  ClickedAddOption: { kind },
  ClickedRemoveOption: { kind, index },
  ClickedMoveOption: { kind, index, direction },
  UpdatedYes: { value },
  UpdatedNo: { value },
  ToggledEnabled: { isEnabled },
  ToggledShowsInChat: { showsInChat },
  ClickedSave: {},
  CompletedSaveClassifier: { classifier },
  FailedSaveClassifier: { reason },
  ClickedDelete: {},
  GotConfirmDeleteMessage: { message: Dialog.Message },
  ClickedConfirmDelete: {},
  CompletedDeleteClassifier: { id },
  FailedDeleteClassifier: { reason },
  UpdatedSampleText: { value },
  UpdatedSampleContext: { value },
  ToggledContext: { isOpen },
  ToggledState: { isOpen },
  ClickedTry: {},
  CompletedTryClassifier: { input, maybeAnswer: Schema.Option(Answer) },
  FailedTryClassifier: { failure },
})
export const OutMessage = defineTaggedUnion({
  Saved: { classifier },
  Deleted: { id },
})
export const update: (
  model,
  message,
) => Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage,
  DatabaseService | EngineService
>
export type ViewInputs = Readonly<{ engine: EngineState; listHref: string }>
export const view: Submodel.View<Model, Message, ViewInputs>
```

- **The kind radio** is `RadioGroup.create<KindTag>()` at module scope; its
  `Selected` OutMessage is folded into `selectKind`. `SelectedKind` exists
  for the same change from elsewhere (tests).
- **Commands**: `SaveClassifier { draft, maybeExisting: Schema.Option(Classifier) }`:
  in `execute`, the id is the existing one or `crypto.randomUUID()` and
  `nowSeconds` comes from `Clock`; `toClassifier`, then `Database.get` →
  `classification.saveClassifier` → `CompletedSaveClassifier { classifier }`
  or `FailedSaveClassifier`. `ClickedSave` on an invalid draft marks every
  field touched and issues nothing; on a valid one sets `Saving` and
  issues the Command. `DeleteClassifier { id }`: `deleteClassifier` →
  `CompletedDeleteClassifier` or `FailedDeleteClassifier`; `ClickedDelete`
  opens the confirmation `Dialog`, `ClickedConfirmDelete` closes it, sets
  `Deleting` and issues the Command. `TryClassifier { draft, sample }`:
  `Engine.get` (→ `EngineUnavailable`), `isModelCached(engine,
DECISION_MODEL_ID)` (→ `ModelNotDownloaded`), `sentAt` from `Clock`
  formatted as the worker does (`dayKey` and `clock` of `messageTime`),
  `ClassifierSample.toInput`, `toClassifier(draft, 'try', None, now)`
  (`isEnabled` is irrelevant: `decideOnce` scores what it is given),
  `decideOnce` → `CompletedTryClassifier { input, maybeAnswer }` or
  `FailedTryClassifier { failure: Other }`. `ClickedTry` with no sample
  text or an invalid draft issues nothing; otherwise `Running`.
- **The view**: a two-column grid (`@4xl:grid-cols-[minmax(0,1fr)_22rem]`,
  the panel below the form at narrower widths) inside the section's
  `@container`. The form: `Name` (`Input`), `Question` (`Textarea`, the
  hint "Ask about _message_, as a question: _Which part of the business is
  message for?_ _Does message need a person to answer today?_", and a
  second line: "Write it in the language of the messages."); the kind as a
  `RadioGroup` of the three `KIND_TAGS` with `tagLabel` and
  `tagDescription`; under it the kind's editor: for `Choice` the option
  rows (each a label `Input` and a description `Input`, a remove icon
  button, `Add option` below, the note "Don't add an _other_ option: the
  model tends to pick it. Messages that fit none get a low probability on
  every option, and the filter's minimum leaves them out." and the
  `CatchAllLabel` warning inline under the row); for `Score` the same rows
  lowest to highest with move up / move down icon buttons, "lowest" /
  "highest" captions on the ends, at most five, and the note "Three levels
  score better than five. If a yes/no says the same thing (_does this
  need an answer today?_), it scores better still."; for `YesNo` two
  `Textarea`s, "What a yes looks like" and "What a no looks like". Then
  the `Enabled` and `Show in chat` `Switch`es, the version note when
  `changesDefinition` ("Saving changes the question; earlier verdicts will
  be marked stale."), the `Save` button (disabled while invalid or saving,
  a spinner while saving), a `Cancel` link to `listHref`, the save failure
  as an `Alert`, and for an existing classifier a `Delete` button
  (destructive, outline) that opens the dialog ("Delete this classifier?",
  what is lost: its verdicts; `Cancel` and a destructive `Delete`).
  Issues show under their fields once touched (`describeIssue`), the
  duplicate and missing labels on their rows. The try-it panel: a `Card`
  with "Try it", a `Textarea` for the message, a `Disclosure` "Earlier
  messages" (a `Textarea`, "One per line, as _Lucía: got it, thanks_; _You:_
  for your side"), the `Try` button (disabled without text or while
  invalid; a spinner while `Running`), and the result: `Done` → the
  winning label (`labelOf`) in `Typography.large` with its probability as
  a percentage, a `Progress` row per `distribution` bar with the
  percentage as `valueLabel`, the confidence or the rating underneath
  when some, and a `Disclosure` "What the model read" with
  `DecisionQuestions.render(input)` in a `pre`; `Unanswered` → "The model
  could not score this question" with the same disclosure; `Failed` →
  `ModelNotDownloaded`: "kev 0.6B is not downloaded" with a link to
  `/settings/models/decision`; `EngineUnavailable`: "The engine is not
  running"; `Other`: the reason. While the engine is not `Ready` the Try
  button is disabled and the panel says so.

### Navigation

The third slice (`CLASSIFICATION.md`, milestone 3) makes the chats navigable
by their verdicts: a filter over the chat list, the matching verdict on each
row, and a `Next match` control in the open thread. What it added:

- **`ClassifierFilter`** (`src/domain/classifierFilter.ts`): what the list
  asks of a message's verdict.

  ```ts
  export const Target = defineTaggedUnion({
    Label: { label }, // Choice: this option; YesNo: 'yes' or 'no'; Score: this one level
    AtLeast: { level }, // Score: this level or any above it
  })
  export const ClassifierFilter = Schema.Struct({
    classifierId: ClassifierId,
    maybeAnswer: Schema.Option(Schema.String), // the option, the level, or 'yes' / 'no'; None takes any answer
    minConfidence: Schema.Number, // from 0 to 1, read as Verdict.strengthOf, the figure a verdict shows; 0 takes any verdict
  })
  export const ofAnswer: (classifierId, answer) => ClassifierFilter // the answer, however sure the classifier is
  export const targetsOf: (classifier) => ReadonlyArray<Target> // what the classifier offers, in its order: every option as Label; every level as AtLeast, the highest as Label; yes then no as Label
  export const targetAnswer: (target) => string // the label, or the level an AtLeast starts at
  export const targetKey: (target) => string // 'label:ventas', 'atLeast:alta'; a <select> or an address carries it
  export const findTarget: (classifier, key) => Option<Target> // the target of `targetsOf` with that key
  export const targetLabel: (target) => string // 'ventas', 'alta or above'
  export const answersOf: (classifier) => ReadonlyArray<string> // the answers it can give, in its order
  export const maybeFilterOf: (
    filters,
    classifierId,
  ) => Option<ClassifierFilter>
  export const maybeAnswerOf: (filters, classifierId) => Option<string>
  export const minConfidenceOf: (filters, classifierId) => number // 0 when they ask nothing of it
  export const withAnswer: (
    filters,
    classifierId,
    answer,
  ) => ReadonlyArray<ClassifierFilter> // at most one per classifier: replaces the answer and keeps minConfidence
  export const withoutAnswer: (
    filters,
    classifierId,
  ) => ReadonlyArray<ClassifierFilter> // keeps minConfidence; a filter left asking nothing is dropped
  export const withMinConfidence: (
    filters,
    classifierId,
    minConfidence,
  ) => ReadonlyArray<ClassifierFilter> // keeps the answer; a filter left asking nothing is dropped
  export const withNextYesNo: (
    filters,
    classifierId,
  ) => ReadonlyArray<ClassifierFilter> // off, yes, no, off again
  export const without: (
    filters,
    classifierId,
  ) => ReadonlyArray<ClassifierFilter>
  export const applicableOf: (
    filters,
    classifiers,
  ) => ReadonlyArray<ClassifierFilter> // drops a filter whose classifier is gone or no longer lists the answer it names
  export const matches: (filter, verdict) => boolean // false when the verdict is another classifier's; otherwise `Verdict.strengthOf` reaches minConfidence and `Verdict.topLabelOf` the answer is the answer it names, if any
  ```

  `Target` stays for what names an answer from outside the list: a test's
  expected answer and the key in the address.

- **The chat area** hands the list `classifiers`, and the thread
  `filters: model.list.classifierFilters`.
- **The chat list** (`src/page/chat/list/page.ts`):

  ```ts
  export const Model = Schema.Struct({
    query,
    filter: ChatFilter,
    classifierFilters: Schema.Array(ClassifierFilter), // at most one per classifier
    answerPanels: Schema.Record(ClassifierId, Popover.Model), // made on first use, id 'chat-list-answer-panel-<classifier id>'
    confidenceSlider: Slider.Model, // one for every panel: only one is open at a time
    maybeConfidenceClassifierId: Schema.Option(ClassifierId), // whose panel opened last: what the slider changes
  })
  export const Message = defineMessageUnion({
    …,
    GotAnswerPanelMessage: { classifierId, message: Popover.Message },
    GotConfidenceSliderMessage: { message: Slider.Message },
    ClickedAnswer: { classifierId, answer: Schema.String }, // again on the selected answer lets go of it
    ClickedClearClassifierFilter: { classifierId }, // also closes the panel
    ClickedYesNoFilter: { classifierId }, // moves it on a step: off, yes, no, off again
  })
  export const subscriptions // the slider's drag; the chat area lifts them
  export type ViewInputs = Readonly<{
    …,
    classifiers: ReadonlyArray<Classifier>
  }>
  ```

  Beside the filter chips, in the same row, sits a group with one control per
  classifier, by `byName` (`role="group"`, "Filter by classifier"; absent
  while there are no classifiers). The row does not wrap: `overflow-x-auto`
  scrolls the chips and the controls sideways together when they do not fit,
  and a panel is positioned against the page, so the row does not clip it. The chips and
  the controls share one spacing, and a control that is off takes
  `Toggle.className` (`outline`, `sm`), so the row reads as one set.

  - A **choice or a scale** is a `Popover` drawn like a menu (`Menu`'s item,
    heading and separator classes), because a `Menu` keeps the arrow keys and
    closes on blur, which a slider inside it cannot live with. Its button says
    the classifier's name with `Icon.chevronDown`. The panel holds a group
    headed by the classifier's name with `answersOf` it, each a button with
    `aria-pressed`, a `Tint.dot` of `ClassifierColor.answerHue` and a check on
    the selected one; a separator; a group headed `Confidence` with a `Slider`
    from 0 to 1 in steps of 0.01 and its figure (`Any` at the start, then
    `≥ 80%`); and `Clear` after another separator while the filter asks
    anything. The panel stays open on an answer or the slider, so both can be
    set in one go; Clear, Escape or a click outside closes it. The slider alone
    is a filter too, taking any answer. With a filter on the button is the
    `tint` `Button` variant, says the answer or else the name, then any
    confidence (`ventas ≥ 80%`, `Área ≥ 80%`), and sits under a `Tint` of the
    answer's hue or else the classifier's; a screen reader hears
    `Área: ventas, at least 80%`.
  - A **yes/no** is a `Button` with `aria-pressed` that a click moves on a
    step: off, `yes`, `no`, off again. Off it is `outline` and says the
    classifier's name; on it is the `tint` variant under the hue of its answer
    and says it, `Urgente: yes`. An address can start it at either answer.

  The list searches every message for the `applicableOf` the filters; see
  "Searching the messages". A filter whose classifier is gone or no longer
  lists the answer asks nothing. The address's
  `?classifier=<id>&target=<key>` replaces every filter with the one it names,
  taking the level an `atLeast:` key starts at.

- **The thread** (`src/page/chat/thread/page.ts`) gains
  `maybeMatchId: Schema.Option(Schema.String)` (the message `Next match`
  last went to) and `chipCards: Schema.Record(Schema.String, HoverCard.Model)`
  (the hover cards of the chips hovered so far, keyed `${messageId}/${classifierId}`,
  made on first use with `HoverCard.init({ id, isAnimated: true })`); `Message` gains
  `ClickedNextMatch { filters: Array<ClassifierFilter> }`
  and `GotChipCardMessage { chipId, message: HoverCard.Message }` (the chip's key); `ViewInputs`
  gains `filters: ReadonlyArray<ClassifierFilter>`. The matches of the
  filters are the loaded incoming messages with a verdict that `matches`
  each one, newest first; `ClickedNextMatch` moves `maybeMatchId` to the match after
  the current one (the newest when none is set or the current one no longer
  matches, the newest again after the oldest) and scrolls the list to it
  (`VirtualList.scrollToKey`, `Center`); with no match it changes nothing.
  With a filter that is `applicableOf` the `classifiers`, the header shows
  `Next match` (outline, `sm`, `Icon.arrowUp`, disabled without matches)
  with a count beside it ("2 of 5", "5 matches", "No matches") and the
  current match's bubble carries `data-current-match` and a ring. A chip is
  now a `HoverCard` trigger (`tabindex` 0, kept visible while its card is open
  through `has-data-open`), portaled so the list does not clip it. The card
  holds the classifier's name, the question in muted text, and
  under them `Verdict.distribution` is a `Progress` per answer, labelled with its
  percentage, its indicator in the `Tint` of `ClassifierColor.answerHue`;
  `Row.Chip` is `{ key, name, question, hue, label, strength, bars }` and `RowInputs`
  takes `chipView: (chip) => Html` in place of a title, plus
  `isCurrentMatch`.

### Searching the messages

The list's search and classifier filters read every stored message, not a
chat's last one. A query or a filter that means something turns the list into
results: with a query and no filter, the chats its name holds (by
`Directory.sortedChats`), then one row per matching message, newest first. A
classifier answers about messages, so with a filter on there are no chat rows.

- **`MessageSearch`** (`src/domain/messageSearch.ts`):

  ```ts
  export const Criteria = Schema.Struct({
    needle, // ChatFilter.needleOf the query; '' for none
    chatFilter: ChatFilter,
    filters: Schema.Array(ClassifierFilter), // the applicable ones
  })
  export const Hit = Schema.Struct({
    message: ChatMessage,
    verdicts: Schema.Array(Verdict),
  }) // the message without its thumbnail
  export const Results = defineTaggedUnion({
    Searching: {},
    Found: { hits: Schema.Array(Hit), total: Schema.Int },
    Failed: { reason },
  })
  export const PAGE_SIZE = 100
  export const Request = Schema.Struct({
    maybeCriteria: Schema.Option(Criteria),
    limit: Schema.Int,
  })
  export const criteriaOf: (query, chatFilter, filters) => Option<Criteria> // None for no query and no filter: the plain list
  export const select: (
    directory,
    criteria,
    wordMatches,
    answers,
  ) => ReadonlyArray<Candidate> // the matches, newest first (ties by id)
  export const hitsOf: (page, messages, verdicts) => ReadonlyArray<Hit> // in the page's order, what is not a bubble left out
  export const snippetOf: (text, needle) => string // from shortly before the needle, so one line shows it
  ```

  A message matches when its words hold the needle and every filter got what
  it asks (`ClassifierFilter.matches`) from that very message, in a chat the
  chips keep. With a filter on, the needle may name the chat instead, so a query
  narrows the answers to one chat. A message of a chat the directory does not
  hold (`Directory.maybeChatOf`) is dropped; a LID finds the chat it is filed
  under.

- **`search`** (`src/whatsapp/messageSearch.ts`) reads what names the matches
  (`MessageStore.search`, `ClassificationStore.answering`, one query each) and
  `select`s among them in memory, then reads only the page in full
  (`getMany`, and `verdictsOf` with a filter on).
- **The stores**: `wa_messages` keeps the words of each message for
  `MessageStore.search` (`packages/whatsapp/DESIGN.md`), and `acquire` forks
  `backfillText` in the database's scope for a store older than that, so a
  search sees those rows as the backfill reaches them. `app_verdicts` gains
  `top_label`, `Verdict.topLabelOf` the answer, indexed with the classifier for
  `answering`, and worked out in SQL for older rows when the store builds:
  `label` is the provider's pick, which need not be the most probable.
  `answering` takes the whole filter and reads its `minConfidence` against the
  `strength` column, `Verdict.strengthOf` the answer.
- **The chat area** runs the search as its `search` subscription (the root
  gates it on a ready database and a chat route). Its dependencies are
  `ListPage.searchRequestOf(list, classifiers)`, so a change interrupts the
  search under way. Each one waits 200 ms for the typing to settle, reads the
  stores and then again at most every 3 s while the directory or the verdicts
  change. The results arrive as `ChangedSearchResults { results }`, folded with
  `ListPage.receiveResults`; a list that stops searching goes back to
  `Searching`, so the next search does not start from these.
- **The chat list** gains `results` and `limit` in its Model (`ClickedShowMore`
  adds `PAGE_SIZE`; a change to what it looks for starts over) and
  `maybeSelectedMessageId` in its `ViewInputs`. A hit is a link to
  `chatThreadHref(chat.jid, Option.some(idOf(key)))`: the avatar and name of the
  chat, the sender and `snippetOf` the preview, the time, and a `Badge` per
  filtered classifier from that message's verdict. While the first results are
  on their way the rows are the named chats, or a `Spinner` without any. The
  header counts the chat rows and `total`; `Show more` closes the list while
  there are more.
- **The thread** gains `maybeJumpId` and exports `goToMessage(model, messageId)`.
  It reads page after page as they arrive until the message is loaded. Then it
  asks the list to scroll there, which makes it `maybeMatchId`, and the jump
  lasts until the list reports that scroll finished, for a scroll can be lost
  on the way: the pages of a chat just opened can arrive before the list has
  measured itself (so it waits for that), and a scroll event from an earlier
  page reads to the list as the reader scrolling and cancels it (so it asks
  again). A scroll the list skips ends the jump. So does a store with nothing
  older: a message the address names is one the store had, so the phone is not
  asked for it.

### Tests and history

The fourth slice (`CLASSIFICATION.md`, milestone 4) gives the editor two
more tabs. **Tests** keeps examples with the answer the person expects and
runs them all against the saved classifier, so the pass rate says whether
the question works on their messages before they rely on it. **History**
scores a range of the stored messages (the backfill) and reads the
distribution of the answers. An incoming message in a thread can be kept
as a test case from the chat, which is also how a wrong verdict is
corrected. What it adds:

- **Routes**: `SettingsClassifierTests { id }`
  (`/settings/classifiers/<id>/tests`) and `SettingsClassifierHistory { id }`
  (`/settings/classifiers/<id>/history`), in `SettingsRoute` and
  `ClassifiersRoute`; `SettingsClassifier` is the Define tab. A tab is a
  link, so a reload keeps it.
- **`ClassifierTest`** (`src/domain/classifierTest.ts`):

  ```ts
  export const TestCaseId = Schema.String
  export const Source = Schema.Literals(['Typed', 'FromChat', 'Generated'])
  export const Expected = ClassifierFilter.Target // Label { label } | AtLeast { level }
  export const Outcome = defineTaggedUnion({
    Passed: { version, answer },
    Failed: { version, answer },
    Unanswered: { version }, // the model read the case but could not score the question
    Errored: { version, reason },
  })
  export const TestCase = Schema.Struct({
    id,
    classifierId,
    text,
    context, // the earlier lines, one per line as `from: text`; '' when none
    expected,
    source,
    maybeOutcome: Schema.Option(Outcome), // from the last run
    createdAt, // seconds
  })
  export const make: (fields: {
    id
    classifierId
    text
    context
    expected
    source
    createdAt
  }) => TestCase // trimmed, no outcome
  export const hasText: (text) => boolean
  export const toSample: (test) => ClassifierSample.Sample
  export const byCreation: Order // oldest first, then id
  export const testsOf: (tests, classifierId) => ReadonlyArray<TestCase>
  export const passes: (expected, answer, kind) => boolean // Label: labelOf(answer) is it; AtLeast: the answer's level is at or above it
  export const judge: (test, classifier, maybeAnswer) => TestCase // Passed / Failed / Unanswered at classifier.version
  export const markErrored: (test, classifier, reason) => TestCase
  export const currentOutcome: (test, classifier) => Option<Outcome> // None once the version moved on
  export const isPassed: (outcome) => boolean
  export type PassRate = { passed; ran; total }
  export const passRate: (tests, classifier) => PassRate // over the classifier's own cases, at its version
  export const describePassRate: (rate) => Option<string> // '14 of 16 pass', '3 tests, not run'; None without a case
  ```

- **`ClassificationRun`** (`src/domain/classificationRun.ts`):

  ```ts
  export const RunId = Schema.String
  export const Range = defineTaggedUnion({ Hours: { hours }, Days: { days }, All: {} })
  export const RANGES // 1 hour, 6 hours, 1 day, 7 days, 30 days, everything
  export const DEFAULT_RANGE // 1 hour
  export const rangeKey, findRange, rangeLabel // 'hours:6' / 'days:7' / 'all'; 'Last 6 hours', 'Last week', 'Everything'
  export const sinceOf: (range, nowSeconds) => number // 0 for All
  export const Status = defineTaggedUnion({ Running: {}, Done: { finishedAt }, Stopped: { stoppedAt } })
  export const Run = Schema.Struct({ id, classifierId, range, since, startedAt, total, status })
  export const start: (fields: { id, classifierId, range, nowSeconds, total }) => Run
  export const isRunning, finish(run, now), stop(run, now), doneOf(run, remaining), byStart // latest first
  export const Bucket = Schema.Struct({ label, count })
  export const distribution: (counts, kind) => ReadonlyArray<Bucket> // the kind's labels in order, zero when unseen, unknown ones appended by count
  export const totalOf: (buckets) => number
  export const SECONDS_PER_MESSAGE, estimateSeconds(count), describeDuration(seconds) // 'under a minute', 'about 3 minutes', 'about 2 hours'
  ```

- **The store** gains `app_classifier_tests(id, classifier_id, data)`,
  `app_classification_runs(id, classifier_id, data)` and a `run_id` column
  on the queue (the run that queued a job, `NULL` for a live one; a message
  already queued keeps what it had). The service: `tests`, `testsOf(id)`,
  `saveTests(tests)` (upsert by id), `deleteTest(id)`, `saveRun(run)`
  (upsert), `latestRunOf(classifierId)`, `remainingOf(runId)` (its jobs
  under `MAX_ATTEMPTS`), `stopRun(runId)` (its jobs leave the queue; the
  caller marks the run), `labelCounts(classifierId, version, since)` (a
  `Bucket` per label of the verdicts at that version since that time) and
  `scoredKeys(classifierId, version, since)` (`chatJid/messageId` of those
  verdicts' messages, so a run skips them); `enqueue(jobs, { runId })`;
  `jobOfMessage(message)` (the projector's job, now shared).
  `deleteClassifier` takes the tests and runs with it; `clear` forgets the
  runs and keeps the tests.
- **The worker** exports `withDecide(engine, modelId, use)`: `use` gets a
  `Decide` over the model held resident until it returns, so a Run all
  scores every case with one load; `decideOnce` is `withDecide` for one
  input.
- **`History`** (`src/classification/history.ts`): `jobsSince(messages,
directory, since)`, every eligible message (`isEligible`) stored since
  `since` in a chat of the directory (`hasChatOf`) as jobs, in one read of
  `MessageStore.incomingSince`. One read matters: in the browser every query
  also waits for PGlite to sync its files with IndexedDB, about 16 ms, so
  reading chat by chat took half a minute for any range over 1,200 chats.

#### The Tests tab (`src/page/classifiers/tests.ts`, tests task)

```ts
export const Loaded = defineTaggedUnion({
  Loading: {},
  Loaded: { tests: Schema.Array(TestCase) },
  Failed: { reason },
})
export const Draft = Schema.Struct({ text, context, targetKey }) // the "Type one" form; targetKey is ClassifierFilter.targetKey of one of targetsOf(classifier)
export const AddState = defineTaggedUnion({ Idle, Saving, Failed: { reason } })
export const RunFailure = defineTaggedUnion({
  ModelNotDownloaded: {},
  EngineUnavailable: {},
  Other: { reason },
})
export const RunState = defineTaggedUnion({
  Idle: {},
  Running: { total },
  Failed: { failure: RunFailure },
})
export const Model = Schema.Struct({
  classifier: Classifier,
  loaded: Loaded,
  draft: Draft,
  isContextOpen: Schema.Boolean, // the "Earlier messages" disclosure of the form
  add: AddState,
  run: RunState,
  deleting: Schema.Array(TestCaseId),
})
export const init: (classifier) => Update.Return<Model, Message, Requirements> // Loading, the draft on the first target, LoadTests issued
export const receiveClassifier: (model, classifier) => Model // the list read it again (a save bumped the version); outcomes read as not run by themselves
export const Message = defineMessageUnion({
  CompletedLoadTests: { tests },
  FailedLoadTests: { reason },
  ClickedRetryLoad: {},
  UpdatedDraftText: { value },
  UpdatedDraftContext: { value },
  ToggledContext: { isOpen },
  SelectedExpected: { key },
  ClickedAdd: {},
  CompletedSaveTest: { test },
  FailedSaveTest: { reason },
  ClickedDelete: { id },
  CompletedDeleteTest: { id },
  FailedDeleteTest: { id, reason },
  ClickedRunAll: {},
  CompletedRunTests: { tests },
  FailedRunTests: { failure: RunFailure },
})
export const update: (
  model,
  message,
) => Update.Return<Model, Message, DatabaseService | EngineService> // no OutMessage
export type ViewInputs = Readonly<{ engine: EngineState }>
export const view: Submodel.View<Model, Message, ViewInputs>
```

- **Commands**: `LoadTests { classifierId }` (`Database.get` → `testsOf`
  → `CompletedLoadTests` / `FailedLoadTests`; `ResourceNotAvailable` reads
  "The database is not open yet."). `SaveTest { classifier, draft }`: in
  `execute` the id is `crypto.randomUUID()` and `createdAt` comes from
  `Clock`; `findTarget(classifier, draft.targetKey)` (none → `FailedSaveTest`),
  `ClassifierTest.make` with source `Typed`, `saveTests([test])` →
  `CompletedSaveTest { test }`. `DeleteTest { id }` → `deleteTest`.
  `RunTests { classifier, tests }`: `Engine.get` (→ `EngineUnavailable`),
  `isModelCached(engine, DECISION_MODEL_ID)` (→ `ModelNotDownloaded`),
  then `withDecide(engine, DECISION_MODEL_ID, decide => …)` scoring each
  case in order: `sentAt` from `Clock` as the editor formats it (`dayKey`
  and `clock`), `ClassifierSample.toInput(toSample(test), sentAt)`,
  `decide(input, [classifier])`, the answer under `classifier.id`, `judge`;
  a case whose `decide` fails is `markErrored` with the error's message and
  the run goes on; then `saveTests` the judged cases →
  `CompletedRunTests { tests }`. A failure before or after the scoring is
  `FailedRunTests { failure: Other }`.
- **Update**: `ClickedAdd` with a draft without text (`hasText`) or while
  `Saving` issues nothing; `CompletedSaveTest` appends the case and clears
  the draft's text and context (the target stays); `ClickedDelete` adds the
  id to `deleting` and issues `DeleteTest`, `CompletedDeleteTest` removes
  it; `ClickedRunAll` with no case, while `Running`, or while `Loaded` is
  not `Loaded` issues nothing, else sets `Running { total }` and issues
  `RunTests` with the loaded cases; `CompletedRunTests` replaces the cases
  by id. `FailedDeleteTest` takes the id out of `deleting` and, unless an
  add is in flight, shows the reason through `AddState.Failed` (the form's
  alert reads "The change could not be saved"). `receiveClassifier` only
  replaces `classifier` and, when the draft's target is not among the new
  `targetsOf`, moves the draft to the first target.
- **The view**: a header row with the pass rate (`describePassRate(passRate(tests, classifier))`
  in `Typography.muted`, nothing when none) and `Run all` (`Icon.play`, a
  `Spinner` and "Running 12 tests…" while running; disabled without cases,
  while running, while a delete or add is in flight, or while the engine
  is not `Ready`); under it the engine notice as the editor shows it
  ("The engine is starting." / "The engine is not running."); the run
  failure as an `Alert` (`ModelNotDownloaded` with the "Download kev 0.6B"
  link to `/settings/models/decision`, as the editor's). The cases as a
  `Table` (`Loading` → a `Skeleton` list; `Failed` → a destructive `Alert`
  with `Try again`): columns **Message** (the text; a case with context
  shows `Icon.messageSquare` before it with a `title` of "With earlier
  messages"), **Expected** (`targetLabel(expected)`), **Last run**
  (`currentOutcome`: `Passed` → `Icon.circleCheck` and the probability,
  `strengthOf(answer)` as a percentage; `Failed` → `Icon.circleX` in
  `text-destructive` and "said _label_ · 71%" with `labelOf(answer)`;
  `Unanswered` → "No answer"; `Errored` → the reason; none → an en dash
  with a `title` "Not run with this version"), and a last cell with a
  ghost `icon-sm` button `Icon.trash` ("Delete test", a spinner while in
  `deleting`); rows keyed by id, sorted `byCreation`. An empty list is an
  `Empty` ("No tests yet", "Type an example below, or pick a message in a
  chat and choose _Use as test example_."). Below, a `Card` "Add a test":
  a `Textarea` "Message" (3 rows), a `Disclosure` "Earlier messages" with
  a `Textarea` (one per line, as the editor's hint), a `Select` "Expected
  answer" over `targetsOf(classifier)` (value `targetKey`, text
  `targetLabel`), and `Add` (`Icon.plus`; disabled without text or while
  saving) with the add failure as an `Alert`.

#### The History tab (`src/page/classifiers/history.ts`, history task)

```ts
export const Count = defineTaggedUnion({
  Idle: {},
  Counting: {},
  Counted: { count },
  Failed: { reason },
})
export const Distribution = defineTaggedUnion({
  Idle: {},
  Loading: {},
  Loaded: { buckets: Schema.Array(Bucket) },
  Failed: { reason },
})
export const Model = Schema.Struct({
  classifier: Classifier,
  range: Range,
  count: Count, // eligible messages in `range`, counted on entry and on every range change
  maybeRun: Schema.Option(Run), // the classifier's latest run, once read
  remaining: Schema.Int, // the run's jobs still queued, as last polled
  isStarting: Schema.Boolean,
  isStopping: Schema.Boolean,
  distribution: Distribution, // of the latest run's range, once the run is over
  maybeNotice: Schema.Option(Schema.String), // a failure to start, stop or finish
})
export const init: (classifier) => Update.Return<…> // LoadRun and CountEligible for DEFAULT_RANGE
export const receiveClassifier: (model, classifier) => Model
export const Message = defineMessageUnion({
  SelectedRange: { key },
  ClickedRun: {},
  ClickedStop: {},
  ClickedDismissNotice: {},
  CompletedLoadRun: { maybeRun },
  FailedLoadRun: { reason },
  CompletedCountEligible: { range, count },
  FailedCountEligible: { range, reason },
  CompletedStartRun: { run },
  FailedStartRun: { reason },
  CompletedStopRun: { run },
  FailedStopRun: { reason },
  ChangedRemaining: { runId, remaining },
  CompletedFinishRun: { run },
  FailedFinishRun: { reason },
  CompletedLoadDistribution: { buckets },
  FailedLoadDistribution: { reason },
})
export const subscriptions // `runProgress`: while `maybeRun` is a running run, `remainingOf(run.id)` every second (`Stream.tick`) → ChangedRemaining; the run's id is the dependency
export const update: (model, message) => Update.Return<Model, Message, DatabaseService>
export type ViewInputs = Readonly<{
  engine: EngineState
  classification: ClassificationState
  toChatHref: (target: Target) => string // the chat list, filtered to this answer
}>
export const view: Submodel.View<Model, Message, ViewInputs>
```

- **Commands** (all over `Database.get`, failures described as the page's):
  `LoadRun { classifierId }` → `latestRunOf` → `CompletedLoadRun`.
  `CountEligible { range }`: `since` from `sinceOf(range, now)` with `now`
  from `Clock`, `jobsSince(messages, directory, since)` with the directory
  from `SubscriptionRef.get(chats.directory)`, the count of jobs whose
  `jobKeyOf` is not in `scoredKeys(classifier.id, classifier.version, since)`
  → `CompletedCountEligible { range, count }`; carries `classifier` as an
  arg. `StartRun { classifier, range }`: the same jobs, an id from
  `crypto.randomUUID()`, `ClassificationRun.start`, `saveRun`, then
  `enqueue(jobs, { runId })` → `CompletedStartRun { run }`. `StopRun { run }`:
  `stopRun(run.id)`, then `saveRun(stop(run, now))` → `CompletedStopRun`.
  `FinishRun { run }`: `saveRun(finish(run, now))` → `CompletedFinishRun`.
  `LoadDistribution { classifier, since }`: `labelCounts(classifier.id,
classifier.version, since)` → `distribution(counts, classifier.kind)` →
  `CompletedLoadDistribution { buckets }`.
- **Update**: `SelectedRange` with an unknown key changes nothing, else
  sets the range, `Counting`, and issues `CountEligible`; a
  `CompletedCountEligible` for another range than the current one is
  ignored. `ClickedRun` issues nothing while starting, while the count is
  not `Counted` with a count above 0, or while `maybeRun` is a running run;
  else `isStarting` and `StartRun`. `CompletedStartRun` sets `maybeRun`,
  `remaining` to `run.total`, `Distribution.Idle`. `ClickedStop` while a
  run is running and not stopping → `isStopping`, `StopRun`;
  `CompletedStopRun` sets the run and issues `LoadDistribution` for its
  `since`. `ChangedRemaining` for the current run sets `remaining`; at 0 it
  issues `FinishRun`, unless a stop is in flight (whose `stopRun` also
  empties the count). `CompletedFinishRun` sets the run and issues
  `LoadDistribution`. `CompletedLoadRun` with a finished or stopped run
  issues `LoadDistribution` for it; with a running one sets `remaining` to
  its total (the poll corrects it); the count is also re-read after a run
  finishes or stops (`CountEligible` for the current range), since the
  scored messages drop out of it. The failure messages set `maybeNotice`
  (start, stop, finish) or the tagged `Failed` states.
- **The view**: a `Select` "Range" over `RANGES` (`rangeKey`, `rangeLabel`),
  the count line (`Counting` → a `Spinner` and "Counting…"; `Counted` →
  "128 messages to score · about 1 minute" from `estimateSeconds` and
  `describeDuration`, or "Nothing to score in this range" at 0; `Failed` → the reason in
  `text-destructive`), `Run` (`Icon.play`; disabled as `ClickedRun` would
  ignore it, while the engine is not `Ready`, or while the classifier is
  not `isEnabled`, with a note "Enable the classifier to score it"), and
  the worker's status as the list page shows it (`Off` with the
  `MODEL_NOT_DOWNLOADED` link). While the run is running: a `Progress`
  ("Scoring", `doneOf(run, remaining)` of `run.total`, the value label
  "42 of 128") and `Stop` (outline; a spinner while stopping). Once over
  (`Done` or `Stopped`, with when): "Last run: last week, 128 messages,
  finished 3 November 2026 10:14" (`longDate` and `clock` of
  `messageTime`) and the distribution: `Loading` → a `Skeleton`; `Loaded` → one
  row per bucket, a link (`toChatHref(Target.Label({ label }))`; for a
  scale `Target.AtLeast` only when the level is not the highest, as
  `targetsOf` lists them) around the label, the count, and a `Progress`
  bar of `count / totalOf(buckets)` with the percentage as its value
  label; an empty total reads "No verdicts in this range yet." The notice
  as a dismissable destructive `Alert`.

#### Use as test example (`src/page/chat/thread/page.ts` and `row.ts`, thread task)

```ts
// thread/page.ts
export const TestSave = defineTaggedUnion({
  Idle: {},
  Saving: {},
  Saved: { classifier: Classifier },
  Failed: { reason },
})
export const TestDraft = Schema.Struct({
  messageId,
  text,
  context, // the earlier lines of the thread as `from: text`
  maybeClassifier: Schema.Option(Classifier),
  targetKey,
  save: TestSave,
  isContextOpen: Schema.Boolean, // the "Earlier messages" disclosure
})
// Model gains
testDialog: Dialog.Model, // id 'chat-test-dialog', animated
maybeTestDraft: Schema.Option(TestDraft),
// Message gains
ClickedUseAsTest: { messageId, text, context },
GotTestDialogMessage: { message: Dialog.Message },
ToggledTestContext: { isOpen },
SelectedTestClassifier: { maybeClassifier: Schema.Option(Classifier) },
SelectedTestTarget: { key },
ClickedSaveTest: {},
CompletedSaveTest: { test: TestCase },
FailedSaveTest: { reason },
// row.ts: RowInputs gains
toUseAsTestMessage: (message: ChatMessage) => Option<Message> // None when the message cannot be a test
```

- **The context** is computed in the view (`messageList`, where the thread
  and the directory are at hand): the messages of `model.thread.messages`
  before the one clicked, the last `CONTEXT_MESSAGES` (12, from the
  worker) that have text (`ClassificationInput.textOf`), oldest first, one
  line each as `${from}: ${text}` with `from` = `YOU` for an own message
  and `Directory.senderName(directory, sender or chatJid, pushName)`
  otherwise. A message can be a test when `isEligible` and at least one
  classifier is given.
- **Update**: `ClickedUseAsTest` opens the dialog (`Dialog.open`) with a
  draft on the first classifier by `byName` of `ViewInputs.classifiers`;
  since `update` has no inputs, the draft starts with `maybeClassifier`
  `None` and the view's first `SelectedTestClassifier` is dispatched by the
  select; so: `maybeClassifier: None`, `targetKey: ''`.
  `SelectedTestClassifier` sets the classifier and the target to its first
  `targetsOf` key (None clears both). `SelectedTestTarget` sets the key.
  `ClickedSaveTest` with a classifier and a key issues `SaveTest`
  (`Saving`); `CompletedSaveTest` sets `Saved { classifier }`;
  `FailedSaveTest` sets `Failed`. Closing the dialog (`Dialog.OutMessage.Closed`)
  clears `maybeTestDraft`.
- **`SaveTest { classifier, draft }`**: id from `crypto.randomUUID()` and
  `createdAt` from `Clock` in `execute`, `findTarget(classifier,
draft.targetKey)` (none → `FailedSaveTest`), `ClassifierTest.make` with
  source `FromChat`, `Database.get` → `classification.saveTests([test])`
  → `CompletedSaveTest { test }`.
- **The view**: an incoming bubble that can be a test gets a ghost
  `icon-xs` button (`Icon.flaskConical`, `aria-label` "Use as test
  example") at the end of its footer line, shown on hover and focus
  (`opacity-0 group-hover/bubble:opacity-100 focus-visible:opacity-100`,
  with `group/bubble` on the bubble); the dialog ("Use as test example"):
  the message's text quoted (`blockquote`, muted), a `Disclosure` "Earlier
  messages" with the context in a `pre` when there is any, a `Select`
  "Classifier" (an empty "Choose a classifier" option, then the
  classifiers by `byName`), a `Select` "Expected answer" over the chosen
  one's `targetsOf` (shown once a classifier is chosen), the failure as a
  destructive `Alert`, and the footer: `Cancel` (the close button) and
  `Save` (disabled without a classifier or while saving; a spinner while
  saving). Once `Saved`, the body reads "Added to _Área_'s tests." with a
  link "Open tests" to `settingsClassifierTestsRouter({ id })` and the
  footer only `Close`.

#### The page (`src/page/classifiers/page.ts`, integrator)

`Target.Existing` gains `tab: Tab` (`Tab = Literals(['Define', 'Tests',
'History'])`); `Model` gains `tests: Schema.Array(TestCase)` (every
classifier's, read with the list for the pass rates), `maybeTests:
Option<Tests.Model>`, `maybeHistory: Option<History.Model>` and `tabs:
Tabs.Model`; `CompletedLoadClassifiers` carries `tests`. The tab models are
synced from the target like the editor: entering `Existing { id, Tests }`
builds `Tests.init(classifier)` unless one for that id is open, and every
load hands the open tab models the classifier again through
`receiveClassifier`. The editor pages show a `Tabs` strip (`line`) under
the heading for a stored classifier, each tab a navigation
(`RequestedNavigate`), and the tab's Submodel below. The list row shows the
pass rate (`describePassRate`) after the kind badge. `subscriptions` lifts
`History.subscriptions` over `maybeHistory`; the settings page lifts it
beside the Models page's, and the root gates it on the database.

### Synthetic examples and settings

The fifth slice (`CLASSIFICATION.md`, milestone 5) gives the app its first
settings of its own and lets a language model write test cases. The
decision model is a setting, so the worker, the try-it panel and Run all
score with the model the person chose; a short description of the business
is the other setting, and the Tests tab's **Generate with AI** uses it to
ask the downloaded language model for realistic messages, which the person
reviews before they join the table. What it adds:

- **`AppSettings`** (`src/domain/appSettings.ts`): the app's own settings,
  one value.

  ```ts
  export const AppSettings = Schema.Struct({
    classification: Schema.Struct({ modelId: Schema.String }), // the decision model
    business: Schema.Struct({ description: Schema.String }), // 'a dental clinic in Buenos Aires; patients write in Spanish'
  })
  export const DEFAULT_DECISION_MODEL_ID = 'onnx-community/kev-0.6b-ONNX'
  export const DECISION_MODEL_IDS: ReadonlyArray<string> // the catalogue's kev entries: kev 0.6B, kev 4B
  export const DEFAULTS: AppSettings // kev 0.6B, an empty description
  export const decisionModelId, businessDescription: (settings) => string
  export const withDecisionModel: (settings, modelId) => AppSettings
  export const withBusinessDescription: (settings, description) => AppSettings // trimmed
  export const modelName: (modelId) => string // the catalogue's name, else the id
  ```

- **The settings store** (`src/settings/store.ts`): `SettingsStore`, the
  fifth store of the database resource (`Database.settings`), over one
  table `app_settings(key TEXT PRIMARY KEY, data TEXT)` with a single row
  (`'app'`, the JSON). A memory layer for tests. A row that no longer
  decodes reads as `DEFAULTS`, so an older shape never blocks the boot.

  ```ts
  export interface SettingsStoreService {
    readonly settings: SubscriptionRef<AppSettings> // read once while the store builds; `.changes` emits every save
    save(settings: AppSettings): Effect<void, SettingsStoreError>
  }
  SettingsStore.layerMemory / layerSql
  ```

  The account wipe leaves it alone: the settings are the person's, not the
  account's.

- **The worker** no longer hard-codes the model: `start(engine, database)`
  follows `database.settings.settings` and runs the loop for the chosen
  `classification.modelId`, switching (the model released, the next one
  waited for and held) whenever a save changes it. `DECISION_MODEL_ID` is
  gone; `modelNotDownloaded(modelId)` is the `Off` reason (`kev 4B is not
downloaded`) and `maybeMissingModel(reason)` reads the model's name back
  out of it, so every page that shows the status line links to
  `Download kev 4B` without knowing the setting.
- **The editor and the Tests tab** read the chosen model inside their
  Commands (`Database.get` → `settings`): `TryClassifier` and `RunTests`
  score with it, and their `ModelNotDownloaded` failures carry `modelId`
  so the alert names the model that is missing. Switching the model is a
  setting and a re-run, nothing else: a verdict already carries `modelId`.
- **`TestGeneration`** (`src/domain/testGeneration.ts`): what the
  generator asks and what comes back.

  ```ts
  export const Example = Schema.Struct({ text, expected: Schema.String })
  export const Output = Schema.Struct({ examples: Schema.Array(Example) }) // the object `generateObject` decodes
  export const Candidate = Schema.Struct({
    index,
    text,
    expected: Expected,
    isKept: Schema.Boolean,
  })
  export const GENERATOR_PREFERENCE: ReadonlyArray<string> // language models, best first: Gemma 4, Qwen3 0.6B, SmolLM2 360M
  export const DEFAULT_PER_ANSWER = 3,
    MIN_PER_ANSWER = 1,
    MAX_PER_ANSWER = 10
  export const parsePerAnswer: (value: string) => Option<number> // an integer within the bounds
  export const Answer = { label, maybeDescription } // what one answer looks like, for the prompt
  export const answersOf: (classifier) => ReadonlyArray<Answer> // the options, the levels lowest first, or yes and no with their descriptions
  export const prompt: (classifier, businessDescription, perAnswer) => string // the brief: the business, the question, every answer with its description, how many per answer, realistic WhatsApp messages in the customers' language
  export const toCandidates: (classifier, examples) => ReadonlyArray<Candidate> // examples with text whose `expected` is one of the answers (matched trimmed, case-insensitively), as `Target.Label`, unchecked, deduplicated by text
  export const keptOf: (candidates) => ReadonlyArray<Candidate>
  ```

  The plan's `Schema.Array(Schema.Struct({ text, expected }))` is wrapped
  in an object: the provider's structured output and the grammar it
  constrains want an object at the root, and a small model keeps to an
  object better than to a bare array.

- **The Classifiers page** (`src/page/classifiers/page.ts`) gains
  the two settings above the list, on the list route only (the tabs read
  the settings themselves).

  ```ts
  export const SettingsSave = defineTaggedUnion({ Idle: {}, Saving: {}, Failed: { reason } })
  // Model gains
  maybeSettings: Schema.Option(AppSettings), // as last read
  descriptionDraft: Schema.String, // the textarea; dirty when it differs, trimmed, from the saved one
  settingsSave: SettingsSave,
  maybeDownloaded: Schema.Option(Schema.Array(Schema.String)), // which of DECISION_MODEL_IDS the browser holds; None until the engine answered
  // Message gains
  CompletedLoadSettings: { settings: AppSettings },
  FailedLoadSettings: { reason },
  CompletedCheckDecisionModels: { downloaded: Schema.Array(Schema.String) },
  FailedCheckDecisionModels: { reason },
  SelectedDecisionModel: { modelId },
  UpdatedDescriptionDraft: { value },
  ClickedSaveDescription: {},
  CompletedSaveSettings: { settings: AppSettings },
  FailedSaveSettings: { reason },
  ```

  - **Commands**: `LoadSettings` (`Database.get` →
    `SubscriptionRef.get(settings.settings)` → `CompletedLoadSettings`),
    `CheckDecisionModels` (`Engine.get` → `isModelCached` for each of
    `DECISION_MODEL_IDS` → `CompletedCheckDecisionModels { downloaded }`;
    an engine that is not ready fails it, and the failure keeps
    `maybeDownloaded` as it was), `SaveSettings { settings }` (`save` →
    `CompletedSaveSettings { settings }` or `FailedSaveSettings`). The
    list route (`enterRoute` with `SettingsClassifiers`, and `refresh`
    while it is shown) issues both reads beside `LoadClassifiers`; the
    root also refreshes the section when the engine becomes ready while
    it is shown, so the check runs once the engine can answer.
  - **Update**: `SelectedDecisionModel` with the settings read and a
    different id sets `withDecisionModel`, `Saving`, and issues
    `SaveSettings`; `ClickedSaveDescription` does the same with
    `withBusinessDescription(settings, descriptionDraft)` unless the draft
    is not dirty or a save is in flight; `CompletedSaveSettings` keeps the
    settings (the draft stays what was typed); `CompletedLoadSettings` sets
    both the settings and the draft, unless the draft is dirty.
  - **The view**, on the list route after the status line: a `Card`
    ("Classification settings") with a `Select` "Decision model" over the
    downloaded ids of `DECISION_MODEL_IDS` (`modelName` as the text; the
    chosen one is listed even when it is not downloaded, marked "not
    downloaded"; disabled while saving or while `maybeDownloaded` is
    `None`), its description "Checking which models are downloaded…" while
    `None`, "Download one on the Models page." with the link to
    `/settings/models/decision` when none is, and "kev 4B is more accurate
    and needs a capable GPU." otherwise; a `Textarea` "Your business" (3
    rows, the placeholder "A dental clinic in Buenos Aires; patients write
    in Spanish", the description "Generate with AI writes example messages
    for this business, in your customers' language."); and `Save`
    (disabled unless dirty; a spinner while saving) with the save failure
    as an `Alert`. The status line's link reads `Download <name>` from
    `maybeMissingModel`.

- **The Tests tab** (`src/page/classifiers/tests.ts`) gains the
  generator.

  ```ts
  export const Generator = defineTaggedUnion({ Checking: {}, Ready: { modelId }, Missing: {} }) // the language model the dialog will use
  export const GenerateFailure = defineTaggedUnion({ EngineUnavailable: {}, Other: { reason } })
  export const GenerateState = defineTaggedUnion({
    Idle: {},
    Generating: { modelId },
    Reviewing: { candidates: Schema.Array(Candidate) },
    Adding: { candidates: Schema.Array(Candidate) },
    Failed: { failure: GenerateFailure },
  })
  // Model gains
  generateDialog: Dialog.Model, // id 'classifier-generate-dialog', animated
  generator: Generator,
  perAnswer: Schema.String, // the number field as typed; DEFAULT_PER_ANSWER at first
  generate: GenerateState,
  // Message gains
  ClickedGenerate: {},
  GotGenerateDialogMessage: { message: Dialog.Message },
  CompletedCheckLanguageModel: { maybeModelId: Schema.Option(Schema.String) },
  UpdatedPerAnswer: { value },
  ClickedStartGenerate: {},
  CompletedGenerateTests: { modelId, candidates: Schema.Array(Candidate) },
  FailedGenerateTests: { failure: GenerateFailure },
  ToggledCandidate: { index, isKept },
  ClickedAddGenerated: {},
  CompletedSaveGenerated: { tests: Schema.Array(TestCase) },
  FailedSaveGenerated: { reason },
  ```

  - **Commands**: `CheckLanguageModel` (`Engine.get` → the first of
    `GENERATOR_PREFERENCE` that `isModelCached` → `CompletedCheckLanguageModel { maybeModelId }`;
    `None` when none is, or when the engine is not ready).
    `GenerateTests { classifier, modelId, perAnswer }`: `Engine.get` (→
    `EngineUnavailable`), `Database.get` → the business description,
    `LanguageModel.generateObject({ prompt, schema: Output, objectName: 'examples' })`
    provided with `TransformersLanguageModel.layer({ model: modelId, config: { dtype } })`
    over the engine's client (the catalogue's dtype, as the worker's
    `specOf`), `toCandidates` → `CompletedGenerateTests { modelId, candidates }`
    or `FailedGenerateTests { failure: Other }`. `SaveGenerated { classifier, candidates }`:
    for each kept candidate an id from `crypto.randomUUID()` and
    `createdAt` from `Clock` in `execute`, `ClassifierTest.make` with
    source `Generated`, `saveTests` → `CompletedSaveGenerated { tests }`
    or `FailedSaveGenerated`.
  - **Update**: `ClickedGenerate` opens the dialog with `Checking`, `Idle`
    and the per-answer field as it was, and issues `CheckLanguageModel`;
    `CompletedCheckLanguageModel` sets `Ready { modelId }` or `Missing`.
    `ClickedStartGenerate` issues nothing unless the generator is `Ready`,
    the field parses (`parsePerAnswer`) and the state is `Idle` or
    `Failed`; else `Generating { modelId }` and `GenerateTests`.
    `CompletedGenerateTests` while `Generating` sets `Reviewing`
    (ignored otherwise: the dialog was closed meanwhile);
    `FailedGenerateTests` sets `Failed`. `ToggledCandidate` flips one
    candidate's `isKept`; `ClickedAddGenerated` while `Reviewing` with a
    kept candidate sets `Adding` and issues `SaveGenerated`;
    `CompletedSaveGenerated` appends the cases, closes the dialog and
    resets `Idle`; `FailedSaveGenerated` goes back to `Reviewing` with the
    reason shown through `AddState.Failed`. Closing the dialog
    (`Dialog.OutMessage.Closed`) resets `generate` to `Idle`.
  - **The view**: a `Generate with AI` button (`Icon.sparkles`, outline;
    disabled while the engine is not `Ready` or while a run, an add or a
    delete is in flight) beside `Run all`, and the dialog ("Generate with
    AI", `sm:max-w-lg`): `Idle` → an `Input` "Examples per answer"
    (`type` number, `MIN_PER_ANSWER` to `MAX_PER_ANSWER`, with an error
    line when it does not parse) and the generator line: `Checking` → a
    `Spinner` and "Looking for a language model…"; `Ready` → "Uses
    <name> in this browser."; `Missing` → "No language model is
    downloaded." with a link "Download one" to `/settings/models/language`;
    the footer `Cancel` (the close button) and `Generate` (disabled as
    `ClickedStartGenerate` would ignore it). `Generating` → a `Spinner`
    and "Writing examples with <name>…". `Reviewing` and `Adding` → "Keep
    the ones that read right." and one `Checkbox` per candidate (the text
    as the label, "Expected: <targetLabel>" as the description), with
    `Add <n>` (`Icon.plus`; disabled at 0 or while adding, a spinner
    while adding) beside `Cancel`. `Failed` → the failure as a
    destructive `Alert` and `Try again`, which goes back to `Idle`.

### Classifiers as a top-level area

The sixth slice takes Classifiers out of the settings and rethinks the flows
for a person who is not technical. It **supersedes** what the sections above
say about the settings section, the per-classifier tabs and the settings card;
the rest of them (the editor, the domain types, the store) still holds.

**The shape.** `Classifiers` is a destination of the shell's main sidebar
(`Dashboard`, `Chat`, `Classifiers`, `Settings`). The area
(`src/page/classifiers/page.ts`) has a heading and a second sidebar:

| Sidebar item  | URL                                  | Route                            | Page                                          |
| ------------- | ------------------------------------ | -------------------------------- | --------------------------------------------- |
| Classifiers   | `/classifiers`                       | `Classifiers`                    | The list                                      |
| Classifiers   | `/classifiers/<id>`                  | `ClassifierEdit { id }`          | The editor of a stored classifier             |
| Define new    | `/classifiers/new`                   | `ClassifierNew`                  | The editor of a fresh classifier              |
| Run tests     | `/classifiers/tests[?classifier=id]` | `ClassifierTests { classifier }` | Every classifier's tests, optionally filtered |
| Test in chats | `/classifiers/history`               | `ClassifierHistory`              | Every enabled classifier over stored messages |

Tests and history belong to no classifier: a test names its classifier, and a
run over history scores every enabled classifier anyway, because the worker
does so for every job. A `Run` no longer has a `classifierId`.

**Decisions.**

- **Say what happens, not how.** Page copy talks about questions, answers and
  messages. `Verdict`, `Score`, `pending`, `Idle` and `Re-run` stay in the code.
  `status.ts` is where things stand in words; what blocks the person is an
  `Alert` that says what to do.
- **The first thing on a page is what the page is for.** The settings card no
  longer sits on top of the list. The decision model lives under a collapsed
  **Advanced** at the foot of the list; "Your business" moved into the Generate
  dialog, the only place it is used, and it saves itself when the person
  generates.
- **Every ending says what is next.** Saving from the editor lands on the list
  with a notice linking to the two ways to check the classifier. A disabled
  button says why nearby; an empty state offers the action that fills it.
- **Typed work survives.** A fresh classifier's editor outlives a walk around
  the sidebar, parked in `maybeParkedEditor` while a stored one is open; only Save
  and Cancel (now a Message, `Editor.OutMessage.Cancelled`) end it. Nothing is
  lost by exploring.
- **Colour is data.** A classifier has one hue everywhere: list, tests, history,
  chat chips, the chat filter.

**The colour.** `ClassifierColor` (`src/domain/classifierColor.ts`): `pick(id,
taken)` (the middle of the widest gap between the hues taken; with none taken,
where the id hashes to; never the reds around `--destructive`) and `withHues(stored)`
(gives rows from before colours a hue, by id order). `Classifier.hue` is picked
once in `ClassifierDraft.toClassifier(draft, id, maybeExisting, now, takenHues)`
and stored, so it is unique among the classifiers when picked and never changes
after. The store's SQL backend decodes `StoredClassifier` (`hue` optional) and
writes the hues back the first time it reads rows without one.
`Tint` (`@robotina/ui`) renders a hue: `Tint.attributes(hue, h)` sets
`data-tint` and `--tint-hue`, `Tint.dot(hue, h)` is a swatch, and `styles.css`
fixes lightness and chroma per theme for `bg-tint`, `bg-tint-soft` and
`text-tint-text`, so any hue reads alike and keeps its contrast in both themes.
`Badge` gains `variant: 'tint'` and `attributes`; `Progress` gains
`indicatorClassName`.

**The settings.** `AppSettings.classification` gains `maybeGeneratorModelId:
Schema.OptionFromOptional(Schema.String)`, so a row saved before it decodes as
`None` instead of falling back to `DEFAULTS`. `maybeGeneratorModelId(settings)`
and `withGeneratorModel(settings, maybeModelId)`.

**The store.** `latestRun` replaces `latestRunOf(classifierId)`; `saveRun` no
longer writes `classifier_id` (the column stays, unused); deleting a classifier
leaves the runs alone.

#### The area (`src/page/classifiers/page.ts`, integrator)

`Target = New | Existing { id } | Tests { maybeClassifierId } | History`, and
`maybeTarget: None` is the list. `init`, `enterRoute(model, route)`,
`refresh(model)`, `classifiersOf`, `subscriptions`, `OutMessage.RequestedNavigate`.
The root keeps `maybeClassifiers: Option<Classifiers.Model>` beside
`maybeSettings`, made on the first entry. `Notice = Saved { classifier, isNew } |
Deleted { name } | Queued { id, count } | Failed { reason }`; a notice is dropped
when the person moves to a page other than the list. Choosing the decision model is
`SaveDecisionModel { modelId }`, which reads the settings inside `execute`, so what
the Run tests page saved stays.

#### Run tests (`src/page/classifiers/tests.ts`, tests task)

```ts
export const init: (
  classifiers: ReadonlyArray<Classifier>,
  maybeFilter: Option<ClassifierId>,
) => UpdateReturn
export const receiveClassifiers: (model, classifiers) => Model // the list was read again
export const receiveFilter: (model, maybeFilter) => Model // the route's ?classifier
export type ViewInputs = Readonly<{
  engine: EngineState
  toNoClassifiers: () => Html // the area's state for no classifier, drawn by the parent
}>
```

The page holds every test of every classifier. A filter naming no classifier
that exists reads as no filter.

- **Header.** `h2` "Run tests" and "Examples with the answer you expect. Run them
  to see if your classifiers still get them right."
- **Filter.** Above the table when there is more than one classifier: links
  "All" and one per classifier (`byName`) with its `Tint.dot`, to
  `classifierTestsHref`, `aria-current` on the current one, as
  `Button.className({ variant: current ? 'secondary' : 'ghost', size: 'sm' })`.
- **Summary and actions.** On the left the summary of what is shown
  (`ClassifierTest.describeSummary`: `12 of 15 pass · 3 not run`). On the right
  `Add a test` (outline), `Generate with AI` (outline, sparkles) and the primary
  `Run 15 tests` / `Run 1 test` (play), naming how many it will run (the filtered
  ones), `Running 15 tests…` with a spinner while it runs. Run waits for the
  engine (the note says so) and is disabled with no test.
- **The table.** Message; Classifier (a tint `Badge`, only with no filter);
  Should answer (`targetLabel`); Result: passed → check and `92%`, failed →
  `Answered X · 70%` in destructive, no answer → `No answer`, errored → the
  reason, not run under this version → `Not run yet`; delete. Sorted by the
  classifier's name, then `byCreation`, so a classifier's tests stay together.
- **Run.** One load of the decision model; each test scored against its own
  classifier as it is now, whether on or off. `RunFailure.ModelNotDownloaded`
  keeps its alert and link to the Models page.
- **Empty states.** No classifier: `inputs.toNoClassifiers()` (the list's "No
  classifiers yet", the same on Test in chats). No test (under the filter): "No
  tests yet" (or "No tests for Área yet") and the two actions.
- **Add a test** is a dialog (`classifier-add-test-dialog`, `sm:max-w-lg`):
  Classifier (`Select`, the filter's or the first by name), Message, Should answer
  (`Select`, follows the classifier), and the Earlier messages disclosure. `Add
test` saves and closes; a failure stays in the dialog.
- **Generate with AI** is a dialog (`classifier-generate-dialog`):
  - _Set up_: Classifier (`Select`, as above); Your business (`Textarea`, from
    the settings, "Helps the AI write messages like your customers'."); a
    disclosure whose label says what will happen (`Options: Gemma 4 E2B, 3 per
answer`) holding **Language model** (`Select` over the downloaded ones of
    `GENERATOR_PREFERENCE`, first `Automatic (<best>)` meaning `None`, a link to
    the Models page for more) and **Examples per answer**. With none downloaded,
    instead of the disclosure, an `Alert` that says a language model is needed
    and links to `settingsModelsRouter({ kind: 'language' })`, and Generate is
    disabled.
  - _Generate_ remembers the choice: `SaveGeneratorSettings { description,
maybeModelId }` reads the current settings inside `execute` and writes both
    with `withBusinessDescription` and `withGeneratorModel`, only when they
    changed; its only result is `CompletedSaveGeneratorSettings` (a failed write
    only costs the memory), and generating does not wait for it. `GenerateTests`
    takes `{ classifier, modelId, business, perAnswer }`.
  - _Generating_: a spinner, `Writing examples with Gemma 4 E2B…` and "This can
    take a minute." Cancel closes and the late result is ignored.
  - _Reviewing_: "Keep the ones that read right." with `Select all` / `Clear`, one
    `Checkbox` per candidate with the expected answer as the description, and `Add
N tests` beside Cancel and a `Try again` that writes new ones. No candidate:
    says so and offers `Try again`.
  - _Failed_: the alert and `Try again`.

Domain additions: `ClassifierTest.summarize(tests, classifiers)` (a `PassRate`
over several classifiers), `describeSummary(rate)`;
`TestGeneration.resolveGenerator(maybeChosen, downloaded)` (the chosen one when
it is downloaded, else the first of `GENERATOR_PREFERENCE` downloaded) and
`setAllKept(candidates, isKept)`.

#### Test in chats (`src/page/classifiers/history.ts`, history task)

```ts
export const init: (classifiers: ReadonlyArray<Classifier>) => UpdateReturn
export const receiveClassifiers: (model, classifiers) => Model // the list was read again
export const subscriptions // `runProgress`, as before
export type ViewInputs = Readonly<{
  engine: EngineState
  classification: ClassificationState
  toChatHref: (classifierId: ClassifierId, target: Target) => string
  toNoClassifiers: () => Html // the area's state for no classifier, drawn by the parent
}>
```

The page always answers one question: _how did my classifiers answer these
messages?_ The range picks the messages; the answers show at once, whatever
produced them (the worker, or a run). What has no answer yet is a count and an
offer.

- **Header.** `h2` "Test in chats".
- **No enabled classifier.** An `EmptyState`: with none at all
  `inputs.toNoClassifiers()` (the list's "No classifiers yet", the same on Run
  tests); with all off "Every classifier is off" and a link to
  `classifiersRouter()`. Nothing else shows.
- **The bar.** `Select` "Messages from" over `RANGES`, then the offer:
  - counting → spinner and `Counting…`;
  - some unanswered → primary `Answer 142 messages` (play) and a note `About 2
minutes. You can leave this page; it keeps going.` (`describeDuration`);
  - none → `Every message in this range has an answer.` and no button;
  - the engine not ready → the button disabled and the note that the engine is
    starting or not running.
- **Status.** `Status.view(inputs.classification, h)`.
- **A run.** `Progress` `Answering` `38 of 142` with a `Stop`. On finish or stop,
  the count and the results are read again.
- **Results.** One `Card` per enabled classifier (`byName`), with its `Tint.dot`,
  name and question, and `n answers` on the right; one row per answer in the
  kind's order, a `Progress` with `indicatorClassName: 'bg-tint'` under
  `Tint.attributes(hue, h)`, `count · percent%`, as a link to
  `toChatHref(classifier.id, target)`. A classifier with no answer in the range
  says "No answers in this range yet.". Below: `Last run: …` when there is one.

**Commands.** `LoadRun` (`latestRun`). `CountEligible { classifiers, range }`: the
jobs of the range lacking a verdict at the current version from at least one
enabled classifier. `StartRun { classifiers, range }` as before without a
classifier id. `LoadResults { classifiers, range }`: reads the clock inside
`execute` and `labelCounts` per enabled classifier →
`CompletedLoadResults { range, results: Array<{ classifierId, buckets }> }`, ignored
when the range is no longer current. `SelectedRange` recounts and re-reads the
results; `CompletedLoadResults` for another range changes nothing.

### Generating that works, answer colours and the examples

The seventh slice answers what using the sixth showed.

**Why generating failed.** The brief asked for one array of every example, with
nothing bounding its length, and the model decodes greedily. It kept writing
until `maxNewTokens` (1024) cut it off; `extractJson` then saved the first
balanced span in what was left, one inner `{ text, expected }`, and decoding
failed with `Missing key at ["examples"]`. Raising the limit only moves the cut.

**`TestGeneration`, one answer at a time.** Each request asks for exactly `count`
messages for one answer, in a shape that cannot run on, so the grammar closes it,
and the answer is known rather than named by the model, so a message can never
come back under a wrong one.

```ts
export const Length = Schema.Literals(['Short', 'Medium', 'Long'])
export const LENGTHS: ReadonlyArray<Length>
export const DEFAULT_LENGTH: Length // 'Medium'
export const lengthLabel: (length) => string // 'Short', 'A few sentences', 'A paragraph'; the option in the Select
export const outputOf: (count: number) => Schema // Struct of `message1`..`messageN`, all Schema.String
export const messagesOf: (output, count) => ReadonlyArray<string> // in key order
export const maxTokensFor: (count, length) => number // overhead plus count times the length's tokens; generous, this is the only cut-off left
export const prompt: (args: {
  classifier
  answer: Answer
  business: string
  count: number
  length: Length
}) => string
export const answersOf // as before
export const candidatesOf: (args: {
  answer: string
  messages
  startIndex: number
  seen: ReadonlyArray<string>
}) => ReadonlyArray<Candidate> // trimmed, no empty text, no text in `seen` or twice, `Target.Label`, isKept: true
```

The brief names the business only when there is one, lists every answer with its
description so the messages tell them apart, says which answer these messages must
get, and asks for the language of the question unless the business says otherwise.
Lengths: `Short` under 15 words, `Medium` two or three sentences, `Long` a paragraph
of four to six sentences with real detail. `Output`, `Example`, `toCandidates` and
the `perAnswer` brief go.

A candidate starts kept: it was written for that answer, so reviewing means
unticking what reads wrong.

**The Generate dialog.**

- `GenerateState.Generating { modelId, classifier, business, perAnswer, length, pending: Array<Answer labels>, total, candidates, failedAnswers }`:
  `ClickedStartGenerate` issues `GenerateAnswer` for the first answer;
  `CompletedGenerateAnswer` and `FailedGenerateAnswer` fold in and issue the next.
  Every run has an `attempt` (a Model field, carried by the Command and both
  Messages), and a result for another attempt is dropped, so Cancel really stops
  and a late reply cannot join a later run. `GenerateFailure.EngineUnavailable`
  ends the run; any other failure notes the answer and goes on.
- Generation options for `TransformersLanguageModel.layer`: `doSample: true`,
  `temperature: 0.8`, `topP: 0.95`, `repetitionPenalty: 1.1`, `maxNewTokens:
maxTokensFor(count, length)`, `enableThinking: false`.
- _While writing_: `Progress` with `Writing examples for "sales"` and `1 of 4`,
  then "This can take a minute." and Cancel.
- _Reviewing_: as before with candidates kept, the button `Add N tests`. When some
  answers failed, a note: `Could not write examples for: sales, support.` and Try
  again writes everything again.
- _All failed_ (`Failed`): the alert titled "The examples could not be written",
  saying in plain words: "The AI's reply came back incomplete. Try again, or ask
  for fewer examples, shorter messages or another model." and the technical reason
  below in small muted text.
- **Your business leaves the top of the dialog**: it moves inside the options
  disclosure as "About your business (optional)", with "Robotina already knows your
  question and its answers. Add this only if you want the examples to sound like
  your customers, for example a dental clinic whose patients write in Spanish."
- **The options disclosure** holds Language model, Examples per answer and **Message
  length** (`Select` over `LENGTHS`). Its label reads `Options: Gemma 4 E2B, 3 per
answer, a few sentences`.

**Answer colours.** `ClassifierColor.answerHue(classifier, label)` and
`listHue(tag, hue, index, count)`, documented in that module: worked out from the
classifier's stored hue and the answer's position, so a scale runs as a ramp and the
other kinds step around the arc by the golden ratio. Nothing makes answers of different
classifiers unique, and reordering a list reorders its colours. Chips, the tooltip's
dots, Run tests' "Should answer", history's bars and the editor's rows all read them.
`ClassifierFilter.targetAnswer(target)` names the answer a target points at.

**The examples.** `ExampleSet` (`src/domain/exampleSet.ts`): a fictional paper
company, Dunder Mifflin in Scranton, one classifier of each kind and at least five
tests each. The list's empty state offers `Load the Dunder Mifflin examples` beside
`Define your first classifier`; `CreateExamples` saves them, sets the business
description when there is none, and the list says what to try next.

### Watching things happen

The eighth slice makes the chat's verdicts quiet and the long runs visible.

**Chips.** A verdict in a chat is a dot in the colour of its answer; the
classifier shows in the tooltip's question. They sit at the start of the footer, on the row of the time and the test
button, about the height of the time, so a bubble with verdicts is no taller than one
without: `CHIPS_LINE_HEIGHT_PX` and `estimatedHeightPx`'s `hasChips` are gone. They show
only when the bubble is hovered or one has focus, and always on a touch screen, which
cannot hover. The tooltip shows the question, then the answers with their dots; `Department: sales 86%` is
the chip's accessible name.

**Run tests, one by one.** `RunTests` over the whole batch becomes `RunTest { classifier,
test, attempt }`, one at a time: `CompletedRunTest` shows the result and issues the next.
`RunState.Running { pending, finished }`; the first of `pending` reads `Answering…`,
the others `Waiting`, so an earlier result does not pass for a new one. A result is
always kept, the store holding it already, but only the current `runAttempt`'s answer
to the test it waits for moves on. `Stop` (`ClickedStopRun`) ends the run with what it
has. A failure such as a model that is not downloaded ends the run too, keeping what
finished. The summary reads `2 of 3 pass so far`, a `Progress` shows the count, and
deleting waits for the run. The engine keeps the model resident between tests, so
one load serves them all. Leaving the page stops the run, as its note says.

**History, filling up.** While a run goes, each change of `remaining` reads the answers
again (`refreshResults`, one at a time through `isRefreshingResults`), with no loading
state, so the bars and the counts grow in place. Its end reads them once more the same
way, and a failed read leaves what shows. A range change still shows the loading state,
so old answers never pass for the new range.

## The dashboard

`src/page/dashboard/page.ts` is the page at `/`: the route stays `Home`, the
shell calls it `Dashboard` and lists it first. It shows what the Test in chats
page shows, _how did my classifiers answer these messages?_, as a grid
across the whole width. It only reads: answering what has no answer yet stays
on that page, and an answer's bar links to the chats that got it.

```ts
export const Results = defineTaggedUnion({
  Loading: {},
  Loaded: {
    classifiers: Schema.Array(Classifier),
    answers: Schema.Array(Answers),
  }, // classifiers: every one, on or off
  Failed: { reason: Schema.String },
})
export const Reading = defineTaggedUnion({
  Idle: {},
  Out: {},
  OutAndBehind: {},
})
export const Model = Schema.Struct({
  range: Range,
  results: Results,
  reading: Reading,
})
export const init: () => Model // pure: nothing read, no read out
export const refresh: Update.Step<Model, Message, DatabaseService> // reads, whatever is out
export const subscriptions // `newAnswers`: every batch of settled verdicts → ReceivedVerdicts
export type ViewInputs = Readonly<{
  database: DatabaseState
  classification: ClassificationState
}>
```

- **The view.** An `h1` with the range `Select` on its right, `Status.view`, then
  one `Answers.card` per enabled classifier (`byName`) in a grid of one column,
  two from `@2xl`, three from `@5xl` and four from `@7xl` of the page's container,
  so collapsing the sidebar can add a column. Cards on a row end level. Placeholders
  while `Loading`; an `Alert` when the read failed, keeping the `Select`, or when the
  database failed to open; an `EmptyState` with no classifier (`No classifiers yet`,
  `Define your first classifier`) or with all of them off (`Every classifier is off`, `Go to
your classifiers`), neither with a range to pick.
- **`Answers`** (`src/page/classifiers/answers.ts`) is the `rangeSelect` and the
  `card` this page shares with Test in chats, generic over the Message as
  `Status` is. `answersSince` (`src/classification/history.ts`) is the count both
  read.
- **One Command.** `LoadAnswers { range }` reads the clock inside `execute`, the
  classifiers from the store and `answersSince` for the enabled ones, so a card can
  never show answers from another list. An answer for a range no longer current is
  dropped whole and leaves the read of the current one out.
- **When it reads.** The root keeps the Model from boot, so the range survives a
  visit elsewhere. `refresh` runs on entering `Home` and on `StartedDatabase` while
  `Home` is shown (`refreshDashboardWhenShown`, only with the database `Ready`). Only
  `SelectedRange` and a read after a failure go back to `Loading`; every other read
  leaves what shows until the answer arrives, and a failed one leaves it after.
- **Filling up.** The root runs `newAnswers` only while `Home` is shown and the
  database is `Ready`. A batch of verdicts starts a read when none is out. While one
  is out it moves `Reading` to `OutAndBehind`, because that read may have missed the
  batch, and one more read follows when it returns, so a run's last answers always
  show and a busy worker never stacks reads up.

## The WhatsApp settings page

`src/page/settings/whatsapp/page.ts` (whatsapp task) is the second section
of the settings area, at `/settings/whatsapp`. It links the browser to an
account the way `/chat` does and, once linked, shows everything the browser
knows about that account, and unlinks it.

### Data

```ts
// src/domain/account.ts (data task)
export const AccountDetails = Schema.Struct({
  meId: Schema.String, // the device JID as stored: `5491112345678:12@s.whatsapp.net`
  maybePhoneNumber: Schema.Option(PhoneNumber), // the user part of meId
  maybeDevice: Schema.Option(Schema.Int), // 12 above: this browser's device number
  maybeLid: Schema.Option(Schema.String), // `123456789012345@lid`, the device stripped
  maybeName: Schema.Option(Schema.String), // creds.me.name
  maybePlatform: Schema.Option(Schema.String), // creds.platform, raw (`android`, `iphone`, `smba`, `smbi`, …)
  maybeLinkedAt: Schema.Option(Schema.Int), // seconds: ADVDeviceIdentity.timestamp of creds.account.details
  maybeKeyIndex: Schema.Option(Schema.Int), // ADVDeviceIdentity.keyIndex
  isHosted: Schema.Boolean, // ADVDeviceIdentity.accountType is HOSTED
  registrationId: Schema.Int,
  hasAppStateKeys: Schema.Boolean, // creds.myAppStateKeyId is present
  processedHistoryChunks: Schema.Int, // creds.processedHistoryMessages.length
})
export const fromCreds: (creds: AuthCreds) => Option<AccountDetails> // None without creds.me; an undecodable account leaves its fields None
export const platformLabel: (platform: string) => string // android → Android, iphone/ios → iPhone, smba → WhatsApp Business on Android, smbi → WhatsApp Business on iPhone, else the raw name capitalised
```

```ts
// src/domain/directorySummary.ts (data task)
export const DirectorySummary = Schema.Struct({
  chats,
  people,
  groups,
  broadcasts,
  channels, // by Chat.kind; Person and Bot are people
  archived,
  pinned,
  muted, // muted at nowSeconds
  unreadChats,
  unreadMessages, // every chat, archived and muted included
  contacts,
  savedContacts, // savedContacts: a Some maybeSavedName
  lidMappings,
  completeHistories, // lidToPn entries; chats with isHistoryComplete
}) // all Schema.Int
export const fromDirectory: (
  directory: Directory,
  nowSeconds: number,
) => DirectorySummary
```

```ts
// packages/whatsapp/src/MessageStore.ts (data task): two new members
export const MessageStoreSummary = Schema.Struct({
  messages: Schema.Int,
  chats: Schema.Int, // distinct chat_jid
  oldest: Schema.optionalKey(Schema.Int), // seconds; absent when empty
  newest: Schema.optionalKey(Schema.Int),
})
readonly summary: Effect<MessageStoreSummary, MessageStoreError>
readonly clear: Effect<void, MessageStoreError> // every message, both backends
```

### The page

```ts
export const Details = defineTaggedUnion({
  Idle: {}, // never read
  Loading: {}, // the first read is under way
  Loaded: {
    maybeAccount: Schema.Option(AccountDetails),
    messages: MessageStoreSummary,
    maybeDatabaseBytes: Schema.Option(Schema.Number),
  },
  Failed: { reason: Schema.String },
})
export const Model = Schema.Struct({
  confirmDialog: Dialog.Model,
  details: Details,
  isTechnicalDetailsOpen: Schema.Boolean, // the "Technical details" Disclosure
})
export const init: () => Model
export const Message = defineMessageUnion({
  GotConfirmDialogMessage: { message: Dialog.Message },
  ClickedUnlink: {}, // opens the dialog
  ClickedConfirmUnlink: {}, // closes it and emits RequestedUnlink
  ClickedReconnect: {}, // emits RequestedReconnect
  ClickedRefreshDetails: {}, // LoadDetails again
  ToggledTechnicalDetails: { isOpen: Schema.Boolean },
  CompletedLoadDetails: { maybeAccount, messages, maybeDatabaseBytes },
  FailedLoadDetails: { reason },
})
export const OutMessage = defineTaggedUnion({
  RequestedUnlink: {},
  RequestedReconnect: {},
})
export const update: (
  model,
  message,
) => Update.ReturnWithOutMessage<Model, Message, OutMessage, DatabaseService>
export const refresh: (model) => Update.Return<Model, Message, DatabaseService> // LoadDetails; Idle/Failed → Loading, Loaded stays shown
export type ViewInputs = Readonly<{
  database: DatabaseState
  session: SessionState
  directory: Directory
  nowSeconds: number
  maybeSyncProgress: Option<number>
  toLinkPage: () => Html // the chat area's link page, rendered by the root
}>
export const view: Submodel.View<Model, Message, ViewInputs>
```

- **`LoadDetails`**: `Database.get` → `auth.creds` (`Option.flatMap(…,
fromCreds)`), `messages.summary`, and the IndexedDB bytes from
  `navigator.storage.estimate()` (`usageDetails.indexedDB`, Chromium only:
  `None` elsewhere or on any failure) → `CompletedLoadDetails` or
  `FailedLoadDetails` (`ResourceNotAvailable` and store errors alike). The
  root calls `refresh` when `SettingsWhatsApp` is entered and when the
  session becomes `Connected` while it is the route; the person can read
  again with `ClickedRefreshDetails`.
- **The link page is the chat area's.** `ChatArea.linkView` renders the same
  `link` Submodel `/chat` shows (one QR state, one pairing-code state, fed by
  the same root Messages); the root passes it in as `toLinkPage`, so its
  Messages stay `GotChatMessage`.
- **The view**, by `database`:
  - `Starting`: a `Spinner` with "Opening your account…"; `Failed`: an
    `Alert` with the reason.
  - `Ready { Unlinked }`: a short heading ("Link your WhatsApp") and
    `toLinkPage()`.
  - `Ready { Linked { me } }`: the account details below, which show the
    loaded details only while `maybeAccount`'s `meId` is `me.id` (a
    skeleton otherwise, so a relinked account never shows the last one's):
    - **Account**: an `Avatar` with the initials of the name (the
      directory's `maybeMe` name, else `me.name`, else the formatted
      number), the name, the number, and a `Badge` with
      `SessionState.describe` (green dot while `Connected`), with a
      `Reconnect` button while `Replaced`, `Expired`, `Failed` or
      `Reconnecting`, and the initial-sync `Progress` while
      `maybeSyncProgress` is `Some`.
    - **This browser**: device number, linked on (a long date), the phone's
      platform (`platformLabel`), the LID, whether the archive/pin/mute
      sync keys have arrived; a `Disclosure` "Technical details" with the
      device JID, registration id, key index, account type and processed
      history chunks.
    - **Chats**: the `DirectorySummary` counts.
    - **Messages**: stored messages, across how many chats, the oldest and
      newest dates, the database's size when known, and a `Refresh` button.
    - **Unlink**: a card in the destructive tone that says what unlinking
      does and a `destructive` `Unlink` button (`Icon.logOut`). While
      `SessionState.isUnlinking` it shows a `Spinner` with "Unlinking…" and
      the button is disabled.
  - **The confirmation dialog** (`Dialog`, `whatsapp-unlink-dialog`): title
    "Unlink this browser?", a description of what is lost (this browser
    forgets the credentials, the N chats and the N stored messages; the
    phone and the other devices keep everything; linking again means a new
    QR code and a fresh copy of recent history), a warning when the session
    is not `Connected` (WhatsApp will not hear about it: remove the device
    under Linked devices on the phone), and the footer: `Cancel` (the
    dialog's close bundle, the initial focus) and a `destructive` `Unlink`
    → `ClickedConfirmUnlink`.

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
`dev` script; this one is `portless run vite`: portless reads the name from
the `"portless"` key in `package.json`, picks the Vite port, registers
`robotina.local` with the proxy and advertises it on the LAN, so phones on
the same network reach the same origin. In a git worktree it registers
`<branch>.robotina.local` instead (the branch name's last segment), so a
worktree runs next to the main checkout; `portless get robotina` prints the
origin for the checkout you are in. Never run `vite` or this workspace's
`dev` directly, and test only against that origin. `vite.config.ts` lists
`.robotina.local` in `server.allowedHosts` for that, which covers the
worktree subdomains too; `portless.json` at the repository root names the
other dev servers (`design.local`, `ai-transformers.local`).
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
- The settings area has two sections (Models, WhatsApp). Profile,
  notifications and the agent's tools come later and slot into the section
  nav.
- Unlinking while the session holds no client (reconnecting, replaced,
  failed) cannot reach WhatsApp: the browser forgets the account and the
  phone keeps listing the device until the person removes it there.
- A person the phone addresses by LID before their number is known is a
  chat of their own until a mapping arrives; the chats then fold into the
  phone-number chat and the thread reads both addresses. Messages the LID
  chat received before the fold stay under the LID in the store and are
  read through the alias.
- Opening a chat zeroes its unread count in this browser only; no read
  receipt reaches the phone or the sender yet (`client.readMessages` and the
  `MarkRead` app-state change are the next step).
- Documents are still shown as their kind and caption; their inline
  thumbnail (the first page) is not used. A photo or video whose message
  carries no thumbnail is an empty box until its media shows, and the
  phone sends none with the photos and videos of the history it syncs
  after linking (video notes keep theirs); only the ones that arrive live
  have one.
- A video, or a video note, plays inside its row, so it stops when the row
  scrolls out of the virtual window. A video note shows no progress ring,
  only its position.
- A photo sent in HD shows its standard copy; the HD copy that follows it is
  hidden (`AlternateVersion`) rather than shown in its place, and an HD copy
  whose photo never reached the browser shows nothing.
- The client stores each message re-encoded from what its proto decodes, so
  a field the proto does not define is gone by the time the message is
  stored. A message type the proto learns later reads as "Unsupported
  message" in every message stored before it did.
- Media in the Cache API is never evicted by the app while the browser stays
  linked; only unlinking removes it.
- Polls, locations, contact cards and other message types the package's
  proto does not decode show as "Unsupported message"; the protocol traffic
  it decodes but the app does not interpret (edits, key shares) is hidden.
- The phone sends the history once, right after linking. A chat the
  directory missed then only comes back by unlinking and linking again;
  rebuilding the list from the stored messages is a later step.
- A second tab waits for the person to press `Use here`; it does not take
  over by itself when the tab running Robotina closes, so its notice can
  outlive that tab. Taking over by itself on becoming visible is a later step.
- A takeover waits for the evicted tab to close its database. A tab that
  never lets go (hung, or frozen by the browser) holds the takeover in
  `Starting` until it is closed.
- After a dev reload every tab starts from the same preserved Model, so which
  tab ends up owning Robotina is whichever asks first. A tab that loses that
  race may already have started opening the database; the database lock makes
  it wait, open and close in turn rather than alongside the winner.
- The engine still starts in every tab, the idle ones included.
