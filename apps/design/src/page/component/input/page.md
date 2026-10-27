# Input

A single-line text field with a label, a description and an invalid state.

Input wraps Foldkit's Input in a field: the label on top, the control, then an optional description and an optional error. Reach for it for one line of text. Use Textarea for several lines, Select for a fixed list of choices, and Input Group when the field needs an icon, a unit or a button inside its border.

## Examples

### Basic

Pass an `id`, a `label`, and the `value` and `onInput` that tie the field to your Model. A `description` goes under the control and is linked to it with `aria-describedby`.

::Demo{name="basic"}

### Types

The `type` is the native one, so the keyboard on a phone and the browser's autofill follow it. A telephone number, an email address and a passphrase each ask for a different type.

::Demo{name="types"}

### States

A disabled input is dimmed and cannot be focused. A read-only one keeps focus and can be selected and copied, and shows a dashed border so it does not look editable. An invalid one turns the border and ring destructive; edit the display name to clear the error.

::Demo{name="states"}

### Link a device

A field that validates as you type. The number must be in the international format, the button waits until it is, and the pairing code comes back in a read-only input. The rules live in `update`; the view only reads the field's state.

::Demo{name="composed"}

## Usage

Keep the value in your Model and handle `onInput` with a Message that says what happened.

```ts
import { Input } from '@whatsabi/ui'

const Message = defineMessageUnion({
  UpdatedContactName: { value: Schema.String },
})

Input.view(
  {
    id: 'contact-name',
    value: model.contactName,
    onInput: value => Message.UpdatedContactName({ value }),
    placeholder: 'Ada Lovelace',
    label: ['Contact name'],
    description: ['How they appear in your chat list.'],
  },
  h,
)
```

Add `error` while the value is wrong. It renders under the field in the destructive colour, marks the input invalid and adds itself to `aria-describedby`. The link-a-device demo derives it from a Foldkit `Field`:

```ts
const errorSlot = (field: Field<string>) =>
  FieldValidation.match(field, {
    onNotValidated: () => ({}),
    onValidating: () => ({}),
    onValid: () => ({}),
    onInvalid: ({ errors }) => ({ error: [Array.headNonEmpty(errors)] }),
  })

Input.view(
  {
    id: 'whatsapp-number',
    label: ['WhatsApp number'],
    ...errorSlot(model.whatsappNumber),
  },
  h,
)
```

`Input.className({ className })` gives the control's classes for a bare `<input>` you render yourself, such as one inside a toolbar.

## Styling hooks

Foldkit sets these attributes on the `<input>`. The field around it carries `data-disabled` and `data-invalid` too, so the label can follow.

| Hook            | Set when                            | What it changes                                                                                                                 |
| --------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `data-disabled` | `isDisabled`                        | The input gets `pointer-events-none cursor-not-allowed opacity-50`. The label dims with `group-data-disabled/field:opacity-50`. |
| `data-readonly` | `isReadOnly`                        | The input gets `border-dashed` and a transparent background.                                                                    |
| `data-invalid`  | `isInvalid`, or an `error` is given | The input gets `border-destructive` and a `ring-2 ring-destructive/20` (`/40` in dark). The label turns `text-destructive`.     |

Focus is native: `focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30`.

## API

Foldkit's own fields come first.

| Name              | Type                            | Default  | Description                                                                                                                         |
| ----------------- | ------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | `string`                        | required | The id of the `<input>`. The label's `for` and the description and error ids derive from it.                                        |
| `value`           | `string`                        | none     | The current value. Keep it in your Model.                                                                                           |
| `onInput`         | `(value: string) => Message`    | none     | Maps the new value to a Message. Foldkit leaves it off while the input is disabled or read-only.                                    |
| `type`            | `string`                        | `'text'` | The native input type: `tel`, `email`, `password` and so on.                                                                        |
| `placeholder`     | `string`                        | none     | Hint shown while the input is empty.                                                                                                |
| `name`            | `string`                        | none     | The field name for native form submission.                                                                                          |
| `isDisabled`      | `boolean`                       | `false`  | Sets the native `disabled` and `data-disabled`.                                                                                     |
| `isReadOnly`      | `boolean`                       | `false`  | Sets the native `readonly` and `data-readonly`.                                                                                     |
| `isInvalid`       | `boolean`                       | `false`  | Sets `aria-invalid` and `data-invalid`. An `error` implies it; set it alone for a field that is wrong without a message of its own. |
| `isAutofocus`     | `boolean`                       | `false`  | Focuses the input when it first renders.                                                                                            |
| `label`           | `ReadonlyArray<Html or string>` | required | The label's content.                                                                                                                |
| `description`     | `ReadonlyArray<Html or string>` | none     | Help text under the control. Its presence sets `aria-describedby`; Foldkit's `hasDescription` is derived, so you never pass it.     |
| `error`           | `ReadonlyArray<Html or string>` | none     | The error under the control, with `role="alert"`. Its presence marks the input invalid and adds its id to `aria-describedby`.       |
| `className`       | `string`                        | none     | Merged last onto the field that holds the label, control and messages.                                                              |
| `inputClassName`  | `string`                        | none     | Merged last onto the `<input>`.                                                                                                     |
| `inputAttributes` | `ReadonlyArray<Attribute>`      | none     | Spread after Foldkit's bundle and the classes, so a later attribute wins. Use it for `autocomplete`, key handlers and the like.     |

## Accessibility

Foldkit links the label to the input with `for`, points `aria-describedby` at the description, and sets `aria-invalid` when the input is invalid. Disabled and read-only are the native attributes, so a read-only input stays in the tab order and a disabled one leaves it.

You still provide a label that says what the field is for, even when a placeholder is shown, and an error that says how to fix the value rather than only that it is wrong. The error has `role="alert"`, so a screen reader announces it when it appears.

::Source
