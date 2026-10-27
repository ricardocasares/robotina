# Select

The native select, styled, with a chevron and an invalid state.

Select wraps Foldkit's Select in the same field as Input: the label on top, the control, then an optional description and an optional error. It is the browser's own `<select>`, so the options list, the keyboard handling and the pickers on a phone are native; only the closed control is restyled. Reach for it for a short, fixed list. For search, multiple choice or rich options, use Combobox or Listbox.

## Examples

### Basic

Pass an `id`, a `label`, the `value` and `onChange` that tie the select to your Model, and the options as `children`. Build each option with `Select.option`.

::Demo{name="basic"}

### Sizes

The default select is `h-7`. The `sm` size is `h-6` with smaller text and a smaller chevron, for toolbars and dense forms.

::Demo{name="sizes"}

### States

A disabled select is dimmed and cannot be opened. An invalid one turns the border and ring destructive and shows its error; choose a model to clear it. A native select has no read-only state, so show a value the user cannot change as text, or disable the select.

::Demo{name="states"}

### Agent settings

Two selects in a card. The description under the model changes with the choice, and the card's own description reads back both.

::Demo{name="composed"}

## Usage

Keep the value in your Model and handle `onChange` with a Message that says what was chosen. The options are ordinary elements; `Select.option` adds the `Canvas` colours Mira gives them so the open list follows the system theme.

```ts
import { Select } from '@whatsabi/ui'

const Message = defineMessageUnion({
  SelectedModel: { value: Schema.String },
})

Select.view(
  {
    id: 'agent-model',
    value: model.modelName,
    onChange: value => Message.SelectedModel({ value }),
    label: ['Model'],
    description: ['Runs in your browser. Nothing leaves this device.'],
    children: [
      Select.option({ value: 'qwen3-0.6b', children: ['Qwen3 0.6B'] }, h),
      Select.option({ value: 'gemma-3-1b', children: ['Gemma 3 1B'] }, h),
    ],
  },
  h,
)
```

For a select that starts empty, add a first option with `value: ''` and `isDisabled: true` as the prompt, and pass `error` until the user chooses.

Mira sizes the wrapper `w-fit`. Here it is `w-full`, so a select lines up with the inputs around it; narrow it with `className`, which styles the field.

## Styling hooks

Foldkit sets `data-disabled` and `data-invalid` on the `<select>`. The field around it carries them too, so the label can follow. Foldkit also sets the native `disabled`.

| Hook            | Set when                            | What it changes                                                                                                                                                                 |
| --------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-disabled` | `isDisabled`                        | The select gets `pointer-events-none cursor-not-allowed`, and the wrapper dims with `has-data-disabled:opacity-50`. The label dims with `group-data-disabled/field:opacity-50`. |
| `data-invalid`  | `isInvalid`, or an `error` is given | The select gets `border-destructive` and a `ring-2 ring-destructive/20` (`/40` in dark). The label turns `text-destructive`.                                                    |
| `data-size`     | `size`                              | Ours, on the wrapper and the select. `sm` gives the select `h-6 text-[0.625rem]` and the chevron `size-3`.                                                                      |

Focus is native: `focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30`.

## API

Foldkit's own fields come first.

| Name               | Type                            | Default     | Description                                                                                                                         |
| ------------------ | ------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | `string`                        | required    | The id of the `<select>`. The label's `for` and the description and error ids derive from it.                                       |
| `value`            | `string`                        | none        | The value of the chosen option. Keep it in your Model.                                                                              |
| `onChange`         | `(value: string) => Message`    | none        | Maps the chosen value to a Message. Foldkit leaves it off while the select is disabled.                                             |
| `name`             | `string`                        | none        | The field name for native form submission.                                                                                          |
| `isDisabled`       | `boolean`                       | `false`     | Sets the native `disabled` and `data-disabled`.                                                                                     |
| `isInvalid`        | `boolean`                       | `false`     | Sets `aria-invalid` and `data-invalid`. An `error` implies it; set it alone for a field that is wrong without a message of its own. |
| `isAutofocus`      | `boolean`                       | `false`     | Focuses the select when it first renders.                                                                                           |
| `label`            | `ReadonlyArray<Html or string>` | required    | The label's content.                                                                                                                |
| `children`         | `ReadonlyArray<Html>`           | required    | The `<option>` elements, usually built with `Select.option`.                                                                        |
| `description`      | `ReadonlyArray<Html or string>` | none        | Help text under the control. Its presence sets `aria-describedby`; Foldkit's `hasDescription` is derived, so you never pass it.     |
| `error`            | `ReadonlyArray<Html or string>` | none        | The error under the control, with `role="alert"`. Its presence marks the select invalid and adds its id to `aria-describedby`.      |
| `size`             | `'default' or 'sm'`             | `'default'` | The control's height and text size.                                                                                                 |
| `className`        | `string`                        | none        | Merged last onto the field that holds the label, control and messages.                                                              |
| `selectClassName`  | `string`                        | none        | Merged last onto the `<select>`.                                                                                                    |
| `selectAttributes` | `ReadonlyArray<Attribute>`      | none        | Spread after Foldkit's bundle and the classes, so a later attribute wins.                                                           |

`Select.option` takes `value` and `children` (required), `isDisabled` and `className`.

## Accessibility

Foldkit links the label to the select with `for`, points `aria-describedby` at the description, and sets `aria-invalid` when it is invalid. Because the control is the native element, Space and Enter open the list, the arrow keys move through it, and typing jumps to an option.

You still provide a label that says what is being chosen. A first option used as a prompt should be disabled, so it cannot be chosen again once the user has picked something. The error has `role="alert"`, so a screen reader announces it when it appears.

::Source
