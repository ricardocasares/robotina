# Table

A data table with a caption, a header, rows and a footer.

Use a table when the data has columns the reader compares down a list: devices and when they were last seen, conversations with their unread counts. For rows that mix a picture, a title and an action, with no shared columns, use [Item](/components/item) instead. Table styles the markup only; sorting, selection and paging live in your Model.

## Examples

A table is a caption, a header row and body rows. The caption renders below the table and names it for assistive technology.

::Demo{name="basic"}

A footer holds totals or paging. Put numbers in a right-aligned column so the digits line up, and use the same class on the header cell above them.

::Demo{name="footer"}

Mark a row selected with `isSelected` and it takes the `bg-muted` fill through `data-selected`. Table does not know what selection means, so the demo keeps the selected ids in its Model and toggles them from a button in the first cell.

::Demo{name="selection"}

Put together, a conversations table pairs an avatar and a name with the last message, an unread badge and a time. The row you open is the selected one.

::Demo{name="conversations"}

## Usage

`Table.view` takes the caption, the rows of each section and the builder. `head` and `footer` hold rows; build them with `Table.row` and fill them with `Table.head` and `Table.cell`. When you map a list of rows, give each a `key` from a stable id.

```ts
import { Array } from 'effect'
import { Button, Table } from '@robotina/ui'

// in a Foldkit view
Table.view(
  {
    caption: [`${selectedIds.length} of ${devices.length} devices selected.`],
    head: [
      Table.row(
        {
          children: [
            Table.head({ children: ['Device'] }, h),
            Table.head({ children: ['Last seen'], className: 'text-right' }, h),
          ],
        },
        h,
      ),
    ],
    body: Array.map(devices, device =>
      Table.row(
        {
          key: device.id,
          isSelected: Array.contains(selectedIds, device.id),
          children: [
            Table.cell(
              {
                children: [
                  Button.view(
                    {
                      variant: 'ghost',
                      size: 'sm',
                      onClick: Message.ToggledDevice({ deviceId: device.id }),
                      children: [device.name],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            Table.cell(
              { children: [device.lastSeen], className: 'text-right' },
              h,
            ),
          ],
        },
        h,
      ),
    ),
  },
  h,
)
```

`Message.ToggledDevice` is the fact the update records; the table re-renders from the Model with the row selected.

## Styling hooks

Foldkit has no table component, so there is no Foldkit hook to follow. Table sets one of its own, which you control, and reads two states from the platform.

| Hook                            | Set by             | What it changes                                                                            |
| ------------------------------- | ------------------ | ------------------------------------------------------------------------------------------ |
| `data-selected`                 | `isSelected: true` | The row takes `bg-muted`. Hover and selection share a row; selection wins.                 |
| `hover:`                        | the pointer        | An unselected row takes `bg-muted/50` as the pointer passes.                               |
| `has-aria-expanded:`            | a child control    | A row holding an expanded trigger (a menu button) stays at `bg-muted/50` while it is open. |
| `[&:has([role=checkbox])]:pr-0` | a checkbox cell    | A cell that holds a checkbox drops its right padding so the box hugs the next column.      |

## API

### Table.view

| Name                 | Type                            | Default | Description                                                  |
| -------------------- | ------------------------------- | ------- | ------------------------------------------------------------ |
| `head`               | `ReadonlyArray<Html>`           | -       | Rows for the `<thead>`; usually one `Table.row` of heads.    |
| `body`               | `ReadonlyArray<Html>`           | -       | Rows for the `<tbody>`.                                      |
| `footer`             | `ReadonlyArray<Html>`           | -       | Rows for the `<tfoot>`; omitted when absent.                 |
| `caption`            | `ReadonlyArray<Html \| string>` | -       | Rendered below the table; names it for assistive technology. |
| `className`          | `string`                        | -       | Merged onto the `<table>`.                                   |
| `containerClassName` | `string`                        | -       | Merged onto the scroll container around the table.           |

### Table.row

| Name         | Type                                | Default | Description                                                |
| ------------ | ----------------------------------- | ------- | ---------------------------------------------------------- |
| `children`   | `ReadonlyArray<Html>`               | -       | The cells.                                                 |
| `key`        | `string`                            | -       | Keys the row when you map a list; use a stable id.         |
| `isSelected` | `boolean`                           | `false` | Sets `data-selected`.                                      |
| `className`  | `string`                            | -       | Merged last.                                               |
| `attributes` | `ReadonlyArray<Attribute<Message>>` | -       | Spread after the classes, so a handler or id you add wins. |

### Table.head and Table.cell

| Name        | Type                            | Default | Description                                              |
| ----------- | ------------------------------- | ------- | -------------------------------------------------------- |
| `children`  | `ReadonlyArray<Html \| string>` | -       | The content.                                             |
| `colSpan`   | `number`                        | -       | Columns the cell spans.                                  |
| `className` | `string`                        | -       | Merged last; use `text-right` to align a numeric column. |

`Table.head` renders a `th` with `scope="col"` in the muted header style (`h-7`, `text-muted-foreground`); `Table.cell` renders a `td`.

## Accessibility

The parts render real `table`, `caption`, `thead`, `tbody`, `tfoot`, `tr`, `th` and `td` elements, so screen readers announce the row and column of each cell, and `scope="col"` ties each header to its column. Give the table a `caption`: it is its accessible name. Selection is visual only: `data-selected` does not tell assistive technology anything. Put the control that changes the selection (a button with `aria-pressed`, or a checkbox) inside the row so it is reachable by keyboard, and avoid a click handler on the row alone. A wide table scrolls sideways inside its container, so keep the first column short enough that the row stays readable.

::Source
