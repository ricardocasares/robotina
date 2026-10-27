# Hover Card

A preview card that opens on deliberate hover or focus. Reach for it to show who or what a link points to without leaving the page: a contact, a chat, a model. Because hover does not exist on touch, the card must only repeat what the trigger already links to; use Popover when the content is the point and should open on click.

Foldkit's Hover Intent is headless: it tracks pointer and focus intent for a trigger and a panel and owns no markup. `HoverCard` is the Submodel built on it. It adds the Mira card, positions it with Foldkit's Anchor runtime, and drives the enter and leave transition.

## Examples

### Basic

Rest the pointer on the trigger for 200ms, or tab to it, and the card opens. Move the pointer from the trigger into the card and it stays open; the 300ms grace period covers the gap.

::Demo{name="basic"}

### Placements

Pass `anchor` to pick a side. It is merged over the default, so `{ placement: 'top' }` keeps the 4px gap and the 8px of viewport padding. The card flips to the opposite side when the preferred one does not fit.

::Demo{name="placements"}

### Animated

Pass `isAnimated: true` to `HoverCard.init` and the card fades and scales in and out through Foldkit's `data-closed` lifecycle. It stays mounted until the leave transition settles, and re-entering it during the leave brings it back.

::Demo{name="animated"}

### Delay

`openDelay` and `closeDelay` in `HoverCard.init` set how long intent takes to register and how long the grace period lasts. Focus ignores both: it opens at once, and focus leaving closes without the grace period.

::Demo{name="delay"}

### Composed

A contact preview inside a sentence. The card holds a button of its own, and clicking it records the action and closes the card with `HoverCard.close`. Tab from the trigger reaches the button, because the card renders next to the trigger in the DOM.

::Demo{name="composed"}

## Usage

Keep the `HoverCard.Model` in your Model, forward its Messages with `Update.foldChild`, and embed the view with `h.submodel`. `HoverCard.update` emits `Opened` and `Closed` when visibility changes, so the fold names what to do with each; here it does nothing.

```ts
import { Option, Schema } from 'effect'
import { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { HoverCard } from '@whatsabi/ui'

const Model = Schema.Struct({ contactCard: HoverCard.Model })
type Model = typeof Model.Type

const init = (): Model => ({
  contactCard: HoverCard.init({ id: 'contact-card', isAnimated: true }),
})

const Message = defineMessageUnion({
  GotContactCardMessage: { message: HoverCard.Message },
})
type Message = typeof Message.Type

const ignoreOutMessage = HoverCard.OutMessage.match<
  Update.Step<Model, Message>
>({
  Opened: () => model => ({ model }),
  Closed: () => model => ({ model }),
})

const foldContactCard = Update.foldChild({
  update: HoverCard.update,
  read: (model: Model) => Option.some(model.contactCard),
  write: (model, nextContactCard) =>
    modifyFields(model, { contactCard: () => nextContactCard }),
  toParentMessage: message => Message.GotContactCardMessage({ message }),
  foldOutMessage: ignoreOutMessage,
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotContactCardMessage: ({ message: hoverCardMessage }) =>
      foldContactCard(model, hoverCardMessage),
  })

const view = (model: Model, h: HtmlBuilder<Message>) =>
  h.submodel({
    slotId: 'contact-card',
    model: model.contactCard,
    view: HoverCard.view,
    viewInputs: {
      buttonContent: ['@maria'],
      toContent: () => [h.p([], ['Maria Santos · +34 612 345 678'])],
    },
    toParentMessage: message => Message.GotContactCardMessage({ message }),
  })
```

`toContent` is a function, not an array, because Foldkit runs a function in your builder but rejects an element that already carries a handler. Build the card inside it and `h.OnClick` dispatches your Message, as the "Open chat" button does. It also means the card is only built while it is visible.

To close the card from your own update, fold `HoverCard.close` with `Update.foldChildStep`. The composed demo does that when "Open chat" is clicked. For a trigger that is not a button, such as an `<a>` with an `href`, pass `toTrigger` instead of `buttonContent`; it receives the trigger attributes and the Button classes and runs in your builder.

### How the card is positioned

Hover Intent does not position anything, and it has no place to hang a positioning Mount, because its Messages carry no Mount result. `HoverCard` therefore wraps it in a small Submodel of its own. That Submodel renders the panel with an `AnchorHoverCard` Mount, which calls the same `anchorSetup` that Popover, Tooltip and Menu use, so the card flips at the viewport edge and tracks scrolling.

One default differs from them: `portal` is `false`. The card stays beside its trigger in the DOM, so Tab from the trigger lands on the controls inside it. Pass `anchor: { portal: true }` when an ancestor clips overflow and the card must escape it.

## Styling hooks

Foldkit's Animation sets boolean `data-*` attributes and the classes target them with Tailwind's built-in variants.

| Hook             | Element | What it changes                                                                                                                                       |
| ---------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-open`      | Trigger | The outline and ghost Button variants turn `bg-muted text-foreground` while the card shows. The link variant has no open style.                       |
| `data-open`      | Panel   | Present while the card is open, absent during its leave transition.                                                                                   |
| `data-closed`    | Panel   | `data-closed:opacity-0 data-closed:scale-95` is the starting and ending state of the transition. Present only when `isAnimated` is true.              |
| `data-placement` | Panel   | The side the card sits on. `data-[placement=bottom]:origin-top` and its three siblings set the transform origin so the card grows out of the trigger. |

The card is `z-50 w-72 rounded-lg bg-popover p-2.5 text-xs/relaxed shadow-md ring-1 ring-foreground/10`. Override the width or padding with `panelClassName`.

## API

### HoverCard.init

| Name         | Type             | Default | Description                                                                          |
| ------------ | ---------------- | ------- | ------------------------------------------------------------------------------------ |
| `id`         | `string`         | none    | Unique id. The trigger is `{id}-trigger` and the panel `{id}-panel`.                 |
| `openDelay`  | `Duration.Input` | `200`   | How long the pointer must rest before the card opens. A bare number is milliseconds. |
| `closeDelay` | `Duration.Input` | `300`   | Grace period after the pointer leaves both trigger and card.                         |
| `isAnimated` | `boolean`        | `false` | Coordinates the enter and leave lifecycle so `data-closed` transitions can play.     |

### HoverCard.view

| Name              | Type                                  | Default                                         | Description                                                                                                |
| ----------------- | ------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `anchor`          | `AnchorConfig`                        | `bottom`, 4px gap, 8px padding, `portal: false` | Placement, `gap`, `offset`, viewport `padding`, `portal` and `isPlacementLocked`, merged over the default. |
| `buttonContent`   | `ReadonlyArray<Html \| string>`       | none                                            | What the trigger shows. Give this or `toTrigger`.                                                          |
| `toTrigger`       | `(render: TriggerRender) => Html`     | none                                            | Builds the trigger yourself from `{ attributes, className }`.                                              |
| `toContent`       | `() => ReadonlyArray<Html \| string>` | none                                            | Builds what the card holds, only while it is visible.                                                      |
| `ariaLabel`       | `string`                              | none                                            | Accessible name for an icon-only trigger.                                                                  |
| `buttonVariant`   | `Button.Variant`                      | `'link'`                                        | The trigger's Button variant.                                                                              |
| `buttonSize`      | `Button.Size`                         | `'default'`                                     | The trigger's Button size.                                                                                 |
| `buttonClassName` | `string`                              | none                                            | Merged into the trigger's classes; yours win.                                                              |
| `panelClassName`  | `string`                              | none                                            | Merged into the card's classes; yours win.                                                                 |
| `className`       | `string`                              | none                                            | Merged into the `relative inline-block` wrapper.                                                           |

### Helpers

| Name                                     | Description                                                                      |
| ---------------------------------------- | -------------------------------------------------------------------------------- |
| `HoverCard.close`                        | Closes the card at once. It stays closed until pointer and focus have both left. |
| `HoverCard.triggerId(id)`, `panelId(id)` | The DOM ids, for a `<label for>` or a test.                                      |
| `HoverCard.OutMessage`                   | `Opened` and `Closed`, emitted only when visibility changes.                     |

## Accessibility

The trigger gets `aria-expanded` and, while the card is open, `aria-controls`. The card has no role: it is supplementary, so nothing in it may be the only way to do something. Focus opens it immediately, Escape closes it at once and returns focus to the trigger, and focus leaving both trigger and card closes it without the pointer grace period.

Give an icon-only trigger an accessible name with `ariaLabel`. Keep the card to a preview of what the trigger already links to, since touch users never see it.

::Source
