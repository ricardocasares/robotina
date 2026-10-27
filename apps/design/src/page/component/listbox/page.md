# Listbox

A custom select. The trigger shows the current choice, the panel lists the options, and the parent keeps the selection. Reach for it when the user picks from a short, known list, one value or several. When the list is long enough to need typing and filtering, use Combobox instead. For a list of actions rather than values, use Menu.

## Examples

### Basic

A single selection. Pass `items`, the parent's `maybeSelectedValue` and an `itemToContent` that renders each option. Until something is selected the trigger shows the `placeholder` in the muted colour.

::Demo{name="basic"}

### Groups and disabled options

Give `itemGroupKey` to group neighbouring options and `groupToHeading` to label each group. Groups are separated by a rule. `isItemDisabled` dims an option and takes it out of the keyboard order, as with the 1B model here.

::Demo{name="grouped"}

### Multiple selection

`Listbox.createMulti` keeps the panel open while the user toggles options. The parent passes `selectedValues` and toggles a value in or out of its array each time `Selected` arrives. The trigger shows whatever `maybeButtonContent` says, here a count.

::Demo{name="multiple"}

### Sizes

The trigger is `h-7` by default and `h-6` with `size="sm"`. The panel always matches the width of its trigger.

::Demo{name="sizes"}

### States

`isDisabled` takes the trigger out of reach. `isReadOnly` lets the user open and browse the panel but never commit. `isInvalid` rings the trigger in the destructive colour. Pass `isAnimated: true` to `init` and the panel fades and scales in and out.

::Demo{name="states"}

### Choosing a model to run in the browser

Two listboxes in a card, with the choice summarised in the footer. The model listbox is the same bundle as the first example, folded by key.

::Demo{name="compose"}

## Usage

Create the bundle once at module scope. It binds the view and the update to the same item type, so `Selected` carries a `ModelName` and not a `string`.

```ts
const ModelListbox = Listbox.create<ModelName>()
```

Keep the Listbox's own Model next to the selection it feeds, and fold the child's Messages with `Update.foldChild`. The `Selected` OutMessage is the only way the choice reaches the parent.

```ts
const Model = Schema.Struct({
  basicListbox: Listbox.Model,
  maybeBasicModel: Schema.Option(ModelName),
})

const Message = defineMessageUnion({
  GotBasicListboxMessage: { message: Listbox.Message },
})

const foldBasicListbox = Update.foldChild({
  update: ModelListbox.update,
  read: (model: Model) => Option.some(model.basicListbox),
  write: (model, nextBasicListbox) =>
    modifyFields(model, { basicListbox: () => nextBasicListbox }),
  toParentMessage: message => Message.GotBasicListboxMessage({ message }),
  foldOutMessage: Listbox.OutMessage.match<
    Update.Step<Model, Message>,
    Listbox.OutMessage<ModelName>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          maybeBasicModel: () => Option.some(value),
        }),
      }),
  }),
})
```

Embed it with `h.submodel`. Point a `<label>` at the trigger with `Listbox.buttonId`.

```ts
h.label([h.For(Listbox.buttonId(model.basicListbox.id))], ['Model'])

h.submodel({
  slotId: 'basic-listbox',
  model: model.basicListbox,
  view: ModelListbox.view,
  viewInputs: {
    items: MODEL_NAMES,
    maybeSelectedValue: model.maybeBasicModel,
    itemToContent: name => modelContent(name, h),
    maybeButtonContent: Option.map(model.maybeBasicModel, name =>
      h.span([], [name]),
    ),
    placeholder: ['Pick a model'],
  },
  toParentMessage: message => Message.GotBasicListboxMessage({ message }),
})
```

Several Listboxes of the same bundle can share one fold with `Update.foldChildAt`, keyed by an id. The grouped, sized and state examples above do this.

## Styling hooks

Foldkit sets these attributes. The wrapper's classes read the ones in the table; the rest are there for your own `buttonClassName`, `itemClassName` and `itemsClassName`.

| Hook             | Set on                          | What changes                                                                                                                  |
| ---------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `data-open`      | Trigger, wrapper                | Set while the panel is visible. Not styled.                                                                                   |
| `data-active`    | Option                          | `bg-accent` and `text-accent-foreground`, for the keyboard or pointer highlight. Descendants take the accent text colour too. |
| `data-selected`  | Option                          | Set on every selected option. The wrapper draws a check mark at the end of the row.                                           |
| `data-disabled`  | Option, trigger, wrapper        | Options get `opacity-50` and stop taking pointer events. The trigger gets `opacity-50` and `cursor-not-allowed`.              |
| `data-readonly`  | Wrapper, trigger, panel, option | Set when `isReadOnly` is on. Not styled.                                                                                      |
| `data-invalid`   | Trigger, wrapper                | `border-destructive` and a destructive ring, stronger in dark mode.                                                           |
| `data-closed`    | Panel                           | While the panel animates out (or in), `opacity-0` and `scale-95` over a 100 ms ease-out. Needs `isAnimated: true`.            |
| `data-placement` | Panel                           | The side the panel sits on after positioning. Not styled.                                                                     |

The panel carries `w-(--button-width)`, so it is as wide as the trigger, with `min-w-32` as a floor.

## API

### Init

| Name          | Type                         | Default      | Description                                                                |
| ------------- | ---------------------------- | ------------ | -------------------------------------------------------------------------- |
| `id`          | `string`                     | none         | Unique id. The trigger's id is `${id}-button`; use `Listbox.buttonId(id)`. |
| `isAnimated`  | `boolean`                    | `false`      | Coordinates the panel's enter and leave transition.                        |
| `isModal`     | `boolean`                    | `false`      | Locks page scroll and makes everything else inert while open.              |
| `orientation` | `'Vertical' \| 'Horizontal'` | `'Vertical'` | Switches the arrow keys for a horizontal list.                             |

### View inputs

Foldkit's inputs come first. They are the same for `create` and `createMulti`, except the selection.

| Name                                                                                                                | Type                            | Default                        | Description                                                                                |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------ |
| `items`                                                                                                             | `ReadonlyArray<Item>`           | none                           | The options, in order. `Item` is the string type given to `create`.                        |
| `maybeSelectedValue`                                                                                                | `Option<Item>`                  | none                           | The parent's selection. `createMulti` takes `selectedValues: ReadonlyArray<Item>` instead. |
| `isItemDisabled`                                                                                                    | `(item, index) => boolean`      | none                           | Disables single options.                                                                   |
| `itemToSearchText`                                                                                                  | `(item, index) => string`       | the item                       | The text typeahead matches against.                                                        |
| `itemGroupKey`                                                                                                      | `(item, index) => string`       | none                           | Groups neighbouring options that return the same key.                                      |
| `anchor`                                                                                                            | `AnchorConfig`                  | bottom-start, gap 4, padding 8 | Where the panel floats. Portaled to the body unless `portal: false`.                       |
| `name`                                                                                                              | `string`                        | none                           | Adds hidden inputs holding the selected values, for native forms.                          |
| `isDisabled`                                                                                                        | `boolean`                       | `false`                        | Makes the trigger unavailable.                                                             |
| `isReadOnly`                                                                                                        | `boolean`                       | `false`                        | Opens and navigates, never commits.                                                        |
| `isInvalid`                                                                                                         | `boolean`                       | `false`                        | Sets `data-invalid`.                                                                       |
| `ariaLabel`                                                                                                         | `string`                        | none                           | Names an icon-only trigger.                                                                |
| `ariaLabelledBy`                                                                                                    | `string`                        | none                           | Names the trigger from another element.                                                    |
| `attributes`, `buttonAttributes`, `itemsAttributes`, `groupAttributes`, `separatorAttributes`, `backdropAttributes` | `ReadonlyArray<ChildAttribute>` | none                           | Extra attributes, spread after the wrapper's.                                              |

Then ours.

| Name                                                              | Type                              | Default     | Description                                                                                  |
| ----------------------------------------------------------------- | --------------------------------- | ----------- | -------------------------------------------------------------------------------------------- |
| `itemToContent`                                                   | `(item, context) => Html`         | none        | The option's content. `context` has `isActive`, `isSelected`, `isDisabled` and `isReadOnly`. |
| `groupToHeading`                                                  | `(groupKey) => Html \| undefined` | none        | The heading above a group.                                                                   |
| `maybeButtonContent`                                              | `Option<Html>`                    | none        | What the trigger shows. `None` shows the placeholder.                                        |
| `placeholder`                                                     | `ReadonlyArray<Html \| string>`   | empty       | Shown in the muted colour while `maybeButtonContent` is `None`.                              |
| `size`                                                            | `'default' \| 'sm'`               | `'default'` | `h-7` or `h-6`.                                                                              |
| `buttonClassName`, `itemClassName`, `itemsClassName`, `className` | `string`                          | none        | Merged last, so they win over the defaults.                                                  |

### Messages

`Selected({ value })` is the only OutMessage. A single Listbox closes after it; a multiple one stays open. A read-only Listbox never emits it.

## Accessibility

Foldkit gives the trigger `aria-haspopup="listbox"` and `aria-expanded`. The panel is `role="listbox"` with `aria-activedescendant` following the highlight, and each option is `role="option"` with `aria-selected`. Focus moves into the panel on open and returns to the trigger on close.

| Key                            | Does                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| `Enter`, `Space`, `Arrow Down` | Opens from the trigger, or selects the highlighted option inside the panel.              |
| `Arrow Up`                     | Opens with the last option highlighted, or moves up.                                     |
| `Home`, `End`                  | Highlights the first or last enabled option.                                             |
| Typing                         | Jumps to the next option that starts with what was typed. The query clears after 350 ms. |
| `Escape`                       | Closes the panel and returns focus to the trigger.                                       |

The trigger needs a name. Use a `<label>` whose `for` is `Listbox.buttonId(id)`, or pass `ariaLabel`. A read-only Listbox sets `aria-readonly` on the panel, but support is uneven, so say in the label or nearby text that the value cannot be changed.

::Source
