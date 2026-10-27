# Toast

A short message that appears in a corner of the screen, stays a few seconds and leaves by itself: "message sent", "chat archived", "model downloaded". Every toast has its own timer and its own enter and leave animation, and the timer pauses while the pointer is over it. Reach for it for feedback on something the reader just did. For a message that must stay until it is dealt with, use an [Alert](/components/alert), or a sticky toast.

Toast is a Foldkit Submodel parameterised on a payload Schema you provide, so the Model, Messages and update are Foldkit's own. `Toast.make` in `@whatsabi/ui` binds it to your payload and replaces the view with the Mira surface.

## Examples

Each demo below has its own toast stack, fixed to a different corner of the window so two stacks never cover each other. Hover a toast to pause its six-second timer.

### Basic

Press the button to push an Info toast. The Model holds the stack, the click sends `ClickedShowToast`, and the update folds Foldkit's `Toast.show` into the page.

::Demo{name="basic"}

### Variants

A toast takes one of four variants: `Info`, `Success`, `Warning` and `Error`. Each has its own icon and a text colour, and Foldkit gives `Warning` and `Error` the `alert` role and the other two `status`. `Sticky` skips the timer, so the toast stays until you close it, and `Dismiss all` starts every leave animation at once.

::Demo{name="variants"}

### With an action

`entryToContent` may return an `action`, built with `Toast.action` and the page's own builder so its Message reaches your update. Here `Undo` sends `ClickedToastAction`; the update dismisses that toast and shows a new one.

::Demo{name="action"}

### Message sent

The composed example is a send button. A successful send shows a Success toast; sending while offline shows an Error toast with `Retry`, which dismisses it and sends again. When a toast has left, Foldkit reports it through the `DismissedToast` OutMessage, and the demo shows the title of the last one.

::Demo{name="sent"}

## Usage

Bind the Toast to your payload once, at module scope, and keep its Model in yours. Fold `Toast.update` for the Messages the stack sends, and `Toast.show` and friends wherever you want a toast. Render the stack with `h.submodel`, mapping each entry to content.

```ts
import { Toast as ToastKit } from '@whatsabi/ui'

const Payload = Schema.Struct({
  title: Schema.String,
  maybeDescription: Schema.Option(Schema.String),
})

const Toast = ToastKit.make(Payload)

// Model
toast: Toast.Model

// Update
const foldToastShow = Update.foldChild({
  update: Toast.show,
  read: model => Option.some(model.toast),
  write: (model, nextToast) => modifyFields(model, { toast: () => nextToast }),
  toParentMessage: message => Message.GotToastMessage({ message }),
  foldOutMessage: foldDismissedToast,
})

ClickedSendMessage: () =>
  foldToastShow(model, {
    variant: 'Success',
    payload: { title: 'Message sent', maybeDescription: Option.none() },
  })

// View
h.submodel({
  slotId: model.toast.id,
  model: model.toast,
  view: Toast.view,
  viewInputs: {
    position: 'BottomRight',
    entryToContent: entry => ({ title: [entry.payload.title] }),
  },
  toParentMessage: message => Message.GotToastMessage({ message }),
})
```

Keep the stack at the app root, not inside a card or a dialog: the container is `position: fixed`. To let readers swipe a toast away, pass `swipeToDismiss: {}` to `Toast.init` and lift `Toast.subscriptions` at the app root, as Foldkit's docs show. The demos on this page do not, because a demo module has no subscriptions.

## Styling hooks

Foldkit sets these on each entry's wrapper `div`. The wrapper carries the Mira surface (`w-80 rounded-lg bg-popover p-3 shadow-md ring-1 ring-foreground/10`) and the classes below read the hooks.

| Hook                       | When                                                 | What it does                                                                                                |
| -------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `data-closed`              | At the closed extreme of the enter and leave phases  | `data-closed:opacity-0` and `data-closed:translate-y-2`, so the toast fades and lifts in and out.           |
| `data-enter`, `data-leave` | While that phase runs                                | Foldkit waits for the transition to end before it removes the entry.                                        |
| `data-transition`          | While either phase runs                              | Present for the whole animation.                                                                            |
| `data-variant`             | Always, with `Info`, `Success`, `Warning` or `Error` | The icon reads it through `group/toast`: muted, brand green, foreground and destructive.                    |
| `data-swipe`               | While a swipe is enabled and in progress             | `move` drops the transition so the toast follows the pointer; `settling` and `end` use their own durations. |
| `--toast-swipe-move-x`     | While an entry is translated                         | The drag or release offset, for a custom background behind the entry.                                       |

## API

### View inputs

Pass these as `viewInputs` to `h.submodel({ view: Toast.view, … })`. Foldkit's fields come first.

| Name                 | Type                                                                                        | Default           | Description                                                    |
| -------------------- | ------------------------------------------------------------------------------------------- | ----------------- | -------------------------------------------------------------- |
| `position`           | `'TopLeft' \| 'TopCenter' \| 'TopRight' \| 'BottomLeft' \| 'BottomCenter' \| 'BottomRight'` | —                 | Which corner of the window holds the stack, and how it stacks. |
| `ariaLabel`          | `string`                                                                                    | `'Notifications'` | The label of the container region.                             |
| `containerClassName` | `string`                                                                                    | —                 | Merged onto the container.                                     |
| `entryClassName`     | `string`                                                                                    | —                 | Merged onto every entry wrapper, so it wins over a default.    |
| `entryToContent`     | `(entry: Entry) => EntryContent`                                                            | —                 | Maps an entry to what the Mira surface draws.                  |

### Entry content

| Name          | Type                            | Default | Description                                                            |
| ------------- | ------------------------------- | ------- | ---------------------------------------------------------------------- |
| `title`       | `ReadonlyArray<Html \| string>` | —       | The `font-medium` heading.                                             |
| `description` | `ReadonlyArray<Html \| string>` | —       | Muted text under the title.                                            |
| `action`      | `Html`                          | —       | Built with `Toast.action(config, h)`: an extra-small outline `Button`. |

### Init and show

`Toast.init(config)` takes an `id`, an optional `defaultDuration` (four seconds if omitted) and an optional `swipeToDismiss`. `Toast.show(model, input)` takes the following.

| Name       | Type                                          | Default  | Description                                                       |
| ---------- | --------------------------------------------- | -------- | ----------------------------------------------------------------- |
| `payload`  | Your payload type                             | —        | The content of the entry, passed to `entryToContent` untouched.   |
| `variant`  | `'Info' \| 'Success' \| 'Warning' \| 'Error'` | `'Info'` | Picks the icon, its colour and the ARIA role.                     |
| `duration` | `Duration.Input`                              | —        | Overrides the container's default for this entry.                 |
| `sticky`   | `boolean`                                     | `false`  | Skips the timer. The entry stays until it is closed or dismissed. |

`Toast.dismiss(model, entryId)` and `Toast.dismissAll(model)` start the leave animation. Fold `show` and `dismiss` with `Update.foldChild` and `dismissAll` with `Update.foldChildStep`. Each entry also gets a ghost icon button, labelled "Dismiss notification", that dismisses it.

### OutMessage

| Name             | Type                   | Description                                                                            |
| ---------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| `DismissedToast` | `{ payload: Payload }` | Emitted when an entry has finished leaving and is gone. Handle it in `foldOutMessage`. |

## Accessibility

The container is a `region` named "Notifications" with `aria-live="polite"`, and it stays in the DOM when empty so a screen reader is already listening when the first toast arrives. Each entry has `aria-atomic="true"` and a role: `status` for `Info` and `Success`, `alert` for `Warning` and `Error`. The timer pauses while the pointer is over an entry or while it is dragged; it does not wait for keyboard focus, so a task that must finish does not belong in a timed toast. Use `sticky` for that. The close button has an accessible name, and the action is an ordinary button in the tab order. A toast icon is hidden from assistive technology, so the title has to say the same thing.

::Source
