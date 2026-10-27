# Spinner

A rotating icon for work in flight when you cannot say how long it will take. Reach for it inside a button or beside a short status line. When you can measure the work, use [Progress](/components/progress); when a whole region is loading, use [Skeleton](/components/skeleton).

## Examples

### Basic

`Spinner.view` renders `loaderCircle` at 16px, spinning with Tailwind's `animate-spin`. It sits inside a `role="status"` wrapper named "Loading", because the icon itself is hidden from assistive technology.

::Demo{name="basic"}

### Sizes

Three sizes cover most places: `sm` (12px), the default (16px) and `lg` (24px). The icon takes its colour from the text around it, and `className` overrides anything, as the last spinner does with `size-8` and a muted colour.

::Demo{name="sizes"}

### Beside a status line

Give the spinner a `label` that says what is loading. The wrapper keeps that name for screen readers while the visible text says the same for everyone else.

::Demo{name="status"}

### Inside a button

The composed example below syncs contacts. The Model holds a `SyncStatus`, a Command waits two seconds, and the button shows the spinner, a disabled state and finally a check. The Messages are facts: the click, and the end of the wait.

::Demo{name="sync"}

## Usage

Keep the status in your Model and render the spinner when it is `Syncing`. Disable the button too, so the work cannot start twice.

```ts
import { Button, Spinner } from '@whatsabi/ui'

SyncStatus.match<Html>(model.syncStatus, {
  Idle: () =>
    Button.view(
      {
        onClick: Message.ClickedSyncContacts(),
        variant: 'outline',
        children: ['Sync contacts'],
      },
      h,
    ),
  Syncing: () =>
    Button.view(
      {
        isDisabled: true,
        variant: 'outline',
        children: [Spinner.view({}, h), 'Syncing…'],
      },
      h,
    ),
  Synced: () => // …
})

// A larger, muted spinner on its own
Spinner.view({ className: 'size-8 text-muted-foreground' }, h)
```

## Styling hooks

Spinner is presentational, so Foldkit sets no state attributes on it.

| Hook                  | What it does                                                                         |
| --------------------- | ------------------------------------------------------------------------------------ |
| `data-slot="spinner"` | Identifies the status wrapper.                                                       |
| `animate-spin`        | Tailwind's rotation on the icon. The only motion; there is no keyframe of our own.   |
| `size-3 / 4 / 6`      | The icon size for `sm`, the default and `lg`. A `size-*` in `className` replaces it. |

## API

`Spinner.view(config, h)` takes these fields. `Spinner.className({ size, className })` returns the class string for the icon alone.

| Name        | Type                        | Default     | Description                                                     |
| ----------- | --------------------------- | ----------- | --------------------------------------------------------------- |
| `size`      | `'sm' \| 'default' \| 'lg'` | `'default'` | Sets the icon's width and height.                               |
| `label`     | `string`                    | `'Loading'` | The accessible name of the status wrapper.                      |
| `className` | `string`                    | —           | Merged last onto the icon, so it wins over the size and colour. |

## Accessibility

The wrapper has `role="status"`, a polite live region, and an `aria-label` so the spinner is announced when it appears. Say what is loading in the `label`, not just "Loading". The animation never stops on its own, so remove the spinner when the work ends. Pair it with visible text when you can; a lone spinner tells a sighted reader nothing about what is happening.

::Source
