import { Option } from 'effect'
import * as FoldkitCalendar from 'foldkit/calendar'
import type { HtmlBuilder } from 'foldkit/html'
import {
  Command,
  Mount,
  click,
  expect,
  expectOutMessage,
  given,
  role,
  scene,
  selector,
  text,
  within,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import {
  AnchorPopover,
  FocusButton,
  Message as PopoverMessage,
  PortalPopoverBackdrop,
} from '@foldkit/ui/popover'

import * as DatePicker from './datePicker'

const today = FoldkitCalendar.make(2026, 4, 13)

const selectedDate = FoldkitCalendar.make(2026, 4, 20)

const closed = DatePicker.init({ id: 'due', today })

const opened = DatePicker.update(closed, DatePicker.Message.Opened()).model

type Options = Readonly<{
  maybeSelectedDate?: FoldkitCalendar.CalendarDate
  placeholder?: string
  isDisabled?: boolean
  isInvalid?: boolean
  name?: string
}>

const view =
  ({ maybeSelectedDate, ...options }: Options = {}) =>
  (model: DatePicker.Model, h: HtmlBuilder<DatePicker.Message>) =>
    DatePicker.view(
      model,
      {
        maybeSelectedDate: Option.fromNullishOr(maybeSelectedDate),
        ...options,
      },
      h,
    )

const trigger = selector('#due-popover-button')
const panel = selector('#due-popover-panel')
const calendarRoot = selector('#due-calendar')
const hiddenInput = selector('input[type="hidden"]')

const acknowledgeOpen = [
  Mount.resolve(AnchorPopover, PopoverMessage.CompletedAnchorPopover()),
  Mount.resolve(
    PortalPopoverBackdrop,
    PopoverMessage.CompletedPortalPopoverBackdrop(),
  ),
] as const

describe('DatePicker', () => {
  test("the trigger is a Mira input field with Foldkit's attributes", () => {
    scene(
      { update: DatePicker.update, view: view() },
      given(closed),
      expect(trigger).toHaveAttr('aria-expanded', 'false'),
      expect(trigger).toHaveClass('h-7'),
      expect(trigger).toHaveClass('rounded-md'),
      expect(trigger).toHaveClass('border-input'),
      expect(trigger).toHaveClass('bg-input/20'),
      expect(within(trigger, selector('svg'))).toHaveClass('size-3.5'),
      expect(panel).toBeAbsent(),
    )
  })

  test('the placeholder is muted until a date is selected', () => {
    scene(
      { update: DatePicker.update, view: view() },
      given(closed),
      expect(text('Pick a date')).toHaveClass('text-muted-foreground'),
    )

    scene(
      { update: DatePicker.update, view: view({ placeholder: 'Due date' }) },
      given(closed),
      expect(text('Due date')).toExist(),
    )
  })

  test("the selected date is shown in the locale's long format", () => {
    scene(
      {
        update: DatePicker.update,
        view: view({ maybeSelectedDate: selectedDate }),
      },
      given(closed),
      expect(trigger).toContainText('April 20, 2026'),
      expect(text('Pick a date')).toBeAbsent(),
    )
  })

  test('an invalid picker marks the trigger', () => {
    scene(
      { update: DatePicker.update, view: view({ isInvalid: true }) },
      given(closed),
      expect(trigger).toHaveAttr('data-invalid', ''),
      expect(trigger).toHaveAttr('aria-invalid', 'true'),
      expect(trigger).toHaveClass('data-invalid:border-destructive'),
    )
  })

  test('a disabled picker carries the hook', () => {
    scene(
      { update: DatePicker.update, view: view({ isDisabled: true }) },
      given(closed),
      expect(trigger).toHaveAttr('data-disabled', ''),
      expect(trigger).toHaveClass('data-disabled:opacity-50'),
    )
  })

  test('the open panel is a popover surface around the calendar', () => {
    scene(
      {
        update: DatePicker.update,
        view: view({ maybeSelectedDate: selectedDate }),
      },
      given(opened),
      expect(trigger).toHaveAttr('data-open', ''),
      expect(panel).toHaveAttr('data-slot', 'popover-content'),
      expect(panel).toHaveClass('rounded-lg'),
      expect(panel).toHaveClass('bg-popover'),
      expect(panel).toHaveClass('data-closed:opacity-0'),
      expect(calendarRoot).toHaveClass('p-3'),
      expect(role('grid')).toHaveAttr('aria-label', 'Calendar, April 2026'),
      expect(selector('#due-calendar-cell-2026-4-20')).toHaveAttr(
        'data-selected',
        '',
      ),
      ...acknowledgeOpen,
    )
  })

  test('picking a day hands the date to the parent and closes the panel', () => {
    scene(
      { update: DatePicker.update, view: view() },
      given(opened),
      ...acknowledgeOpen,
      click(role('button', { name: 'Tuesday, April 21, 2026' })),
      expectOutMessage(
        DatePicker.OutMessage.SelectedDate({
          date: FoldkitCalendar.make(2026, 4, 21),
        }),
      ),
      Command.resolve(FocusButton, PopoverMessage.CompletedFocusButton()),
      Mount.expectEnded(AnchorPopover, PortalPopoverBackdrop),
      expect(panel).toBeAbsent(),
    )
  })

  test('a name adds a hidden input with the ISO date', () => {
    scene(
      {
        update: DatePicker.update,
        view: view({ maybeSelectedDate: selectedDate, name: 'due' }),
      },
      given(closed),
      expect(hiddenInput).toHaveAttr('name', 'due'),
      expect(hiddenInput).toHaveValue('2026-04-20'),
    )
  })
})
