import { Array, Effect, Match, Option, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import * as Dates from 'foldkit/calendar'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Button, Calendar, Card } from '@whatsabi/ui'

// DOMAIN

const TimeSlot = Schema.Literals(['09:00', '12:30', '18:00'])
type TimeSlot = typeof TimeSlot.Type

const SHORTCUTS: ReadonlyArray<
  Readonly<{ label: string; daysFromToday: number }>
> = [
  { label: 'Today', daysFromToday: 0 },
  { label: 'Tomorrow', daysFromToday: 1 },
  { label: 'In a week', daysFromToday: 7 },
]

const ScheduleStatus = defineTaggedUnion({
  Drafting: {},
  Scheduled: { date: Dates.CalendarDate, slot: TimeSlot },
})
type ScheduleStatus = typeof ScheduleStatus.Type

const SCHEDULING_WINDOW_IN_DAYS = 45

const formatDate = (
  calendar: Calendar.Model,
  date: Dates.CalendarDate,
): string => Dates.formatLong(date, calendar.locale)

// MODEL

export const Model = Schema.Struct({
  basicCalendar: Calendar.Model,
  maybeBasicDate: Schema.Option(Dates.CalendarDate),
  windowCalendar: Calendar.Model,
  maybeWindowDate: Schema.Option(Dates.CalendarDate),
  shortcutCalendar: Calendar.Model,
  maybeShortcutDate: Schema.Option(Dates.CalendarDate),
  scheduleCalendar: Calendar.Model,
  maybeScheduleDate: Schema.Option(Dates.CalendarDate),
  maybeScheduleSlot: Schema.Option(TimeSlot),
  scheduleStatus: ScheduleStatus,
})
export type Model = typeof Model.Type

export const init = (): Model => {
  const today = Effect.runSync(Dates.today.local)
  const lastBookableDay = Dates.addDays(today, SCHEDULING_WINDOW_IN_DAYS)

  return {
    basicCalendar: Calendar.init({ id: 'calendar-basic', today }),
    maybeBasicDate: Option.none(),
    windowCalendar: Calendar.init({
      id: 'calendar-window',
      today,
      minDate: today,
      maxDate: lastBookableDay,
      disabledDaysOfWeek: ['Saturday', 'Sunday'],
      disabledDates: [Dates.addDays(today, 3)],
    }),
    maybeWindowDate: Option.none(),
    shortcutCalendar: Calendar.init({ id: 'calendar-shortcut', today }),
    maybeShortcutDate: Option.none(),
    scheduleCalendar: Calendar.init({
      id: 'calendar-schedule',
      today,
      minDate: today,
    }),
    maybeScheduleDate: Option.none(),
    maybeScheduleSlot: Option.none(),
    scheduleStatus: ScheduleStatus.Drafting(),
  }
}

// MESSAGE

export const Message = defineMessageUnion({
  GotBasicCalendarMessage: { message: Calendar.Message },
  GotWindowCalendarMessage: { message: Calendar.Message },
  GotShortcutCalendarMessage: { message: Calendar.Message },
  GotScheduleCalendarMessage: { message: Calendar.Message },
  ClickedShortcut: { daysFromToday: Schema.Int },
  ClickedTimeSlot: { slot: TimeSlot },
  ClickedSchedule: {},
})
export type Message = typeof Message.Type

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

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

const foldWindowCalendar = Update.foldChild({
  update: Calendar.update,
  read: (model: Model) => Option.some(model.windowCalendar),
  write: (model, nextWindowCalendar) =>
    modifyFields(model, { windowCalendar: () => nextWindowCalendar }),
  toParentMessage: message => Message.GotWindowCalendarMessage({ message }),
  foldOutMessage: Calendar.OutMessage.match<Update.Step<Model, Message>>({
    SelectedDate:
      ({ date }) =>
      model => ({
        model: modifyFields(model, {
          maybeWindowDate: () => Option.some(date),
        }),
      }),
    ChangedViewMonth: () => model => ({ model }),
  }),
})

const foldShortcutOutMessage = Calendar.OutMessage.match<
  Update.Step<Model, Message>
>({
  SelectedDate:
    ({ date }) =>
    model => ({
      model: modifyFields(model, {
        maybeShortcutDate: () => Option.some(date),
      }),
    }),
  ChangedViewMonth: () => model => ({ model }),
})

const foldShortcutCalendar = Update.foldChild({
  update: Calendar.update,
  read: (model: Model) => Option.some(model.shortcutCalendar),
  write: (model, nextShortcutCalendar) =>
    modifyFields(model, { shortcutCalendar: () => nextShortcutCalendar }),
  toParentMessage: message => Message.GotShortcutCalendarMessage({ message }),
  foldOutMessage: foldShortcutOutMessage,
})

const foldShortcutSelectDate = Update.foldChild({
  update: Calendar.selectDate,
  read: (model: Model) => Option.some(model.shortcutCalendar),
  write: (model, nextShortcutCalendar) =>
    modifyFields(model, { shortcutCalendar: () => nextShortcutCalendar }),
  toParentMessage: message => Message.GotShortcutCalendarMessage({ message }),
  foldOutMessage: foldShortcutOutMessage,
})

const foldScheduleCalendar = Update.foldChild({
  update: Calendar.update,
  read: (model: Model) => Option.some(model.scheduleCalendar),
  write: (model, nextScheduleCalendar) =>
    modifyFields(model, { scheduleCalendar: () => nextScheduleCalendar }),
  toParentMessage: message => Message.GotScheduleCalendarMessage({ message }),
  foldOutMessage: Calendar.OutMessage.match<Update.Step<Model, Message>>({
    SelectedDate:
      ({ date }) =>
      model => ({
        model: modifyFields(model, {
          maybeScheduleDate: () => Option.some(date),
          scheduleStatus: () => ScheduleStatus.Drafting(),
        }),
      }),
    ChangedViewMonth: () => model => ({ model }),
  }),
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotBasicCalendarMessage: ({ message }) => foldBasicCalendar(model, message),

    GotWindowCalendarMessage: ({ message }) =>
      foldWindowCalendar(model, message),

    GotShortcutCalendarMessage: ({ message }) =>
      foldShortcutCalendar(model, message),

    ClickedShortcut: ({ daysFromToday }) =>
      foldShortcutSelectDate(
        model,
        Dates.addDays(model.shortcutCalendar.today, daysFromToday),
      ),

    GotScheduleCalendarMessage: ({ message }) =>
      foldScheduleCalendar(model, message),

    ClickedTimeSlot: ({ slot }) => ({
      model: modifyFields(model, {
        maybeScheduleSlot: () => Option.some(slot),
        scheduleStatus: () => ScheduleStatus.Drafting(),
      }),
    }),

    ClickedSchedule: () => ({
      model: modifyFields(model, {
        scheduleStatus: () =>
          Option.match(
            Option.all({
              date: model.maybeScheduleDate,
              slot: model.maybeScheduleSlot,
            }),
            {
              onNone: () => ScheduleStatus.Drafting(),
              onSome: choice => ScheduleStatus.Scheduled(choice),
            },
          ),
      }),
    }),
  })

// VIEW

const CAPTION_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const caption = (
  calendar: Calendar.Model,
  maybeDate: Option.Option<Dates.CalendarDate>,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [h.Class(CAPTION_CLASS_NAME)],
    [
      Option.match(maybeDate, {
        onNone: () => 'Pick a day.',
        onSome: date => `Selected ${formatDate(calendar, date)}.`,
      }),
    ],
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid justify-items-center gap-2')],
    [
      h.submodel({
        slotId: 'basic-calendar',
        model: model.basicCalendar,
        view: Calendar.view,
        viewInputs: {
          maybeSelectedDate: model.maybeBasicDate,
          className: 'rounded-lg ring-1 ring-foreground/10',
        },
        toParentMessage: message =>
          Message.GotBasicCalendarMessage({ message }),
      }),
      caption(model.basicCalendar, model.maybeBasicDate, h),
    ],
  )

const constraintsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid justify-items-center gap-2')],
    [
      h.submodel({
        slotId: 'window-calendar',
        model: model.windowCalendar,
        view: Calendar.view,
        viewInputs: {
          maybeSelectedDate: model.maybeWindowDate,
          className: 'rounded-lg ring-1 ring-foreground/10',
        },
        toParentMessage: message =>
          Message.GotWindowCalendarMessage({ message }),
      }),
      caption(model.windowCalendar, model.maybeWindowDate, h),
    ],
  )

const shortcutsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid justify-items-center gap-3')],
    [
      h.ul(
        [h.Class('flex gap-2')],
        Array.map(SHORTCUTS, ({ label, daysFromToday }) =>
          h.keyed('li')(
            label,
            [],
            [
              Button.view(
                {
                  onClick: Message.ClickedShortcut({ daysFromToday }),
                  variant: 'outline',
                  size: 'sm',
                  children: [label],
                },
                h,
              ),
            ],
          ),
        ),
      ),
      h.submodel({
        slotId: 'shortcut-calendar',
        model: model.shortcutCalendar,
        view: Calendar.view,
        viewInputs: {
          maybeSelectedDate: model.maybeShortcutDate,
          className: 'rounded-lg ring-1 ring-foreground/10',
        },
        toParentMessage: message =>
          Message.GotShortcutCalendarMessage({ message }),
      }),
      caption(model.shortcutCalendar, model.maybeShortcutDate, h),
    ],
  )

const scheduleSummary = ScheduleStatus.match({
  Drafting: () => 'Pick a day and a time.',
  Scheduled: ({ date, slot }) =>
    `Scheduled for ${date.day}/${date.month} at ${slot}.`,
})

const composeDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-fit',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Schedule message'] }, h),
              Card.description(
                { children: ['Send "Happy birthday, Ana" later.'] },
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
              h.submodel({
                slotId: 'schedule-calendar',
                model: model.scheduleCalendar,
                view: Calendar.view,
                viewInputs: {
                  maybeSelectedDate: model.maybeScheduleDate,
                  className: 'w-[calc(var(--cell-size)*7)] p-0',
                },
                toParentMessage: message =>
                  Message.GotScheduleCalendarMessage({ message }),
              }),
              h.ul(
                [h.Class('flex gap-2')],
                Array.map(TimeSlot.literals, slot =>
                  h.keyed('li')(
                    slot,
                    [h.Class('flex-1')],
                    [
                      Button.view(
                        {
                          onClick: Message.ClickedTimeSlot({ slot }),
                          variant: Option.contains(
                            model.maybeScheduleSlot,
                            slot,
                          )
                            ? 'default'
                            : 'outline',
                          size: 'sm',
                          className: 'w-full',
                          children: [slot],
                        },
                        h,
                      ),
                    ],
                  ),
                ),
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
                [scheduleSummary(model.scheduleStatus)],
              ),
              Button.view(
                {
                  onClick: Message.ClickedSchedule(),
                  isDisabled:
                    Option.isNone(model.maybeScheduleDate) ||
                    Option.isNone(model.maybeScheduleSlot),
                  children: ['Schedule'],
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
    [`There is no "${demo}" demo for Calendar.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('constraints', () => constraintsDemo(model, h)),
      Match.when('shortcuts', () => shortcutsDemo(model, h)),
      Match.when('compose', () => composeDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
