# Kbd

A small chip that shows a key or a shortcut.

Kbd renders a `<kbd>` in the Mira style: a muted rounded chip, `text-[0.625rem]`, never selectable and never a click target. Use it to tell people which key does something, in a menu, a tooltip, a button or a search field. It shows a hint; it does not listen for the key. Wire the shortcut itself with a Foldkit subscription.

## Examples

### Basic

One `Kbd` per key. The chip is `h-5` with a `min-w-5`, so a single character is square and `Enter` stretches to fit. An icon sits at `size-3`; give an icon-only key a visually hidden name so a screen reader can say it.

::Demo{name="basic"}

### Chords

`Kbd.group` holds the keys of one shortcut in a row with a gap. Put a `+` between them when the chord is spelled out.

::Demo{name="chords"}

### In a button and a tooltip

Inside a button the chip keeps its muted colours. Inside an element with `data-slot="tooltip-content"` it inverts to a translucent chip on the dark surface, the way Mira's tooltip does. The second element here is a stand-in with that slot.

::Demo{name="contexts"}

### Keyboard shortcuts

A cheat sheet in a card: a search field with a `/` hint, and a list that filters as you type. The hint sits in an Input Group addon, whose own rules shrink the chip. Each row pairs the action with a `Kbd.group`.

::Demo{name="composed"}

## Usage

```ts
import { Kbd } from '@robotina/ui'

Kbd.group(
  {
    children: [
      Kbd.view({ children: ['⌘'] }, h),
      Kbd.view({ children: ['K'] }, h),
    ],
  },
  h,
)
```

Both functions take `children` and an optional `className`. `Kbd.className({ className })` gives the chip's classes for another element.

## Styling hooks

Kbd has no state of its own. Both parts carry a `data-slot` so other components can restyle them from outside.

| Hook                          | Set on                  | What reads it                                                                                                             |
| ----------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `data-slot="kbd"`             | Each `Kbd.view`         | An Input Group addon (`**:data-[slot=kbd]:`) gives it a smaller radius, a `bg-muted-foreground/10` background and `px-1`. |
| `data-slot="kbd-group"`       | Each `Kbd.group`        | Nothing yet; it marks the group for your own selectors.                                                                   |
| `data-slot="tooltip-content"` | An ancestor you provide | The chip switches to `bg-background/20 text-background` (`/10` in dark) through `in-data-[slot=tooltip-content]:`.        |

## API

| Name        | Type                            | Default  | Description                                              |
| ----------- | ------------------------------- | -------- | -------------------------------------------------------- |
| `children`  | `ReadonlyArray<Html or string>` | required | The key's text or icon, or the keys of a group.          |
| `className` | `string`                        | none     | Merged last onto the element, so it wins over a default. |

## Accessibility

A `<kbd>` marks text as keyboard input, and the text inside is read as written. A symbol such as `⌘` may be read as its name or skipped, depending on the screen reader; where it matters, write the word in visually hidden text beside it.

An icon is hidden from assistive technology, so an icon-only key needs a `sr-only` span with its name. The chip is `pointer-events-none`: it is a hint, not a control. Make the action it describes reachable without the shortcut.

::Source
