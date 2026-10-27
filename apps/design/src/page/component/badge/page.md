# Badge

A small pill for a status, a label or a count. Reach for it next to a name or a title, such as an unread count on a chat or "Group" on a conversation. When the thing needs a full sentence, use an [Alert](/components/alert); when it triggers an action, use a [Button](/components/button).

## Examples

### Basic

`Badge.view` renders a `span` with the default variant: the primary colour, a 20px pill and 10px text.

::Demo{name="basic"}

### Variants

Six variants cover the common cases. `default` and `secondary` are filled, `destructive` is a tinted red, `outline` takes a border, and `ghost` and `link` stay quiet until hovered.

::Demo{name="variants"}

### With icons

Put an icon first and the badge sizes it to 10px and spaces it with the label. Pass `''` as the icon's class so the badge picks the size. A spinning `loaderCircle` works for work in flight.

::Demo{name="icons"}

### As filters

A badge is only a class string away from any element. `Badge.className` puts the look on a `button`, so the chips below are real buttons with `aria-pressed`, and the counts beside the conversations are badges. The selected filter lives in the Model.

::Demo{name="filters"}

## Usage

Call `Badge.view` for a static badge. For something clickable, put `Badge.className` on the element you need and keep the Message in your Model, as the filters demo does.

```ts
import { Badge } from '@robotina/ui'

// A static badge
Badge.view({ variant: 'secondary', children: ['Group'] }, h)

// A button that looks like a badge
h.button(
  [
    h.Type('button'),
    h.AriaPressed(String(isSelected)),
    h.OnClick(Message.SelectedFilter({ filter })),
    h.Class(
      Badge.className({
        variant: isSelected ? 'default' : 'outline',
        className: 'cursor-pointer',
      }),
    ),
  ],
  ['Unread 3'],
)
```

## Styling hooks

Badge is presentational, so Foldkit sets no state attributes on it. These are the hooks the classes use.

| Hook                           | What it does                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `data-slot="badge"`            | Identifies the element; set by `Badge.view`.                                                                  |
| `data-variant`                 | The variant name, for your own selectors.                                                                     |
| `[a]:hover:`                   | The `default`, `secondary`, `destructive` and `outline` variants darken on a link.                            |
| `hover:`                       | `ghost` and `link` react on any element.                                                                      |
| `focus-visible:`               | A 3px `ring-ring/50` ring on a focusable badge, red for `destructive`.                                        |
| `has-data-[icon=inline-start]` | Trims the left padding when a child carries `data-icon="inline-start"`; `inline-end` mirrors it on the right. |
| `[&>svg]:size-2.5!`            | Forces a direct child icon to 10px.                                                                           |

## API

`Badge.view(config, h)` takes these fields. `Badge.className({ variant, className })` returns the class string for another element.

| Name        | Type                                                                          | Default     | Description                                                |
| ----------- | ----------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------- |
| `children`  | `ReadonlyArray<Html \| string>`                                               | —           | The badge content.                                         |
| `variant`   | `'default' \| 'secondary' \| 'destructive' \| 'outline' \| 'ghost' \| 'link'` | `'default'` | Picks the colours.                                         |
| `className` | `string`                                                                      | —           | Merged last, so it wins over a default (`h-6` over `h-5`). |

## Accessibility

A badge is plain text in a `span`, so a screen reader reads it in order with its neighbours. Write the label so it makes sense alone: "2 unread" says more than "2". Colour is never the only signal; the destructive variant should also say what is wrong. A badge on a `button` needs `type="button"` and, when it toggles, `aria-pressed`.

::Source
