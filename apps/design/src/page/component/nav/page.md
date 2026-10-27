# Nav

A navigation landmark of links that marks where you are. Foldkit's Nav is stateless: you say which item is current, normally by looking at the URL, and it puts `aria-current="page"` and `data-current` on that link. This wrapper lays the links out as the navigation-menu bar or as the sidebar menu, and styles the current one. Use it when each item has its own URL. When the content swaps inside one page, use Tabs.

## Examples

### Basic

The horizontal layout is Mira's navigation-menu bar. Give it the item values, a `toHref` that maps each to its route, and an `isItemCurrent` predicate. The links in these demos use hashes and a click handler stands in for the router, so the current item follows the click; in an app the URL decides.

::Demo{name="basic"}

### Vertical with icons

`orientation: 'vertical'` is the sidebar menu: full-width rows that stack. `itemToIcon` puts a glyph before the label, sized by the link.

::Demo{name="vertical"}

### Settings sidebar

Nav beside the content it controls. The current link is medium weight on a tinted row, and the panel on the right follows it.

::Demo{name="composed"}

## Usage

Nav has no Model of its own. Derive `isItemCurrent` from whatever your app treats as the source of truth, and call `Nav.view` from your view. `itemToAttributes` is an escape hatch for anything extra on the anchor, such as a click handler in a demo like these.

```ts
Nav.view<Message, SettingsSection>(
  {
    items: SETTINGS_SECTIONS,
    ariaLabel: 'Settings',
    orientation: 'vertical',
    toHref: settingsHref,
    isItemCurrent: section => section === model.iconsSection,
    itemToContent: section => [section],
    itemToIcon: settingsIcon,
    itemToAttributes: section => [
      h.OnClick(Message.ClickedIconsLink({ section })),
    ],
    className: 'w-48',
  },
  h,
)
```

In an app, `toHref` builds the URL with your router and `isItemCurrent` compares the route: `isItemCurrent: section => section === currentSectionFromUrl`. Leave out `itemToAttributes`.

## Styling hooks

| Hook               | Set on                     | What it changes                                                                                                                                                  |
| ------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-current`     | The current link (Foldkit) | Horizontal: `data-current:bg-muted/50`, and `bg-muted` on hover and focus. Vertical: `data-current:bg-sidebar-accent`, `font-medium` and the accent text colour. |
| `data-orientation` | The `<nav>` (ours)         | `horizontal` or `vertical`.                                                                                                                                      |

## API

Foldkit's fields first, then ours.

| Name               | Type                                                                 | Default        | Description                                                                          |
| ------------------ | -------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------ |
| `items`            | `ReadonlyArray<Value>`                                               | n/a            | The item values, in order. A route tag works well.                                   |
| `ariaLabel`        | `string`                                                             | n/a            | Names the landmark, so it can be told apart from others on the page.                 |
| `toHref`           | `(value: Value, index: number) => string`                            | n/a            | The URL of each item.                                                                |
| `isItemCurrent`    | `(value: Value, index: number) => boolean`                           | n/a            | Which item is the current page. A predicate, so one item can own a family of routes. |
| `itemToContent`    | `(value, { isCurrent, index }) => ReadonlyArray<Html \| string>`     | n/a            | The link's label.                                                                    |
| `itemToIcon`       | `(value, { isCurrent, index }) => Html`                              | n/a            | A glyph before the label. Pass `''` as the icon's class and the link sizes it.       |
| `itemToAttributes` | `(value, { isCurrent, index }) => ReadonlyArray<Attribute<Message>>` | n/a            | Extra attributes on the anchor, spread after ours so a later one wins.               |
| `orientation`      | `'horizontal' \| 'vertical'`                                         | `'horizontal'` | The navigation-menu bar or the sidebar menu.                                         |
| `itemClassName`    | `string`                                                             | n/a            | Added to every link after the defaults.                                              |
| `className`        | `string`                                                             | n/a            | Added to the `<nav>` after the defaults.                                             |

## Accessibility

The `<nav>` is a landmark named by `ariaLabel`, and the current link carries `aria-current="page"`. The links are plain anchors in the page's tab order: Tab and Shift+Tab move between them and Enter follows one. There is no roving tabindex, because that belongs to widgets such as Tabs.

Give each Nav on a page its own `ariaLabel`, such as "Settings" and "Footer".

::Source
