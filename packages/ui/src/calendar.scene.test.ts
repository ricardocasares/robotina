import { Option } from 'effect'
import * as FoldkitCalendar from 'foldkit/calendar'
import type { HtmlBuilder } from 'foldkit/html'
import {
  Command,
  click,
  expect,
  expectOutMessage,
  given,
  label,
  role,
  scene,
  selector,
  within,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import * as Calendar from './calendar'

const today = FoldkitCalendar.make(2026, 4, 13)

const selectedDate = FoldkitCalendar.make(2026, 4, 20)

const days = Calendar.init({ id: 'cal', today })

const months = Calendar.update(days, Calendar.Message.ClickedHeading()).model

const years = Calendar.update(months, Calendar.Message.ClickedHeading()).model

const cappedDays = Calendar.init({
  id: 'cal',
  today,
  maxDate: FoldkitCalendar.make(2026, 4, 15),
})

type Options = Readonly<{ className?: string }>

const view =
  (options: Options = {}) =>
  (model: Calendar.Model, h: HtmlBuilder<Calendar.Message>) =>
    Calendar.view(
      model,
      { maybeSelectedDate: Option.some(selectedDate), ...options },
      h,
    )

const root = selector('#cal')
const grid = role('grid')
const todayCell = selector('#cal-cell-2026-4-13')
const selectedCell = selector('#cal-cell-2026-4-20')
const outsideCell = selector('#cal-cell-2026-3-29')
const laterCell = selector('#cal-cell-2026-4-21')

describe('Calendar', () => {
  test('the root is a padded surface sized by the cell variable', () => {
    scene(
      { update: Calendar.update, view: view() },
      given(days),
      expect(root).toHaveClass('p-3'),
      expect(root).toHaveClass('w-[calc(var(--cell-size)*7+--spacing(6))]'),
      expect(root).toHaveClass('bg-background'),
      expect(root).toHaveClass('[--cell-size:--spacing(6)]'),
      expect(grid).toHaveAttr('aria-label', 'Calendar, April 2026'),
    )
  })

  test('the days header has ghost navigation and a heading button', () => {
    scene(
      { update: Calendar.update, view: view() },
      given(days),
      expect(label('Previous month')).toHaveClass('size-(--cell-size)'),
      expect(label('Previous month')).toHaveClass('hover:bg-muted'),
      expect(label('Next month')).toHaveClass('size-(--cell-size)'),
      expect(label('Switch to month picker')).toHaveClass('text-sm'),
      expect(label('Switch to month picker')).toContainText('April 2026'),
    )
  })

  test('weekday headings are muted', () => {
    scene(
      { update: Calendar.update, view: view() },
      given(days),
      expect(role('columnheader', { name: 'Monday' })).toHaveClass(
        'text-muted-foreground',
      ),
      expect(role('columnheader', { name: 'Monday' })).toHaveText('Mon'),
    )
  })

  test('day cells carry the state hooks and the classes that read them', () => {
    scene(
      { update: Calendar.update, view: view() },
      given(days),
      expect(todayCell).toHaveAttr('data-today', ''),
      expect(todayCell).toHaveClass('data-today:bg-muted'),
      expect(selectedCell).toHaveAttr('data-selected', ''),
      expect(laterCell).not.toHaveAttr('data-selected'),
      expect(outsideCell).toHaveAttr('data-outside-month', ''),
      expect(outsideCell).toHaveClass(
        'data-outside-month:text-muted-foreground',
      ),
      expect(within(selectedCell, selector('button'))).toHaveClass(
        'group-data-selected/day:bg-primary',
      ),
      expect(within(selectedCell, selector('button'))).toHaveClass(
        'group-data-selected/day:text-primary-foreground',
      ),
      expect(within(selectedCell, selector('button'))).toHaveClass(
        'group-data-selected/day:hover:bg-primary',
      ),
      expect(within(selectedCell, selector('button'))).toHaveText('20'),
    )
  })

  test('dates past the maximum are disabled', () => {
    scene(
      { update: Calendar.update, view: view() },
      given(cappedDays),
      expect(selectedCell).toHaveAttr('data-disabled', ''),
      expect(selectedCell).toHaveClass('data-disabled:opacity-50'),
      expect(within(selectedCell, selector('button'))).toHaveAttr(
        'aria-disabled',
        'true',
      ),
      expect(within(selectedCell, selector('button'))).not.toHaveHandler(
        'click',
      ),
      expect(todayCell).not.toHaveAttr('data-disabled'),
    )
  })

  test('clicking a day hands the date to the parent', () => {
    scene(
      { update: Calendar.update, view: view() },
      given(days),
      click(role('button', { name: 'Tuesday, April 21, 2026' })),
      expectOutMessage(
        Calendar.OutMessage.SelectedDate({
          date: FoldkitCalendar.make(2026, 4, 21),
        }),
      ),
    )
  })

  test('the heading drills into the months grid', () => {
    scene(
      { update: Calendar.update, view: view() },
      given(days),
      click(label('Switch to month picker')),
      Command.resolve(
        Calendar.FocusGrid,
        Calendar.Message.CompletedFocusGrid(),
      ),
      expect(grid).toHaveAttr('aria-label', 'Month picker, 2026'),
      expect(grid).toHaveClass('grid-cols-3'),
      expect(label('Switch to year picker')).toContainText('2026'),
      expect(selector('#cal-cell-month-4')).toHaveAttr('data-selected', ''),
      expect(selector('#cal-cell-month-4')).toHaveAttr('data-today', ''),
      expect(
        within(selector('#cal-cell-month-4'), selector('button')),
      ).toHaveText('Apr'),
    )
  })

  test('the years grid pages through twelve years', () => {
    scene(
      { update: Calendar.update, view: view() },
      given(years),
      expect(grid).toHaveAttr('aria-label', 'Year picker, 2016–2027'),
      expect(selector('#cal-heading')).toHaveText('2016–2027'),
      expect(label('Previous 12 years')).toHaveClass('size-(--cell-size)'),
      expect(selector('#cal-cell-year-2026')).toHaveAttr('data-selected', ''),
      expect(selector('#cal-cell-year-2026')).toHaveAttr('data-today', ''),
    )
  })

  test("the consumer's className lands on the root", () => {
    scene(
      { update: Calendar.update, view: view({ className: 'bg-transparent' }) },
      given(days),
      expect(root).toHaveClass('bg-transparent'),
      expect(root).not.toHaveClass('bg-background'),
    )
  })
})
