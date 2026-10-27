# Tooltip

A short label that appears on hover after a delay, or at once on keyboard focus. Reach for it to name an icon-only button or to add one line of context to a control. Because it depends on hover and focus, never put anything in it that a touch user must reach: use Popover for rich or interactive content.

The trigger is an outline Button and the bubble is Mira's inverted tooltip with a small arrow. Both come from Foldkit's `Tooltip`, so the delay, Escape and `role="tooltip"` wiring are already done.

## Examples

### Basic

Hover the button and wait half a second, or tab to it and the tip shows at once.

::Demo{name="basic"}

### Placements

Pass `anchor` to pick a side. It is merged over the default, so `{ placement: 'bottom' }` keeps the 10px gap and the 8px of viewport padding. The bubble flips to the opposite side when the preferred one does not fit. The arrow follows `data-placement`, so it keeps pointing at the trigger.

::Demo{name="placements"}

### Delay

`showDelay` in `Tooltip.init` is how long the pointer must rest on the trigger. The default is 500ms. Keyboard focus ignores it.

::Demo{name="delay"}

### Icon buttons and shortcuts

An icon-only trigger needs `ariaLabel`, since the tooltip describes the button but does not name it. A key hint inside the bubble is picked up by the `has-data-[slot=kbd]` and `**:data-[slot=kbd]` rules on the panel, which tighten its padding and lift the key above the arrow.

::Demo{name="shortcut"}

### Disabled

`isDisabled` ignores hover, focus and the keyboard, so the tooltip never opens. A disabled control is also dimmed and blocks pointer events, which is why a tooltip cannot explain why it is disabled; say that in the page instead.

::Demo{name="disabled"}

### Composed

`toTrigger` hands you Foldkit's trigger attributes and the Button classes so the trigger can do something of its own. Here it copies the pairing code, the tip reports the result, and the tooltip's `Hidden` OutMessage puts the label back when the pointer leaves.

::Demo{name="composed"}

## Usage

Keep the `Tooltip.Model` in your Model, forward its Messages with `Update.foldChild`, and embed the view with `h.submodel`. `Tooltip.update` can emit `Shown` and `Hidden`, so the fold names what to do with each; here it does nothing.

```ts
import { Option, Schema } from 'effect'
import { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Tooltip } from '@whatsabi/ui'

const Model = Schema.Struct({ muteTooltip: Tooltip.Model })
type Model = typeof Model.Type

const init = (): Model => ({
  muteTooltip: Tooltip.init({ id: 'mute-tooltip' }),
})

const Message = defineMessageUnion({
  GotMuteTooltipMessage: { message: Tooltip.Message },
})
type Message = typeof Message.Type

const ignoreOutMessage = Tooltip.OutMessage.match<Update.Step<Model, Message>>({
  Shown: () => model => ({ model }),
  Hidden: () => model => ({ model }),
})

const foldMuteTooltip = Update.foldChild({
  update: Tooltip.update,
  read: (model: Model) => Option.some(model.muteTooltip),
  write: (model, nextMuteTooltip) =>
    modifyFields(model, { muteTooltip: () => nextMuteTooltip }),
  toParentMessage: message => Message.GotMuteTooltipMessage({ message }),
  foldOutMessage: ignoreOutMessage,
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotMuteTooltipMessage: ({ message: tooltipMessage }) =>
      foldMuteTooltip(model, tooltipMessage),
  })

const view = (model: Model, h: HtmlBuilder<Message>) =>
  h.submodel({
    slotId: 'mute-tooltip',
    model: model.muteTooltip,
    view: Tooltip.view,
    viewInputs: {
      buttonContent: ['Mute'],
      content: ['Silence this chat for 8 hours'],
    },
    toParentMessage: message => Message.GotMuteTooltipMessage({ message }),
  })
```

`content` is a plain array because a tooltip is never interactive; put elements without handlers in it. For a trigger that needs its own handler, pass `toTrigger` instead of `buttonContent`. It runs in your builder, so `h.OnClick` dispatches your Message. The excerpt assumes a `copyTooltip` in the Model, as in the composed demo:

```ts
const view = (model: Model, h: HtmlBuilder<Message>) =>
  h.submodel({
    slotId: 'copy-tooltip',
    model: model.copyTooltip,
    view: Tooltip.view,
    viewInputs: {
      toTrigger: ({ attributes, className }) =>
        h.button(
          [
            ...attributes,
            h.Class(className),
            h.OnClick(Message.ClickedCopyPairingCode()),
          ],
          ['K7QP-4M2X'],
        ),
      content: ['Copy pairing code'],
    },
    toParentMessage: message => Message.GotCopyTooltipMessage({ message }),
  })
```

## Styling hooks

Foldkit sets boolean `data-*` attributes and the classes target them with Tailwind's built-in variants.

| Hook             | Element | What it changes                                                                                                                      |
| ---------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `data-open`      | Trigger | The outline and ghost Button variants turn `bg-muted text-foreground` while the tip shows.                                           |
| `data-disabled`  | Trigger | `data-disabled:pointer-events-none data-disabled:opacity-50` dims the Button and stops pointer events.                               |
| `data-placement` | Panel   | The side the bubble sits on. The arrow's `group-data-[placement=…]/tooltip:` classes put it on the edge facing the trigger.          |
| `data-slot`      | Panel   | The panel carries `tooltip-content` so a Kbd inside it inverts its colours, and the panel styles descendants with `data-slot="kbd"`. |

The bubble is `z-50 w-fit max-w-xs rounded-md bg-foreground px-3 py-1.5 text-xs text-background`. Foldkit gives it `pointer-events: none`, so it never steals hover from the trigger. Foldkit's tooltip has no leave lifecycle, so there is no `isAnimated` and no `data-closed` transition: the bubble appears and disappears at once.

## API

### Tooltip.init

| Name        | Type             | Default | Description                                                                   |
| ----------- | ---------------- | ------- | ----------------------------------------------------------------------------- |
| `id`        | `string`         | none    | Unique id. The trigger is `{id}-trigger` and the panel `{id}-panel`.          |
| `showDelay` | `Duration.Input` | `500`   | How long the pointer must rest on the trigger. A bare number is milliseconds. |

### Tooltip.view

| Name              | Type                              | Default                             | Description                                                                                                |
| ----------------- | --------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `isDisabled`      | `boolean`                         | `false`                             | Ignores hover, focus and the keyboard.                                                                     |
| `ariaLabel`       | `string`                          | none                                | Accessible name for an icon-only trigger.                                                                  |
| `ariaLabelledBy`  | `string`                          | none                                | Id of an element that names the trigger.                                                                   |
| `anchor`          | `AnchorConfig`                    | `top`, 10px gap (4px without arrow) | Placement, `gap`, `offset`, viewport `padding`, `portal` and `isPlacementLocked`, merged over the default. |
| `buttonContent`   | `ReadonlyArray<Html \| string>`   | none                                | What the trigger shows. Give this or `toTrigger`.                                                          |
| `toTrigger`       | `(render: TriggerRender) => Html` | none                                | Builds the trigger yourself from `{ attributes, className }`.                                              |
| `content`         | `ReadonlyArray<Html \| string>`   | none                                | What the bubble holds.                                                                                     |
| `hasArrow`        | `boolean`                         | `true`                              | Draws the small rotated-square arrow.                                                                      |
| `buttonVariant`   | `Button.Variant`                  | `'outline'`                         | The trigger's Button variant.                                                                              |
| `buttonSize`      | `Button.Size`                     | `'default'`                         | The trigger's Button size.                                                                                 |
| `buttonClassName` | `string`                          | none                                | Merged into the trigger's classes; yours win.                                                              |
| `panelClassName`  | `string`                          | none                                | Merged into the bubble's classes; yours win.                                                               |
| `className`       | `string`                          | none                                | Merged into the `relative inline-block` wrapper.                                                           |

### Helpers

| Name                       | Description                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------- |
| `Tooltip.triggerId(id)`    | The trigger's DOM id, for a `<label for>` or a test.                                  |
| `Tooltip.reflectShowDelay` | Mirrors an outside value (a preference) onto the Model's delay without an OutMessage. |
| `Tooltip.OutMessage`       | `Shown` and `Hidden`, emitted only when visibility changes.                           |

## Accessibility

The bubble has `role="tooltip"` and the trigger points at it with `aria-describedby`. Focus never moves into the tooltip, so a screen reader announces the text as a description of the trigger. Escape hides it, and it stays hidden until the pointer leaves or the trigger blurs.

The tooltip describes the trigger but does not name it. Give an icon-only trigger `ariaLabel`, or point a visible `<label for>` at `Tooltip.triggerId(id)`. Keep the text to a short phrase and never repeat the trigger's own label.

::Source
