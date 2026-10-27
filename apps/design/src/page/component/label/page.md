# Label

A caption for a control, dimmed when the control is disabled.

Label is the `<label>` element in the Mira text style: `text-xs/relaxed`, medium weight, no text selection. Foldkit UI has no label of its own, so Robotina builds one. Input, Textarea and Select already render it for their `label` slot; reach for Label directly when you lay out a control yourself, such as a bare `<input>` styled with `Input.className`, or a label with a badge or a key hint beside it.

## Examples

### Basic

Put Foldkit's `attributes.label` bundle, or `h.For(id)`, in `attributes` so the label is tied to its control. Clicking the label then focuses the control.

::Demo{name="basic"}

### With content

A label is a flex row with a gap, so a badge, an icon or a key hint sits beside the text with no extra markup.

::Demo{name="content"}

### Disabled

Foldkit sets `data-disabled` on a disabled control, and the label follows through it. Either put `group` and `data-disabled` on the element around both, or put the control before the label with the `peer` class. The second field is laid out with `flex-col-reverse` so the label can come after the control in the DOM and still sit above it.

::Demo{name="disabled"}

### Quick reply

Labels in a card, one with a `Kbd` hint. The inputs are bare elements styled with `Input.className()` and `Textarea.className()`.

::Demo{name="composed"}

## Usage

Build the label with `Label.view` and pass the control's id through `attributes`.

```ts
import { Input, Label } from '@robotina/ui'

h.div(
  [h.Class('flex flex-col gap-2')],
  [
    Label.view(
      { attributes: [h.For('pairing-code')], children: ['Pairing code'] },
      h,
    ),
    h.input([
      h.Id('pairing-code'),
      h.Value(model.pairingCode),
      h.OnInput(value => Message.UpdatedPairingCode({ value })),
      h.Class(Input.className()),
    ]),
  ],
)
```

`Label.className({ className })` gives the label's classes for another element, such as a `<span>` that captions a group.

## Styling hooks

The label does not set a hook of its own. It reads the one on its control or on an ancestor.

| Hook                  | Where it is set                                            | What it changes                                  |
| --------------------- | ---------------------------------------------------------- | ------------------------------------------------ |
| `group-data-disabled` | An ancestor with `group` and `data-disabled`               | The label gets `pointer-events-none opacity-50`. |
| `peer-data-disabled`  | A control before the label with `peer` and `data-disabled` | The label gets `cursor-not-allowed opacity-50`.  |

Input, Textarea and Select use a named group, `group/field`, so their label reads `group-data-disabled/field` and `group-data-invalid/field` instead.

## API

| Name         | Type                            | Default  | Description                                                                      |
| ------------ | ------------------------------- | -------- | -------------------------------------------------------------------------------- |
| `children`   | `ReadonlyArray<Html or string>` | required | The label's content.                                                             |
| `className`  | `string`                        | none     | Merged last onto the `<label>`, so it wins over a default.                       |
| `attributes` | `ReadonlyArray<Attribute>`      | none     | Spread after the classes. Pass `h.For(id)` or Foldkit's `attributes.label` here. |

## Accessibility

A `<label for>` gives the control its accessible name and makes the label a larger click target. Foldkit's Input, Textarea and Select hand you the `for` attribute in `attributes.label`; with a control of your own, give it an `id` and pass the same one to `h.For`.

Keep the label's text short and visible. A placeholder is not a label. Do not put anything interactive inside a label other than its control.

::Source
