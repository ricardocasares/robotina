# Progress

How far along a task is: a download, an import, a backup. Your Model owns the number; Progress turns it into a thin bar with the right ARIA. Omit the value when you cannot tell how long it will take and the bar pulses instead. For a measurement that is not a task, such as storage used, use a [Meter](/components/meter); for an unmeasured wait without a bar, a [Spinner](/components/spinner).

## Examples

### Basic

Pass `value` (0 to 100 unless you set `min` and `max`) and a `label`. The optional `valueLabel` is the text on the right, which you format yourself.

::Demo{name="basic"}

### States

Foldkit reports three states through `data-state`. With a value below the maximum it is `loading`, at the maximum it is `complete`, and with no value at all it is `indeterminate`. An indeterminate bar has no width, so the indicator takes a third of the track and pulses with Tailwind's `animate-pulse`.

::Demo{name="states"}

### Without a label

When the surrounding UI already says what is loading, drop the visible label and pass `ariaLabel` so the bar still has an accessible name.

::Demo{name="bare"}

### Downloading a model

The composed example downloads an on-device model. The Model holds a `DownloadStatus`: `Idle`, `Downloading` with the megabytes so far, or `Complete`. Pressing the button starts a Command that waits 400 ms and sends `CompletedWaitForChunk`; each Message adds a chunk and, until the model is whole, starts the next wait. The bar's range is the model size in megabytes, and `valueText` gives screen readers a sentence.

::Demo{name="download"}

## Usage

Keep the number in the Model and render the bar from it. Leave `value` out for indeterminate progress.

```ts
import { Progress } from '@whatsabi/ui'

Progress.view(
  {
    id: 'progress-download',
    value: downloaded,
    max: MODEL_SIZE_MEGABYTES,
    label: ['Whisper small'],
    valueLabel: [`${downloaded} / ${MODEL_SIZE_MEGABYTES} MB`],
    valueText: (value, max) => `${value} of ${max} megabytes`,
  },
  h,
)
```

## Styling hooks

Foldkit sets these on the elements the module renders. The indicator styles `data-indeterminate`; the rest are yours to select.

| Hook                   | Where             | What it does                                                                        |
| ---------------------- | ----------------- | ----------------------------------------------------------------------------------- |
| `data-state`           | Bar and indicator | `loading`, `complete` or `indeterminate`.                                           |
| `data-indeterminate`   | Bar and indicator | Present when `value` is omitted. The indicator becomes `w-1/3` and `animate-pulse`. |
| `data-value`           | Bar and indicator | The clamped value. Only on a determinate bar.                                       |
| `data-min`, `data-max` | Bar and indicator | The normalised range. Only on a determinate bar.                                    |
| inline `width`         | Indicator         | The value's position in the range, set by Foldkit. `transition-all` animates it.    |

## API

`Progress.view(config, h)` takes these fields. Foldkit's come first.

| Name             | Type                                                 | Default | Description                                                                            |
| ---------------- | ---------------------------------------------------- | ------- | -------------------------------------------------------------------------------------- |
| `id`             | `string`                                             | —       | Unique id for the bar and its generated label id.                                      |
| `value`          | `number`                                             | —       | Task progress. Omit it for indeterminate progress.                                     |
| `min`            | `number`                                             | `0`     | Lower bound of a determinate bar.                                                      |
| `max`            | `number`                                             | `100`   | Upper bound. Normalised to at least `min`.                                             |
| `valueText`      | `string \| ((value: number, max: number) => string)` | —       | Natural-language value for `aria-valuetext`. The formatter runs only when determinate. |
| `ariaLabel`      | `string`                                             | —       | Accessible name used instead of the visible label.                                     |
| `ariaLabelledBy` | `string`                                             | —       | Id of another element that labels the bar.                                             |
| `label`          | `ReadonlyArray<Html \| string>`                      | —       | The visible label above the bar. Foldkit names the bar from it.                        |
| `valueLabel`     | `ReadonlyArray<Html \| string>`                      | —       | Visible value text on the right of the label row.                                      |
| `className`      | `string`                                             | —       | Merged last onto the wrapper, so it wins over a default.                               |

## Accessibility

The bar has `role="progressbar"` and is named through `aria-labelledby` on the visible label, unless you pass `ariaLabel` or `ariaLabelledBy`. A determinate bar sets `aria-valuemin`, `aria-valuemax` and `aria-valuenow`; an indeterminate one omits all three, which is how assistive technology knows the value is unknown. The bar is read-only and has no keyboard interaction. Provide a `valueText` when the number needs a sentence, and show the percentage or amount as text too, because a 4px bar is hard to read at a glance.

::Source
