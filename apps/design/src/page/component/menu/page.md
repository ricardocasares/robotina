# Menu

A dropdown of actions with groups, headings, separators and typeahead. Reach for it when every row does something: pin a chat, mute it, delete it. Use Popover when the panel holds content rather than a list, and Listbox or Select when the choice becomes a value.

`Menu.create<Item>()` binds the Foldkit Menu to your item type, so the `Selected` OutMessage hands your update the item you declared, not a string. The trigger is an outline Button and the panel is the Mira dropdown surface.

## Examples

### Basic

Open it with the pointer, or focus the trigger and press Enter, Space or the arrow keys. Typing a letter jumps to the next item that starts with it.

::Demo{name="basic"}

### Groups, headings and shortcuts

`itemGroupKey` splits contiguous items into groups. A separator sits between groups, and `groupToHeading` adds a muted label above one. `itemToVariant` marks the destructive rows, and an item's content can carry its own shortcut hint.

::Demo{name="groups"}

### Alignment

`anchor` positions the panel against the trigger. `bottom-start` lines the edges up on the left, `bottom-end` on the right, and either flips to the top when there is no room below.

::Demo{name="alignment"}

### Animated

Pass `isAnimated: true` to `Menu.init` and the panel fades and scales in and out through Foldkit's `data-closed` lifecycle. Without it the panel appears and disappears at once.

::Demo{name="animated"}

### Disabled

`isButtonDisabled` stops the trigger from opening anything. `isItemDisabled` dims a row and skips it during keyboard navigation and typeahead.

::Demo{name="disabled"}

### Composed

An icon-only trigger on a conversation row. The `Selected` OutMessage carries the chosen item, folded into the parent Model with `foldOutMessage`; the menu has already closed by then.

::Demo{name="composed"}

## Usage

Create the bound Menu once at module scope, keep a `Menu.Model` in your Model, forward its Messages with `Update.foldChild`, and embed the view with `h.submodel`. The OutMessage handler receives the selected item.

```ts
import { Option, Schema } from 'effect'
import { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Icon, Menu } from '@whatsabi/ui'

const Action = Schema.Literals([
  'Pin chat',
  'Mute notifications',
  'Delete chat',
])
type Action = typeof Action.Type

const ActionMenu = Menu.create<Action>()

const Model = Schema.Struct({
  menu: Menu.Model,
  maybeLastAction: Schema.Option(Action),
})
type Model = typeof Model.Type

const init = (): Model => ({
  menu: Menu.init({ id: 'chat-actions', isAnimated: true }),
  maybeLastAction: Option.none(),
})

const Message = defineMessageUnion({
  GotMenuMessage: { message: Menu.Message },
})
type Message = typeof Message.Type

const foldMenu = Update.foldChild({
  update: ActionMenu.update,
  read: (model: Model) => Option.some(model.menu),
  write: (model, nextMenu) => modifyFields(model, { menu: () => nextMenu }),
  toParentMessage: message => Message.GotMenuMessage({ message }),
  foldOutMessage: Menu.OutMessage.match<
    Update.Step<Model, Message>,
    Menu.OutMessage<Action>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          maybeLastAction: () => Option.some(value),
        }),
      }),
  }),
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotMenuMessage: ({ message: menuMessage }) => foldMenu(model, menuMessage),
  })

const view = (model: Model, h: HtmlBuilder<Message>) =>
  h.submodel({
    slotId: 'chat-actions',
    model: model.menu,
    view: ActionMenu.view,
    viewInputs: {
      items: ['Pin chat', 'Mute notifications', 'Delete chat'],
      itemToContent: action => h.span([], [action]),
      itemToVariant: action =>
        action === 'Delete chat' ? 'destructive' : 'default',
      buttonContent: Icon.ellipsis(''),
      buttonVariant: 'ghost',
      buttonSize: 'icon',
      ariaLabel: 'Chat actions',
      anchor: { placement: 'bottom-end', gap: 4, padding: 8 },
    },
    toParentMessage: message => Message.GotMenuMessage({ message }),
  })
```

To open or close it from your own update, call `ActionMenu.open` or `ActionMenu.close` through `Update.foldChildStep`. Mira's checkbox items, radio items and sub-menus are not here, because Foldkit's Menu has no such parts.

## Styling hooks

Foldkit sets boolean `data-*` attributes and the classes target them with Tailwind's built-in variants.

| Hook            | Element | What it changes                                                                                                                                              |
| --------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `data-open`     | Trigger | The outline and ghost Button variants turn `bg-muted text-foreground` while the menu is open.                                                                |
| `data-disabled` | Trigger | `data-disabled:pointer-events-none data-disabled:opacity-50` dims the Button and stops pointer events.                                                       |
| `data-active`   | Item    | The pointer or keyboard highlight: `data-active:bg-accent data-active:text-accent-foreground`. The destructive variant uses `data-active:bg-destructive/10`. |
| `data-disabled` | Item    | `data-disabled:pointer-events-none data-disabled:opacity-50` dims the row.                                                                                   |
| `data-closed`   | Panel   | `data-closed:opacity-0 data-closed:scale-95` is the starting and ending state of the transition. Present only when `isAnimated` is true.                     |

The panel is `z-50 min-w-32 rounded-lg bg-popover p-1 shadow-md ring-1 ring-foreground/10`. A row is `min-h-7 rounded-md px-2 py-1 text-xs/relaxed`. A heading is `px-2 py-1.5 text-xs text-muted-foreground` and a separator is `-mx-1 my-1 h-px bg-border/50`.

## API

### Menu.init

| Name         | Type      | Default | Description                                                                      |
| ------------ | --------- | ------- | -------------------------------------------------------------------------------- |
| `id`         | `string`  | none    | Unique id. The trigger is `{id}-button` and the panel `{id}-items`.              |
| `isAnimated` | `boolean` | `false` | Coordinates the enter and leave lifecycle so `data-closed` transitions can play. |
| `isModal`    | `boolean` | `false` | Locks page scroll and marks everything else inert while the menu is open.        |

### ActionMenu.view

| Name               | Type                                   | Default        | Description                                                                       |
| ------------------ | -------------------------------------- | -------------- | --------------------------------------------------------------------------------- |
| `items`            | `ReadonlyArray<Item>`                  | none           | The rows, in order.                                                               |
| `isItemDisabled`   | `(item, index) => boolean`             | none           | Dims a row and skips it during navigation.                                        |
| `itemToSearchText` | `(item, index) => string`              | the item       | What typeahead matches against.                                                   |
| `isButtonDisabled` | `boolean`                              | `false`        | Disables the trigger.                                                             |
| `itemGroupKey`     | `(item, index) => string`              | none           | Splits contiguous items into groups with a separator between them.                |
| `anchor`           | `AnchorConfig`                         | `bottom-start` | Placement, `gap`, `offset`, viewport `padding`, `portal` and `isPlacementLocked`. |
| `ariaLabel`        | `string`                               | none           | Accessible name for an icon-only trigger.                                         |
| `ariaLabelledBy`   | `string`                               | none           | Id of an element that names the trigger.                                          |
| `itemToContent`    | `(item, context) => Html`              | none           | What a row shows. `context` is `{ isActive, isDisabled }`.                        |
| `itemToVariant`    | `(item) => 'default' \| 'destructive'` | `'default'`    | The destructive variant tints the row and its icon.                               |
| `groupToHeading`   | `(groupKey) => Html \| undefined`      | none           | A muted label above a group; `undefined` for none.                                |
| `buttonContent`    | `Html`                                 | none           | What the trigger shows.                                                           |
| `buttonVariant`    | `Button.Variant`                       | `'outline'`    | The trigger's Button variant.                                                     |
| `buttonSize`       | `Button.Size`                          | `'default'`    | The trigger's Button size.                                                        |
| `buttonClassName`  | `string`                               | none           | Merged into the trigger's classes; yours win.                                     |
| `itemClassName`    | `string`                               | none           | Merged into every row's classes; yours win.                                       |
| `itemsClassName`   | `string`                               | none           | Merged into the panel's classes; yours win.                                       |
| `className`        | `string`                               | none           | Merged into the `relative inline-block` wrapper.                                  |

### Helpers

| Name                                     | Description                                                                             |
| ---------------------------------------- | --------------------------------------------------------------------------------------- |
| `ActionMenu.open`, `close`, `selectItem` | Programmatic entry points. Fold them with `Update.foldChildStep` or `Update.foldChild`. |
| `Menu.buttonId(id)`                      | The trigger's DOM id, for a `<label for>` or a test.                                    |
| `Menu.OutMessage`                        | `Selected` with the item and its index, emitted after the menu has closed.              |

## Accessibility

The trigger has `aria-haspopup="menu"`, `aria-expanded` and, while open, `aria-controls`. The panel is a `role="menu"` whose rows are `menuitem`s; focus stays on the panel and `aria-activedescendant` follows the active row. Arrow keys, Home, End and Page Up and Down move, Enter and Space choose, Escape closes and returns focus to the trigger, and typing jumps by first letters.

Give an icon-only trigger an accessible name with `ariaLabel`. Use short, verb-first row labels, and say why a row is disabled somewhere the user can read it, since a dimmed row cannot explain itself.

::Source
