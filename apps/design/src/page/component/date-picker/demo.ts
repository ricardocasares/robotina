import { Effect, Match, Option, Record, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import * as Dates from 'foldkit/calendar'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, DatePicker, Listbox } from '@whatsabi/ui'

// DOMAIN

const Repeat = Schema.Literals(['Never', 'Daily', 'Weekly'])
type Repeat = typeof Repeat.Type

const StateId = Schema.Literals(['disabled', 'invalid', 'animated'])
type StateId = typeof StateId.Type

const ReminderStatus = defineTaggedUnion({
  Drafting: {},
  Set: { date: Dates.CalendarDate, repeat: Repeat },
})
type ReminderStatus = typeof ReminderStatus.Type

const PICKUP_WINDOW_IN_DAYS = 30

const RepeatListbox = Listbox.create<Repeat>()

// MODEL

export const Model = Schema.Struct({
  basicPicker: DatePicker.Model,
  maybeBasicDate: Schema.Option(Dates.CalendarDate),
  windowPicker: DatePicker.Model,
  maybeWindowDate: Schema.Option(Dates.CalendarDate),
  statePickers: Schema.Record(Schema.String, DatePicker.Model),
  stateDates: Schema.Record(Schema.String, Dates.CalendarDate),
  reminderPicker: DatePicker.Model,
  maybeReminderDate: Schema.Option(Dates.CalendarDate),
  repeatListbox: Listbox.Model,
  repeat: Repeat,
  reminderStatus: ReminderStatus,
})
export type Model = typeof Model.Type

export const init = (): Model => {
  const today = Effect.runSync(Dates.today.local)

  return {
    basicPicker: DatePicker.init({ id: 'picker-basic', today }),
    maybeBasicDate: Option.none(),
    windowPicker: DatePicker.init({
      id: 'picker-window',
      today,
      minDate: Dates.addDays(today, 1),
      maxDate: Dates.addDays(today, PICKUP_WINDOW_IN_DAYS),
      disabledDaysOfWeek: ['Sunday'],
    }),
    maybeWindowDate: Option.none(),
    statePickers: {
      disabled: DatePicker.init({
        id: 'picker-disabled',
        today,
        initialViewDate: Dates.addDays(today, 3),
      }),
      invalid: DatePicker.init({ id: 'picker-invalid', today }),
      animated: DatePicker.init({
        id: 'picker-animated',
        today,
        isAnimated: true,
      }),
    },
    stateDates: { disabled: Dates.addDays(today, 3) },
    reminderPicker: DatePicker.init({
      id: 'picker-reminder',
      today,
      minDate: today,
    }),
    maybeReminderDate: Option.none(),
    repeatListbox: Listbox.init({ id: 'listbox-repeat' }),
    repeat: 'Never',
    reminderStatus: ReminderStatus.Drafting(),
  }
}

// MESSAGE

export const Message = defineMessageUnion({
  GotBasicPickerMessage: { message: DatePicker.Message },
  ClickedClearBasicDate: {},
  GotWindowPickerMessage: { message: DatePicker.Message },
  GotStatePickerMessage: { stateId: StateId, message: DatePicker.Message },
  GotReminderPickerMessage: { message: DatePicker.Message },
  GotRepeatListboxMessage: { message: Listbox.Message },
  ClickedSetReminder: {},
})
export type Message = typeof Message.Type

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

const foldDateOutMessage = (
  writeDate: (
    model: Model,
    maybeDate: Option.Option<Dates.CalendarDate>,
  ) => Model,
) =>
  DatePicker.OutMessage.match<Update.Step<Model, Message>>({
    SelectedDate:
      ({ date }) =>
      model => ({ model: writeDate(model, Option.some(date)) }),
    ClearedDate: () => model => ({ model: writeDate(model, Option.none()) }),
    ChangedViewMonth: () => model => ({ model }),
  })

const foldBasicDateOutMessage = foldDateOutMessage((model, maybeDate) =>
  modifyFields(model, { maybeBasicDate: () => maybeDate }),
)

const foldBasicPicker = Update.foldChild({
  update: DatePicker.update,
  read: (model: Model) => Option.some(model.basicPicker),
  write: (model, nextBasicPicker) =>
    modifyFields(model, { basicPicker: () => nextBasicPicker }),
  toParentMessage: message => Message.GotBasicPickerMessage({ message }),
  foldOutMessage: foldBasicDateOutMessage,
})

const foldBasicPickerClear = Update.foldChildStep({
  update: DatePicker.clear,
  read: (model: Model) => Option.some(model.basicPicker),
  write: (model, nextBasicPicker) =>
    modifyFields(model, { basicPicker: () => nextBasicPicker }),
  toParentMessage: message => Message.GotBasicPickerMessage({ message }),
  foldOutMessage: foldBasicDateOutMessage,
})

const foldWindowPicker = Update.foldChild({
  update: DatePicker.update,
  read: (model: Model) => Option.some(model.windowPicker),
  write: (model, nextWindowPicker) =>
    modifyFields(model, { windowPicker: () => nextWindowPicker }),
  toParentMessage: message => Message.GotWindowPickerMessage({ message }),
  foldOutMessage: foldDateOutMessage((model, maybeDate) =>
    modifyFields(model, { maybeWindowDate: () => maybeDate }),
  ),
})

const foldStatePicker = Update.foldChildAt({
  update: DatePicker.update,
  readAt: (model: Model, stateId: StateId) =>
    Record.get(model.statePickers, stateId),
  writeAt: (model, stateId, nextStatePicker) =>
    modifyFields(model, {
      statePickers: Record.set(stateId, nextStatePicker),
    }),
  toParentMessage: (stateId, message) =>
    Message.GotStatePickerMessage({ stateId, message }),
  foldOutMessage: stateId =>
    foldDateOutMessage((model, maybeDate) =>
      modifyFields(model, {
        stateDates: Option.match(maybeDate, {
          onNone: () => Record.remove(stateId),
          onSome: date => Record.set(stateId, date),
        }),
      }),
    ),
})

const foldReminderPicker = Update.foldChild({
  update: DatePicker.update,
  read: (model: Model) => Option.some(model.reminderPicker),
  write: (model, nextReminderPicker) =>
    modifyFields(model, { reminderPicker: () => nextReminderPicker }),
  toParentMessage: message => Message.GotReminderPickerMessage({ message }),
  foldOutMessage: foldDateOutMessage((model, maybeDate) =>
    modifyFields(model, {
      maybeReminderDate: () => maybeDate,
      reminderStatus: () => ReminderStatus.Drafting(),
    }),
  ),
})

const foldRepeatListbox = Update.foldChild({
  update: RepeatListbox.update,
  read: (model: Model) => Option.some(model.repeatListbox),
  write: (model, nextRepeatListbox) =>
    modifyFields(model, { repeatListbox: () => nextRepeatListbox }),
  toParentMessage: message => Message.GotRepeatListboxMessage({ message }),
  foldOutMessage: Listbox.OutMessage.match<
    Update.Step<Model, Message>,
    Listbox.OutMessage<Repeat>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          repeat: () => value,
          reminderStatus: () => ReminderStatus.Drafting(),
        }),
      }),
  }),
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotBasicPickerMessage: ({ message }) => foldBasicPicker(model, message),

    ClickedClearBasicDate: () => foldBasicPickerClear(model),

    GotWindowPickerMessage: ({ message }) => foldWindowPicker(model, message),

    GotStatePickerMessage: ({ stateId, message }) =>
      foldStatePicker(model, stateId, message),

    GotReminderPickerMessage: ({ message }) =>
      foldReminderPicker(model, message),

    GotRepeatListboxMessage: ({ message }) => foldRepeatListbox(model, message),

    ClickedSetReminder: () => ({
      model: modifyFields(model, {
        reminderStatus: () =>
          Option.match(model.maybeReminderDate, {
            onNone: () => ReminderStatus.Drafting(),
            onSome: date => ReminderStatus.Set({ date, repeat: model.repeat }),
          }),
      }),
    }),
  })

// VIEW

const FIELD_CLASS_NAME = 'grid w-56 gap-2'

const LABEL_CLASS_NAME =
  'flex items-center gap-2 text-xs/relaxed leading-none font-medium select-none'

const CAPTION_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const field = (
  label: string,
  triggerId: string,
  control: Html,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class(FIELD_CLASS_NAME)],
    [h.label([h.For(triggerId), h.Class(LABEL_CLASS_NAME)], [label]), control],
  )

const datePickerField = (
  label: string,
  slotId: string,
  picker: DatePicker.Model,
  maybeDate: Option.Option<Dates.CalendarDate>,
  toParentMessage: (message: DatePicker.Message) => Message,
  options: Partial<DatePicker.ViewInputs>,
  h: HtmlBuilder<Message>,
): Html =>
  field(
    label,
    DatePicker.triggerId(picker.id),
    h.submodel({
      slotId,
      model: picker,
      view: DatePicker.view,
      viewInputs: { maybeSelectedDate: maybeDate, ...options },
      toParentMessage,
    }),
    h,
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-end gap-2')],
    [
      datePickerField(
        'Due date',
        'basic-picker',
        model.basicPicker,
        model.maybeBasicDate,
        message => Message.GotBasicPickerMessage({ message }),
        {},
        h,
      ),
      Button.view(
        {
          onClick: Message.ClickedClearBasicDate(),
          variant: 'ghost',
          isDisabled: Option.isNone(model.maybeBasicDate),
          children: ['Clear'],
        },
        h,
      ),
    ],
  )

const constraintsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid gap-2')],
    [
      datePickerField(
        'Pickup date',
        'window-picker',
        model.windowPicker,
        model.maybeWindowDate,
        message => Message.GotWindowPickerMessage({ message }),
        { placeholder: 'Pick a day this month' },
        h,
      ),
      h.p(
        [h.Class(CAPTION_CLASS_NAME)],
        ['From tomorrow, for 30 days. Closed on Sundays.'],
      ),
    ],
  )

const statePicker = (
  model: Model,
  stateId: StateId,
  label: string,
  options: Partial<DatePicker.ViewInputs>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(Record.get(model.statePickers, stateId), {
    onNone: () => h.empty,
    onSome: pickerModel =>
      datePickerField(
        label,
        `state-picker-${stateId}`,
        pickerModel,
        Record.get(model.stateDates, stateId),
        message => Message.GotStatePickerMessage({ stateId, message }),
        options,
        h,
      ),
  })

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap items-start justify-center gap-4')],
    [
      statePicker(model, 'disabled', 'Disabled', { isDisabled: true }, h),
      statePicker(model, 'invalid', 'Invalid', { isInvalid: true }, h),
      statePicker(model, 'animated', 'Animated', {}, h),
    ],
  )

const reminderSummary = ReminderStatus.match({
  Drafting: () => 'Pick a day.',
  Set: ({ date, repeat }) =>
    `Reminder set for ${date.day}/${date.month}. Repeats: ${repeat}.`,
})

const composeDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-80',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Follow-up reminder'] }, h),
              Card.description(
                {
                  children: ['Whatsabi nudges you if Marcos has not replied.'],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'grid gap-3',
            children: [
              datePickerField(
                'Remind me on',
                'reminder-picker',
                model.reminderPicker,
                model.maybeReminderDate,
                message => Message.GotReminderPickerMessage({ message }),
                {},
                h,
              ),
              field(
                'Repeat',
                Listbox.buttonId(model.repeatListbox.id),
                h.submodel({
                  slotId: 'repeat-listbox',
                  model: model.repeatListbox,
                  view: RepeatListbox.view,
                  viewInputs: {
                    items: Repeat.literals,
                    maybeSelectedValue: Option.some(model.repeat),
                    itemToContent: repeat => h.span([], [repeat]),
                    maybeButtonContent: Option.some(h.span([], [model.repeat])),
                    className: 'w-full',
                    buttonClassName: 'w-full',
                  },
                  toParentMessage: message =>
                    Message.GotRepeatListboxMessage({ message }),
                }),
                h,
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'justify-between gap-2',
            children: [
              h.p(
                [h.Class(CAPTION_CLASS_NAME)],
                [reminderSummary(model.reminderStatus)],
              ),
              Button.view(
                {
                  onClick: Message.ClickedSetReminder(),
                  isDisabled: Option.isNone(model.maybeReminderDate),
                  children: ['Set reminder'],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Date Picker.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('constraints', () => constraintsDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('compose', () => composeDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
