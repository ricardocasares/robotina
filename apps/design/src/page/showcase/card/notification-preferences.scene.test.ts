import {
  change,
  click,
  expect,
  given,
  role,
  scene,
  selector,
  text,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { init, update, view } from './notification-preferences'

const quietHours = role('switch', { name: 'Quiet hours' })
const sound = role('switch', { name: 'Sound' })
const quietFrom = selector('#notification-preferences-quiet-from')
const quietTo = selector('#notification-preferences-quiet-to')
const save = role('button', { name: 'Save' })
const groupMessages = role('checkbox', { name: /Group messages/ })

describe('notification preferences card', () => {
  test('renders the title, the interruption checkboxes and the switches', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Notification preferences')).toExist(),
      expect(text('Interrupt me for')).toExist(),
      expect(role('checkbox', { name: /Mentions/ })).toHaveAttr(
        'aria-checked',
        'true',
      ),
      expect(groupMessages).toHaveAttr('aria-checked', 'false'),
      expect(role('checkbox', { name: /Calls/ })).toExist(),
      expect(quietHours).toHaveAttr('aria-checked', 'false'),
      expect(sound).toHaveAttr('aria-checked', 'true'),
      expect(role('button', { name: 'Reset' })).toExist(),
      expect(save).toBeEnabled(),
    )
  })

  test('the quiet hours selects stay disabled until the switch is on', () => {
    scene(
      { update, view },
      given(init()),
      expect(quietFrom).toHaveAttr('data-disabled', ''),
      expect(quietTo).toHaveAttr('data-disabled', ''),
      click(quietHours),
      expect(quietHours).toHaveAttr('aria-checked', 'true'),
      expect(quietFrom).not.toHaveAttr('data-disabled'),
      expect(quietTo).not.toHaveAttr('data-disabled'),
      change(quietFrom, '23:00'),
      expect(quietFrom).toHaveValue('23:00'),
    )
  })

  test('saving shows a badge that the next change clears', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Saved')).toBeAbsent(),
      click(save),
      expect(text('Saved')).toExist(),
      expect(save).toBeDisabled(),
      click(groupMessages),
      expect(groupMessages).toHaveAttr('aria-checked', 'true'),
      expect(text('Saved')).toBeAbsent(),
      expect(save).toBeEnabled(),
    )
  })

  test('reset restores the defaults and clears the saved state', () => {
    scene(
      { update, view },
      given(init()),
      click(sound),
      click(quietHours),
      click(save),
      click(role('button', { name: 'Reset' })),
      expect(sound).toHaveAttr('aria-checked', 'true'),
      expect(quietHours).toHaveAttr('aria-checked', 'false'),
      expect(text('Saved')).toBeAbsent(),
    )
  })
})
