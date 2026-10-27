# Calendar

An inline month grid. The user picks a day, or drills from the month into the months and the years. Calendar owns what is on screen: the month in view, the grid, the keyboard cursor. The parent owns the selected date. Reach for it when the days around the choice matter, as when scheduling. When the date belongs in a form field, use Date Picker, which opens a Calendar from a trigger.

## Examples

### Basic

Click a day, or Tab into the grid and move with the arrow keys. Click the heading to switch to the months grid, and again for the years grid. Choosing a year returns to its months, and choosing a month returns to its days.

::Demo{name="basic"}

### Constraints

`minDate`, `maxDate`, `disabledDaysOfWeek` and `disabledDates` are set in `init`. Days outside them are dimmed, cannot be clicked and are skipped by the arrow keys. Here the window runs 45 days from today, weekends are closed and one day is blocked.

::Demo{name="constraints"}

### Programmatic selection

`Calendar.selectDate` moves the view and the cursor to a date and emits `SelectedDate`, exactly as a click would. It takes the date as input, so fold it with `Update.foldChild`.

::Demo{name="shortcuts"}

### Scheduling a message

A Calendar inside a card, with time slots and a summary. Inside `data-slot="card-content"` the Calendar drops its own background, and a `className` of `w-[calc(var(--cell-size)*7)] p-0` lets the grid line up with the card's padding.

::Demo{name="compose"}

## Usage

A Calendar needs an id and today's date. Read the date from the clock at the application boundary and pass it down; this demo reads it in `init`.

```ts
const Model = Schema.Struct({
  basicCalendar: Calendar.Model,
  maybeBasicDate: Schema.Option(Dates.CalendarDate),
})

const init = (): Model => ({
  basicCalendar: Calendar.init({
    id: 'calendar-basic',
    today: Effect.runSync(Dates.today.local),
  }),
  maybeBasicDate: Option.none(),
})
```

Fold the Calendar's Messages with `Update.foldChild`. `SelectedDate` carries the chosen day. `ChangedViewMonth` fires when the month in view changes; ignore it, or use it to load data for that month.

```ts
const foldBasicCalendar = Update.foldChild({
  update: Calendar.update,
  read: (model: Model) => Option.some(model.basicCalendar),
  write: (model, nextBasicCalendar) =>
    modifyFields(model, { basicCalendar: () => nextBasicCalendar }),
  toParentMessage: message => Message.GotBasicCalendarMessage({ message }),
  foldOutMessage: Calendar.OutMessage.match<Update.Step<Model, Message>>({
    SelectedDate:
      ({ date }) =>
      model => ({
        model: modifyFields(model, { maybeBasicDate: () => Option.some(date) }),
      }),
    ChangedViewMonth: () => model => ({ model }),
  }),
})
```

Embed it with `h.submodel`. Pass the selection on every render.

```ts
h.submodel({
  slotId: 'basic-calendar',
  model: model.basicCalendar,
  view: Calendar.view,
  viewInputs: {
    maybeSelectedDate: model.maybeBasicDate,
    className: 'rounded-lg ring-1 ring-foreground/10',
  },
  toParentMessage: message => Message.GotBasicCalendarMessage({ message }),
})
```

`Calendar.toView` is the same renderer as a function. A Date Picker passes it to its embedded Calendar, and you can pass it wherever Foldkit asks for a `toView`.

## Styling hooks

Foldkit puts the state hooks on each grid cell, not on the button inside it. The cell is the `group/day` marker, and the button reads the hooks through `group-data-*`. The same hooks and classes apply to the days, months and years grids.

| Hook                 | Set on   | What changes                                                                                                                                       |
| -------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-today`         | Cell     | The cell gets `bg-muted` and `text-foreground`. In the months and years grids it marks the current month or year.                                  |
| `data-selected`      | Cell     | The button gets `bg-primary` and `text-primary-foreground`. In the months grid it marks the month in view, and in the years grid the year in view. |
| `data-focused`       | Cell     | The keyboard cursor, while the grid has focus. The button gets a 3 px `ring-ring/50`.                                                              |
| `data-outside-month` | Day cell | Days from the neighbouring months get `text-muted-foreground`.                                                                                     |
| `data-disabled`      | Cell     | `text-muted-foreground` and `opacity-50`, and the button stops taking pointer events.                                                              |

Two custom properties on the root size the grid: `--cell-size` is `--spacing(6)` and `--cell-radius` is `var(--radius-md)`. Override them with `className` to change the density. The grid is seven cells wide, and the root adds its `p-3` on both sides.

## API

### Init

| Name                 | Type                          | Default | Description                                                          |
| -------------------- | ----------------------------- | ------- | -------------------------------------------------------------------- |
| `id`                 | `string`                      | none    | Unique id. It is the root's id, and the cells derive theirs from it. |
| `today`              | `CalendarDate`                | none    | Today's date, for the marker and the fallback cursor.                |
| `initialViewDate`    | `CalendarDate`                | `today` | The date whose month opens first.                                    |
| `locale`             | `LocaleConfig`                | English | Month and weekday names, the first weekday and the date formats.     |
| `minDate`, `maxDate` | `CalendarDate`                | none    | The selectable range. Days outside it are disabled.                  |
| `disabledDaysOfWeek` | `ReadonlyArray<DayOfWeek>`    | empty   | Weekdays disabled in every month.                                    |
| `disabledDates`      | `ReadonlyArray<CalendarDate>` | empty   | Individual disabled days.                                            |

### View inputs

| Name                                                                      | Type                   | Default | Description                                                   |
| ------------------------------------------------------------------------- | ---------------------- | ------- | ------------------------------------------------------------- |
| `maybeSelectedDate`                                                       | `Option<CalendarDate>` | none    | The parent's selection. Pass it on every render.              |
| `previousMonthLabel`, `nextMonthLabel`                                    | `string`               | English | Names the month buttons.                                      |
| `previousYearsPageLabel`, `nextYearsPageLabel`                            | `string`               | English | Names the year-page buttons.                                  |
| `daysHeadingButtonLabel`, `monthsHeadingButtonLabel`                      | `string`               | English | Names the heading button in the days and months grids.        |
| `toDaysGridLabel`, `toWeekLabel`, `toMonthsGridLabel`, `toYearsGridLabel` | `(…) => string`        | English | Build the grid and row labels from the heading text or dates. |
| `className`                                                               | `string`               | none    | Merged last on the root, so it wins over the defaults.        |

### Helpers

| Name                                                | Description                                                                                    |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `selectDate(model, date)`                           | Moves the view and cursor to `date` and emits `SelectedDate`. Fold it with `Update.foldChild`. |
| `focusDate(model, date)`                            | Moves the view and cursor without selecting. Returns the Model.                                |
| `reflectMinDate`, `reflectMaxDate`                  | Replace the bounds with an `Option<CalendarDate>`.                                             |
| `reflectDisabledDates`, `reflectDisabledDaysOfWeek` | Replace the disabled days or weekdays.                                                         |
| `dropToDays(model)`                                 | Returns to the days grid.                                                                      |
| `toView(config, h)`                                 | Renders a Foldkit attribute bundle in the Mira look.                                           |

The reflect helpers do not touch the parent's selection. If a new constraint rules the selected date out, clear it in the same handler.

### Messages

`SelectedDate({ date })` when the user commits a day, by click, `Enter` or `Space`. `ChangedViewMonth({ year, month })` when navigation changes the month in view without committing.

## Accessibility

Each grid is `role="grid"` with a label that starts with a word, such as "Calendar, April 2026", so VoiceOver does not read the row position as a date. Focus stays on the grid and `aria-activedescendant` follows the cursor. Weekday headings are `columnheader`, cells are `gridcell` with `aria-selected`, and each day button is named in full, such as "Tuesday, April 21, 2026".

| Key                         | Does                                                                                          |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| `Arrow Left`, `Arrow Right` | Moves one day, month or year, by grid.                                                        |
| `Arrow Up`, `Arrow Down`    | Moves one row: seven days, or three months or years.                                          |
| `Home`, `End`               | Moves to the start or end of the week.                                                        |
| `Page Up`, `Page Down`      | Moves one month, one year, or twelve years, by grid. With `Shift`, one year in the days grid. |
| `Enter`, `Space`            | Selects the day, or opens the month or year under the cursor.                                 |

Labels default to English. Pass the `*Label` and `to*Label` inputs, and a `locale` to `init`, to translate them.

::Source
