import { click, expect, given, role, scene, text } from 'foldkit/scene'
import { describe, test } from 'vitest'

import { init, update, view } from './empty-inbox'

const linkDevice = role('button', { name: 'Link a device' })
const reset = role('button', { name: 'Reset' })

describe('Empty inbox card', () => {
  test('starts as an empty state with a call to action', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Inbox')).toExist(),
      expect(text('No conversations yet')).toExist(),
      expect(
        text(
          'Link a device and your chats will show up here, ready for the agent.',
        ),
      ).toExist(),
      expect(linkDevice).toExist(),
      expect(reset).toBeAbsent(),
    )
  })

  test('linking a device swaps the empty state for three conversations', () => {
    scene(
      { update, view },
      given(init()),
      click(linkDevice),
      expect(text('No conversations yet')).toBeAbsent(),
      expect(linkDevice).toBeAbsent(),
      expect(role('list')).toExist(),
      expect(role('listitem', { name: /Ana Torres/ })).toExist(),
      expect(text('Weekend trip')).toExist(),
      expect(text('+44 7700 900123')).toExist(),
      expect(reset).toExist(),
    )
  })

  test('reset brings the empty state back', () => {
    scene(
      { update, view },
      given(init()),
      click(linkDevice),
      click(reset),
      expect(text('No conversations yet')).toExist(),
      expect(role('list')).toBeAbsent(),
      expect(reset).toBeAbsent(),
    )
  })
})
