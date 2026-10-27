# Skeleton

A pulsing placeholder with the shape of the content it stands in for. Reach for it when a list, a card or an avatar is on its way and you know its layout; the page then does not jump when the data lands. For an unknown wait with no layout, use a [Spinner](/components/spinner); for a measurable one, a [Progress](/components/progress).

## Examples

### Basic

`Skeleton.view` is a muted, rounded block that pulses. It has no size of its own, so every use passes a `className` for width and height.

::Demo{name="basic"}

### Shapes

`className` also sets the shape. A `size-10 rounded-full` circle stands in for an avatar, lines of different widths for text, and a taller block with `rounded-lg` for an image.

::Demo{name="shapes"}

### In a card

Put skeletons in the same `Card` parts the real content will use. The header holds two lines and the content holds a widescreen block, so the card keeps its height when the data arrives.

::Demo{name="card"}

### While loading

The composed example is a chat list. The Model holds a `ChatsStatus`; pressing Refresh moves it to `Loading`, a Command waits two seconds, and a Message brings it back to `Loaded`. The list is marked `aria-busy` while it loads, and each placeholder row is keyed by the chat it stands in for.

::Demo{name="chats"}

## Usage

Render the skeleton from the same branch of your Model that tells you the data is not here yet. The container carries `aria-busy`; the skeleton itself is decorative.

```ts
import { Skeleton } from '@whatsabi/ui'

h.div(
  [h.AriaBusy(isLoading)],
  [
    Skeleton.view({ className: 'size-8 shrink-0 rounded-full' }, h),
    Skeleton.view({ className: 'h-3 w-24' }, h),
  ],
)
```

## Styling hooks

Skeleton is presentational, so Foldkit sets no state attributes on it.

| Hook                   | What it does                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `data-slot="skeleton"` | Identifies the placeholder.                                                         |
| `animate-pulse`        | Tailwind's pulse, the only motion; there is no keyframe of our own.                 |
| `bg-muted rounded-md`  | The surface. Replace the radius with `rounded-full` or `rounded-lg` in `className`. |

## API

`Skeleton.view(config, h)` takes one field. `Skeleton.className({ className })` returns the class string for another element.

| Name        | Type     | Default | Description                                                                  |
| ----------- | -------- | ------- | ---------------------------------------------------------------------------- |
| `className` | `string` | —       | Merged last, so it wins over a default. Give it the width, height and shape. |

## Accessibility

The block is `aria-hidden`: it says nothing a screen reader needs. Tell assistive technology about the wait on the region instead, with `aria-busy="true"` while it loads and `aria-busy="false"` once the content is there. If the wait is long, add a visible status line or a [Spinner](/components/spinner) with a label, because a screen reader gets no signal from a pulsing block.

::Source
