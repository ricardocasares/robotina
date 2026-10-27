# Checkbox

A box you tick to include something. It has three states, unchecked, checked and indeterminate, and it belongs in forms and lists where the choice is submitted later. When flipping it should change something immediately, such as mute or read receipts, use a [Switch](/components/switch). When the user must pick exactly one option, use a [Radio Group](/components/radio-group).

## Examples

### Basic

`Checkbox.view` renders the box and its label. Your Model holds `isChecked`; `onToggle` carries the new state back as a Message. Clicking the label, or pressing Space on the box, toggles it too.

::Demo{name="basic"}

### With a description

Pass `description` for a line of helper text. The checkbox links it with `aria-describedby`, and the box moves down a pixel so it lines up with the first line of the label.

::Demo{name="description"}

### States

A checked box fills with `bg-primary` and shows a check. An indeterminate box fills the same way and shows a minus; Foldkit sets `data-indeterminate` instead of `data-checked`, and `aria-checked="mixed"`. A disabled box fades, and a read-only one keeps its colours and ignores clicks. Every state stays focusable.

::Demo{name="states"}

### Select all

An indeterminate parent is derived, never stored. Here the parent is checked when every chat is selected and indeterminate when only some are. Clicking it selects all of them, or clears them when they are all selected.

::Demo{name="select-all"}

### Agent permissions

A checkbox list in a card, the way a settings screen would offer it. "Send replies" stays disabled until "Draft replies" is allowed, and the count in the corner follows the Model.

::Demo{name="composed"}

## Usage

Keep the checked state in your Model, render `Checkbox.view` and store the new state when `onToggle` fires. This is the basic demo.

```ts
import { Checkbox } from '@robotina/ui'

// In view
Checkbox.view(
  {
    id: 'checkbox-KeepSignedIn',
    isChecked: Array.contains(model.checkedSettings, 'KeepSignedIn'),
    onToggle: isChecked =>
      Message.ToggledSetting({ setting: 'KeepSignedIn', isChecked }),
    label: ['Keep me signed in on this device'],
  },
  h,
)

// In update
ToggledSetting: ({ setting, isChecked }) => ({
  model: modifyFields(model, {
    checkedSettings: settings => withMember(settings, setting, isChecked),
  }),
}),
```

For a parent that summarises its children, pass `isIndeterminate: true` while some but not all are checked, as the select-all demo does.

## Styling hooks

Foldkit sets these attributes on the box; the wrapper styles them.

| Hook                                | What it does                                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `data-checked`                      | Fills the box with `border-primary bg-primary` and `text-primary-foreground`; the check icon takes the text colour. |
| `data-indeterminate`                | The same fill as checked, with a minus icon. Foldkit omits `data-checked` while it is set.                          |
| `data-disabled`                     | `cursor-not-allowed`. The whole field, label and description included, drops to `opacity-50`.                       |
| `data-readonly`                     | `cursor-default`. The box keeps its colours.                                                                        |
| `focus-visible:`                    | `border-ring` and a `ring-2 ring-ring/30` ring.                                                                     |
| `after:-inset-x-3 after:-inset-y-2` | Not a hook: a transparent pseudo-element that widens the hit area around the 16px box.                              |

## API

`Checkbox.view(config, h)` takes the Foldkit fields first, then ours. Foldkit's `toView` and `hasDescription` are not part of it: the wrapper supplies the first and derives the second from `description`.

| Name              | Type                              | Default | Description                                                                             |
| ----------------- | --------------------------------- | ------- | --------------------------------------------------------------------------------------- |
| `id`              | `string`                          | —       | Unique id. The label and description ids derive from it.                                |
| `isChecked`       | `boolean`                         | —       | The current state, read from your Model.                                                |
| `onToggle`        | `(isChecked: boolean) => Message` | —       | Maps the new state to a Message. Click, label click and Space call it.                  |
| `isIndeterminate` | `boolean`                         | `false` | Shows the mixed state: `aria-checked="mixed"`, `data-indeterminate` and the minus icon. |
| `isDisabled`      | `boolean`                         | `false` | Unavailable: `aria-disabled` and `data-disabled`, no handlers, still focusable.         |
| `isReadOnly`      | `boolean`                         | `false` | Value shown but fixed: `aria-readonly` and `data-readonly`, no handlers.                |
| `name`            | `string`                          | —       | Form field name. Renders a hidden input only when given.                                |
| `value`           | `string`                          | `'on'`  | The value the hidden input carries while checked.                                       |
| `label`           | `ReadonlyArray<Html \| string>`   | —       | The label content.                                                                      |
| `description`     | `ReadonlyArray<Html \| string>`   | —       | Optional helper text under the label.                                                   |
| `className`       | `string`                          | —       | Merged last on the field, so it wins over a default.                                    |

## Accessibility

Foldkit renders the box as a `button` with `role="checkbox"` and `aria-checked` set to `true`, `false` or `mixed`, links the label with `aria-labelledby`, keeps `tabindex="0"` even when disabled or read-only, and toggles on click or Space. Disabled and read-only controls remain in the tab order so that people using a screen reader can still find them.

The label is the accessible name, so write it as the option: "Export chats", not "Select". When several checkboxes form one question, wrap them in a labelled group, a [Fieldset](/components/fieldset). Assistive technology support for `aria-readonly` varies; when people need to tell read-only from disabled, add a visible hint next to the box.

::Source
