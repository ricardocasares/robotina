import {
  Command,
  Mount,
  all,
  click,
  expect,
  expectAll,
  given,
  role,
  scene,
  text,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { Animation } from '@foldkit/ui'
import {
  AnchorMenu,
  DetectMovementOrAnimationEnd,
  FocusButton,
  FocusItems,
  PortalMenuBackdrop,
} from '@foldkit/ui/menu'
import { Menu, Tabs } from '@whatsabi/ui'

import { init, update, view } from './dashboard'

const overviewTab = role('tab', { name: 'Overview' })
const agentTab = role('tab', { name: 'Agent' })
const devicesTab = role('tab', { name: 'Devices' })
const rows = all.role('row')

const focusedTab = Command.resolve(
  Tabs.FocusTab,
  Tabs.Message.CompletedFocusTab(),
)

const rowMenuTrigger = role('button', { name: 'Actions for Ana Souza' })
const markAsRead = role('menuitem', { name: 'Mark as read' })

describe('Dashboard', () => {
  test('renders the title, the stat cards and the side cards', () => {
    scene(
      { update, view },
      given(init()),
      expect(role('navigation', { name: 'Main' })).toExist(),
      expect(role('main')).toExist(),
      expect(role('heading', { name: 'Today', level: 1 })).toExist(),
      expect(role('button', { name: 'Change date' })).toExist(),
      expect(text('Conversations')).toExist(),
      expect(text('Messages sent')).toExist(),
      expect(text('Replies by the agent')).toExist(),
      expect(text('+12%')).toExist(),
      expect(text('Model latency')).toExist(),
      expect(text('Recent conversations')).toExist(),
      expect(text('Agent status')).toExist(),
      expect(text('Linked devices')).toExist(),
      expect(overviewTab).toHaveAttr('aria-selected', 'true'),
      expect(role('table')).toExist(),
      expectAll(rows).toHaveCount(7),
      expect(text('Running')).toExist(),
    )
  })

  test('the tabs filter the conversations table', () => {
    scene(
      { update, view },
      given(init()),
      click(agentTab),
      focusedTab,
      expect(agentTab).toHaveAttr('aria-selected', 'true'),
      expectAll(rows).toHaveCount(3),
      expect(text('Sofia Reis')).toExist(),
      expect(text('Ana Souza')).toBeAbsent(),
      click(devicesTab),
      focusedTab,
      expect(text('Tomás Vega')).toExist(),
      expect(text('Sofia Reis')).toBeAbsent(),
      click(overviewTab),
      focusedTab,
      expectAll(rows).toHaveCount(7),
    )
  })

  test('pausing the agent changes its badge and its button', () => {
    scene(
      { update, view },
      given(init()),
      click(role('button', { name: 'Pause agent' })),
      expect(text('Paused')).toExist(),
      expect(role('button', { name: 'Resume agent' })).toExist(),
      click(role('button', { name: 'Resume agent' })),
      expect(text('Running')).toExist(),
    )
  })

  test('reviewing the drafts selects the Agent section in the sidebar', () => {
    scene(
      { update, view },
      given(init()),
      expect(role('link', { name: /^Agent/ })).not.toHaveAttr('aria-current'),
      click(role('button', { name: 'Review drafts' })),
      expect(role('link', { name: /^Agent/ })).toHaveAttr(
        'aria-current',
        'page',
      ),
    )
  })

  test('a row menu marks a conversation as read', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Ana Souza')).toExist(),
      click(rowMenuTrigger),
      Mount.resolve(AnchorMenu, Menu.Message.CompletedAnchorMenu()),
      Mount.resolve(
        PortalMenuBackdrop,
        Menu.Message.CompletedPortalMenuBackdrop(),
      ),
      Command.resolveAll(
        [FocusItems, Menu.Message.CompletedFocusItems()],
        [
          Animation.WaitForPaint,
          Animation.Message.CompletedWaitForPaint({ generation: 1 }),
        ],
      ),
      Command.resolve(
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 1 }),
      ),
      expect(markAsRead).toExist(),
      click(markAsRead),
      Command.resolveAll(
        [FocusButton, Menu.Message.CompletedFocusButton()],
        [
          Animation.WaitForPaint,
          Animation.Message.CompletedWaitForPaint({ generation: 2 }),
        ],
      ),
      Command.resolve(
        DetectMovementOrAnimationEnd,
        Menu.Message.GotAnimationMessage({
          message: Animation.Message.EndedAnimation({ generation: 2 }),
        }),
      ),
      Mount.expectEnded(AnchorMenu, PortalMenuBackdrop),
      expect(markAsRead).toBeAbsent(),
    )
  })
})
