import { Match } from 'effect'
import { Submodel } from 'foldkit'
import type { ChildAttribute, Html, HtmlBuilder } from 'foldkit/html'

import { Calendar as FoldkitCalendar } from '@foldkit/ui'

import * as Button from './button'
import { cn } from './cn'
import * as Icon from './icon'

/**
 * Calendar: the shadcn Mira calendar over Foldkit's `Calendar` Submodel.
 *
 * The Model, Messages, `init` and the update helpers are Foldkit's own; this
 * module replaces the view. Foldkit hands the view an attribute bundle per
 * mode (days, months, years) and puts the state hooks on each grid cell, so
 * the day button reads them through the `group/day` marker: `data-selected`
 * fills it with the primary colour, `data-today` tints the cell,
 * `data-outside-month` and `data-disabled` dim it, and `data-focused` rings
 * the keyboard cursor while the grid has focus. The parent owns the selected
 * date and passes it as `maybeSelectedDate`.
 *
 * `toView` is the same renderer as a function, for a `DatePicker` or any
 * consumer that renders the attribute bundle itself.
 *
 *   h.submodel({ slotId, model, view: Calendar.view, viewInputs: { maybeSelectedDate }, toParentMessage })
 */

export {
  Model,
  Message,
  OutMessage,
  ViewMode,
  init,
  update,
  selectDate,
  focusDate,
  reflectMinDate,
  reflectMaxDate,
  reflectDisabledDates,
  reflectDisabledDaysOfWeek,
  dropToDays,
  FocusGrid,
  type CalendarAttributes,
  type ChangedViewMonth,
  type InitConfig,
  type SelectedDate,
  type ViewLabels,
} from '@foldkit/ui/calendar'

const ROOT_CLASS_NAME =
  'group/calendar flex w-[calc(var(--cell-size)*7+--spacing(6))] flex-col gap-4 bg-background p-3 [--cell-radius:var(--radius-md)] [--cell-size:--spacing(6)] in-data-[slot=card-content]:bg-transparent in-data-[slot=popover-content]:bg-transparent'

const HEADER_CLASS_NAME =
  'flex h-(--cell-size) w-full items-center justify-between'

const NAV_BUTTON_CLASS_NAME = Button.className({
  variant: 'ghost',
  size: 'icon',
  className: 'size-(--cell-size) p-0 select-none',
})

const HEADING_BUTTON_CLASS_NAME = Button.className({
  variant: 'ghost',
  className:
    'h-(--cell-size) min-w-0 rounded-(--cell-radius) px-2 text-sm font-medium select-none',
})

const HEADING_CLASS_NAME =
  'min-w-0 flex-1 text-center text-sm font-medium select-none'

const DAYS_GRID_CLASS_NAME = 'flex w-full flex-col outline-none'

const WEEKDAYS_CLASS_NAME = 'flex'

const WEEKDAY_CLASS_NAME =
  'flex-1 rounded-(--cell-radius) text-center text-[0.8rem] font-normal text-muted-foreground select-none'

const WEEK_CLASS_NAME = 'mt-2 flex w-full'

const PICKER_GRID_CLASS_NAME =
  'grid h-52 w-full grid-cols-3 grid-rows-4 gap-1 outline-none'

const CELL_STATE_CLASS_NAME =
  'data-today:bg-muted data-today:text-foreground data-disabled:text-muted-foreground data-disabled:opacity-50'

const DAY_CELL_CLASS_NAME = cn(
  'group/day relative aspect-square h-full w-full rounded-(--cell-radius) p-0 text-center select-none data-outside-month:text-muted-foreground',
  CELL_STATE_CLASS_NAME,
)

const PICKER_CELL_CLASS_NAME = cn(
  'group/day relative h-full w-full rounded-(--cell-radius) p-0 text-center select-none',
  CELL_STATE_CLASS_NAME,
)

const CELL_BUTTON_CLASS_NAME =
  'relative isolate z-10 flex flex-col gap-1 border-0 leading-none font-normal group-data-focused/day:relative group-data-focused/day:z-10 group-data-focused/day:border-ring group-data-focused/day:ring-[3px] group-data-focused/day:ring-ring/50 group-data-selected/day:bg-primary group-data-selected/day:text-primary-foreground group-data-selected/day:hover:bg-primary group-data-selected/day:hover:text-primary-foreground group-data-disabled/day:pointer-events-none dark:hover:text-foreground [&>span]:text-xs [&>span]:opacity-70'

const DAY_BUTTON_CLASS_NAME = Button.className({
  variant: 'ghost',
  size: 'icon',
  className: cn(
    'aspect-square size-auto w-full min-w-(--cell-size)',
    CELL_BUTTON_CLASS_NAME,
  ),
})

const PICKER_BUTTON_CLASS_NAME = Button.className({
  variant: 'ghost',
  className: cn('size-auto h-full w-full', CELL_BUTTON_CLASS_NAME),
})

const navButton = <Message>(
  attributes: ReadonlyArray<ChildAttribute>,
  icon: Html,
  h: HtmlBuilder<Message>,
): Html => h.button([...attributes, h.Class(NAV_BUTTON_CLASS_NAME)], [icon])

const headingButton = <Message>(
  heading: Readonly<{ id: string; text: string }>,
  attributes: ReadonlyArray<ChildAttribute>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex min-w-0 flex-1 justify-center')],
    [
      h.button(
        [h.Id(heading.id), ...attributes, h.Class(HEADING_BUTTON_CLASS_NAME)],
        [h.span([h.Class('truncate')], [heading.text])],
      ),
    ],
  )

const daysView = <Message>(
  days: FoldkitCalendar.DaysModeAttributes,
  className: string | undefined,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [...days.root, h.Class(cn(ROOT_CLASS_NAME, className))],
    [
      h.div(
        [h.Class(HEADER_CLASS_NAME)],
        [
          navButton(days.previousMonthButton, Icon.chevronLeft('size-4'), h),
          headingButton(days.heading, days.headingButton, h),
          navButton(days.nextMonthButton, Icon.chevronRight('size-4'), h),
        ],
      ),
      h.div(
        [...days.grid, h.Class(DAYS_GRID_CLASS_NAME)],
        [
          h.div(
            [...days.headerRow, h.Class(WEEKDAYS_CLASS_NAME)],
            days.columnHeaders.map(header =>
              h.div(
                [...header.attributes, h.Class(WEEKDAY_CLASS_NAME)],
                [header.name],
              ),
            ),
          ),
          ...days.weeks.map(week =>
            h.div(
              [...week.attributes, h.Class(WEEK_CLASS_NAME)],
              week.cells.map(cell =>
                h.div(
                  [...cell.cellAttributes, h.Class(DAY_CELL_CLASS_NAME)],
                  [
                    h.button(
                      [
                        ...cell.buttonAttributes,
                        h.Class(DAY_BUTTON_CLASS_NAME),
                      ],
                      [cell.label],
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    ],
  )

const monthsView = <Message>(
  months: FoldkitCalendar.MonthsModeAttributes,
  className: string | undefined,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [...months.root, h.Class(cn(ROOT_CLASS_NAME, className))],
    [
      h.div(
        [h.Class(HEADER_CLASS_NAME)],
        [headingButton(months.heading, months.headingButton, h)],
      ),
      h.div(
        [...months.grid, h.Class(PICKER_GRID_CLASS_NAME)],
        months.cells.map(cell =>
          h.div(
            [...cell.cellAttributes, h.Class(PICKER_CELL_CLASS_NAME)],
            [
              h.button(
                [...cell.buttonAttributes, h.Class(PICKER_BUTTON_CLASS_NAME)],
                [cell.shortLabel],
              ),
            ],
          ),
        ),
      ),
    ],
  )

const yearsView = <Message>(
  years: FoldkitCalendar.YearsModeAttributes,
  className: string | undefined,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [...years.root, h.Class(cn(ROOT_CLASS_NAME, className))],
    [
      h.div(
        [h.Class(HEADER_CLASS_NAME)],
        [
          navButton(years.previousPageButton, Icon.chevronLeft('size-4'), h),
          h.h2(
            [h.Id(years.heading.id), h.Class(HEADING_CLASS_NAME)],
            [years.heading.text],
          ),
          navButton(years.nextPageButton, Icon.chevronRight('size-4'), h),
        ],
      ),
      h.div(
        [...years.grid, h.Class(PICKER_GRID_CLASS_NAME)],
        years.cells.map(cell =>
          h.div(
            [...cell.cellAttributes, h.Class(PICKER_CELL_CLASS_NAME)],
            [
              h.button(
                [...cell.buttonAttributes, h.Class(PICKER_BUTTON_CLASS_NAME)],
                [cell.label],
              ),
            ],
          ),
        ),
      ),
    ],
  )

export type ToViewConfig = Readonly<{ className?: string | undefined }>

/**
 * Renders the attribute bundle Foldkit publishes for the current mode. `view`
 * calls it for you; a `DatePicker` passes it to its embedded calendar.
 */
export const toView = <Message>(
  config: ToViewConfig,
  h: HtmlBuilder<Message>,
) =>
  Match.type<FoldkitCalendar.CalendarAttributes>().pipe(
    Match.tagsExhaustive({
      Days: days => daysView(days, config.className, h),
      Months: months => monthsView(months, config.className, h),
      Years: years => yearsView(years, config.className, h),
    }),
  )

export type ViewInputs = Omit<FoldkitCalendar.ViewInputs, 'toView'> &
  Readonly<{ className?: string }>

export const view = Submodel.defineView<
  FoldkitCalendar.Model,
  FoldkitCalendar.Message,
  ViewInputs
>((model, { className, ...foldkitInputs }, h) =>
  FoldkitCalendar.view(
    model,
    { ...foldkitInputs, toView: toView({ className }, h) },
    h,
  ),
)
