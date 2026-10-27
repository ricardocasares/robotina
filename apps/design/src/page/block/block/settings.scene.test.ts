import {
  Command,
  click,
  expect,
  given,
  keydown,
  role,
  scene,
  text,
  type,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { Animation } from '@foldkit/ui'
import { RadioGroup, Toast } from '@whatsabi/ui'

import {
  Message,
  ScrollToSection,
  SettingsToast,
  init,
  update,
  view,
} from './settings'

const nameField = role('textbox', { name: 'Name' })
const saveBar = role('region', { name: 'Unsaved changes' })
const save = role('button', { name: 'Save changes' })
const discard = role('button', { name: 'Discard' })
const messagesSwitch = role('switch', { name: 'New messages' })
const soundSelect = role('combobox', { name: 'Notification sound' })
const searchTool = role('checkbox', { name: 'Search messages' })

describe('Settings', () => {
  test('renders the section list and the grouped fields', () => {
    scene(
      { update, view },
      given(init()),
      expect(role('navigation', { name: 'Main' })).toExist(),
      expect(role('navigation', { name: 'Settings sections' })).toExist(),
      expect(role('heading', { name: 'Settings', level: 1 })).toExist(),
      expect(role('group', { name: 'Profile' })).toExist(),
      expect(role('group', { name: 'Notifications' })).toExist(),
      expect(role('group', { name: 'Agent' })).toExist(),
      expect(role('group', { name: 'Privacy' })).toExist(),
      expect(nameField).toHaveValue('Ricardo Alves'),
      expect(role('button', { name: 'Change' })).toExist(),
      expect(messagesSwitch).toHaveAttr('aria-checked', 'true'),
      expect(searchTool).toHaveAttr('aria-checked', 'false'),
      expect(role('radio', { name: 'My contacts' })).toHaveAttr(
        'aria-checked',
        'true',
      ),
      expect(saveBar).toBeAbsent(),
    )
  })

  test('editing a field reveals the save bar and discarding hides it', () => {
    scene(
      { update, view },
      given(init()),
      type(nameField, 'Ricardo Lima'),
      expect(saveBar).toExist(),
      expect(save).toExist(),
      expect(discard).toExist(),
      click(discard),
      expect(saveBar).toBeAbsent(),
      expect(nameField).toHaveValue('Ricardo Alves'),
    )
  })

  test('saving clears the bar and shows the toast', () => {
    scene(
      { update, view },
      given(init()),
      type(nameField, 'Ricardo Lima'),
      click(save),
      expect(saveBar).toBeAbsent(),
      expect(nameField).toHaveValue('Ricardo Lima'),
      Command.resolveAll(
        [
          Animation.WaitForPaint,
          Animation.Message.CompletedWaitForPaint({ generation: 1 }),
        ],
        [
          Animation.WaitForAnimationSettled,
          Animation.Message.EndedAnimation({ generation: 1 }),
        ],
      ),
      expect(text('Settings saved')).toExist(),
      Command.resolveAll(
        [
          Toast.WaitBeforeDismissal,
          SettingsToast.Message.CompletedWaitBeforeDismissal({
            entryId: 'settings-block-toast-entry-0',
            version: 0,
          }),
        ],
        [
          Animation.WaitForPaint,
          Animation.Message.CompletedWaitForPaint({ generation: 2 }),
        ],
        [
          Animation.WaitForAnimationSettled,
          Animation.Message.EndedAnimation({ generation: 2 }),
        ],
      ),
      expect(text('Settings saved')).toBeAbsent(),
    )
  })

  test('a switch off disables the sound and counts as a change', () => {
    scene(
      { update, view },
      given(init()),
      expect(soundSelect).toBeEnabled(),
      click(messagesSwitch),
      expect(messagesSwitch).toHaveAttr('aria-checked', 'false'),
      expect(soundSelect).toBeDisabled(),
      expect(saveBar).toExist(),
      click(messagesSwitch),
      expect(saveBar).toBeAbsent(),
    )
  })

  test('undoing an edit by hand puts the form back to clean', () => {
    scene(
      { update, view },
      given(init()),
      click(searchTool),
      expect(searchTool).toHaveAttr('aria-checked', 'true'),
      expect(saveBar).toExist(),
      click(searchTool),
      expect(saveBar).toBeAbsent(),
    )
  })

  test('the section list marks the current section and scrolls to it', () => {
    scene(
      { update, view },
      given(init()),
      expect(role('link', { name: 'Profile' })).toHaveAttr(
        'aria-current',
        'page',
      ),
      click(role('link', { name: 'Privacy' })),
      Command.resolve(ScrollToSection, Message.CompletedScrollToSection()),
      expect(role('link', { name: 'Privacy' })).toHaveAttr(
        'aria-current',
        'page',
      ),
      expect(role('link', { name: 'Profile' })).not.toHaveAttr('aria-current'),
    )
  })

  test('the radio group and the slider edit the draft', () => {
    scene(
      { update, view },
      given(init()),
      expect(role('slider', { name: 'Autonomy' })).toHaveAttr(
        'aria-valuenow',
        '3',
      ),
      keydown(role('slider', { name: 'Autonomy' }), 'ArrowRight'),
      expect(role('slider', { name: 'Autonomy' })).toHaveAttr(
        'aria-valuenow',
        '4',
      ),
      expect(text('Replies on its own and tells you after.')).toExist(),
      expect(saveBar).toExist(),
      keydown(role('slider', { name: 'Autonomy' }), 'ArrowLeft'),
      expect(saveBar).toBeAbsent(),
      click(role('radio', { name: 'Nobody' })),
      Command.resolve(
        RadioGroup.FocusOption,
        RadioGroup.Message.CompletedFocusOption(),
      ),
      expect(role('radio', { name: 'Nobody' })).toHaveAttr(
        'aria-checked',
        'true',
      ),
      expect(saveBar).toExist(),
    )
  })
})
