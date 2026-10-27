import { Array, Effect, Option, Schema, String, pipe } from 'effect'
import { Submodel, Update } from 'foldkit'
import * as Dates from 'foldkit/calendar'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import {
  Button,
  Card,
  DatePicker,
  Icon,
  Item,
  Label,
  Listbox,
  Select,
  Separator,
  Textarea,
} from '@robotina/ui'

// DOMAIN

const SCHEDULE_WINDOW_IN_DAYS = 30

const SLOT_INTERVAL_IN_MINUTES = 15

const SLOTS_PER_DAY = (24 * 60) / SLOT_INTERVAL_IN_MINUTES

const DEFAULT_TIME = '09:00'

const Repeat = Schema.Literals(['Never', 'Daily', 'Weekdays', 'Weekly'])
type Repeat = typeof Repeat.Type

const REPEATS: ReadonlyArray<Repeat> = Repeat.literals

const REPEAT_PHRASES: Readonly<Record<Repeat, string>> = {
  Never: '',
  Daily: ', daily',
  Weekdays: ', on weekdays',
  Weekly: ', weekly',
}

const twoDigits = (value: number): string => `${value < 10 ? '0' : ''}${value}`

const TIME_SLOTS: ReadonlyArray<string> = Array.makeBy(SLOTS_PER_DAY, slot => {
  const minutes = slot * SLOT_INTERVAL_IN_MINUTES

  return `${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`
})

const SHORT_DAY_FORMAT: Dates.DateFormat = [
  Dates.DatePart.ShortDayName(),
  Dates.DatePart.LiteralText({ text: ' ' }),
  Dates.DatePart.DayNumber(),
  Dates.DatePart.LiteralText({ text: ' ' }),
  Dates.DatePart.ShortMonthName(),
]

const formatDay = (date: Dates.CalendarDate): string =>
  Dates.format(date, Dates.defaultEnglishLocale, SHORT_DAY_FORMAT)

const describeWhen = (
  date: Dates.CalendarDate,
  time: string,
  repeat: Repeat,
): string => `${formatDay(date)} at ${time}${REPEAT_PHRASES[repeat]}`

const isBlank = (text: string): boolean =>
  pipe(text, String.trim, String.isEmpty)

const TimeListbox = Listbox.create()

// MODEL

const ScheduledMessage = Schema.Struct({
  id: Schema.Number,
  text: Schema.String,
  date: Dates.CalendarDate,
  time: Schema.String,
  repeat: Repeat,
})
type ScheduledMessage = typeof ScheduledMessage.Type

export const Model = Schema.Struct({
  datePicker: DatePicker.Model,
  maybeDate: Schema.Option(Dates.CalendarDate),
  timeListbox: Listbox.Model,
  time: Schema.String,
  repeat: Repeat,
  message: Schema.String,
  scheduledMessages: Schema.Array(ScheduledMessage),
  nextScheduledId: Schema.Number,
})
export type Model = typeof Model.Type

export const init = (): Model => {
  const today = Effect.runSync(Dates.today.local)
  const tomorrow = Dates.addDays(today, 1)

  return {
    datePicker: DatePicker.init({
      id: 'schedule-message-date',
      today,
      initialViewDate: tomorrow,
      minDate: today,
      maxDate: Dates.addDays(today, SCHEDULE_WINDOW_IN_DAYS),
    }),
    maybeDate: Option.some(tomorrow),
    timeListbox: Listbox.init({ id: 'schedule-message-time' }),
    time: DEFAULT_TIME,
    repeat: 'Never',
    message: '',
    scheduledMessages: [
      {
        id: 1,
        text: 'Happy birthday, Ana!',
        date: Dates.addDays(today, 3),
        time: '08:00',
        repeat: 'Never',
      },
    ],
    nextScheduledId: 2,
  }
}

// MESSAGE

export const Message = defineMessageUnion({
  GotDatePickerMessage: { message: DatePicker.Message },
  GotTimeListboxMessage: { message: Listbox.Message },
  SelectedRepeat: { value: Schema.String },
  UpdatedMessage: { value: Schema.String },
  ClickedSchedule: {},
  ClickedRemoveScheduled: { id: Schema.Number },
})
export type Message = typeof Message.Type

// UPDATE

const foldDatePicker = Update.foldChild({
  update: DatePicker.update,
  read: (model: Model) => Option.some(model.datePicker),
  write: (model, nextDatePicker) =>
    modifyFields(model, { datePicker: () => nextDatePicker }),
  toParentMessage: message => Message.GotDatePickerMessage({ message }),
  foldOutMessage: DatePicker.OutMessage.match<Update.Step<Model, Message>>({
    SelectedDate:
      ({ date }) =>
      model => ({
        model: modifyFields(model, { maybeDate: () => Option.some(date) }),
      }),
    ClearedDate: () => model => ({
      model: modifyFields(model, { maybeDate: () => Option.none() }),
    }),
    ChangedViewMonth: () => model => ({ model }),
  }),
})

const foldTimeListbox = Update.foldChild({
  update: TimeListbox.update,
  read: (model: Model) => Option.some(model.timeListbox),
  write: (model, nextTimeListbox) =>
    modifyFields(model, { timeListbox: () => nextTimeListbox }),
  toParentMessage: message => Message.GotTimeListboxMessage({ message }),
  foldOutMessage: Listbox.OutMessage.match<
    Update.Step<Model, Message>,
    Listbox.OutMessage<string>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, { time: () => value }),
      }),
  }),
})

const canSchedule = (model: Model): boolean =>
  Option.isSome(model.maybeDate) && !isBlank(model.message)

const schedule = (model: Model, date: Dates.CalendarDate): Model =>
  modifyFields(model, {
    message: () => '',
    scheduledMessages: scheduledMessages =>
      Array.append(scheduledMessages, {
        id: model.nextScheduledId,
        text: String.trim(model.message),
        date,
        time: model.time,
        repeat: model.repeat,
      }),
    nextScheduledId: nextScheduledId => nextScheduledId + 1,
  })

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotDatePickerMessage: ({ message }) => foldDatePicker(model, message),

    GotTimeListboxMessage: ({ message }) => foldTimeListbox(model, message),

    SelectedRepeat: ({ value }) => ({
      model: Option.match(Schema.decodeUnknownOption(Repeat)(value), {
        onNone: () => model,
        onSome: repeat => modifyFields(model, { repeat: () => repeat }),
      }),
    }),

    UpdatedMessage: ({ value }) => ({
      model: modifyFields(model, { message: () => value }),
    }),

    ClickedSchedule: () => ({
      model: Option.match(model.maybeDate, {
        onNone: () => model,
        onSome: date => (canSchedule(model) ? schedule(model, date) : model),
      }),
    }),

    ClickedRemoveScheduled: ({ id }) => ({
      model: modifyFields(model, {
        scheduledMessages: Array.filter(
          scheduledMessage => scheduledMessage.id !== id,
        ),
      }),
    }),
  })

// VIEW

const field = (
  label: string,
  controlId: string,
  control: Html,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('grid min-w-0 gap-2')],
    [
      Label.view({ attributes: [h.For(controlId)], children: [label] }, h),
      control,
    ],
  )

const dateField = (model: Model, h: HtmlBuilder<Message>): Html =>
  field(
    'Date',
    DatePicker.triggerId(model.datePicker.id),
    h.submodel({
      slotId: 'schedule-message-date',
      model: model.datePicker,
      view: DatePicker.view,
      viewInputs: {
        maybeSelectedDate: model.maybeDate,
        placeholder: 'Pick a day',
        formatDate: formatDay,
      },
      toParentMessage: message => Message.GotDatePickerMessage({ message }),
    }),
    h,
  )

const timeField = (model: Model, h: HtmlBuilder<Message>): Html =>
  field(
    'Time',
    Listbox.buttonId(model.timeListbox.id),
    h.submodel({
      slotId: 'schedule-message-time',
      model: model.timeListbox,
      view: TimeListbox.view,
      viewInputs: {
        items: TIME_SLOTS,
        maybeSelectedValue: Option.some(model.time),
        itemToContent: slot => h.span([], [slot]),
        maybeButtonContent: Option.some(h.span([], [model.time])),
        className: 'w-full',
        buttonClassName: 'w-full',
        itemsClassName: 'max-h-60',
      },
      toParentMessage: message => Message.GotTimeListboxMessage({ message }),
    }),
    h,
  )

const summary = (model: Model): string =>
  Option.match(model.maybeDate, {
    onNone: () => 'Pick a day to schedule the message.',
    onSome: date => `Sends ${describeWhen(date, model.time, model.repeat)}`,
  })

const scheduledItem = (
  scheduledMessage: ScheduledMessage,
  h: HtmlBuilder<Message>,
): Html =>
  Item.view(
    {
      key: `${scheduledMessage.id}`,
      variant: 'outline',
      size: 'xs',
      isListItem: true,
      children: [
        Item.content(
          {
            children: [
              Item.title({ children: [scheduledMessage.text] }, h),
              Item.description(
                {
                  children: [
                    describeWhen(
                      scheduledMessage.date,
                      scheduledMessage.time,
                      scheduledMessage.repeat,
                    ),
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Item.actions(
          {
            children: [
              Button.view(
                {
                  variant: 'ghost',
                  size: 'icon-xs',
                  onClick: Message.ClickedRemoveScheduled({
                    id: scheduledMessage.id,
                  }),
                  attributes: [h.AriaLabel(`Remove ${scheduledMessage.text}`)],
                  children: [Icon.x('')],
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

const scheduledList = (model: Model, h: HtmlBuilder<Message>): Html =>
  Array.match(model.scheduledMessages, {
    onEmpty: () => h.empty,
    onNonEmpty: scheduledMessages =>
      Card.content(
        {
          className: 'flex flex-col gap-3',
          children: [
            Separator.view({}, h),
            h.p([h.Class('text-xs/relaxed font-medium')], ['Scheduled']),
            Item.group(
              {
                className: 'gap-2',
                children: Array.map(scheduledMessages, scheduledMessage =>
                  scheduledItem(scheduledMessage, h),
                ),
              },
              h,
            ),
          ],
        },
        h,
      ),
  })

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      className: 'w-full',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Schedule a message'] }, h),
              Card.description(
                {
                  children: ['Pick a day and a time within the next 30 days.'],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-4',
            children: [
              h.div(
                [h.Class('grid grid-cols-2 gap-3')],
                [dateField(model, h), timeField(model, h)],
              ),
              Select.view(
                {
                  id: 'schedule-message-repeat',
                  value: model.repeat,
                  onChange: value => Message.SelectedRepeat({ value }),
                  label: ['Repeat'],
                  children: Array.map(REPEATS, repeat =>
                    Select.option({ value: repeat, children: [repeat] }, h),
                  ),
                },
                h,
              ),
              Textarea.view(
                {
                  id: 'schedule-message-text',
                  value: model.message,
                  onInput: value => Message.UpdatedMessage({ value }),
                  placeholder: 'Happy birthday, Ana!',
                  label: ['Message'],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'flex-wrap justify-between gap-2',
            children: [
              h.p(
                [
                  h.Class(
                    'min-w-0 flex-1 text-xs/relaxed text-muted-foreground',
                  ),
                ],
                [summary(model)],
              ),
              Button.view(
                {
                  onClick: Message.ClickedSchedule(),
                  isDisabled: !canSchedule(model),
                  children: ['Schedule'],
                },
                h,
              ),
            ],
          },
          h,
        ),
        scheduledList(model, h),
      ],
    },
    h,
  ),
)
