# Animation

Enter and leave transitions coordinated through data attributes.

Animation is the lifecycle behind every floating panel in Whatsabi. It keeps content mounted while it leaves, stages the first paint of an entering panel and tells you when the exit has finished, so a CSS transition can run on both sides. Menu, Dialog, Popover, Listbox and Combobox already use it when you pass `isAnimated: true`. Reach for Animation yourself when your own content, such as a notice, a draft or a details panel, needs the same motion. This page documents the Mira recipe the wrapper applies.

The recipe is one class string:

```
transition duration-100 ease-out data-closed:opacity-0 data-closed:scale-95
```

## Examples

A panel fades and scales in and out in 100ms. The button folds `Animation.toggle`; the panel carries the recipe, so it matches the menu and the dialog.

::Demo{name="basic"}

Pass `animateSize: true` to collapse the height as well. The element stays mounted at zero height instead of being removed, which is what a details panel under a row wants.

::Demo{name="size"}

Every phase is visible in the Model. The badge reads `transitionState` as the panel enters and leaves, and the counter increments on `TransitionedOut`, the fact that the exit finished. Toggle the notice twice quickly: an interrupted transition reverses cleanly because each one carries a generation.

::Demo{name="lifecycle"}

## Lifecycle

A panel moves through five states. `data-closed` is the hidden style: present when the panel waits to enter and while it leaves. `data-enter` and `data-leave` mark the direction, and `data-transition` marks any phase in flight.

| State            | Attributes                                   | What happens                                                                       |
| ---------------- | -------------------------------------------- | ---------------------------------------------------------------------------------- |
| `Idle`           | none                                         | At rest, shown or unmounted.                                                       |
| `EnterStart`     | `data-closed` `data-enter` `data-transition` | First paint at the hidden style, then Animation waits two frames.                  |
| `EnterAnimating` | `data-enter` `data-transition`               | `data-closed` is gone, the transition runs, then back to `Idle`.                   |
| `LeaveStart`     | `data-leave` `data-transition`               | The panel is still at its shown style, then Animation waits.                       |
| `LeaveAnimating` | `data-closed` `data-leave` `data-transition` | The transition runs; on settlement the panel unmounts and `TransitionedOut` fires. |

Animation drives the enter to the end by itself. For the leave it hands control back: when it emits `StartedLeaveAnimating`, your fold returns `Animation.defaultLeaveCommand`, which waits for every transition on the element to settle.

## Usage

Keep the Animation Model in yours. Fold `Animation.update` for its own Messages, handling the two OutMessages, and fold `Animation.toggle` (or `show` and `hide`) with `Update.foldChildStep` from the button's Message. Embed it with `h.submodel`; the content is a `toContent` function, so a handler inside it dispatches through your Messages.

```ts
import { Option } from 'effect'
import { Update } from 'foldkit'
import { Animation } from '@whatsabi/ui'

// the parent folds
const foldReply = Update.foldChild({
  update: Animation.update,
  read: (model: Model) => Option.some(model.reply),
  write: (model, nextReply) => modifyFields(model, { reply: () => nextReply }),
  toParentMessage: message => Message.GotReplyMessage({ message }),
  foldOutMessage: (outMessage, { liftCommand }) =>
    Animation.OutMessage.match<Update.Step<Model, Message>>(outMessage, {
      StartedLeaveAnimating: () => model => ({
        model,
        commands: [liftCommand(Animation.defaultLeaveCommand(model.reply))],
      }),
      TransitionedOut: () => model => ({ model }),
    }),
})

const foldReplyToggle = Update.foldChildStep({
  update: Animation.toggle,
  read: (model: Model) => Option.some(model.reply),
  write: (model, nextReply) => modifyFields(model, { reply: () => nextReply }),
  toParentMessage: message => Message.GotReplyMessage({ message }),
})

// in the parent update
ClickedToggleReply: () => foldReplyToggle(model),
GotReplyMessage: ({ message }) => foldReply(model, message),

// in a Foldkit view
h.submodel({
  slotId: model.reply.id,
  model: model.reply,
  view: Animation.view,
  viewInputs: {
    className: 'rounded-lg border bg-card p-3 text-xs/relaxed',
    toContent: () => h.p([], ['Drafted reply to Ada: "On my way."']),
  },
  toParentMessage: message => Message.GotReplyMessage({ message }),
})
```

Create the Model with `Animation.init({ id, isShowing })`. Put the animated styles on the element `viewInputs.className` reaches: Animation waits on that element, not on its children. A leave animation must be finite. To apply the recipe to something Animation does not render, put `Animation.className()` on it.

## Styling hooks

Animation is headless; the wrapper adds the recipe and the data attributes drive it.

| Hook              | Present during                    | What the recipe does                                                  |
| ----------------- | --------------------------------- | --------------------------------------------------------------------- |
| `data-closed`     | `EnterStart` and `LeaveAnimating` | `data-closed:opacity-0` and `data-closed:scale-95`: the hidden style. |
| `data-enter`      | `EnterStart` and `EnterAnimating` | None by default; add `data-enter:` classes for an entry-only effect.  |
| `data-leave`      | `LeaveStart` and `LeaveAnimating` | None by default; add `data-leave:` classes for an exit-only effect.   |
| `data-transition` | every phase except `Idle`         | None by default; useful to hide overflow only while moving.           |

The base `transition duration-100 ease-out` animates between the two styles. With `animateSize`, Foldkit adds a fixed 200ms grid-row transition and two wrapper elements around the panel.

## API

### Animation.view

| Name          | Type                            | Default | Description                                                                   |
| ------------- | ------------------------------- | ------- | ----------------------------------------------------------------------------- |
| `toContent`   | `() => Html`                    | -       | Builds the animated content. A function so handlers inside it work.           |
| `className`   | `string`                        | -       | Merged after the recipe, so it overrides a default class (`duration-300`).    |
| `animateSize` | `boolean`                       | `false` | Collapses the height through `grid-template-rows`; the element stays mounted. |
| `attributes`  | `ReadonlyArray<ChildAttribute>` | -       | Extra attributes for the wrapper element.                                     |
| `element`     | `Exclude<TagName, 'textarea'>`  | `'div'` | The wrapper element.                                                          |

### Update

| Name                                   | Description                                                             |
| -------------------------------------- | ----------------------------------------------------------------------- |
| `Animation.init({ id, isShowing })`    | The Model. `isShowing` defaults to `false`.                             |
| `Animation.update`                     | Handles the Animation Messages; fold it with `Update.foldChild`.        |
| `Animation.show` / `hide` / `toggle`   | Start the enter or leave; fold with `Update.foldChildStep`.             |
| `Animation.defaultLeaveCommand(model)` | The Command that waits for the leave to settle.                         |
| `Animation.className({ className })`   | The recipe as a string, to put on an element Animation does not render. |

### OutMessage

| Name                    | Payload          | Description                                                                       |
| ----------------------- | ---------------- | --------------------------------------------------------------------------------- |
| `StartedLeaveAnimating` | `{ generation }` | The leave began. Return `defaultLeaveCommand` from the fold to detect settlement. |
| `TransitionedOut`       | `{}`             | The leave finished; the content is unmounted. Clean up here.                      |

## Accessibility

Animation changes presence and appearance, not semantics, so the content keeps whatever roles you give it. With `animateSize` the collapsed panel stays in the DOM, so Animation sets `aria-hidden` on its wrapper while hidden; put `aria-expanded` and an accessible name on the control that toggles it, as the details demo does. Motion is small (100ms, 5% scale), and users who ask for less motion should get none: wrap the recipe in `motion-reduce:transition-none` through `className` when your content moves further. A panel that has left is unmounted, so focus on a control inside it is lost: move focus yourself when that matters.

::Source
