# Agent Development Notes

This is a Foldkit app. Read [`FOLDKIT.md`](./FOLDKIT.md) before writing any code in this project. It covers the architecture, the APIs, and the conventions the project is built on.

Foldkit owns `FOLDKIT.md` and replaces it whole on upgrade. This file is yours. Anything you want an agent to know about this project goes below, where an upgrade won't touch it.

`FOLDKIT.md` reads the line below to decide whether it has already offered to vendor the Foldkit source. Leave it in place.

subtree_prompted: true

## Project Notes

`@robotina/design` is the design-system site: the live reference for
[`@robotina/ui`](../../packages/ui/AGENTS.md). It has three parts, all under
`src/page/`:

| Route                | What it shows                                          | Lives in                                                  |
| -------------------- | ------------------------------------------------------ | --------------------------------------------------------- |
| `/showcase`          | A masonry of cards, each an everyday Robotina task     | `showcase/card/<slug>.ts`                                 |
| `/components/<slug>` | One page per component: prose, live demos, source, API | `component/<slug>/page.md` and `component/<slug>/demo.ts` |
| `/blocks/<slug>`     | A whole screen assembled from the components           | `block/block/<slug>.ts`                                   |

This app lives at `apps/design` in a Bun + Turborepo monorepo (see the root
`AGENTS.md`). The Foldkit subtree is at `.repos/foldkit` (where `FOLDKIT.md`
says `repos/foldkit`), read-only and never imported.

The dev server starts only with `bun dev` from the repository root, which
runs Vite through portless in LAN mode and serves the site at
`https://design.local`; never start `vite` or this workspace's `dev`
directly.

### What is generated

[`src/catalogue.ts`](./src/catalogue.ts) lists every component, card and
block. The three `registry.ts` files (`page/component`, `page/showcase`,
`page/block`) are generated from it and wire each module into the app's Model,
Messages and views. Never edit a registry or the catalogue; the integrator
regenerates them with `bun run scripts/scaffold.ts` (from this directory),
which also writes a stub for any new entry. Routing, the layout, the theme
menu and the prose styling are the integrator's too.

### The demo module contract (`component/<slug>/demo.ts`)

A demo module is a Submodel the registry folds into the page:

```ts
export const Model = Schema.Struct({ … })        // the demos' state
export type Model = typeof Model.Type
export const init = (): Model => …
export const Message = defineMessageUnion({ … })
export type Message = typeof Message.Type
export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, { … })
export type ViewInputs = Readonly<{ demo: string }>
export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) => …,
)
```

`demo` is the `name` attribute of the `::Demo{name="…"}` directive that
rendered it, so one module serves every demo on its page: match on it with
`Match.value(demo).pipe(Match.when('basic', …), …, Match.orElse(unknownDemo))`.
State lives in the Model (which switch is on, which dialog is open, what the
input holds); Messages are facts; an embedded Foldkit Submodel (a Menu, a
Dialog) is a field of the Model folded with `Update.foldChild` exactly as the
Foldkit website's `page/ui/demo/<name>.ts` does. The whole file is shown on
the page under "Demo source", so it is itself documentation: no dead code, no
console logging, names that explain themselves.

### What a good component page has (`component/<slug>/page.md`)

The page is markdown with two directives, `::Demo{name="…"}` and `::Source`,
declared in [`src/islands.ts`](./src/islands.ts). The build validates every
directive, so an unknown name or attribute fails `vite build`.

1. The title (`# Name`) and one paragraph: what it is for and when to reach
   for it instead of its neighbours.
2. **Examples**: three or more demos, each introduced by a sentence. Always
   `basic`; then the variants and sizes side by side; then every state hook
   (disabled, invalid, read-only, open, indeterminate…); then one composed
   example that reads like product UI, with Robotina content (contacts,
   chats, the agent, models, devices), never lorem ipsum or "Item 1".
3. **Usage**: a fenced `ts` code block showing the call from a Foldkit view,
   copied from the demo, with the Message it dispatches.
4. **Styling hooks**: a table of the Foldkit `data-*` attributes the wrapper
   styles and what each one changes (from the Foldkit Styling table, in our
   words, naming the classes).
5. **API**: a table of the wrapper's config: name, type, default,
   description. Foldkit fields first, then ours.
6. **Accessibility**: two or three lines on what Foldkit guarantees
   (roles, keyboard, focus) and what the consumer must still provide (a
   label, a description id).
7. `::Source` at the end.

Keep sentences short and concrete, in the voice of a maintainer writing for
a colleague. The prose styling is fixed; write plain markdown.

### Showcase cards and blocks

A card (`showcase/card/<slug>.ts`) and a block (`block/block/<slug>.ts`)
are Submodels with the same `Model`/`Message`/`init`/`update`/`view` shape,
without `ViewInputs`; a block also exports its `meta`. A card renders one
`Card.view` and nothing outside it; it should hold its own realistic state
(a table that sorts, a form that validates, a dialog that opens). A block
fills the frame it is given (`h-full`, `min-h-[calc(100vh-3rem)]` is the
page's job) and is responsive from 360px up.

### Verifying your work

```bash
cd apps/design && bunx tsc --noEmit && bunx oxlint src
```

```bash
cd apps/design && bunx vite build --outDir /private/tmp/claude-501/-Users-rick-Code-robotina/ac223ce2-30bd-4cb6-b754-ed9da3214bdb/scratchpad/design-build-$RANDOM
```

The build is what validates the markdown directives and the `?raw` imports,
so run it. Format only the files you touched with
`bunx oxfmt --disable-nested-config <paths>`. Do not run `bun run lint` or
`bun run format` at the root, do not start the dev server, and do not use a
browser: the integrator checks every page visually once the wave lands.

### Ownership

Touch only the component folders, cards or blocks assigned to you. Never
commit, branch, stash or otherwise run git.
