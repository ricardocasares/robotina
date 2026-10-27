import {
  click,
  expect,
  given,
  keydown,
  role,
  scene,
  selector,
  text,
  type,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { init, update, view } from './message-composer'

const draft = selector('#message-composer-draft')
const send = role('button', { name: 'Send' })
const bold = role('button', { name: 'Bold' })
const log = role('log', { name: 'Sent messages' })

describe('message composer card', () => {
  test('renders the title, the formatting toggles, the counter and a disabled Send', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Message composer')).toExist(),
      expect(draft).toHaveValue(''),
      expect(text('0 / 4,096')).toExist(),
      expect(text('Enter')).toExist(),
      expect(role('button', { name: 'Attach a file' })).toExist(),
      expect(bold).toHaveAttr('aria-pressed', 'false'),
      expect(bold).toBeDisabled(),
      expect(send).toBeDisabled(),
      expect(log).toContainText('Running late, see you at 7.'),
    )
  })

  test('typing enables Send and updates the counter', () => {
    scene(
      { update, view },
      given(init()),
      type(draft, 'On my way'),
      expect(text('9 / 4,096')).toExist(),
      expect(send).toBeEnabled(),
      expect(bold).toBeEnabled(),
    )
  })

  test('a format toggle wraps the draft in its marker and unwraps it again', () => {
    scene(
      { update, view },
      given(init()),
      type(draft, 'On my way'),
      click(bold),
      expect(draft).toHaveValue('*On my way*'),
      expect(bold).toHaveAttr('aria-pressed', 'true'),
      click(role('button', { name: 'Italic' })),
      expect(draft).toHaveValue('*_On my way_*'),
      click(bold),
      expect(draft).toHaveValue('_On my way_'),
      expect(bold).toHaveAttr('aria-pressed', 'false'),
    )
  })

  test('sending appends a bubble, clears the draft and disables Send', () => {
    scene(
      { update, view },
      given(init()),
      type(draft, 'On my way'),
      click(send),
      expect(log).toContainText('On my way'),
      expect(draft).toHaveValue(''),
      expect(send).toBeDisabled(),
    )
  })

  test('Cmd Enter sends from the textarea', () => {
    scene(
      { update, view },
      given(init()),
      type(draft, 'Call me'),
      keydown(draft, 'Enter', { metaKey: true }),
      expect(log).toContainText('Call me'),
      expect(draft).toHaveValue(''),
    )
  })

  test('a draft over the limit is invalid and cannot be sent', () => {
    scene(
      { update, view },
      given(init()),
      type(draft, 'a'.repeat(4097)),
      expect(text('4,097 / 4,096')).toHaveClass('text-destructive'),
      expect(draft).toHaveAttr('data-invalid', ''),
      expect(send).toBeDisabled(),
    )
  })

  test('attaching a file shows a chip that can be removed', () => {
    scene(
      { update, view },
      given(init()),
      click(role('button', { name: 'Attach a file' })),
      expect(text('IMG_2041.jpg')).toExist(),
      click(role('button', { name: 'Remove IMG_2041.jpg' })),
      expect(text('IMG_2041.jpg')).toBeAbsent(),
    )
  })
})
