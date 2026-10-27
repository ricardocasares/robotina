# Dialog

A modal over a backdrop. Foldkit's Dialog renders a native `<dialog>` and does the hard parts: it traps focus, locks page scroll, isolates the background and closes on Escape. This wrapper dresses it in Mira's centred panel, or as a sheet pinned to an edge of the screen. Reach for it when the person has to answer or finish something before going back to the page. For a panel that does not block the page use Popover, and for a list of actions use Menu.

## Examples

### Basic

Open the dialog from a trigger by folding `Dialog.open` into your update, and close it by spreading Foldkit's `closeButton` bundle onto a button. Nothing in the parent has to handle the close.

::Demo{name="basic"}

### Animated

Pass `isAnimated: true` to `Dialog.init` and the lifecycle hooks switch on. The backdrop fades and the panel fades and scales in, then plays the same in reverse before the dialog closes. Without it the dialog appears and disappears at once.

::Demo{name="animated"}

### Sheet

Set `variant: 'sheet'` and a `side` to pin the panel to an edge. It slides in from that edge as it fades. The sheet panel has no padding of its own, so use `sheetHeader` and `sheetFooter` and pad the body yourself. This demo keeps the side in the Model and sets it before it opens the dialog.

::Demo{name="sheet"}

### Confirm a destructive action

A dialog usually needs a message of the parent's own: here the red button deletes the conversation and closes the dialog in one update. The title names the conversation, so the Model remembers which one the person picked.

::Demo{name="composed"}

## Usage

The Dialog Model lives in yours. Fold its Messages with `Update.foldChild`, and fold `Dialog.open` and `Dialog.close` with `Update.foldChildStep`. The view embeds the Dialog with `h.submodel`; `toContent` receives Foldkit's attribute bundles for the title, the description and the close control, which the parts below spread for you.

```ts
// Model: confirmDialog: Dialog.Model
// init:  confirmDialog: Dialog.init({ id: 'dialog-demo-confirm', isAnimated: true })

const foldDialogOutMessage = Dialog.OutMessage.match<Update.Step<Model, Message>>({
  Opened: () => stepModel => ({ model: stepModel }),
  Closed: () => stepModel => ({ model: stepModel }),
})

const foldConfirmDialog = Update.foldChild({
  update: Dialog.update,
  read: (model: Model) => Option.some(model.confirmDialog),
  write: (model, nextConfirmDialog) =>
    modifyFields(model, { confirmDialog: () => nextConfirmDialog }),
  toParentMessage: message => Message.GotConfirmDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

const openConfirmDialog = Update.foldChildStep({
  update: Dialog.open,
  read: (model: Model) => Option.some(model.confirmDialog),
  write: (model, nextConfirmDialog) =>
    modifyFields(model, { confirmDialog: () => nextConfirmDialog }),
  toParentMessage: message => Message.GotConfirmDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

// update
ClickedDeleteConversation: () => openConfirmDialog(model),
GotConfirmDialogMessage: ({ message }) => foldConfirmDialog(model, message),

// view
h.submodel({
  slotId: model.confirmDialog.id,
  model: model.confirmDialog,
  view: Dialog.view,
  viewInputs: {
    hasDescription: true,
    toContent: ({ title, description, closeButton }) => [
      Dialog.header(
        {
          children: [
            Dialog.title({ attributes: title, children: ['Delete "Ana Souza"?'] }, h),
            Dialog.description(
              { attributes: description, children: ['The chat disappears from this device.'] },
              h,
            ),
          ],
        },
        h,
      ),
      Dialog.footer(
        {
          children: [
            Dialog.closeButton({ attributes: closeButton, children: ['Cancel'] }, h),
            Button.view(
              { onClick: Message.ClickedConfirmDelete(), variant: 'destructive', children: ['Delete'] },
              h,
            ),
          ],
        },
        h,
      ),
    ],
  },
  toParentMessage: message => Message.GotConfirmDialogMessage({ message }),
})
```

`ClickedConfirmDelete` is the parent's own Message. Handle it by updating your Model and folding `Dialog.close` in the same step with `Update.combine`.

## Styling hooks

Foldkit sets these on the elements it animates. They only appear when the Dialog was created with `isAnimated: true`, except `data-open`.

| Hook              | Set on                | What it changes                                                                                                                                                           |
| ----------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-closed`     | Backdrop and panel    | While entering and leaving. `data-closed:opacity-0` on both; `data-closed:scale-95` on the dialog panel; `data-closed:translate-*-10` toward the edge on the sheet panel. |
| `data-enter`      | Backdrop and panel    | During the enter animation. Not styled; use it in a `className` for custom motion.                                                                                        |
| `data-leave`      | Backdrop and panel    | During the leave animation. Not styled.                                                                                                                                   |
| `data-transition` | Backdrop and panel    | During either animation. Not styled.                                                                                                                                      |
| `data-open`       | The native `<dialog>` | While the dialog is visible. Not styled.                                                                                                                                  |
| `data-variant`    | Panel (ours)          | `dialog` or `sheet`.                                                                                                                                                      |
| `data-side`       | Sheet panel (ours)    | `top`, `right`, `bottom` or `left`.                                                                                                                                       |

The backdrop is `bg-black/80` with a light blur where the browser supports `backdrop-filter`. The panel fades over `duration-100`; the sheet slides over `duration-200`.

## API

Created with `Dialog.init`:

| Name            | Type      | Default | Description                                                                                                                                                      |
| --------------- | --------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | `string`  | n/a     | Unique in the document. Keys the dialog element, its ARIA ids and its cleanup.                                                                                   |
| `isAnimated`    | `boolean` | `false` | Runs the enter and leave animations and sets the lifecycle hooks.                                                                                                |
| `focusSelector` | `string`  | n/a     | CSS selector of the element to focus on open. Without it, focus goes to the first focusable element, or to the one that carries Foldkit's `initialFocus` bundle. |

Passed as `viewInputs` to `Dialog.view`:

| Name                | Type                                               | Default    | Description                                                                                                     |
| ------------------- | -------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------- |
| `hasDescription`    | `boolean`                                          | `false`    | Set it when you render `Dialog.description`, so `aria-describedby` points at it.                                |
| `toContent`         | `(content: Dialog.Content) => ReadonlyArray<Html>` | n/a        | Builds the panel. `content` carries Foldkit's `title`, `description`, `initialFocus` and `closeButton` bundles. |
| `variant`           | `'dialog' \| 'sheet'`                              | `'dialog'` | A centred panel, or a panel pinned to an edge.                                                                  |
| `side`              | `'top' \| 'right' \| 'bottom' \| 'left'`           | `'right'`  | The edge a sheet is pinned to and slides from. Ignored by `dialog`.                                             |
| `showCloseButton`   | `boolean`                                          | `true`     | The ghost icon button in the corner. Its label is "Close", visible to screen readers only.                      |
| `className`         | `string`                                           | n/a        | Added to the panel after the defaults, so it wins.                                                              |
| `backdropClassName` | `string`                                           | n/a        | Added to the backdrop after the defaults.                                                                       |

Parts, each `(config, h)`:

| Name                         | Config                                                  | Description                                                                                           |
| ---------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `header`, `footer`           | `{ children, className? }`                              | The dialog's title block and its right-aligned button row.                                            |
| `sheetHeader`, `sheetFooter` | `{ children, className? }`                              | The same for a sheet, padded because the sheet panel is not.                                          |
| `title`, `description`       | `{ attributes, children, className? }`                  | Spread Foldkit's bundle as `attributes`; it carries the id the dialog points at.                      |
| `closeButton`                | `{ attributes, children, variant?, size?, className? }` | A button that closes the dialog with Foldkit's `closeButton` bundle. Defaults to the outline variant. |

## Accessibility

Foldkit marks the rest of the page inert and `aria-hidden` while the dialog is open, sets `aria-modal`, keeps focus inside until it closes and then returns it to the element that opened the dialog. Escape closes the topmost dialog, and so does a click on the backdrop. A form with unsaved input should therefore ask before it lets go of what was typed.

Foldkit always sets `aria-labelledby`, so every dialog needs a `Dialog.title`. Render a `Dialog.description` and set `hasDescription: true` to get `aria-describedby`. Pick where focus lands by spreading the `initialFocus` bundle on an element, or pass `focusSelector` to `Dialog.init`.

::Source
