# Button

A button in seven variants and eight sizes, including icon-only.

Button wraps Foldkit's Button in the Mira style. Use it for an action: sending a reply, linking a device, confirming a dialog. It renders a real `<button>`. For a link that should look like a button, put `Button.className` on an `<a>` instead; the look is the same and the element stays a link.

## Examples

### Basic

Pass `onClick` a Message, not a handler. Foldkit dispatches it on click and leaves the rest to `update`.

::Demo{name="basic"}

### Variants

`default` is the primary action and there should be one per view. `secondary` and `outline` are for the actions beside it, `ghost` for quiet ones in toolbars and lists, `destructive` for things that cannot be undone, and `link` for an action that reads as text.

`tint` wears a colour that belongs to the data, such as a filter set to one answer of a classifier. It reads the hue from the button or a parent, so pass `attributes: Tint.attributes(hue, h)` or wrap it in an element that has them. It is not in the demo below because it needs a hue to show anything.

::Demo{name="variants"}

### Sizes

Four text sizes (`xs`, `sm`, `default`, `lg`) and four icon sizes (`icon-xs`, `icon-sm`, `icon`, `icon-lg`). An icon-only button needs an accessible name; the demo passes `aria-label` through `attributes`.

::Demo{name="sizes"}

### States

`isDisabled` dims the button and stops it taking clicks, but it keeps the button in the tab order and announces it as disabled. That is Foldkit's choice and the reason the hook is `data-disabled` rather than the native `:disabled`.

::Demo{name="states"}

### Link a device

A card footer with two buttons whose states follow one Model. Linking runs a Command that waits, and the primary button stays disabled until it finishes. Unlink while it waits and the late result is ignored.

::Demo{name="composed"}

## Usage

```ts
import { Button } from '@robotina/ui'

const Message = defineMessageUnion({
  ClickedSendReply: {},
})

Button.view(
  {
    onClick: Message.ClickedSendReply(),
    children: ['Send reply'],
  },
  h,
)
```

To style an anchor as a button, use the class function:

```ts
h.a(
  [h.Href(docsUrl), h.Class(Button.className({ variant: 'outline' }))],
  ['Docs'],
)
```

Put `type: 'submit'` on the button that submits a form; the default is `'button'`, so a stray button never submits one.

## Styling hooks

| Hook            | Set when                                                                      | What it changes                                                                                                                       |
| --------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `data-disabled` | `isDisabled`                                                                  | `pointer-events-none opacity-50`. Foldkit also sets `aria-disabled="true"`.                                                           |
| `data-open`     | A floating component opens from the button, such as a menu or popover trigger | `outline`, `ghost` and `secondary` keep their hover colours, for example `data-open:bg-muted data-open:text-foreground` on `outline`. |

Focus is native: `focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30`, and `destructive` uses a destructive ring. While pressed, a button sits `1px` lower (`active:translate-y-px`), except a menu trigger.

## API

Foldkit's own fields come first.

| Name          | Type                                                                                    | Default     | Description                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------ |
| `onClick`     | `Message`                                                                               | none        | The Message dispatched on click. Foldkit drops the handler while the button is disabled.                                 |
| `isDisabled`  | `boolean`                                                                               | `false`     | Sets `aria-disabled` and `data-disabled`, and removes the click handler.                                                 |
| `type`        | `'button' or 'submit' or 'reset'`                                                       | `'button'`  | The native button type.                                                                                                  |
| `isAutofocus` | `boolean`                                                                               | `false`     | Focuses the button when it first renders.                                                                                |
| `children`    | `ReadonlyArray<Html or string>`                                                         | required    | The button's content: text, an icon, or both.                                                                            |
| `variant`     | `'default' or 'secondary' or 'outline' or 'ghost' or 'destructive' or 'link' or 'tint'` | `'default'` | The colours and border.                                                                                                  |
| `size`        | `'default' or 'xs' or 'sm' or 'lg' or 'icon' or 'icon-xs' or 'icon-sm' or 'icon-lg'`    | `'default'` | The height, padding and icon size. The four `icon` sizes are square.                                                     |
| `className`   | `string`                                                                                | none        | Merged last onto the `<button>`, so it wins over a default.                                                              |
| `attributes`  | `ReadonlyArray<Attribute>`                                                              | none        | Spread after Foldkit's bundle and the classes, so a later attribute wins. Use it for `aria-label`, `title` and the like. |

`Button.className({ variant, size, className })` returns the same classes for another element.

## Accessibility

Foldkit renders a native `<button>`, so Enter and Space activate it. When it is disabled it sets `aria-disabled="true"` instead of the native `disabled`: the button stays focusable and screen readers still find it, and the click handler is simply not attached. `tabindex="0"` is always set and the type defaults to `button`.

You provide the name. Text is its own name; an icon-only button needs an `aria-label` through `attributes`. When a click starts work that takes a while, change the label or disable the button, as the last demo does, so the user is not left wondering.

::Source
