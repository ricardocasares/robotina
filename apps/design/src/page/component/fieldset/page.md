# Fieldset

Groups related controls under a legend; disabling it disables them all.

Fieldset wraps Foldkit's Fieldset around a native `<fieldset>` with a `<legend>`, an optional description and the controls themselves. Reach for it when several fields answer one question, such as a profile, a set of business hours or the settings of one agent. A single field needs no fieldset; Input, Textarea and Select carry their own label.

## Examples

### Basic

Give the fieldset an `id`, a `legend` and an optional `description`, then put the controls in `children`. `Fieldset.group` stacks fields with the spacing Mira uses between them.

::Demo{name="basic"}

### Variants

The default `legend` variant is a heading for the group (`text-sm`). The `label` variant is a caption (`text-xs/relaxed`) that reads like the label of a field, for groups that sit among other fields. `Fieldset.group` takes a `className`, here to lay two time inputs side by side.

::Demo{name="variants"}

### Disabled

`isDisabled` sets the native `disabled` on the `<fieldset>`, which disables every control inside it with no flag on the controls themselves. The `data-disabled` hook dims the whole group. Lock the phone and the input inside stops taking focus.

::Demo{name="disabled"}

### New agent

A fieldset inside a card. The controls keep their own labels and state; the fieldset only groups them under the legend.

::Demo{name="composed"}

## Usage

Keep the controls' values in your Model and let the fieldset only group them. Disabling the group is one flag.

```ts
import { Fieldset, Input } from '@robotina/ui'

Fieldset.view(
  {
    id: 'linked-phone',
    legend: ['Linked phone'],
    description: ['Locking the group disables every control inside it.'],
    isDisabled: isDeviceLocked(model.deviceAccess),
    children: [
      Input.view(
        {
          id: 'device-name',
          value: model.deviceName,
          onInput: value => Message.UpdatedDeviceName({ value }),
          label: ['Device name'],
        },
        h,
      ),
    ],
  },
  h,
)
```

`Fieldset.className({ className })` gives the fieldset's classes for one you render yourself.

## Styling hooks

Foldkit sets the native `disabled` and `data-disabled` on the `<fieldset>`.

| Hook            | Set when     | What it changes                                                                                                                      |
| --------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `data-disabled` | `isDisabled` | The fieldset gets `opacity-50`, dimming the legend, the description and every control. The browser disables the controls themselves. |

The fieldset is `flex flex-col gap-4` with `min-w-0`, so wide controls shrink instead of pushing it past its container. Mira does not set `min-w-0`; a native fieldset otherwise refuses to be narrower than its content.

## API

Foldkit's own fields come first.

| Name              | Type                            | Default    | Description                                                                                                                    |
| ----------------- | ------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `id`              | `string`                        | required   | The id of the `<fieldset>`. The legend and description ids derive from it.                                                     |
| `isDisabled`      | `boolean`                       | `false`    | Sets the native `disabled` and `data-disabled`, disabling every control inside.                                                |
| `legend`          | `ReadonlyArray<Html or string>` | required   | The legend's content.                                                                                                          |
| `description`     | `ReadonlyArray<Html or string>` | none       | Help text under the legend. Its presence sets `aria-describedby`; Foldkit's `hasDescription` is derived, so you never pass it. |
| `children`        | `ReadonlyArray<Html or string>` | required   | The controls, usually inside `Fieldset.group`.                                                                                 |
| `variant`         | `'legend' or 'label'`           | `'legend'` | The legend's text size: `text-sm` or `text-xs/relaxed`.                                                                        |
| `className`       | `string`                        | none       | Merged last onto the `<fieldset>`.                                                                                             |
| `legendClassName` | `string`                        | none       | Merged last onto the `<legend>`.                                                                                               |

`Fieldset.group` takes `children` (required) and `className`. `Fieldset.legendId(id)` and `Fieldset.descriptionId(id)` return the derived ids.

## Accessibility

A `<fieldset>` with a `<legend>` is exposed as a named group, so a screen reader announces the legend when focus enters it. Foldkit points `aria-describedby` at the description when there is one, and the native `disabled` removes the controls inside from the tab order.

You still provide a legend that names the group, and labels on the controls inside it. Do not repeat the legend as a label; if a group holds a single control, the control's label is enough.

::Source
