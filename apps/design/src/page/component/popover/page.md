# Popover

A floating panel of arbitrary content anchored to a trigger. Reach for it when a control needs more room than a list of actions: a short explanation, a handful of choices, a small form. Use Menu when every row is an action, Tooltip when the label needs no interaction, and Dialog when the task should take over the page.

The trigger is an outline Button, or any element you build with `toTrigger`, and the panel is the Mira popover surface. Both come from Foldkit's `Popover`, so open state, click-outside dismissal, Escape and focus return are already handled.

## Examples

### Basic

The panel holds any content. `Popover.header`, `Popover.title` and `Popover.description` are the Mira text parts for a heading and its explanation.

::Demo{name="basic"}

### Placements

Pass `anchor` to pick a side. It is merged over the default, so `{ placement: 'top' }` keeps the 4px gap and the 8px of viewport padding. The panel flips to the opposite side when the preferred one does not fit, so these four open where there is room.

::Demo{name="placements"}

### Arrow

`hasArrow` draws a pointer from Foldkit's `arrow` bundle. It follows the side the panel actually sits on, so it stays correct after a flip. With an arrow the default `gap` grows from 4px to 10px so the pointer clears the trigger.

::Demo{name="arrow"}

### Animated

Pass `isAnimated: true` to `Popover.init` and the panel fades and scales in and out through Foldkit's `data-closed` lifecycle. Without it the panel appears and disappears at once.

::Demo{name="animated"}

### Disabled

`isDisabled` dims the trigger and stops it from opening anything.

::Demo{name="disabled"}

### Composed

Content built in your view dispatches your Messages. Choosing a duration records the choice and closes the popover with `Popover.close`, folded as a step so it runs after your own update.

::Demo{name="composed"}

## Usage

Keep the `Popover.Model` in your Model, forward its Messages with `Update.foldChild`, and embed the view with `h.submodel`. `Popover.update` can emit `Opened` and `Closed`, so the fold names what to do with each; here it does nothing.

```ts
import { Option, Schema } from 'effect'
import { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Popover } from '@whatsabi/ui'

const Model = Schema.Struct({ syncPopover: Popover.Model })
type Model = typeof Model.Type

const init = (): Model => ({
  syncPopover: Popover.init({ id: 'sync-status', isAnimated: true }),
})

const Message = defineMessageUnion({
  GotSyncPopoverMessage: { message: Popover.Message },
})
type Message = typeof Message.Type

const ignoreOutMessage = Popover.OutMessage.match<Update.Step<Model, Message>>({
  Opened: () => model => ({ model }),
  Closed: () => model => ({ model }),
})

const foldSyncPopover = Update.foldChild({
  update: Popover.update,
  read: (model: Model) => Option.some(model.syncPopover),
  write: (model, nextSyncPopover) =>
    modifyFields(model, { syncPopover: () => nextSyncPopover }),
  toParentMessage: message => Message.GotSyncPopoverMessage({ message }),
  foldOutMessage: ignoreOutMessage,
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotSyncPopoverMessage: ({ message: popoverMessage }) =>
      foldSyncPopover(model, popoverMessage),
  })

const view = (model: Model, h: HtmlBuilder<Message>) =>
  h.submodel({
    slotId: 'sync-status',
    model: model.syncPopover,
    view: Popover.view,
    viewInputs: {
      buttonContent: ['Sync status'],
      toContent: () => [
        Popover.header(
          {
            children: [
              Popover.title({ children: ['Sync status'] }, h),
              Popover.description(
                { children: ['Your phone is connected.'] },
                h,
              ),
            ],
          },
          h,
        ),
      ],
    },
    toParentMessage: message => Message.GotSyncPopoverMessage({ message }),
  })
```

`toContent` is a function, not an array, because Foldkit runs a function in your builder but rejects an element that already carries a handler. Build the panel inside it and `h.OnClick` dispatches your Message, as the composed demo's duration buttons do. It also means the panel is only built while it is visible.

To open or close it from your own update, fold `Popover.open` or `Popover.close` with `Update.foldChildStep`. The composed demo above does exactly that when a duration is chosen.

## Styling hooks

Foldkit sets boolean `data-*` attributes and the classes target them with Tailwind's built-in variants.

| Hook             | Element | What it changes                                                                                                                                         |
| ---------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-open`      | Trigger | The outline and ghost Button variants turn `bg-muted text-foreground` while the panel is open.                                                          |
| `data-disabled`  | Trigger | `data-disabled:pointer-events-none data-disabled:opacity-50` dims the Button and stops pointer events.                                                  |
| `data-closed`    | Panel   | `data-closed:opacity-0 data-closed:scale-95` is the starting and ending state of the transition. Present only when `isAnimated` is true.                |
| `data-placement` | Panel   | The side the panel sits on. `data-[placement=bottom]:origin-top` and its three siblings set the transform origin so the panel grows out of the trigger. |
| `data-placement` | Arrow   | `group-data-[placement=…]/popover:` pins the arrow to the facing edge and rotates it for `top`, `left` and `right`.                                     |

The panel is `z-50 w-72 rounded-lg bg-popover p-2.5 text-xs shadow-md ring-1 ring-foreground/10`. Override the width or padding with `panelClassName`.

## API

### Popover.init

| Name           | Type      | Default | Description                                                                                      |
| -------------- | --------- | ------- | ------------------------------------------------------------------------------------------------ |
| `id`           | `string`  | none    | Unique id. The trigger is `{id}-button`, the panel `{id}-panel` and the arrow `{id}-arrow`.      |
| `isAnimated`   | `boolean` | `false` | Coordinates the enter and leave lifecycle so `data-closed` transitions can play.                 |
| `isModal`      | `boolean` | `false` | Locks page scroll and marks everything else inert while the panel is open.                       |
| `contentFocus` | `boolean` | `false` | Hands focus to your content: the panel is not focusable and does not close when focus leaves it. |

### Popover.view

| Name              | Type                                  | Default                             | Description                                                                                                |
| ----------------- | ------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `isDisabled`      | `boolean`                             | `false`                             | Disables the trigger.                                                                                      |
| `focusSelector`   | `string`                              | the panel                           | CSS selector for the element to focus once the panel is positioned.                                        |
| `arrowPadding`    | `number`                              | `12`                                | Distance in pixels the arrow keeps from the panel corners.                                                 |
| `ariaLabel`       | `string`                              | none                                | Accessible name for an icon-only trigger.                                                                  |
| `ariaLabelledBy`  | `string`                              | none                                | Id of an element that names the trigger.                                                                   |
| `anchor`          | `AnchorConfig`                        | `bottom`, 4px gap (10px with arrow) | Placement, `gap`, `offset`, viewport `padding`, `portal` and `isPlacementLocked`, merged over the default. |
| `buttonContent`   | `ReadonlyArray<Html \| string>`       | none                                | What the trigger shows. Give this or `toTrigger`.                                                          |
| `toTrigger`       | `(render: TriggerRender) => Html`     | none                                | Builds the trigger yourself from `{ attributes, className }`, for an avatar or a link.                     |
| `toContent`       | `() => ReadonlyArray<Html \| string>` | none                                | Builds what the panel holds, only while it is visible.                                                     |
| `hasArrow`        | `boolean`                             | `false`                             | Draws a pointer that follows the panel's side.                                                             |
| `buttonVariant`   | `Button.Variant`                      | `'outline'`                         | The trigger's Button variant.                                                                              |
| `buttonSize`      | `Button.Size`                         | `'default'`                         | The trigger's Button size.                                                                                 |
| `buttonClassName` | `string`                              | none                                | Merged into the trigger's classes; yours win.                                                              |
| `panelClassName`  | `string`                              | none                                | Merged into the panel's classes; yours win.                                                                |
| `className`       | `string`                              | none                                | Merged into the `relative inline-block` wrapper.                                                           |

### Parts and helpers

| Name                                          | Description                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------- |
| `Popover.header`, `title`, `description`      | Mira text parts for the panel. Each takes `{ children, className? }` and the builder. |
| `Popover.open`, `Popover.close`               | Programmatic entry points. Fold them with `Update.foldChildStep`.                     |
| `Popover.buttonId(id)`, `Popover.arrowId(id)` | The DOM ids, for a `<label for>` or a test.                                           |
| `Popover.OutMessage`                          | `Opened` and `Closed`, emitted only when visibility changes.                          |

## Accessibility

Foldkit gives the trigger `aria-expanded` and, while the panel is open, `aria-controls`. The panel is a disclosure, not a dialog or a menu, so it has no role. It takes focus when it opens, Tab moves through its content, Escape closes it and returns focus to the trigger, and by default focus leaving the panel closes it.

Give an icon-only trigger an accessible name with `ariaLabel`, or point a visible `<label for>` at `Popover.buttonId(id)`. Put a heading and a description in the panel so it announces what it is for. Pass `contentFocus: true` when the panel holds another popover and you manage focus yourself.

::Source
