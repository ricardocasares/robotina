import { click, expect, given, keydown, role, scene, text } from 'foldkit/scene'
import { describe, test } from 'vitest'

import { init, update, view } from './agent-tools'

const autonomy = role('slider', { name: 'Autonomy' })
const readContacts = role('switch', { name: 'Read contacts' })
const sendMessages = role('switch', { name: 'Send messages' })
const scheduleMessages = role('switch', { name: 'Schedule messages' })
const webSearch = role('switch', { name: 'Web search' })
const dryRun = role('button', { name: 'Dry run' })

describe('agent tools card', () => {
  test('renders the title, the autonomy slider and the four tool switches', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Agent tools')).toExist(),
      expect(autonomy).toHaveAttr('aria-valuenow', '1'),
      expect(autonomy).toHaveAttr('aria-valuetext', 'Ask for risky actions'),
      expect(
        text('Reads and searches on its own. Asks before it sends.'),
      ).toExist(),
      expect(readContacts).toHaveAttr('aria-checked', 'true'),
      expect(sendMessages).toHaveAttr('aria-checked', 'true'),
      expect(scheduleMessages).toHaveAttr('aria-checked', 'false'),
      expect(webSearch).toHaveAttr('aria-checked', 'true'),
      expect(dryRun).toHaveAttr('aria-pressed', 'false'),
      expect(text('3 of 4 on')).toExist(),
    )
  })

  test('toggling a tool flips its switch', () => {
    scene(
      { update, view },
      given(init()),
      click(scheduleMessages),
      expect(scheduleMessages).toHaveAttr('aria-checked', 'true'),
      click(readContacts),
      expect(readContacts).toHaveAttr('aria-checked', 'false'),
      expect(text('3 of 4 on')).toExist(),
    )
  })

  test('the lowest autonomy level disables the send-related switches', () => {
    scene(
      { update, view },
      given(init()),
      keydown(autonomy, 'Home'),
      expect(autonomy).toHaveAttr('aria-valuetext', 'Ask first'),
      expect(sendMessages).toHaveAttr('data-disabled', ''),
      expect(sendMessages).toHaveAttr('aria-checked', 'false'),
      expect(scheduleMessages).toHaveAttr('data-disabled', ''),
      expect(readContacts).not.toHaveAttr('data-disabled'),
      expect(webSearch).not.toHaveAttr('data-disabled'),
      expect(text('2 of 4 on')).toExist(),
    )
  })

  test('raising the level again restores the switches the person had on', () => {
    scene(
      { update, view },
      given(init()),
      keydown(autonomy, 'Home'),
      keydown(autonomy, 'ArrowRight'),
      expect(sendMessages).not.toHaveAttr('data-disabled'),
      expect(sendMessages).toHaveAttr('aria-checked', 'true'),
    )
  })

  test('the dry run toggle presses and explains itself', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Off: the agent acts for real.')).toExist(),
      click(dryRun),
      expect(dryRun).toHaveAttr('aria-pressed', 'true'),
      expect(
        text('Nothing is sent. The agent only logs what it would do.'),
      ).toExist(),
    )
  })
})
