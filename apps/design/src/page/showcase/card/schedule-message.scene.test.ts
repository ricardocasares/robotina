import { Option } from 'effect'
import * as Dates from 'foldkit/calendar'
import {
  Command,
  Mount,
  change,
  click,
  expect,
  given,
  role,
  scene,
  selector,
  text,
  type,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import {
  AnchorListbox,
  FocusButton,
  Message as ListboxMessage,
  PortalListboxBackdrop,
} from '@foldkit/ui/listbox'
import { Listbox } from '@robotina/ui'

import { init, update, view } from './schedule-message'

const model = modifyFields(init(), {
  maybeDate: () => Option.some(Dates.make(2026, 11, 3)),
  scheduledMessages: () => [
    {
      id: 1,
      text: 'Happy birthday, Ana!',
      date: Dates.make(2026, 11, 5),
      time: '08:00',
      repeat: 'Never',
    },
  ],
})

const TimeListbox = Listbox.create()

const openedTimeListbox = modifyFields(model, {
  timeListbox: timeListbox => TimeListbox.open(timeListbox).model,
})

const dateTrigger = selector('#schedule-message-date-popover-button')
const timeTrigger = selector('#schedule-message-time-button')
const repeat = selector('#schedule-message-repeat')
const draft = selector('#schedule-message-text')
const schedule = role('button', { name: 'Schedule' })
const summary = text('Sends Tue 3 Nov at 09:00')

const acknowledgeOpen = [
  Mount.resolve(AnchorListbox, ListboxMessage.CompletedAnchorListbox()),
  Mount.resolve(
    PortalListboxBackdrop,
    ListboxMessage.CompletedPortalListboxBackdrop(),
  ),
] as const

describe('schedule message card', () => {
  test('renders the fields, the summary, a disabled Schedule and the scheduled list', () => {
    scene(
      { update, view },
      given(model),
      expect(text('Schedule a message')).toExist(),
      expect(dateTrigger).toContainText('Tue 3 Nov'),
      expect(timeTrigger).toContainText('09:00'),
      expect(repeat).toHaveValue('Never'),
      expect(draft).toHaveValue(''),
      expect(summary).toExist(),
      expect(schedule).toBeDisabled(),
      expect(text('Scheduled')).toExist(),
      expect(text('Happy birthday, Ana!')).toExist(),
      expect(text('Thu 5 Nov at 08:00')).toExist(),
    )
  })

  test('choosing a repeat rewrites the summary sentence', () => {
    scene(
      { update, view },
      given(model),
      change(repeat, 'Weekly'),
      expect(text('Sends Tue 3 Nov at 09:00, weekly')).toExist(),
      change(repeat, 'Weekdays'),
      expect(text('Sends Tue 3 Nov at 09:00, on weekdays')).toExist(),
    )
  })

  test('picking a time slot updates the trigger and the summary', () => {
    scene(
      { update, view },
      given(openedTimeListbox),
      ...acknowledgeOpen,
      click(role('option', { name: '09:15' })),
      Command.resolve(FocusButton, ListboxMessage.CompletedFocusButton()),
      Mount.expectEnded(AnchorListbox, PortalListboxBackdrop),
      expect(timeTrigger).toContainText('09:15'),
      expect(text('Sends Tue 3 Nov at 09:15')).toExist(),
    )
  })

  test('scheduling moves the entry into the list and clears the message', () => {
    scene(
      { update, view },
      given(model),
      change(repeat, 'Weekly'),
      type(draft, 'Stand-up notes'),
      expect(schedule).toBeEnabled(),
      click(schedule),
      expect(text('Stand-up notes')).toExist(),
      expect(text('Tue 3 Nov at 09:00, weekly')).toExist(),
      expect(draft).toHaveValue(''),
      expect(schedule).toBeDisabled(),
    )
  })

  test('removing an entry takes it out of the list', () => {
    scene(
      { update, view },
      given(model),
      click(role('button', { name: 'Remove Happy birthday, Ana!' })),
      expect(text('Happy birthday, Ana!')).toBeAbsent(),
      expect(text('Scheduled')).toBeAbsent(),
    )
  })
})
