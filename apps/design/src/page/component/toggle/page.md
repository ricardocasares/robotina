# Toggle

A button that stays pressed, such as mute, pin or bold. It changes how something looks or behaves, and it shows its state on the button itself. When the control flips a setting and carries a label beside it, use a [Switch](/components/switch); to pick one of several exclusive options, use a [Radio Group](/components/radio-group) or [Tabs](/components/tabs). `Toggle.group` lays several toggles out together.

## Examples

### Basic

`Toggle.view` renders a `button` with `aria-pressed`. Your Model holds `isPressed`; `onToggle` carries the new state back as a Message.

::Demo{name="basic"}

### Variants and sizes

Two variants, `default` and `outline`, in three sizes. The pressed toggles sit on `bg-muted` in both variants; the outline one adds a border.

::Demo{name="variants"}

### States

A pressed toggle sets `data-pressed`. A disabled toggle fades and ignores the pointer; it keeps `aria-disabled` and stays focusable.

::Demo{name="states"}

### Groups

`Toggle.group` lays the toggles out in a row or a column. The default spacing leaves a gap, which suits a single choice among filters, where pressing the pressed one clears it. With `spacing: 0` the toggles join into one segmented control with shared corners, which suits icon buttons. Every toggle keeps its own tab stop; the group does not move focus with the arrow keys.

::Demo{name="groups"}

### Reply formatting

A joined group of multiple toggles, as a composer would offer it. Every format is independent, and the preview below follows the Model.

::Demo{name="composed"}

## Usage

Foldkit has no toggle of its own, so `Toggle.view` builds on its `Button` and adds `aria-pressed` and `data-pressed`. Keep the pressed state in your Model and store the new state when `onToggle` fires. This is the basic demo.

```ts
import { Toggle } from '@whatsabi/ui'

// In view
Toggle.view(
  {
    isPressed: Array.contains(model.pressedSamples, 'mute'),
    onToggle: isPressed =>
      Message.ToggledSample({ sample: 'mute', isPressed }),
    children: ['Mute'],
  },
  h,
)

// In update
ToggledSample: ({ sample, isPressed }) => ({
  model: modifyFields(model, {
    pressedSamples: samples => withMember(samples, sample, isPressed),
  }),
}),
```

A toggle with only an icon needs a name. Pass it through `attributes`, as the theme group does:

```ts
Toggle.group(
  {
    ariaLabel: 'Theme',
    variant: 'outline',
    spacing: 0,
    children: Array.map(THEME_CHOICES, choice =>
      Toggle.view(
        {
          isPressed: model.themeChoice === choice,
          onToggle: () => Message.SelectedTheme({ choice }),
          variant: 'outline',
          children: [themeIcon(choice)],
          attributes: [h.AriaLabel(choice)],
        },
        h,
      ),
    ),
  },
  h,
)
```

## Styling hooks

`Toggle.view` sets these attributes; the classes read them. Foldkit's `Button` contributes `data-disabled`.

| Hook                                               | What it does                                                                                                                |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `data-pressed`                                     | Fills the toggle with `bg-muted`. Set while `isPressed` is true, along with `aria-pressed="true"`.                          |
| `data-disabled`                                    | `pointer-events-none` and `opacity-50`.                                                                                     |
| `data-variant`                                     | The variant name. A joined outline group reads it to collapse the borders between neighbours.                               |
| `data-size`                                        | The size name, for your own selectors.                                                                                      |
| `focus-visible:`                                   | `border-ring` and a `ring-[3px] ring-ring/50` ring, as in Mira's toggle.                                                    |
| `data-spacing`, `data-horizontal`, `data-vertical` | On the group. `data-spacing="0"` joins the toggles: they lose their rounding, and the first and last get the outer corners. |

## API

`Toggle.view(config, h)` takes Foldkit's `Button` fields, minus `toView` and `onClick`, plus ours. `Toggle.className({ variant, size, className })` returns the class string for another element.

| Name          | Type                                | Default     | Description                                                                                            |
| ------------- | ----------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------ |
| `isPressed`   | `boolean`                           | —           | The current state, read from your Model.                                                               |
| `onToggle`    | `(isPressed: boolean) => Message`   | —           | Called with the new state, `!isPressed`, when the toggle is clicked. A disabled toggle never calls it. |
| `isDisabled`  | `boolean`                           | `false`     | Unavailable: `aria-disabled` and `data-disabled`, no handler, still focusable.                         |
| `type`        | `'button' \| 'submit' \| 'reset'`   | `'button'`  | The button type.                                                                                       |
| `isAutofocus` | `boolean`                           | `false`     | Focuses the toggle when it renders.                                                                    |
| `children`    | `ReadonlyArray<Html \| string>`     | —           | The toggle content: text, an icon, or both.                                                            |
| `variant`     | `'default' \| 'outline'`            | `'default'` | Picks the background and border.                                                                       |
| `size`        | `'default' \| 'sm' \| 'lg'`         | `'default'` | Picks the height and padding: 28px, 24px and 32px.                                                     |
| `className`   | `string`                            | —           | Merged last, so it wins over a default.                                                                |
| `attributes`  | `ReadonlyArray<Attribute<Message>>` | —           | Spread after the bundle and the classes, so a later attribute wins.                                    |

`Toggle.group(config, h)` takes these fields.

| Name          | Type                                | Default        | Description                                                                                           |
| ------------- | ----------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------- |
| `children`    | `ReadonlyArray<Html>`               | —              | The toggles. Pass them as direct children so the joined corners can find the first and last.          |
| `orientation` | `'horizontal' \| 'vertical'`        | `'horizontal'` | A row or a column.                                                                                    |
| `spacing`     | `0 \| 1 \| 2 \| 3 \| 4`             | `2`            | The gap, in steps of 0.25rem. `0` joins the toggles into one segmented control.                       |
| `variant`     | `'default' \| 'outline'`            | —              | Sets `data-variant` on the group. Give the toggles the same variant.                                  |
| `size`        | `'default' \| 'sm' \| 'lg'`         | —              | Sets `data-size` on the group, which rounds its own corners for `sm`. Give the toggles the same size. |
| `ariaLabel`   | `string`                            | —              | The accessible name of the group.                                                                     |
| `className`   | `string`                            | —              | Merged last, so it wins over a default.                                                               |
| `attributes`  | `ReadonlyArray<Attribute<Message>>` | —              | Spread after the group's own attributes.                                                              |

## Accessibility

A toggle is a `button` with `aria-pressed` set to `true` or `false`, so a screen reader announces "Mute, toggle button, pressed". It sits in the tab order and toggles on Enter or Space, as any button does. Its name comes from its content: write it as the thing that is on ("Mute"), not as the action ("Toggle mute"). An icon-only toggle needs `attributes: [h.AriaLabel('…')]`.

The group has `role="group"`; give it an `ariaLabel`. Unlike a radio group it does not manage focus, so every toggle stays a tab stop. When only one option can be on, a [Radio Group](/components/radio-group) is the better fit, because the arrow keys and the announcement of "one of three" come with it.

::Source
