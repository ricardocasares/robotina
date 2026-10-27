# Agent Development Notes

`@whatsabi/ui` is the Whatsabi design system: Foldkit UI components dressed in
the shadcn **Mira** style, plus the presentational primitives Foldkit UI leaves
to the application. Read [`../../apps/web/FOLDKIT.md`](../../apps/web/FOLDKIT.md)
first: every convention there (Elm architecture, naming, `Option`, no `switch`,
no `NoOp`, Effect modules over native methods) applies to this package.

Everything here is a Tailwind class string. The only CSS is
[`src/styles.css`](./src/styles.css): the tokens, the `dark` variant and the
base layer. Never add a stylesheet, a `<style>`, or a keyframe.

## Sources of truth

| Question                                                | Where the answer is                                                                                                                                                                                                                   |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What does the Mira version of this component look like? | The shadcn registry sources saved under `/private/tmp/claude-501/-Users-rick-Code-whatsabi/ac223ce2-30bd-4cb6-b754-ed9da3214bdb/scratchpad/downloads/shadcn-mira/src/<name>.tsx`                                                      |
| Which attributes does the Foldkit component give me?    | `.repos/foldkit/packages/ui/src/<name>/index.ts` (`ViewConfig`, `ViewInputs`, the `*Attributes` bundle) and `public.ts` (what the package exports)                                                                                    |
| Which `data-*` hooks does it set, and when?             | The **Styling** table in `.repos/foldkit/packages/website/src/page/ui/<name>Page.md`                                                                                                                                                  |
| How is it wired into a Foldkit app?                     | `.repos/foldkit/packages/website/src/page/ui/demo/<name>.ts` and `.repos/foldkit/examples/ui-showcase/src/ui/view/<name>.ts`                                                                                                          |
| How does a finished module look?                        | [`src/button.ts`](./src/button.ts) (helper with variants), [`src/switch.ts`](./src/switch.ts) (controlled helper with slots), [`src/menu.ts`](./src/menu.ts) (Submodel bundle), [`src/card.ts`](./src/card.ts) (presentational parts) |

The Mira file is the visual spec and the Foldkit docs are the behavioural
spec. Blog posts about Mira are not sources. Never import from `.repos/`.

## The module contract

One file per component, named after the Foldkit module in camelCase
(`datePicker.ts`), exported as a namespace from [`src/index.ts`](./src/index.ts)
(already listed; do not edit the barrel). Each module:

1. Opens with a doc comment: what it is, which Foldkit component it wraps,
   which hooks it styles, and a one-line usage example.
2. Declares its variants and sizes as string-literal unions named `Variant`
   and `Size`, with the shadcn names in lowercase (`'outline'`, `'icon-sm'`).
3. Keeps class strings in `UPPER_CASE_CLASS_NAME` constants and
   `Record<Variant, string>` tables, one per element the component renders.
4. Exports `className(options)` when the look is useful on another element
   (a link styled as a button, a badge on an anchor). Options that receive
   destructured values are typed `?: T | undefined`, because
   `exactOptionalPropertyTypes` is on.
5. Exports `view(config, h)` for helpers. `config` is
   `Omit<Foldkit.ViewConfig<Message>, 'toView' | …> & Readonly<{ slots, variant?, size?, className? }>`.
   Forward the Foldkit fields with a rest spread (`...foldkitConfig`), never
   field by field; spread Foldkit's attribute bundle first, then `h.Class`,
   then the consumer's `attributes`, so a later attribute wins.
6. Slots are `ReadonlyArray<Html | string>` (`children`, `label`,
   `description`); an absent optional slot renders `h.empty`.
7. For a Submodel, re-export `Model`, `Message`, `OutMessage`, `init` and the
   public helpers from `@foldkit/ui/<name>` and replace only the view. A
   selection bundle (`Menu`, `Listbox`, `Combobox`) wraps Foldkit's `create`
   as [`src/menu.ts`](./src/menu.ts) does, including the lint disable and its
   `NOTE`. Take `ViewInputs` minus the class-name fields, add the styled
   fields (`itemToContent`, `buttonVariant`, extra `className`s), and type the
   view with `Submodel.View<Model, Message, ViewInputs<Item>>`.
8. Uses `cn` for every class merge and puts the consumer's `className` last.

## Translating a Mira class string

Copy the Mira file's class string and keep every value exact: `h-7`,
`text-xs/relaxed`, `rounded-md`, `border-input bg-input/20`, `ring-2
ring-ring/30`, `min-h-7`, `shadow-md ring-1 ring-foreground/10`, `p-1`. Do not
round, do not substitute a nicer value. Then:

- Replace every state selector with the Foldkit hook from the component's
  Styling table. Foldkit sets boolean attributes, so Tailwind's built-in
  variants apply directly: `data-disabled:`, `data-checked:`,
  `data-indeterminate:`, `data-open:`, `data-active:` (the keyboard or
  pointer highlight), `data-selected:`, `data-invalid:`, `data-readonly:`,
  `data-drag-over:`, `data-current:`, `data-[placement=top]:`. Foldkit never
  sets the native `disabled`, so `disabled:` and `peer-disabled:` are dead;
  `aria-invalid:` is `data-invalid:`; Radix's `data-[state=…]`,
  `data-highlighted`, `aria-expanded:` on a trigger and `focus:` on a menu
  item all become the Foldkit hook that means the same thing.
- Drop what is not ours: `cn-*` classes (shadcn's own stylesheet),
  `animate-in`/`animate-out`/`fade-*`/`zoom-*`/`slide-*` (tw-animate-css),
  `origin-(--radix-*)` and other `--radix-*` variables, and `data-slot`
  except where our own selectors need it (`card.ts`).
- Group markers (`group/switch`, `group-data-checked/switch:`) stay: they
  are how a thumb reads its track's state.
- Colours are tokens only (`bg-background`, `text-muted-foreground`,
  `ring-foreground/10`). A literal colour appears only where the Mira file
  has one (`bg-black/80` on the dialog backdrop, `bg-white` on the slider
  thumb).
- Icons: use [`src/icon.ts`](./src/icon.ts). Inside a component pass `''` so
  the component's `[&_svg:not([class*='size-'])]` rule sizes it; standalone
  pass `'size-4'`. A glyph that is missing goes in your own module as a
  private helper built like `icon.ts` (Lucide path data, 24-unit box); say
  so in your report and the integrator moves it into `icon.ts`.

## Motion

Foldkit's own lifecycle only. A floating or modal component takes
`isAnimated: true` in `init` and then carries `data-closed`, `data-enter`,
`data-leave` on the wrapper Foldkit animates; style that wrapper with a CSS
transition, Mira's timing:

```
transition duration-100 ease-out data-closed:opacity-0 data-closed:scale-95
```

Disclosure uses `attributes.animatePanel`; Toast styles its entry phases;
custom motion goes through the `Animation` Submodel. No `tw-animate-css`, no
keyframes.

## Accessibility and theming

- Never remove or reorder what Foldkit's bundle sets; our attributes come
  after it.
- Keep Mira's focus ring (`focus-visible:border-ring focus-visible:ring-2
focus-visible:ring-ring/30`) on every focusable element.
- Every component must read in both themes. The `dark:` variant follows
  `<html data-theme="dark">`; the Mira file's `dark:` classes carry over as
  they are.
- Text sizes stay Mira's; page copy uses `typography.ts`.

## Tests

Every component ships `src/<name>.scene.test.ts` driven with `foldkit/scene`
(see [`src/button.scene.test.ts`](./src/button.scene.test.ts)): the default
render carries Foldkit's attributes and our classes; each state hook renders
its classes; an interaction dispatches the parent's Message. Submodels get a
`story` test for their wrapper only when the wrapper adds behaviour; the
Foldkit Submodel itself is already tested upstream.

## Verifying your work

```bash
cd packages/ui && bunx tsc --noEmit && bunx oxlint src && bunx vitest run
```

(The same checks run through Turborepo as `bunx turbo run typecheck test
--filter=@whatsabi/ui`; call the tools directly while other agents share the
checkout, so concurrent runs never contend for Turborepo's cache.)

Format only the files you touched: `bunx oxfmt --disable-nested-config
packages/ui/src/<file>.ts`. Do not run `bun run lint` or `bun run format` at
the root: the Effect lint step patches `node_modules` and the root format
touches the whole tree, so the integrator runs both once at the end.

## Ownership

Touch only the modules and tests assigned to you. `index.ts`, `styles.css`,
`cn.ts`, `icon.ts`, `theme.ts`, `typography.ts` and `package.json` belong to
the integrator; a dependency you think you need is a question, not an
install. Never commit, branch, stash or otherwise run git.
