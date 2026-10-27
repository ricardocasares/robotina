# Separator

A hairline between sections, horizontal or vertical. It is presentational: it keeps no state and Foldkit UI has no counterpart. By default it is decorative and invisible to assistive technology, which is right for spacing out content that already reads as separate. Make it meaningful when the divide itself carries information. For a bordered, titled grouping use Card instead.

## Examples

### Basic

A horizontal separator is a 1px line across its container. Space it with `className`, here `my-3`.

::Demo{name="basic"}

### Vertical

`orientation: 'vertical'` is a 1px line that stretches to the height of the row it sits in, so give the row a height.

::Demo{name="vertical"}

### Meaningful

Set `isDecorative: false` and the separator is announced as a separator, with its orientation. Use it when the line marks a real boundary between two regions, such as pinned and unpinned chats.

::Demo{name="meaningful"}

### In a settings card

Separators between the rows of a card, each row a Switch with a label and a description.

::Demo{name="composed"}

## Usage

```ts
Separator.view({ className: 'my-3' }, h)

Separator.view({ orientation: 'vertical' }, h)

Separator.view({ isDecorative: false }, h)
```

Put a vertical separator in a flex row with a fixed height:

```ts
h.div(
  [h.Class('flex h-5 items-center gap-3 text-xs/relaxed')],
  [
    h.span([], ['Chats']),
    Separator.view({ orientation: 'vertical' }, h),
    h.span([], ['Contacts']),
  ],
)
```

## Styling hooks

Separator has no Foldkit state. It sets its own orientation hooks.

| Hook               | Set on    | What it changes                                        |
| ------------------ | --------- | ------------------------------------------------------ |
| `data-horizontal`  | Separator | `data-horizontal:h-px` and `data-horizontal:w-full`.   |
| `data-vertical`    | Separator | `data-vertical:w-px` and `data-vertical:self-stretch`. |
| `data-orientation` | Separator | `horizontal` or `vertical`, for selectors of your own. |

The line is `bg-border` and does not shrink inside a flex container.

## API

| Name           | Type                         | Default        | Description                                                                                             |
| -------------- | ---------------------------- | -------------- | ------------------------------------------------------------------------------------------------------- |
| `orientation`  | `'horizontal' \| 'vertical'` | `'horizontal'` | The direction of the line.                                                                              |
| `isDecorative` | `boolean`                    | `true`         | When true the separator has `role="none"`. When false it is `role="separator"` with `aria-orientation`. |
| `className`    | `string`                     | n/a            | Added after the defaults, so it wins. Use it for spacing or a different colour.                         |

## Accessibility

A decorative separator has `role="none"`, so a screen reader skips it. A meaningful one has `role="separator"` and `aria-orientation`, and is announced as a boundary. Choose by asking whether someone who cannot see the line would lose anything: if so, set `isDecorative: false`.

::Source
