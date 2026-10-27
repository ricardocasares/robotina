# Virtual List

A long list that mounts only the rows in view plus an overscan buffer.

Reach for a virtual list when the data is too long to render at once: a chat with years of history, every contact in your address book. Only the rows in the viewport and a few beyond it exist in the DOM; spacers above and below keep the scrollbar the height of the whole list. For a short list, a plain [Item](/components/item) group is simpler. The viewport is the Mira scroll area and every row is drawn like a small Item.

## Examples

Every row has the same height, set once in `init`. This is the cheapest mode: Foldkit does arithmetic, not measurement. The list below holds 10,000 messages.

::Demo{name="basic"}

When a row's height depends on its content but you can compute it, pass `itemToRowHeightPx`. Here every fourth message carries a photo and is taller; Foldkit sums the heights for the spacers.

::Demo{name="variable"}

A chat thread cannot know its heights up front, so it measures them (`dynamicRowHeights`), starts at the end, follows new messages while you stay near the bottom and sits against the bottom when it is short (`contentAlignment: 'End'`). The reply button appends a message and tells the list the items changed.

::Demo{name="thread"}

## Usage

Keep the list Model in yours, fold its Messages with `Update.foldChild`, and embed it with `h.submodel`. `VirtualList.view<Row>()` is generic over your row type. `itemToContent` returns the children of a row, built from `Item` parts; it is a function at the top level of `viewInputs`, so a handler inside it dispatches through your own Messages.

```ts
import { Update } from 'foldkit'
import { Item, VirtualList } from '@robotina/ui'

// the parent fold
const foldThreadList = Update.foldChild({
  update: VirtualList.update,
  read: (model: Model) => Option.some(model.threadList),
  write: (model, nextThreadList) =>
    modifyFields(model, { threadList: () => nextThreadList }),
  toParentMessage: message => Message.GotThreadListMessage({ message }),
})

// in the parent update
GotThreadListMessage: (({ message }) => foldThreadList(model, message),
  // in a Foldkit view
  h.submodel({
    slotId: model.threadList.id,
    model: model.threadList,
    view: VirtualList.view<ThreadMessage>(),
    viewInputs: {
      items: model.thread,
      itemToKey: message => `${message.id}`,
      dynamicRowHeights: true,
      contentAlignment: 'End',
      itemToContent: message => [
        Item.content(
          {
            children: [
              Item.title({ children: [message.sender] }, h),
              Item.description({ children: [message.text] }, h),
            ],
          },
          h,
        ),
      ],
      label: 'Chat with Ada Lovelace',
      className: 'h-72',
    },
    toParentMessage: message => Message.GotThreadListMessage({ message }),
  }))
```

Create the Model with `VirtualList.init({ id, rowHeightPx })`; add `initialScroll: { target: VirtualList.ScrollTarget.End() }` and `followEnd` for a chat. To move the list, fold `VirtualList.scrollToIndex`, `scrollToKey`, `scrollToOffset` or `scrollToEnd`. When the parent changes the items (append, prepend, remove), fold `VirtualList.informItemsChanged` in the same update with the new keys, as `ClickedSendReply` does in the demo.

## Styling hooks

The viewport and rows are styled for you. Foldkit sets the data attributes below on each row; the Mira classes read none of them, but they are the stable selectors for tests and for your own CSS.

| Hook                                 | Set on            | What it is                                                                                 |
| ------------------------------------ | ----------------- | ------------------------------------------------------------------------------------------ |
| `id`                                 | the viewport      | Your `init` id; scroll Commands find the list by it. Keep it unique on the page.           |
| `data-virtual-list-item-key`         | every mounted row | The key `itemToKey` returned.                                                              |
| `data-virtual-list-item-index`       | every mounted row | The zero-based index in the full list.                                                     |
| `data-virtual-list-measure`          | dynamic rows      | Marks rows the list measures with a `ResizeObserver`.                                      |
| `data-virtual-list-layout-version`   | dynamic rows      | Lets the list ignore a stale measurement.                                                  |
| `data-slot="item"`, `data-size="sm"` | each row's child  | Our row is an `Item` of size `sm`, so the Item parts inside it style as they do in a list. |

The look comes from classes: the viewport is `relative overflow-auto rounded-lg ring-1 ring-foreground/10` with a thin scrollbar (`[scrollbar-width:thin]`) and a focus ring; the row is the Item look with `h-full flex-nowrap overflow-hidden`.

## API

### VirtualList.init

| Name            | Type                                                    | Default | Description                                                        |
| --------------- | ------------------------------------------------------- | ------- | ------------------------------------------------------------------ |
| `id`            | `string`                                                | -       | Applied to the viewport; unique across the page.                   |
| `rowHeightPx`   | `number`                                                | -       | The fixed row height, or the estimate when heights are measured.   |
| `initialScroll` | `{ target: ScrollTarget; alignment?: ScrollAlignment }` | -       | Where to start: an index, a key, an offset or the end.             |
| `followEnd`     | `{ thresholdPx?: number }`                              | -       | Keeps the end in view while the reader stays within the threshold. |

### VirtualList.view

| Name                         | Type                                            | Default   | Description                                                          |
| ---------------------------- | ----------------------------------------------- | --------- | -------------------------------------------------------------------- |
| `items`                      | `ReadonlyArray<Row>`                            | -         | The full list, owned by your Model.                                  |
| `itemToKey`                  | `(row, index) => string`                        | -         | A stable identity for each row.                                      |
| `itemToContent`              | `(row, index) => ReadonlyArray<Html \| string>` | -         | The children of a row, laid out inside an `Item` of size `sm`.       |
| `label`                      | `string`                                        | -         | The accessible name of the scrolling list.                           |
| `className`                  | `string`                                        | -         | Merged onto the viewport. Give it a height, or it never scrolls.     |
| `rowClassName`               | `string`                                        | -         | Merged onto every row.                                               |
| `itemToRowHeightPx`          | `(row, index) => number`                        | -         | Exact known height per row. Do not combine with `dynamicRowHeights`. |
| `dynamicRowHeights`          | `true`                                          | -         | Measure rendered rows.                                               |
| `itemToEstimatedRowHeightPx` | `(row, index) => number`                        | -         | An estimate per row in dynamic mode.                                 |
| `contentAlignment`           | `'Start' \| 'End'`                              | `'Start'` | Sits a short list against the end.                                   |
| `overscan`                   | `number`                                        | `5`       | Rows mounted before and after the visible window.                    |
| `rowElement`                 | `Exclude<TagName, 'textarea'>`                  | `'li'`    | The element of each row wrapper.                                     |
| `containerAttributes`        | `ReadonlyArray<ChildAttribute>`                 | -         | More attributes for the viewport, after the label and `tabindex`.    |

### Scrolling

| Function                                | Description                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------- |
| `scrollToIndex(model, index, options?)` | Scrolls to a row; `options.alignment` is `Start`, `Center`, `End` or `Nearest`. |
| `scrollToKey(model, key, options?)`     | Scrolls to the row with that key; a missing key does nothing.                   |
| `scrollToOffset(model, offset)`         | Scrolls to a pixel offset.                                                      |
| `scrollToEnd(model)`                    | Scrolls to the live end.                                                        |
| `informItemsChanged(model, itemKeys)`   | Tells the list the parent changed its items.                                    |

## Accessibility

The viewport is a `ul` with `role="list"`, an `aria-label` from `label` and `tabindex="0"`, so a keyboard user can focus it and scroll with the arrow, page and home keys, and a screen reader names it. Every mounted row is a `li` with `aria-posinset` and `aria-setsize`, so assistive technology hears "message 4,820 of 10,000" even though only a few rows exist. The spacers are `role="presentation"`. Rows keep their DOM order in a chat, even though it sits against the bottom: there is no reversed layout to confuse reading order. Put focusable controls inside a row sparingly: a row that scrolls out of view is unmounted, and its focus is lost.

::Source
