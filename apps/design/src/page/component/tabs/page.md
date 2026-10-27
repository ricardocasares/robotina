# Tabs

Panels that swap inside one page, switched by a row of tabs. Foldkit's Tabs is a Submodel: it keeps the keyboard cursor, while your Model owns which tab is active. This wrapper adds Mira's filled and line lists, the vertical layout and the panels. Use it when the content changes but the URL does not. When every section has its own URL, use Nav instead.

## Examples

### Basic

Declare the Tabs once with `Tabs.create<Value>()`, so a tab value is your own union rather than a string. Give the view the tab values, the active one, and what goes in each tab and its panel. This is the filled list, with the Chats, Contacts and Agent panels of an inbox.

::Demo{name="basic"}

### Line

`variant: 'line'` drops the muted pill. The list turns transparent and the active tab gets an underline that fades in.

::Demo{name="line"}

### Vertical

`orientation: 'Vertical'` stacks the tabs and moves the arrow keys to Up and Down. The tabs sit beside the panel, which is how settings screens usually read.

::Demo{name="vertical"}

### Disabled and manual activation

`isTabDisabled` greys out a tab and skips it when arrowing. This list also uses `activationMode: 'Manual'`: the arrow keys only move focus, and Enter or Space selects the tab. Use it when showing a panel is expensive.

::Demo{name="states"}

## Usage

Keep the active tab in your Model beside the Tabs Model. Fold the `Selected` OutMessage into it, and embed the Tabs with `h.submodel`.

```ts
const InboxTabs = Tabs.create<InboxTab>()

// Model:  inboxTabs: Tabs.Model, inboxTab: InboxTab
// init:   inboxTabs: Tabs.init({ id: 'tabs-demo-inbox' }), inboxTab: 'Chats'

const foldInboxTabs = Update.foldChild({
  update: InboxTabs.update,
  read: (model: Model) => Option.some(model.inboxTabs),
  write: (model, nextInboxTabs) =>
    modifyFields(model, { inboxTabs: () => nextInboxTabs }),
  toParentMessage: message => Message.GotInboxTabsMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel => ({
      model: modifyFields(stepModel, { inboxTab: () => value }),
    }),
})

// update
GotInboxTabsMessage: (({ message }) => foldInboxTabs(model, message),
  // view
  h.submodel({
    slotId: model.inboxTabs.id,
    model: model.inboxTabs,
    view: InboxTabs.view,
    viewInputs: {
      tabs: INBOX_TABS,
      selectedValue: model.inboxTab,
      ariaLabel: 'Inbox',
      tabToContent: tab => [tab],
      panelToContent: tab => inboxPanel(tab, h),
      className: 'w-72',
    },
    toParentMessage: message => Message.GotInboxTabsMessage({ message }),
  }))
```

## Styling hooks

| Hook                               | Set on                     | What it changes                                                                                                                                        |
| ---------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `data-selected`                    | The active tab (Foldkit)   | Filled: `data-selected:bg-background` and `data-selected:text-foreground`, plus a border and `bg-input/30` in dark mode. Line: the underline fades in. |
| `data-selected`                    | The active panel (Foldkit) | Not styled.                                                                                                                                            |
| `data-disabled`                    | A disabled tab (Foldkit)   | `data-disabled:pointer-events-none` and `data-disabled:opacity-50`.                                                                                    |
| `data-variant`                     | Tab list (ours)            | `default` or `line`. Tabs read it through the `group/tabs-list` marker.                                                                                |
| `data-horizontal`, `data-vertical` | Root (ours)                | Lay the root out as a column or a row, and size the list and tabs through the `group/tabs` marker.                                                     |

## API

Foldkit's fields first, then ours. Create the Model with `Tabs.init({ id, activationMode? })`; `activationMode` is `'Automatic'` (the default, arrows select) or `'Manual'`.

| Name             | Type                                                                 | Default        | Description                                                                                                |
| ---------------- | -------------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------- |
| `tabs`           | `ReadonlyArray<Value>`                                               | n/a            | The tab values, in order.                                                                                  |
| `selectedValue`  | `Value`                                                              | n/a            | The active tab, from your Model.                                                                           |
| `ariaLabel`      | `string`                                                             | n/a            | Names the tab list.                                                                                        |
| `isTabDisabled`  | `(value: Value, index: number) => boolean`                           | n/a            | Disables individual tabs.                                                                                  |
| `orientation`    | `'Horizontal' \| 'Vertical'`                                         | `'Horizontal'` | Sets the arrow keys and `aria-orientation`, and lays the tabs out.                                         |
| `panelMount`     | `'ActiveOnly' \| 'All'`                                              | `'ActiveOnly'` | Whether only the active panel is rendered. With `All`, every panel is mounted and the others are `hidden`. |
| `tabToContent`   | `(value, { isActive, isDisabled }) => ReadonlyArray<Html \| string>` | n/a            | The content of one tab.                                                                                    |
| `panelToContent` | `(value) => ReadonlyArray<Html \| string>`                           | n/a            | The content of one panel.                                                                                  |
| `variant`        | `'default' \| 'line'`                                                | `'default'`    | The filled list or the underlined one.                                                                     |
| `className`      | `string`                                                             | n/a            | Added to the root after the defaults, so it wins.                                                          |
| `listClassName`  | `string`                                                             | n/a            | Added to the tab list.                                                                                     |
| `tabClassName`   | `string`                                                             | n/a            | Added to every tab.                                                                                        |
| `panelClassName` | `string`                                                             | n/a            | Added to every panel.                                                                                      |

## Accessibility

The list is a `tablist` with `aria-orientation` and the `ariaLabel` you give it. Each tab is a `tab` with `aria-selected`, and each panel is a `tabpanel` labelled by its tab. Only the active tab is in the tab order; the arrows, Home and End move between tabs, skipping disabled ones. Foldkit sets `aria-controls` only for a panel that is mounted, so the default `ActiveOnly` never points at a missing element.

The panel itself takes focus with Tab, so a person using a keyboard can reach its content. Always provide the `ariaLabel`: a page can hold several tab lists.

::Source
