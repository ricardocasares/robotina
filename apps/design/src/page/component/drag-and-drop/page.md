# Drag and Drop

Sortable lists and cross-container moves by pointer or keyboard.

Use drag and drop to let people order a list or move an item between lists: pinned chats, an inbox and its archive. Foldkit supplies the behaviour (pointer tracking, collision detection, auto-scroll, keyboard moves and focus); Robotina supplies the look and the screen-reader announcements. It has no view of its own: you render the rows and the containers, and your Model decides what a drop means.

## Examples

A sortable list of pinned chats. Drag a row by its grip, or by any part of it. The source row fades in place, a primary line shows where it will land and a copy follows the pointer. With the keyboard, focus a row, press Space to lift it, move with the arrow keys and press Space to drop or Escape to cancel.

::Demo{name="basic"}

These are the visual states, drawn without a drag so you can compare them: a row at rest and a row being dragged (`data-dragging`), the drop indicator, and a container with a dragged item over it (`data-drag-over`).

::Demo{name="states"}

Put together, an inbox and its archive share one drag. Move a chat across with the pointer, or lift it with Space, press Tab to change list and Space to drop. A live region announces each step to a screen reader.

::Demo{name="move"}

## Usage

DragAndDrop asks for four pieces: a Model field, a fold that applies `Reordered`, the subscriptions, and the view. Keep the drag Model next to the data it reorders.

```ts
import { Option } from 'effect'
import { Subscription, Update } from 'foldkit'
import { DragAndDrop, Item } from '@robotina/ui'

// the Model field: DragAndDrop.init({ id: 'drag-and-drop-inbox' })
const foldInbox = Update.foldChild({
  update: DragAndDrop.update,
  read: (model: Model) => Option.some(model.dragAndDrop),
  write: (model, nextDragAndDrop) =>
    modifyFields(model, {
      dragAndDrop: () => nextDragAndDrop,
      announcement: announcement =>
        Option.getOrElse(
          DragAndDrop.maybeKeyboardAnnouncement(
            labels,
            model.dragAndDrop,
            nextDragAndDrop,
          ),
          () => announcement,
        ),
    }),
  toParentMessage: message => Message.GotDragAndDropMessage({ message }),
  foldOutMessage: outMessage =>
    DragAndDrop.OutMessage.match<Update.Step<Model, Message>>(outMessage, {
      Reordered:
        ({ itemId, toContainerId, toIndex }) =>
        model => ({
          model: modifyFields(model, {
            columns: columns =>
              moveChat(columns, itemId, toContainerId, toIndex),
            announcement: () =>
              DragAndDrop.outMessageAnnouncement(labels, outMessage),
          }),
        }),
      Cancelled: () => model => ({
        model: modifyFields(model, {
          announcement: () =>
            DragAndDrop.outMessageAnnouncement(labels, outMessage),
        }),
      }),
    }),
})

// in the app's subscriptions, lifted from the drag Model
Subscription.lift({
  dragPointer: DragAndDrop.subscriptions.documentPointer,
  dragEscape: DragAndDrop.subscriptions.documentEscape,
  dragKeyboard: DragAndDrop.subscriptions.documentKeyboard,
  autoScroll: DragAndDrop.subscriptions.autoScroll,
})<Model, Message>({
  read: model => Option.some(model.dragAndDrop),
  toParentMessage: message => Message.GotDragAndDropMessage({ message }),
})

// in a Foldkit view, once per list, then the ghost and the live region once
DragAndDrop.list(
  {
    model: model.dragAndDrop,
    toParentMessage: message => Message.GotDragAndDropMessage({ message }),
    containerId: column.id,
    label: column.label,
    items: column.chats,
    itemToId: chat => chat.id,
    maybeDraggedItem,
    itemToContent: chat => [
      Item.content({ children: [Item.title({ children: [chat.name] }, h)] }, h),
    ],
  },
  h,
)
DragAndDrop.ghost(
  { model: model.dragAndDrop, maybeDraggedItem, itemToContent },
  h,
)
DragAndDrop.liveRegion(model.announcement, h)
```

`Message.GotDragAndDropMessage` carries the drag Model's own Messages. `Reordered` arrives with the item, where it came from and where it landed, and `moveChat` applies it to your data: remove the item from its list, insert it at `toIndex`. The index is relative to the list without the dragged item, for the pointer and the keyboard alike. The demo's subscriptions are exported from its module so the page can lift them; the app does the same at its root.

`DragAndDrop.list` is the convenience over three parts you can also use alone: `itemAttributes` for a row, `containerAttributes` for a container, and `handle`, `indicator` and `ghost` for the pieces. Foldkit's own `draggable`, `droppable` and `sortable` are re-exported.

## Styling hooks

Foldkit sets the identity attributes below; Robotina adds the state hooks the classes read.

| Hook                                    | Set on          | What it changes                                                                                                            |
| --------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `data-draggable-id`, `data-sortable-id` | a row           | Foldkit's identity for focus and collision. A pointer-dragged row loses them so it is not a drop slot.                     |
| `data-droppable-id`                     | a container     | Foldkit's identity for collision and the keyboard's Tab between lists.                                                     |
| `data-dragging`                         | the dragged row | `opacity-50`. On a pointer drag it is the source row, in place; on a keyboard drag it is the row moving through the lists. |
| `data-drag-over`                        | a container     | `border-ring` and `bg-accent/50` replace the transparent dashed border while the item is over it.                          |
| `data-horizontal`, `data-vertical`      | a container     | The orientation. `data-horizontal:flex-row` lays rows out in a line and turns the indicator vertical.                      |
| `data-slot="drag-indicator"`            | the indicator   | `h-0.5 rounded-full bg-primary`: the line where the item will land.                                                        |
| `data-slot="drag-ghost"`                | the ghost       | A `shadow-md` copy of the row that follows the pointer; it is `aria-hidden` and ignores the pointer.                       |

Rows use the Item look at size `sm` with a `cursor-grab`; the handle is a muted `Icon.gripVertical`.

## API

### Model and update

| Name                                                                | Description                                                                                     |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `DragAndDrop.init({ id, orientation?, activationThreshold? })`      | The drag Model. Orientation is `'Vertical'` or `'Horizontal'`; the threshold is 5px by default. |
| `DragAndDrop.update`                                                | Handles the drag Messages; fold it with `Update.foldChild` and a `foldOutMessage`.              |
| `DragAndDrop.subscriptions`                                         | Document-level pointer, Escape, keyboard and auto-scroll streams; lift them at the app root.    |
| `isDragging`, `maybeDraggedItemId`, `maybeDropTarget`, `ghostStyle` | Read the drag state to draw your own rows.                                                      |

### DragAndDrop.list

| Name               | Type                                     | Default | Description                                                  |
| ------------------ | ---------------------------------------- | ------- | ------------------------------------------------------------ |
| `model`            | `DragAndDrop.Model`                      | -       | The drag Model; share one between lists that exchange items. |
| `toParentMessage`  | `(message: DraggableMessage) => Message` | -       | Lifts the row's pointer and keyboard Messages into yours.    |
| `containerId`      | `string`                                 | -       | The list's identity, used by `Reordered`.                    |
| `label`            | `string`                                 | -       | The accessible name of the list.                             |
| `items`            | `ReadonlyArray<Row>`                     | -       | The rows in order.                                           |
| `itemToId`         | `(row) => string`                        | -       | A stable id; it also keys the row.                           |
| `maybeDraggedItem` | `Option<Row>`                            | -       | The row being dragged, looked up across every list.          |
| `itemToContent`    | `(row) => ReadonlyArray<Html \| string>` | -       | The children after the grip.                                 |
| `className`        | `string`                                 | -       | Merged onto the container.                                   |
| `itemClassName`    | `string`                                 | -       | Merged onto every row.                                       |

### Announcements

| Name                                               | Description                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------------- |
| `maybeKeyboardAnnouncement(labels, before, after)` | What to say after a keyboard step: picked up, moved to a list, moved within it. |
| `outMessageAnnouncement(labels, outMessage)`       | What to say when a drag ends: dropped at a position, or cancelled.              |
| `liveRegion(text, h)`                              | The visually hidden `aria-live="assertive"` region that carries the text.       |

`labels` is `{ itemLabel, containerLabel }`: two functions from an id to the name a person would say.

### OutMessage

| Name        | Payload                                                          | Description                                                 |
| ----------- | ---------------------------------------------------------------- | ----------------------------------------------------------- |
| `Reordered` | `{ itemId, fromContainerId, fromIndex, toContainerId, toIndex }` | A drag finished over a valid target. Apply it to your data. |
| `Cancelled` | `{}`                                                             | Escape, or a release over nothing. Change nothing.          |

## Accessibility

Foldkit gives every row `role="option"`, `aria-roledescription="draggable"` and `tabindex="0"`, and every container `role="listbox"` with the label you pass. Keyboard users press Space or Enter to lift, the arrow keys to move within a list, Tab and Shift+Tab to change list, Space or Enter to drop and Escape to cancel; focus follows the row through each move. Robotina keeps all of it and adds the announcements: render `liveRegion` once, feed it from `maybeKeyboardAnnouncement` and `outMessageAnnouncement`, and a screen reader hears each pick-up, move, drop and cancel. The grip is `aria-hidden` because the whole row is the target. Do not put other focusable controls inside a draggable row without stopping their keys from lifting it.

::Source
