# Switch

An on/off control for a setting that takes effect the moment you flip it, such as read receipts or mute. A switch has a label and, when the setting needs explaining, a description. When the value is part of a form that you submit later, such as accepting terms or picking items from a list, use a [Checkbox](/components/checkbox) instead.

## Examples

### Basic

`Switch.view` renders the track, the thumb and the label. Your Model holds `isChecked`; `onToggle` carries the new state back as a Message, and clicking the label flips the switch as well.

::Demo{name="basic"}

### Sizes

Two sizes: `default` is a 28px track and `sm` is a 24px one. The label stays at 12px for both.

::Demo{name="sizes"}

### With a description

Pass `description` and the switch links it to the control with `aria-describedby`. Leave it out and no reference is rendered.

::Demo{name="description"}

### States

The checked switch sets `data-checked`. A disabled switch fades and shows the not-allowed cursor; a read-only one keeps its colours and ignores clicks, so it still reads as information. Both stay focusable.

::Demo{name="states"}

### Notification settings

Switches usually come in groups where one decides about the others. Turning on "Mute everything" disables the two below it; the Model keeps their values, so they come back as they were.

::Demo{name="composed"}

## Usage

Keep the switch state in your Model, render `Switch.view` and store the new state when `onToggle` fires. This is the basic demo.

```ts
import { Switch } from '@robotina/ui'

// In view
Switch.view(
  {
    id: 'switch-ReadReceipts',
    isChecked: isEnabled(model, 'ReadReceipts'),
    onToggle: isChecked =>
      Message.ToggledSetting({ setting: 'ReadReceipts', isChecked }),
    label: ['Read receipts'],
  },
  h,
)

// In update
ToggledSetting: ({ setting, isChecked }) => ({
  model: modifyFields(model, {
    enabledSettings: settings => withSetting(settings, setting, isChecked),
  }),
}),
```

## Styling hooks

Foldkit sets these attributes on the track; the wrapper styles them.

| Hook                                | What it does                                                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `data-checked`                      | Fills the track with `bg-primary`. The thumb reads it through the `group/switch` marker and slides by `translate-x-[calc(100%-2px)]`. |
| `data-disabled`                     | `cursor-not-allowed` and `opacity-50`. The whole field fades, including the label and the description.                                |
| `data-readonly`                     | `cursor-default`. The switch keeps its colours.                                                                                       |
| `focus-visible:`                    | A `ring-2 ring-ring/30` ring and `border-ring` on the track.                                                                          |
| `after:-inset-x-3 after:-inset-y-2` | Not a hook: a transparent pseudo-element that widens the hit area around the 16px track.                                              |

## API

`Switch.view(config, h)` takes the Foldkit fields first, then ours. Foldkit's `toView` and `hasDescription` are not part of it: the wrapper supplies the first and derives the second from `description`.

| Name          | Type                              | Default     | Description                                                                     |
| ------------- | --------------------------------- | ----------- | ------------------------------------------------------------------------------- |
| `id`          | `string`                          | —           | Unique id. The label and description ids derive from it.                        |
| `isChecked`   | `boolean`                         | —           | The current state, read from your Model.                                        |
| `onToggle`    | `(isChecked: boolean) => Message` | —           | Maps the new state to a Message. Click, label click and Space call it.          |
| `isDisabled`  | `boolean`                         | `false`     | Unavailable: `aria-disabled` and `data-disabled`, no handlers, still focusable. |
| `isReadOnly`  | `boolean`                         | `false`     | Value shown but fixed: `aria-readonly` and `data-readonly`, no handlers.        |
| `name`        | `string`                          | —           | Form field name. Renders a hidden input only when given.                        |
| `value`       | `string`                          | `'on'`      | The value the hidden input carries while checked.                               |
| `label`       | `ReadonlyArray<Html \| string>`   | —           | The label content.                                                              |
| `description` | `ReadonlyArray<Html \| string>`   | —           | Optional helper text under the label.                                           |
| `size`        | `'default' \| 'sm'`               | `'default'` | Picks the track and thumb dimensions.                                           |
| `className`   | `string`                          | —           | Merged last on the field, so it wins over a default.                            |

## Accessibility

Foldkit renders the track as a `button` with `role="switch"` and `aria-checked`, links the label with `aria-labelledby`, keeps `tabindex="0"` even when disabled or read-only, and toggles on click or Space. Disabled and read-only controls remain in the tab order so that people using a screen reader can still find them.

The label is the accessible name, so write it as the setting: "Read receipts", not "Toggle". Add a description when the label alone does not say what happens. Assistive technology support for `aria-readonly` varies; when people need to tell read-only from disabled, add a visible hint next to the switch.

::Source
