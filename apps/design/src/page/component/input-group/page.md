# Input Group

An input with addons: a leading icon, a trailing button, a unit or a keyboard hint.

Input Group takes everything Input does, the label, the description, the error, the states, and draws the border around the whole row. The addons sit inside it, before and after the text, and the focus ring wraps all of it. Reach for it when the field needs context a placeholder cannot carry: a country code, a unit, a copy button, a clear button. For a plain field, use Input.

## Examples

### Basic

Put a `text` addon in `inlineStart` for a prefix or in `inlineEnd` for a suffix. The prefix is part of the border, not of the value: the Model keeps only what the user typed.

::Demo{name="basic"}

### Addons

An icon, a key hint and a button all fit in a slot. The search field shows a `Kbd` hint while it is empty and swaps it for an `icon-xs` clear button once there is text. The pairing code is read-only, and its button copies the code with a Command and reports whether that worked.

::Demo{name="addons"}

### States

The states are Input's, drawn on the group. A disabled group dims its addons with its text. A read-only one gets a dashed border. An invalid one turns the whole border and ring destructive and shows its error; make the number 10 or 11 digits to clear it.

::Demo{name="states"}

### Agent webhook

Text on both sides of an address, and a unit after a number. The addons make the field self-describing, so the description can stay short.

::Demo{name="composed"}

## Usage

Pass the addons as `inlineStart` and `inlineEnd`. Everything else is Input's config.

```ts
import { InputGroup } from '@robotina/ui'

InputGroup.view(
  {
    id: 'whatsapp-number',
    type: 'tel',
    value: model.number,
    onInput: value => Message.UpdatedNumber({ value }),
    placeholder: '11 91234 5678',
    label: ['WhatsApp number'],
    description: ['The country code is added for you.'],
    inlineStart: [InputGroup.text({ children: ['+55'] }, h)],
  },
  h,
)
```

A button addon is a `Button`, ghost and small by default. Give an icon-only button an accessible name:

```ts
InputGroup.button(
  {
    size: 'icon-xs',
    onClick: Message.ClickedClearQuery(),
    attributes: [h.AriaLabel('Clear the search')],
    children: [Icon.x('')],
  },
  h,
)
```

Mira's block addons and its textarea group are not here. They stack an addon above or below a multi-line field, which is a composer rather than an input.

## Styling hooks

The input inside the group is Input's, with its border, ring and background removed so the group can draw them. The group reads the input's hooks with `has-*` selectors; the addons read the group's.

| Hook                        | Where                   | What it changes                                                                                                                                       |
| --------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `has-[input:focus-visible]` | The group               | The group gets `border-ring ring-2 ring-ring/30`.                                                                                                     |
| `data-invalid`              | The input               | The group gets `border-destructive ring-2 ring-destructive/20` (`/40` in dark) through `has-data-invalid:`.                                           |
| `data-readonly`             | The input               | The group gets `border-dashed` and a transparent background through `has-data-readonly:`.                                                             |
| `data-disabled`             | The input and the group | The input dims itself. The group carries the hook too, so each addon gets `opacity-50` through `group-data-disabled/input-group:`.                    |
| `data-align`                | Each addon              | `inline-start` is `order-first pl-2`, `inline-end` is `order-last pr-2`. A button or a `Kbd` directly inside pulls the addon's edge in by `0.275rem`. |
| `data-slot="kbd"`           | A `Kbd` inside an addon | The chip gets a smaller radius, `bg-muted-foreground/10` and `px-1`.                                                                                  |

## API

Input's config applies as it is: `id`, `value`, `onInput`, `type`, `placeholder`, `name`, `isDisabled`, `isReadOnly`, `isInvalid`, `isAutofocus`, `label`, `description`, `error`, `className`, `inputClassName` and `inputAttributes`. See the Input page for each. What Input Group adds:

| Name             | Type                            | Default | Description                                                                 |
| ---------------- | ------------------------------- | ------- | --------------------------------------------------------------------------- |
| `inlineStart`    | `ReadonlyArray<Html or string>` | none    | The addon before the text: an icon, a `text` or `button` addon, or a `Kbd`. |
| `inlineEnd`      | `ReadonlyArray<Html or string>` | none    | The addon after the text.                                                   |
| `groupClassName` | `string`                        | none    | Merged last onto the bordered group that holds the addons and the input.    |

The parts you put in the slots:

| Function            | Config                                      | Description                                                                                                                  |
| ------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `InputGroup.text`   | `children`, `className`                     | A span of muted text, for a prefix, a suffix or a unit.                                                                      |
| `InputGroup.button` | Button's config without `size`, plus `size` | A ghost `Button` sized for the group. `size` is `xs` (default), `sm`, `icon-xs` or `icon-sm`; `variant` defaults to `ghost`. |
| `InputGroup.addon`  | `children`, `align`, `className`            | The addon wrapper itself. `view` builds it for each slot; call it to compose your own.                                       |

`InputGroup.className({ className })` returns the group's classes.

## Accessibility

The input is Input's: Foldkit links the label with `for`, the description and the error with `aria-describedby`, and sets `aria-invalid`. The addons are not part of the label. Text such as `+55` is read in order with the field, so write it as the user should hear it, and keep the unit in the label or description when it matters.

An icon is hidden from assistive technology, so an icon-only button needs an accessible name, as in the clear button above. A click on an addon does not move focus to the input, because that would need a Command; the input is still one click or tab away.

::Source
