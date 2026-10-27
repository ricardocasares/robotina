# Textarea

A multi-line text field that grows with its content.

Textarea wraps Foldkit's Textarea in the same field as Input: the label on top, the control, then an optional description and an optional error. It starts from a small minimum height and grows as the text does, with no resize handle to fiddle with. Reach for it for a sentence or more, such as an away message or the agent's instructions. Use Input for a single line.

## Examples

### Basic

Pass an `id`, a `label`, and the `value` and `onInput` that tie the field to your Model. A `description` goes under the control and is linked to it with `aria-describedby`.

::Demo{name="basic"}

### Grows with its content

The control uses `field-sizing: content`, so it gets taller with every new line and never scrolls inside itself. Past the limit the description gives way to an error. The count is plain text in the `description` slot, recomputed from the Model on every keystroke.

::Demo{name="grows"}

### States

A disabled textarea is dimmed and cannot be focused. A read-only one keeps focus and can be selected and copied, and shows a dashed border so it does not look editable. An invalid one turns the border and ring destructive; write a reply to clear the error.

::Demo{name="states"}

### Agent instructions

A textarea in a card with a save button. The description reports whether the text matches what was last saved, and the button is disabled until it does not.

::Demo{name="composed"}

## Usage

Keep the value in your Model and handle `onInput` with a Message that says what happened.

```ts
import { Textarea } from '@robotina/ui'

const Message = defineMessageUnion({
  UpdatedAwayMessage: { value: Schema.String },
})

Textarea.view(
  {
    id: 'away-message',
    value: model.awayMessage,
    onInput: value => Message.UpdatedAwayMessage({ value }),
    placeholder: 'Out until Monday. I will reply when I am back.',
    label: ['Away message'],
    description: ['Sent once to anyone who writes while you are away.'],
  },
  h,
)
```

Add `error` while the value is wrong. It renders under the field in the destructive colour, marks the textarea invalid and adds itself to `aria-describedby`.

`Textarea.className({ className })` gives the control's classes for a bare `<textarea>` you render yourself.

## Styling hooks

Foldkit sets these attributes on the `<textarea>`. The field around it carries `data-disabled` and `data-invalid` too, so the label can follow.

| Hook            | Set when                            | What it changes                                                                                                                |
| --------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `data-disabled` | `isDisabled`                        | The textarea gets `cursor-not-allowed opacity-50`. The label dims with `group-data-disabled/field:opacity-50`.                 |
| `data-readonly` | `isReadOnly`                        | The textarea gets `border-dashed` and a transparent background.                                                                |
| `data-invalid`  | `isInvalid`, or an `error` is given | The textarea gets `border-destructive` and a `ring-2 ring-destructive/20` (`/40` in dark). The label turns `text-destructive`. |

Focus is native: `focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30`.

## API

Foldkit's own fields come first.

| Name                 | Type                               | Default  | Description                                                                                                                         |
| -------------------- | ---------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | `string`                           | required | The id of the `<textarea>`. The label's `for` and the description and error ids derive from it.                                     |
| `value`              | `string`                           | none     | The current text. Keep it in your Model.                                                                                            |
| `onInput`            | `(value: string) => Message`       | none     | Maps the new text to a Message. Foldkit leaves it off while the textarea is disabled or read-only.                                  |
| `rows`               | `number`                           | none     | The native `rows` attribute. The control already grows from `min-h-16`, so you rarely need it.                                      |
| `placeholder`        | `string`                           | none     | Hint shown while the textarea is empty.                                                                                             |
| `name`               | `string`                           | none     | The field name for native form submission.                                                                                          |
| `isDisabled`         | `boolean`                          | `false`  | Sets the native `disabled` and `data-disabled`.                                                                                     |
| `isReadOnly`         | `boolean`                          | `false`  | Sets the native `readonly` and `data-readonly`.                                                                                     |
| `isInvalid`          | `boolean`                          | `false`  | Sets `aria-invalid` and `data-invalid`. An `error` implies it; set it alone for a field that is wrong without a message of its own. |
| `isAutofocus`        | `boolean`                          | `false`  | Focuses the textarea when it first renders.                                                                                         |
| `label`              | `ReadonlyArray<Html or string>`    | required | The label's content.                                                                                                                |
| `description`        | `ReadonlyArray<Html or string>`    | none     | Help text under the control. Its presence sets `aria-describedby`; Foldkit's `hasDescription` is derived, so you never pass it.     |
| `error`              | `ReadonlyArray<Html or string>`    | none     | The error under the control, with `role="alert"`. Its presence marks the textarea invalid and adds its id to `aria-describedby`.    |
| `className`          | `string`                           | none     | Merged last onto the field that holds the label, control and messages.                                                              |
| `textareaClassName`  | `string`                           | none     | Merged last onto the `<textarea>`.                                                                                                  |
| `textareaAttributes` | `ReadonlyArray<TextareaAttribute>` | none     | Spread after Foldkit's bundle and the classes, so a later attribute wins.                                                           |

## Accessibility

Foldkit links the label to the textarea with `for`, points `aria-describedby` at the description, and sets `aria-invalid` when it is invalid. Disabled and read-only are the native attributes, so a read-only textarea stays in the tab order and a disabled one leaves it.

You still provide a label that says what the text is for, even when a placeholder is shown. If you show a character count, keep it in the description rather than a live region that announces every keystroke. The error has `role="alert"`, so a screen reader announces it once when it appears.

::Source
