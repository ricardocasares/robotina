# Meter

A measurement inside a known range: storage used, battery left, tokens in a context window. Your Model owns the value; Meter turns it into a thin bar with the right ARIA and can tint it when the value reaches a bad region. Use [Progress](/components/progress) instead when the number is how far a task has got, because a meter does not complete.

## Examples

### Basic

Pass `value`, a `label` and, if you want, a `valueLabel` for the text on the right. The range is 0 to 100 unless you set `min` and `max`.

::Demo{name="basic"}

### Thresholds

`low`, `high` and `optimum` split the range into three regions and tint the fill `bg-destructive` when the value sits in the region farthest from the optimum. The first two bars are storage used, where nothing is best (`optimum: 0`), so only the 92% bar is critical. The last two are battery, with no optimum: higher is better, so only the 12% bar, below `low`, is critical.

::Demo{name="thresholds"}

### A custom range

`min` and `max` set the range. The context window below runs from 0 to 8,192 tokens, and `valueText` gives screen readers a sentence in place of a bare number.

::Demo{name="range"}

### On-device storage

The composed example is a storage meter for downloaded models. The Model holds the gigabytes used. Adding a 2 GB model moves the fill up; past 12 GB the value crosses `high`, the fill turns red and the note under it changes. The demo reads the same rule through `Meter.isCritical`, so the text and the colour never disagree.

::Demo{name="storage"}

## Usage

Keep the number in the Model. Set the thresholds once, as constants, and pass them to the meter and to `Meter.isCritical` when the surrounding text depends on the same rule.

```ts
import { Meter } from '@robotina/ui'

Meter.view(
  {
    id: 'meter-device-storage',
    value: model.usedGigabytes,
    max: CAPACITY_GIGABYTES,
    low: LOW_GIGABYTES,
    high: HIGH_GIGABYTES,
    optimum: OPTIMUM_GIGABYTES,
    label: ['On-device storage'],
    valueLabel: [`${model.usedGigabytes} / ${CAPACITY_GIGABYTES} GB`],
    valueText: (value, max) => `${value} of ${max} gigabytes used`,
  },
  h,
)
```

## When the fill is critical

`low` and `high` cut the range into a low region (below `low`), a medium region and a high region (above `high`). `optimum` names the region that is good. The fill gets `data-critical`, and with it `bg-destructive`, when the value is in the region farthest from the optimum's region:

- With no `optimum`, higher is better, so a value below `low` is critical.
- With `optimum` in the low region, as for storage used, a value above `high` is critical.
- With `optimum` in the high region, a value below `low` is critical.
- With `optimum` in the medium region, nothing is critical.
- Without `low` and `high` there are no regions, so nothing is critical.

Foldkit does not change the ARIA attributes for any of this; the thresholds only reach the DOM as `data-low`, `data-high` and `data-optimum`.

## Styling hooks

| Hook                                    | Where        | What it does                                                                     |
| --------------------------------------- | ------------ | -------------------------------------------------------------------------------- |
| `data-value`                            | Bar and fill | The clamped value.                                                               |
| `data-min`, `data-max`                  | Bar and fill | The normalised range.                                                            |
| `data-low`, `data-high`, `data-optimum` | Bar          | The thresholds, when set. Selectors can read them but not compare them.          |
| `data-critical`                         | Fill         | Set by this module when the value is critical; turns the fill `bg-destructive`.  |
| inline `width`                          | Fill         | The value's position in the range, set by Foldkit. `transition-all` animates it. |

## API

`Meter.view(config, h)` takes these fields. Foldkit's come first. `Meter.isCritical({ value, low, high, optimum })` returns whether the fill would be critical, and `Meter.regionOf(value, { low, high })` returns `'low'`, `'medium'` or `'high'`.

| Name             | Type                                                 | Default | Description                                                       |
| ---------------- | ---------------------------------------------------- | ------- | ----------------------------------------------------------------- |
| `id`             | `string`                                             | —       | Unique id for the meter and its generated label id.               |
| `value`          | `number`                                             | —       | The measurement. Clamped into the range.                          |
| `min`            | `number`                                             | `0`     | Lower bound.                                                      |
| `max`            | `number`                                             | `100`   | Upper bound. Normalised to at least `min`.                        |
| `low`            | `number`                                             | —       | Top of the low region; exposed as `data-low`.                     |
| `high`           | `number`                                             | —       | Bottom of the high region; exposed as `data-high`.                |
| `optimum`        | `number`                                             | —       | A value in the good region; exposed as `data-optimum`.            |
| `valueText`      | `string \| ((value: number, max: number) => string)` | —       | Natural-language value for `aria-valuetext`.                      |
| `ariaLabel`      | `string`                                             | —       | Accessible name used instead of the visible label.                |
| `ariaLabelledBy` | `string`                                             | —       | Id of another element that labels the meter.                      |
| `label`          | `ReadonlyArray<Html \| string>`                      | —       | The visible label above the bar. Foldkit names the meter from it. |
| `valueLabel`     | `ReadonlyArray<Html \| string>`                      | —       | Visible value text on the right of the label row.                 |
| `className`      | `string`                                             | —       | Merged last onto the wrapper, so it wins over a default.          |

## Accessibility

The bar has `role="meter"` with `aria-valuemin`, `aria-valuemax` and `aria-valuenow`, and is named through `aria-labelledby` on the visible label, unless you pass `ariaLabel` or `ariaLabelledBy`. It is read-only and has no keyboard interaction. Red is not the only signal: say in text when the value is critical, as the storage demo does, and give `valueText` a sentence that includes the unit.

::Source
