# Disclosure

A button that shows and hides a section of content in place. Disclosure is a stateless helper over Foldkit's controlled `Disclosure`: your Model keeps `isOpen` and your update stores the new value. The panel stays mounted and its height animates. Use it for a collapsible section, an FAQ or an accordion. For content that floats above the page use Popover, and for content that blocks it use Dialog.

## Examples

### Basic

One disclosure is a trigger and a panel. Give it an `id` that is unique on the page, the `isOpen` value from your Model and an `onToggle` that turns the new state into a Message.

::Demo{name="basic"}

### Open and disabled

The open disclosure carries `data-open` on its root, trigger and panel, which tints the root and swaps the chevron. A disabled one drops the click and key handlers and fades to half.

::Demo{name="states"}

### Accordion

`accordion` draws a border around a stack of disclosures and a hairline between them. It decides nothing about which are open. This demo keeps one `Option` in the Model, so opening a question closes the others; keep a boolean per item instead and they open independently.

::Demo{name="accordion"}

## Usage

Store the open state, handle the Message, and call `Disclosure.view` from your view.

```ts
// Model: isDetailsOpen: boolean
// Message: ToggledDetails: { isOpen: Schema.Boolean }

ToggledDetails: (({ isOpen }) => ({
  model: modifyFields(model, { isDetailsOpen: () => isOpen }),
}),
  Disclosure.view(
    {
      id: 'disclosure-demo-details',
      isOpen: model.isDetailsOpen,
      onToggle: isOpen => Message.ToggledDetails({ isOpen }),
      label: ['Linked devices'],
      children: [
        h.p([], ['Your phone and this laptop. Unlink either one at any time.']),
      ],
    },
    h,
  ))
```

For an accordion, wrap the disclosures:

```ts
Disclosure.accordion(
  {
    children: pipe(
      QUESTIONS,
      Array.map(question =>
        Disclosure.view(
          {
            id: `disclosure-demo-${question}`,
            isOpen: Option.contains(model.maybeOpenQuestion, question),
            onToggle: isOpen => Message.ToggledQuestion({ question, isOpen }),
            label: [questionLabel(question)],
            children: [h.p([], [questionAnswer(question)])],
          },
          h,
        ),
      ),
    ),
  },
  h,
)
```

## Styling hooks

| Hook            | Set on                   | What it changes                                                          |
| --------------- | ------------------------ | ------------------------------------------------------------------------ |
| `data-open`     | Trigger, panel (Foldkit) | On the trigger, `group-data-open` swaps the down chevron for the up one. |
| `data-open`     | Root (ours)              | `data-open:bg-muted/50` tints the open item.                             |
| `data-disabled` | Trigger (Foldkit)        | `data-disabled:pointer-events-none` and `data-disabled:opacity-50`.      |

The trigger underlines on hover and shows Mira's focus ring on keyboard focus.

## API

Foldkit's fields first, then ours.

| Name             | Type                            | Default | Description                                                   |
| ---------------- | ------------------------------- | ------- | ------------------------------------------------------------- |
| `id`             | `string`                        | n/a     | Unique on the page. The trigger and panel ids derive from it. |
| `isOpen`         | `boolean`                       | n/a     | The open state, from your Model.                              |
| `onToggle`       | `(isOpen: boolean) => Message`  | n/a     | Called with the new state on a click, Enter or Space.         |
| `isDisabled`     | `boolean`                       | `false` | Drops the handlers, sets `aria-disabled` and `data-disabled`. |
| `ariaLabel`      | `string`                        | n/a     | Names an icon-only trigger. Not needed when `label` has text. |
| `ariaLabelledBy` | `string`                        | n/a     | The id of an element that names the trigger.                  |
| `label`          | `ReadonlyArray<Html \| string>` | n/a     | The trigger's content, before the chevron.                    |
| `children`       | `ReadonlyArray<Html \| string>` | n/a     | The panel's content.                                          |
| `className`      | `string`                        | n/a     | Added to the root after the defaults, so it wins.             |

`Disclosure.accordion` takes `{ children, className? }`.

## Accessibility

The trigger is a real `<button type="button">` with `aria-expanded`, and `aria-controls` once it is open. Enter and Space toggle it, and focus stays on the trigger. While the disclosure is closed the panel is mounted so it can animate, but it is `inert` and `aria-hidden`, so nothing inside it can take focus or be read.

The trigger's name is its `label` text. Foldkit also exposes `Disclosure.buttonId(id)` for pointing a native `<label for>` at it.

::Source
