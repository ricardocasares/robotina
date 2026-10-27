import { Option } from 'effect'
import { Submodel } from 'foldkit'
import * as FoldkitCalendar from 'foldkit/calendar'
import { childAttributes } from 'foldkit/html'

import { DatePicker as FoldkitDatePicker } from '@foldkit/ui'

import * as Calendar from './calendar'
import { cn } from './cn'
import * as Icon from './icon'
import * as Listbox from './listbox'

/**
 * DatePicker: a date field that opens a Mira calendar, over Foldkit's
 * `DatePicker` Submodel.
 *
 * The Model, Messages, `init` and the update helpers are Foldkit's own; this
 * module replaces the view. Foldkit's date picker has no text input, so the
 * field is its trigger button, styled like Mira's input (`data-open`,
 * `data-disabled`, plus `data-invalid` from `isInvalid`) with a calendar icon at
 * the end. The panel is a popover surface around a `Calendar`, and fades and
 * scales through Foldkit's `data-closed` lifecycle when `init` gets
 * `isAnimated: true`. The parent owns the selected date and passes it as
 * `maybeSelectedDate`.
 *
 *   h.submodel({ slotId, model, view: DatePicker.view, viewInputs: { maybeSelectedDate }, toParentMessage })
 */

export {
  Model,
  Message,
  OutMessage,
  init,
  update,
  open,
  close,
  selectDate,
  clear,
  focusDate,
  reflectMinDate,
  reflectMaxDate,
  reflectDisabledDates,
  reflectDisabledDaysOfWeek,
  triggerId,
  type ChangedViewMonth,
  type ClearedDate,
  type InitConfig,
  type SelectedDate,
} from '@foldkit/ui/datePicker'

const WRAPPER_CLASS_NAME = 'relative w-full'

const TRIGGER_CLASS_NAME =
  'flex h-7 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-input/20 px-2 py-0.5 text-left text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50 data-invalid:border-destructive data-invalid:ring-2 data-invalid:ring-destructive/20 md:text-xs/relaxed dark:bg-input/30 dark:data-invalid:border-destructive/50 dark:data-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0'

const VALUE_CLASS_NAME = 'truncate'

const PLACEHOLDER_CLASS_NAME = 'truncate text-muted-foreground'

const ICON_CLASS_NAME = 'size-3.5 text-muted-foreground'

const PANEL_CLASS_NAME =
  'z-50 w-auto rounded-lg bg-popover p-0 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden transition duration-100 ease-out data-closed:scale-95 data-closed:opacity-0'

const DEFAULT_PLACEHOLDER = 'Pick a date'

type StyledKeys =
  | 'anchor'
  | 'triggerContent'
  | 'toCalendarView'
  | 'className'
  | 'triggerClassName'
  | 'panelClassName'
  | 'backdropClassName'

export type ViewInputs = Omit<FoldkitDatePicker.ViewInputs, StyledKeys> &
  Readonly<{
    anchor?: Listbox.AnchorConfig
    /** Shown in the field while no date is selected. */
    placeholder?: string
    /** Formats the selected date for the field. Defaults to the locale's long format. */
    formatDate?: (date: FoldkitCalendar.CalendarDate) => string
    isInvalid?: boolean
    className?: string
    triggerClassName?: string
    panelClassName?: string
    calendarClassName?: string
  }>

export const view = Submodel.defineView<
  FoldkitDatePicker.Model,
  FoldkitDatePicker.Message,
  ViewInputs
>((model, inputs, h) => {
  const {
    anchor = Listbox.DEFAULT_ANCHOR,
    placeholder = DEFAULT_PLACEHOLDER,
    formatDate = date =>
      FoldkitCalendar.formatLong(date, model.calendar.locale),
    isInvalid = false,
    className,
    triggerClassName,
    triggerAttributes = [],
    panelClassName,
    panelAttributes = [],
    calendarClassName,
    ...passthroughInputs
  } = inputs

  return FoldkitDatePicker.view(
    model,
    {
      ...passthroughInputs,
      anchor,
      triggerContent: maybeDate =>
        h.div(
          [h.Class('contents')],
          [
            Option.match(maybeDate, {
              onNone: () =>
                h.span([h.Class(PLACEHOLDER_CLASS_NAME)], [placeholder]),
              onSome: date =>
                h.span([h.Class(VALUE_CLASS_NAME)], [formatDate(date)]),
            }),
            Icon.calendar(ICON_CLASS_NAME),
          ],
        ),
      toCalendarView: Calendar.toView({ className: calendarClassName }, h),
      className: cn(WRAPPER_CLASS_NAME, className),
      triggerClassName: cn(TRIGGER_CLASS_NAME, triggerClassName),
      triggerAttributes: [
        ...(isInvalid
          ? childAttributes([
              h.AriaInvalid(true),
              h.DataAttribute('invalid', ''),
            ])
          : []),
        ...triggerAttributes,
      ],
      panelClassName: cn(PANEL_CLASS_NAME, panelClassName),
      panelAttributes: [
        ...childAttributes([h.DataAttribute('slot', 'popover-content')]),
        ...panelAttributes,
      ],
      backdropClassName: Listbox.BACKDROP_CLASS_NAME,
    },
    h,
  )
})
