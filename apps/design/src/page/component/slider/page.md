# Slider

A thumb on a track for choosing a number from a range, such as a volume, a gain or a level of autonomy. Reach for it when the exact value matters less than where it sits between two ends. When people need to type a precise number, use an [Input](/components/input); to show a value they cannot change, use a [Meter](/components/meter) or a [Progress](/components/progress).

## Examples

### Basic

`Slider.view` draws the muted track, the primary range and the round thumb. The value lives in your Model and travels back as a `ChangedValue` OutMessage, from a drag, a click on the track or a key. Pass `label` for a visible name and `valueLabel` for the number beside it.

::Demo{name="basic"}

### Vertical

Pass `orientation: 'Vertical'` and `min` moves to the bottom, `max` to the top, and the arrow keys follow. A slider without a visible label takes an `ariaLabel`.

::Demo{name="vertical"}

### States

While a drag is running the slider carries `data-dragging` and the thumb keeps its ring even when the pointer leaves it. A disabled slider fades and ignores the pointer and the keyboard; a read-only one keeps its colours and ignores them too. Both stay focusable.

::Demo{name="states"}

### Agent autonomy

A stepped slider with named levels. `formatValue` gives the thumb an `aria-valuetext`, so a screen reader announces "Ask first" instead of "3", and the text under the slider follows the Model.

::Demo{name="composed"}

## Usage

The slider is a Submodel. Keep its Model next to the value, fold its Messages with `Update.foldChild`, and store the value when it emits `ChangedValue`. Mount the slider's `subscriptions` as well: they follow the pointer while a drag is running, and without them a drag never ends. The demo keeps several sliders in an array and finds each by id; `findEntry` and `modifyEntry` are small helpers over that array.

```ts
import { Slider } from '@robotina/ui'

// In the Model, next to each slider's value
const Entry = Schema.Struct({ slider: Slider.Model, value: Schema.Number })

// In update
const foldSlider = (sliderId: string) =>
  Update.foldChild({
    update: Slider.update,
    read: (model: Model) =>
      Option.map(findEntry(model, sliderId), entry => entry.slider),
    write: (model, nextSlider) =>
      modifyEntry(model, sliderId, entry =>
        modifyFields(entry, { slider: () => nextSlider }),
      ),
    toParentMessage: message => Message.GotSliderMessage({ sliderId, message }),
    foldOutMessage: Slider.OutMessage.match<Update.Step<Model, Message>>({
      ChangedValue:
        ({ value }) =>
        model => ({
          model: modifyEntry(model, sliderId, entry =>
            modifyFields(entry, { value: () => value }),
          ),
        }),
    }),
  })

// In view
h.submodel({
  slotId: sliderId,
  model: slider,
  view: Slider.view,
  viewInputs: {
    value,
    label: ['Voice message volume'],
    valueLabel: [`${value}%`],
    formatValue: value => `${value}%`,
  },
  toParentMessage: message => Message.GotSliderMessage({ sliderId, message }),
})

// In the app's subscriptions, for each draggable slider
Subscription.lift({
  [`${sliderId}-pointer`]: Slider.subscriptions.dragPointer,
  [`${sliderId}-escape`]: Slider.subscriptions.dragEscape,
})<Model, Message>({
  read: model => Option.map(findEntry(model, sliderId), entry => entry.slider),
  toParentMessage: message => Message.GotSliderMessage({ sliderId, message }),
})
```

Create the Slider's Model with `Slider.init({ id, min, max, step })` and snap the starting value with `Slider.snapAndClamp`.

### Why the thumb stays inside the track

The view always sets Foldkit's `thumbAlignment: 'Edge'` with a `thumbSize` of `0.75rem`, the width of the `size-3` thumb. Without it the thumb's centre sits on the value, so at the minimum and the maximum half of it hangs outside the track. With it the thumb's travel is inset by its own width, the range ends under the thumb's centre, and a click on the track maps to the same inset range. Keep that size in mind if you restyle the thumb: `className` does not change it.

## Styling hooks

Foldkit sets these attributes; the wrapper styles them.

| Hook              | What it does                                                                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-horizontal` | On the root and the track. The track becomes `h-1 w-full`.                                                                                                 |
| `data-vertical`   | On the root and the track. The root becomes a `min-h-40` column, the track `h-full w-1`.                                                                   |
| `data-dragging`   | On the root, track, range and thumb while a drag runs. The thumb keeps `ring-2`, which `hover:` and `active:` alone would lose when the pointer leaves it. |
| `data-disabled`   | The root drops to `opacity-50`, the thumb gets `pointer-events-none`, and the header fades with it.                                                        |
| `data-readonly`   | On every part. The slider keeps its colours.                                                                                                               |
| `focus-visible:`  | A `ring-2 ring-ring/30` ring on the thumb. `hover:` and `active:` draw the same ring.                                                                      |

The range has no orientation hook: Foldkit sizes it with an inline `width` or `height` and stretches it across the other axis.

## API

`Slider.view` is a Submodel view. The Model, Messages, `OutMessage`, `init`, `update`, `subscriptions`, `reflectRange`, `snapAndClamp`, `fractionOfValue` and `valueFromPointer` are Foldkit's own and are re-exported. The view takes Foldkit's inputs, minus `toView`, `thumbAlignment` and `thumbSize`, plus ours.

| Name             | Type                            | Default        | Description                                                                           |
| ---------------- | ------------------------------- | -------------- | ------------------------------------------------------------------------------------- |
| `value`          | `number`                        | —              | The current value, read from your Model.                                              |
| `orientation`    | `'Horizontal' \| 'Vertical'`    | `'Horizontal'` | The axis of the track and of pointer and key movement.                                |
| `ariaLabel`      | `string`                        | —              | The accessible name when there is no visible label.                                   |
| `ariaLabelledBy` | `string`                        | —              | The id of an element that names the slider.                                           |
| `formatValue`    | `(value: number) => string`     | —              | The text announced as `aria-valuetext`. Use it when the number needs words.           |
| `isDisabled`     | `boolean`                       | `false`        | Unavailable: `aria-disabled` and `data-disabled`, no handlers, still focusable.       |
| `isReadOnly`     | `boolean`                       | `false`        | Value shown but fixed: `aria-readonly` and `data-readonly`, no handlers.              |
| `name`           | `string`                        | —              | Form field name. Renders a hidden input with the current value only when given.       |
| `getTrackRoot`   | `() => Document \| ShadowRoot`  | `document`     | Where the drag subscription looks for the track. Override it inside a shadow tree.    |
| `label`          | `ReadonlyArray<Html \| string>` | —              | A visible label above the track. It also names the thumb unless an `aria` input does. |
| `valueLabel`     | `ReadonlyArray<Html \| string>` | —              | Text opposite the label, for the current value.                                       |
| `className`      | `string`                        | —              | Merged last on the wrapper, so it wins over `grid w-full gap-2`.                      |

`ChangedValue` is the one `OutMessage`. It carries the new `value` for a drag, a click on the track or a key, and the pre-drag value when Escape cancels a drag.

## Accessibility

Foldkit gives the thumb `role="slider"` with `aria-valuemin`, `aria-valuemax`, `aria-valuenow` and `aria-orientation`, and names it from the label, `ariaLabel` or `ariaLabelledBy`. Name it one way or another: with none of the three the thumb points at a label that is not on the page.

| Key                 | Description                                                         |
| ------------------- | ------------------------------------------------------------------- |
| `Arrow Right / Up`  | Increase the value by one step.                                     |
| `Arrow Left / Down` | Decrease the value by one step.                                     |
| `PageUp`            | Increase the value by ten steps.                                    |
| `PageDown`          | Decrease the value by ten steps.                                    |
| `Home`              | Jump to the minimum.                                                |
| `End`               | Jump to the maximum.                                                |
| `Escape`            | During a pointer drag, cancel it and restore the value from before. |

Disabled and read-only sliders stay in the tab order so that people using a screen reader can still find them; the keys above do nothing on them. Assistive technology support for `aria-readonly` varies, so add a visible hint when people need to tell read-only from disabled.

::Source
