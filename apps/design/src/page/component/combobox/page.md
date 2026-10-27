# Combobox

A select you can type into. The input filters the list as the user types, the panel shows what matches, and the parent keeps the selection. Reach for it when the list is long enough that scrolling is slower than typing, such as picking a contact. For a short list the user can scan, use Listbox.

## Examples

### Basic

Filtering is the parent's job. Read `inputValue` from the Combobox's Model, pass the matching `items`, and pass `restingInputValue`, the text the input returns to when it closes. With no match, the panel gives way to the `emptyContent` row. Try typing "zz".

::Demo{name="basic"}

### Multiple selection

`Combobox.createMulti` keeps the panel open while the user toggles options. The input always rests empty, so the parent shows the selection itself, here as badges under the field.

::Demo{name="multiple"}

### States

`isDisabled` takes the input and the toggle out of reach. `isReadOnly` freezes the text but still opens the list to browse. `isInvalid` rings the whole input group in the destructive colour. Pass `isAnimated: true` to `init` and the panel fades and scales in and out.

::Demo{name="states"}

### Adding members to a group chat

A multiple Combobox in a card, with the members as badges and a button that stays disabled until someone is picked.

::Demo{name="compose"}

## Usage

Create the bundle once at module scope. `Item` is a string type, usually a literal union, and it is what `Selected` carries.

```ts
const ContactCombobox = Combobox.create<Contact>()
```

Store the Combobox's Model next to the selection, and fold its Messages with `Update.foldChild`. Handle both OutMessages: `Selected` stores the value, and `ClearedSelection` clears it when a nullable Combobox closes empty.

```ts
const foldBasicCombobox = Update.foldChild({
  update: ContactCombobox.update,
  read: (model: Model) => Option.some(model.basicCombobox),
  write: (model, nextBasicCombobox) =>
    modifyFields(model, { basicCombobox: () => nextBasicCombobox }),
  toParentMessage: message => Message.GotBasicComboboxMessage({ message }),
  foldOutMessage: Combobox.OutMessage.match<
    Update.Step<Model, Message>,
    Combobox.OutMessage<Contact>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          maybeBasicContact: () => Option.some(value),
        }),
      }),
    ClearedSelection: () => model => ({
      model: modifyFields(model, { maybeBasicContact: () => Option.none() }),
    }),
  }),
})
```

Embed it with `h.submodel`, filtering `items` from the input as you go. Point a `<label>` at the input with `Combobox.inputId`.

```ts
h.label([h.For(Combobox.inputId(model.basicCombobox.id))], ['Send to'])

h.submodel({
  slotId: 'basic-combobox',
  model: model.basicCombobox,
  view: ContactCombobox.view,
  viewInputs: {
    items: filterContacts(model.basicCombobox.inputValue),
    maybeSelectedValue: model.maybeBasicContact,
    restingInputValue: Option.getOrElse(model.maybeBasicContact, () => ''),
    itemToContent: contact => contactContent(contact, h),
    itemToValue: contact => contact,
    itemToDisplayText: contact => contact,
    inputPlaceholder: 'Search contacts',
    emptyContent: ['No contacts found.'],
  },
  toParentMessage: message => Message.GotBasicComboboxMessage({ message }),
})
```

To start with a value, seed the Model in `init` with `ContactCombobox.selectItem(model, contact, contact).model`. That sets the input text; passing `maybeSelectedValue` alone does not.

## Styling hooks

Foldkit sets these attributes. The wrapper's classes read the ones in the table; the rest are there for your own class names.

| Hook             | Set on                                | What changes                                                                                                       |
| ---------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `data-open`      | Input, wrapper                        | Set while the list is visible. Not styled.                                                                         |
| `data-active`    | Option                                | `bg-accent` and `text-accent-foreground`, for the keyboard or pointer highlight.                                   |
| `data-selected`  | Option                                | Set on selected options. The wrapper draws a check mark at the end of the row.                                     |
| `data-disabled`  | Option, input, toggle, wrapper        | Options get `opacity-50` and stop taking pointer events. The input and the toggle get `opacity-50`.                |
| `data-readonly`  | Wrapper, input, toggle, panel, option | Set when `isReadOnly` is on. Not styled.                                                                           |
| `data-invalid`   | Input, wrapper                        | The input group (`has-data-invalid`) takes `border-destructive` and a destructive ring.                            |
| `data-closed`    | Panel                                 | While the panel animates out (or in), `opacity-0` and `scale-95` over a 100 ms ease-out. Needs `isAnimated: true`. |
| `data-placement` | Panel                                 | The side the panel sits on after positioning. Not styled.                                                          |

The input group takes the focus ring with `has-[input:focus-visible]`, so the border and ring sit on the group and not on the bare input. The panel is `w-(--button-width)`, as wide as the group, and never narrower than the group plus 28 px.

## API

### Init

| Name                 | Type      | Default | Description                                                                        |
| -------------------- | --------- | ------- | ---------------------------------------------------------------------------------- |
| `id`                 | `string`  | none    | Unique id. The input's id is `${id}-input`; use `Combobox.inputId(id)`.            |
| `isAnimated`         | `boolean` | `false` | Coordinates the panel's enter and leave transition.                                |
| `isModal`            | `boolean` | `false` | Locks page scroll and makes everything else inert while open.                      |
| `nullable`           | `boolean` | `false` | Lets the user clear a single selection by choosing it again or emptying the input. |
| `immediate`          | `boolean` | `false` | Emits `Selected` as the arrow keys move, without waiting for `Enter`.              |
| `selectInputOnFocus` | `boolean` | `false` | Selects the input text on focus, so typing replaces it.                            |

### View inputs

Foldkit's inputs come first. They are the same for `create` and `createMulti`, except the selection.

| Name                                                                                                                                                             | Type                            | Default                        | Description                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------ |
| `items`                                                                                                                                                          | `ReadonlyArray<Item>`           | none                           | The options to show, already filtered.                                                     |
| `maybeSelectedValue`                                                                                                                                             | `Option<Item>`                  | none                           | The parent's selection. `createMulti` takes `selectedValues: ReadonlyArray<Item>` instead. |
| `restingInputValue`                                                                                                                                              | `string`                        | none                           | The text the input returns to on close. Empty for a multiple Combobox.                     |
| `itemToValue`                                                                                                                                                    | `(item, index) => Item`         | none                           | The value an option stands for.                                                            |
| `itemToDisplayText`                                                                                                                                              | `(item, index) => string`       | none                           | The text the input shows once the option is chosen.                                        |
| `isItemDisabled`                                                                                                                                                 | `(item, index) => boolean`      | none                           | Disables single options.                                                                   |
| `inputPlaceholder`                                                                                                                                               | `string`                        | none                           | The input's placeholder.                                                                   |
| `itemGroupKey`                                                                                                                                                   | `(item, index) => string`       | none                           | Groups neighbouring options that return the same key.                                      |
| `openOnFocus`                                                                                                                                                    | `boolean`                       | `false`                        | Opens the list when the input takes focus.                                                 |
| `anchor`                                                                                                                                                         | `AnchorConfig`                  | bottom-start, gap 6, padding 8 | Where the panel floats. Portaled to the body unless `portal: false`.                       |
| `formName`                                                                                                                                                       | `string`                        | none                           | Adds hidden inputs holding the selected values, for native forms.                          |
| `isDisabled`                                                                                                                                                     | `boolean`                       | `false`                        | Makes the input and the toggle unavailable.                                                |
| `isReadOnly`                                                                                                                                                     | `boolean`                       | `false`                        | Freezes the text, still opens and navigates, never commits.                                |
| `isInvalid`                                                                                                                                                      | `boolean`                       | `false`                        | Sets `data-invalid` and `aria-invalid`.                                                    |
| `ariaLabel`, `ariaLabelledBy`                                                                                                                                    | `string`                        | none                           | Name the input when there is no `<label for>`.                                             |
| `attributes`, `inputAttributes`, `inputWrapperAttributes`, `buttonAttributes`, `itemsAttributes`, `groupAttributes`, `separatorAttributes`, `backdropAttributes` | `ReadonlyArray<ChildAttribute>` | none                           | Extra attributes, spread after the wrapper's.                                              |

Then ours.

| Name                                                                                                         | Type                              | Default                | Description                                                                                  |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------- |
| `itemToContent`                                                                                              | `(item, context) => Html`         | none                   | The option's content. `context` has `isActive`, `isSelected`, `isDisabled` and `isReadOnly`. |
| `groupToHeading`                                                                                             | `(groupKey) => Html \| undefined` | none                   | The heading above a group.                                                                   |
| `emptyContent`                                                                                               | `ReadonlyArray<Html \| string>`   | none                   | The "No results" row, shown under the input while the list is open and `items` is empty.     |
| `isToggleVisible`                                                                                            | `boolean`                         | `true`                 | Shows the chevron button at the end of the input.                                            |
| `toggleLabel`                                                                                                | `string`                          | `'Toggle suggestions'` | The toggle's accessible name.                                                                |
| `inputClassName`, `inputWrapperClassName`, `buttonClassName`, `itemClassName`, `itemsClassName`, `className` | `string`                          | none                   | Merged last, so they win over the defaults. `className` goes on the outer element.           |

### Messages

`Selected({ value })` and `ClearedSelection` are the OutMessages. A single Combobox closes after `Selected`; a multiple one stays open and never emits `ClearedSelection`. A read-only Combobox emits neither.

## Accessibility

Focus stays in the input. Foldkit gives it `role="combobox"`, `aria-expanded` and `aria-activedescendant` for the highlighted option, and gives the panel `role="listbox"` with `role="option"` rows. When the list is empty the input reports `aria-expanded="false"`, and the `emptyContent` row is a `role="status"` region, so the message is announced.

| Key           | Does                                         |
| ------------- | -------------------------------------------- |
| `Arrow Down`  | Opens the list, or moves to the next option. |
| `Arrow Up`    | Moves to the previous option.                |
| `Enter`       | Selects the highlighted option.              |
| `Home`, `End` | Highlights the first or last enabled option. |
| `Escape`      | Closes the list.                             |
| Typing        | Filters the list. The parent decides how.    |

The input needs a name. Use a `<label>` whose `for` is `Combobox.inputId(id)`, or pass `ariaLabel`. The toggle button is out of the tab order, and `toggleLabel` names it for pointer and screen reader users.

::Source
