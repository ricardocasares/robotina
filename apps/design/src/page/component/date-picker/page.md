# Date Picker

A date field that opens a calendar. The trigger shows the chosen date, the popover holds a Calendar, and the parent keeps the date. Reach for it when the date is one field among others, as in a form. When the calendar should always be on screen, use Calendar.

Foldkit's date picker has no text input. The field is the trigger button, so the user picks a date and does not type one.

## Examples

### Basic

Click the field, pick a day and the popover closes. `DatePicker.clear` is a programmatic helper; the Clear button folds it with `Update.foldChildStep` and the picker reports `ClearedDate`.

::Demo{name="basic"}

### Constraints

The constraints belong to the picker's Calendar and are set in `init`: `minDate`, `maxDate`, `disabledDaysOfWeek` and `disabledDates`. This window starts tomorrow, lasts 30 days and skips Sundays. `placeholder` replaces the default "Pick a date".

::Demo{name="constraints"}

### States

`isDisabled` keeps the popover shut. `isInvalid` rings the field in the destructive colour. Pass `isAnimated: true` to `init` and the popover fades and scales in and out.

::Demo{name="states"}

### Setting a follow-up reminder

A picker and a Listbox in a card. The button stays disabled until a date is chosen.

::Demo{name="compose"}

## Usage

Store the picker's Model next to the date it feeds. The Model holds the open state and the embedded Calendar, and not the date.

```ts
const Model = Schema.Struct({
  basicPicker: DatePicker.Model,
  maybeBasicDate: Schema.Option(Dates.CalendarDate),
})

const init = (): Model => ({
  basicPicker: DatePicker.init({
    id: 'picker-basic',
    today: Effect.runSync(Dates.today.local),
  }),
  maybeBasicDate: Option.none(),
})
```

Fold its Messages with `Update.foldChild`. Handle `SelectedDate` and `ClearedDate`; `ChangedViewMonth` reports the month in view.

```ts
const foldBasicDateOutMessage = DatePicker.OutMessage.match<
  Update.Step<Model, Message>
>({
  SelectedDate:
    ({ date }) =>
    model => ({
      model: modifyFields(model, { maybeBasicDate: () => Option.some(date) }),
    }),
  ClearedDate: () => model => ({
    model: modifyFields(model, { maybeBasicDate: () => Option.none() }),
  }),
  ChangedViewMonth: () => model => ({ model }),
})

const foldBasicPicker = Update.foldChild({
  update: DatePicker.update,
  read: (model: Model) => Option.some(model.basicPicker),
  write: (model, nextBasicPicker) =>
    modifyFields(model, { basicPicker: () => nextBasicPicker }),
  toParentMessage: message => Message.GotBasicPickerMessage({ message }),
  foldOutMessage: foldBasicDateOutMessage,
})
```

Embed it with `h.submodel`, and point a `<label>` at the trigger with `DatePicker.triggerId`.

```ts
h.label([h.For(DatePicker.triggerId(model.basicPicker.id))], ['Due date'])

h.submodel({
  slotId: 'basic-picker',
  model: model.basicPicker,
  view: DatePicker.view,
  viewInputs: { maybeSelectedDate: model.maybeBasicDate },
  toParentMessage: message => Message.GotBasicPickerMessage({ message }),
})
```

## Styling hooks

The trigger is an input-sized button with the calendar icon at the end. The panel is a popover surface around a Calendar, and the Calendar's own hooks apply inside it.

| Hook                                                                                 | Set on           | What changes                                                                                                       |
| ------------------------------------------------------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| `data-open`                                                                          | Trigger, wrapper | Set while the popover is open. Not styled.                                                                         |
| `data-disabled`                                                                      | Trigger          | `opacity-50`, `cursor-not-allowed`, and no pointer events.                                                         |
| `data-invalid`                                                                       | Trigger          | `border-destructive` and a destructive ring. Set by `isInvalid`, which also sets `aria-invalid`.                   |
| `data-closed`                                                                        | Panel            | While the panel animates out (or in), `opacity-0` and `scale-95` over a 100 ms ease-out. Needs `isAnimated: true`. |
| `data-placement`                                                                     | Panel            | The side the panel sits on after positioning. Not styled.                                                          |
| `data-today`, `data-selected`, `data-focused`, `data-outside-month`, `data-disabled` | Calendar cell    | See the Calendar page.                                                                                             |

The panel carries `data-slot="popover-content"`, which tells the Calendar to drop its own background.

## API

### Init

| Name                 | Type                          | Default | Description                                                                            |
| -------------------- | ----------------------------- | ------- | -------------------------------------------------------------------------------------- |
| `id`                 | `string`                      | none    | Unique id. The trigger's id is `${id}-popover-button`; use `DatePicker.triggerId(id)`. |
| `today`              | `CalendarDate`                | none    | Today's date, for the marker and the fallback cursor.                                  |
| `initialViewDate`    | `CalendarDate`                | `today` | The month the calendar opens on. Pass the current selection.                           |
| `isAnimated`         | `boolean`                     | `false` | Coordinates the popover's enter and leave transition.                                  |
| `locale`             | `LocaleConfig`                | English | Names and formats for the calendar.                                                    |
| `minDate`, `maxDate` | `CalendarDate`                | none    | The selectable range.                                                                  |
| `disabledDaysOfWeek` | `ReadonlyArray<DayOfWeek>`    | empty   | Weekdays that cannot be picked.                                                        |
| `disabledDates`      | `ReadonlyArray<CalendarDate>` | empty   | Individual days that cannot be picked.                                                 |

### View inputs

Foldkit's inputs come first.

| Name                                                                       | Type                            | Default                        | Description                                                                          |
| -------------------------------------------------------------------------- | ------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| `maybeSelectedDate`                                                        | `Option<CalendarDate>`          | none                           | The parent's date. It feeds the trigger, the calendar's marker and the hidden input. |
| `anchor`                                                                   | `AnchorConfig`                  | bottom-start, gap 4, padding 8 | Where the popover floats.                                                            |
| `isDisabled`                                                               | `boolean`                       | `false`                        | Disables the trigger.                                                                |
| `name`                                                                     | `string`                        | none                           | Adds a hidden input holding the date as `YYYY-MM-DD`, for native forms.              |
| `ariaLabel`, `ariaLabelledBy`                                              | `string`                        | none                           | Name the trigger when there is no `<label for>`.                                     |
| `attributes`, `triggerAttributes`, `panelAttributes`, `backdropAttributes` | `ReadonlyArray<ChildAttribute>` | none                           | Extra attributes, spread after the wrapper's.                                        |
| `previousMonthLabel` and the other Calendar labels                         | `string` or `(…) => string`     | English                        | Forwarded to the embedded Calendar.                                                  |

Then ours.

| Name                                                                   | Type               | Default                  | Description                                            |
| ---------------------------------------------------------------------- | ------------------ | ------------------------ | ------------------------------------------------------ |
| `placeholder`                                                          | `string`           | `'Pick a date'`          | Shown, muted, while there is no date.                  |
| `formatDate`                                                           | `(date) => string` | the locale's long format | Formats the date in the trigger.                       |
| `isInvalid`                                                            | `boolean`          | `false`                  | Sets `data-invalid` and `aria-invalid` on the trigger. |
| `className`, `triggerClassName`, `panelClassName`, `calendarClassName` | `string`           | none                     | Merged last, so they win over the defaults.            |

### Helpers

`DatePicker.open`, `close` and `clear` take only the Model, so fold them with `Update.foldChildStep`. `selectDate` takes a date, so fold it with `Update.foldChild`. `focusDate` and the `reflect*` functions return the Model and work as point-free `modifyFields` setters. `clear` emits `ClearedDate`.

### Messages

`SelectedDate({ date })`, `ClearedDate` and `ChangedViewMonth({ year, month })`.

## Accessibility

The trigger is a button with `aria-expanded` and `aria-controls`. Opening moves focus to the calendar grid, and closing returns it to the trigger, so the whole flow works from the keyboard. Inside the popover the Calendar's grid pattern applies.

| Key                                               | Does                                                |
| ------------------------------------------------- | --------------------------------------------------- |
| `Enter`, `Space`, `Arrow Down`                    | Opens the popover from the trigger.                 |
| `Escape`                                          | Closes it from the trigger or from inside the grid. |
| Arrow keys, `Page Up`, `Page Down`, `Home`, `End` | Move the cursor in the grid.                        |
| `Enter`, `Space`                                  | Picks the day under the cursor and closes.          |

The trigger needs a name. Use a `<label>` whose `for` is `DatePicker.triggerId(id)`, or pass `ariaLabel`. The trigger always shows the date as text, so the value is available to a screen reader without opening the popover.

::Source
