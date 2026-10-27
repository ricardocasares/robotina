# Radio Group

A set of round options where exactly one can be selected, such as who can see your last seen or how much freedom the agent has. Reach for it when the choices are few and people should see all of them at once. For a long list use a [Select](/components/select) or a [Listbox](/components/listbox); for options that can be combined use [Checkboxes](/components/checkbox).

## Examples

### Basic

`RadioGroup.create()` returns a view and an update for Foldkit's radio group. Your Model holds the group's own state and, separately, the selected value. The arrow keys move and select, and clicking an option or its label selects it.

::Demo{name="basic"}

### Horizontal

Pass `orientation: 'Horizontal'` and the options flow in a wrapping row. The arrow keys follow: Left and Right move the selection, where a vertical group uses Up and Down.

::Demo{name="horizontal"}

### States

The selected option sets `data-checked` and shows the inner dot. A disabled option is skipped by the arrow keys, and `isDisabled` disables the whole group. A read-only group keeps the selection and its colours; focus still moves with the arrow keys but the selection does not.

::Demo{name="states"}

### Agent replies

Pass `optionToDescription` and each option gets a line of helper text, linked with `aria-describedby`. The footer follows the selection from the Model.

::Demo{name="composed"}

## Usage

The group is a Submodel. Keep its Model next to the selected value, fold its Messages with `Update.foldChild`, and store the value when it emits `Selected`. The demo keeps several groups in an array and finds each by id; `findGroup` and `modifyGroup` are small helpers over that array.

```ts
import { RadioGroup } from '@whatsabi/ui'

const Choice = RadioGroup.create()

// In the Model, next to each group's selection
const Group = Schema.Struct({
  radioGroup: RadioGroup.Model,
  maybeSelectedValue: Schema.Option(Schema.String),
})

// In update
const foldGroup = (groupId: string) =>
  Update.foldChild({
    update: Choice.update,
    read: (model: Model) =>
      Option.map(findGroup(model, groupId), group => group.radioGroup),
    write: (model, nextRadioGroup) =>
      modifyGroup(model, groupId, group =>
        modifyFields(group, { radioGroup: () => nextRadioGroup }),
      ),
    toParentMessage: message => Message.GotGroupMessage({ groupId, message }),
    foldOutMessage: RadioGroup.OutMessage.match<Update.Step<Model, Message>>({
      Selected:
        ({ value }) =>
        model => ({
          model: modifyGroup(model, groupId, group =>
            modifyFields(group, {
              maybeSelectedValue: () => Option.some(value),
            }),
          ),
        }),
    }),
  })

// In view
h.submodel({
  slotId: 'agent-replies',
  model: group.radioGroup,
  view: Choice.view,
  viewInputs: {
    selectedValue: group.maybeSelectedValue,
    options: REPLY_MODES,
    ariaLabel: 'Agent replies',
    optionToLabel: value => [value],
    optionToDescription: replyModeDescription,
  },
  toParentMessage: message => Message.GotGroupMessage({ groupId, message }),
})
```

Call `RadioGroup.create` once at module scope. Give it a union, `RadioGroup.create<ReplyMode>()`, and `options`, `Selected` and the slots are typed as that union instead of `string`.

## Styling hooks

Foldkit sets these attributes on each option; the wrapper styles them.

| Hook                                | What it does                                                                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `data-checked`                      | Fills the option with `border-primary bg-primary` and draws the `size-2` dot in `bg-primary-foreground`.                            |
| `data-active`                       | Marks the option that holds the roving tab stop. Nothing is styled from it, because `focus-visible:` already draws the ring.        |
| `data-disabled`                     | `cursor-not-allowed`. The whole row, label and description included, drops to `opacity-50`, and the label stops reacting to clicks. |
| `data-readonly`                     | On the group and on each option. `cursor-default`; the selection keeps its colours.                                                 |
| `focus-visible:`                    | `border-ring` and a `ring-3 ring-ring/50` ring, as in Mira's radio.                                                                 |
| `after:-inset-x-3 after:-inset-y-2` | Not a hook: a transparent pseudo-element that widens the hit area around the 16px option.                                           |

## API

`RadioGroup.create<Value>()` returns `{ view, update }`. The Model, Messages, `OutMessage`, `init` and `FocusOption` are Foldkit's own and are re-exported. The view takes Foldkit's inputs, minus `toView` and `hasOptionDescription`, plus ours.

| Name                  | Type                                                           | Default      | Description                                                                              |
| --------------------- | -------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------- |
| `options`             | `ReadonlyArray<Value>`                                         | —            | The option values, in display order.                                                     |
| `selectedValue`       | `Option<Value>`                                                | —            | The current selection, read from your Model.                                             |
| `ariaLabel`           | `string`                                                       | —            | The accessible name of the group.                                                        |
| `orientation`         | `'Vertical' \| 'Horizontal'`                                   | `'Vertical'` | The layout and which arrow keys navigate.                                                |
| `isOptionDisabled`    | `(value: Value, index: number) => boolean`                     | —            | Disables single options.                                                                 |
| `isDisabled`          | `boolean`                                                      | `false`      | Disables every option. Each carries `aria-disabled` and `data-disabled` and no handlers. |
| `isReadOnly`          | `boolean`                                                      | `false`      | Keeps navigation, drops selection. `aria-readonly` and `data-readonly`.                  |
| `name`                | `string`                                                       | —            | Form field name. Renders a hidden input once an option is selected.                      |
| `optionToLabel`       | `(value: Value) => ReadonlyArray<Html \| string>`              | —            | The label content for an option.                                                         |
| `optionToDescription` | `(value: Value) => ReadonlyArray<Html \| string> \| undefined` | —            | Helper text under an option. Return `undefined` for an option without one.               |
| `className`           | `string`                                                       | —            | Merged last on the group, so it wins over `grid w-full gap-3`.                           |

`Selected` is the one `OutMessage`. It carries the option's `value` and `index`, and a read-only group never emits it.

## Accessibility

Foldkit gives the group `role="radiogroup"` with `aria-orientation` and your `ariaLabel`, and each option `role="radio"` with `aria-checked` and `aria-labelledby`. Only one option is in the tab order at a time, and the arrow keys, Home, End, PageUp and PageDown move through the enabled options.

| Key                  | Description                                                    |
| -------------------- | -------------------------------------------------------------- |
| `Arrow Down / Right` | Move to the next option and select it. Wraps at the end.       |
| `Arrow Up / Left`    | Move to the previous option and select it. Wraps at the start. |
| `Home / PageUp`      | Move to the first option and select it.                        |
| `End / PageDown`     | Move to the last option and select it.                         |
| `Space`              | Select the focused option.                                     |

In a read-only group the navigation keys move focus only and `Space` does nothing. You supply `ariaLabel`; make it the question the options answer. Assistive technology support for `aria-readonly` varies, so add a visible hint when people need to tell read-only from disabled.

::Source
