import {
  Command,
  Mount,
  click,
  expect,
  given,
  role,
  scene,
  selector,
  type,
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
import { Dialog, Menu } from '@whatsabi/ui'

import { init, update, view } from './sidebar-shell'

const shell = selector('[data-slot="sidebar-shell"]')
const sidebar = selector('aside[data-slot="sidebar"]')
const collapse = role('button', { name: 'Collapse sidebar' })
const expand = role('button', { name: 'Expand sidebar' })
const mainNavigation = role('navigation', { name: 'Main' })
const agentLink = role('link', { name: /^Agent/ })
const contactsLink = role('link', { name: /^Contacts/ })

describe('Sidebar shell', () => {
  test('renders the landmarks and the placeholder cards', () => {
    scene(
      { update, view },
      given(init()),
      expect(mainNavigation).toExist(),
      expect(role('navigation', { name: 'breadcrumb' })).toExist(),
      expect(role('complementary')).toExist(),
      expect(role('main')).toExist(),
      expect(role('heading', { name: 'Ana Souza', level: 1 })).toExist(),
      expect(role('searchbox', { name: 'Search chats' })).toExist(),
      expect(role('link', { name: /^Chats/ })).toHaveAttr(
        'aria-current',
        'page',
      ),
      expect(role('button', { name: 'Account menu' })).toExist(),
      expect(selector('[data-slot="card"]')).toExist(),
      expect(sidebar).not.toHaveAttr('data-collapsed'),
    )
  })

  test('the collapse button shrinks the sidebar to an icon rail', () => {
    scene(
      { update, view },
      given(init()),
      expect(collapse).toHaveAttr('aria-expanded', 'true'),
      click(collapse),
      expect(shell).toHaveAttr('data-collapsed', ''),
      expect(sidebar).toHaveAttr('data-collapsed', ''),
      expect(sidebar).toHaveClass('data-collapsed:w-12'),
      expect(expand).toHaveAttr('aria-expanded', 'false'),
      expect(role('link', { name: 'Chats, 12 unread' })).toExist(),
      click(expand),
      expect(shell).not.toHaveAttr('data-collapsed'),
      expect(collapse).toExist(),
    )
  })

  test('choosing a section updates the page and the breadcrumb', () => {
    scene(
      { update, view },
      given(init()),
      click(agentLink),
      expect(agentLink).toHaveAttr('aria-current', 'page'),
      expect(role('link', { name: /^Chats/ })).not.toHaveAttr('aria-current'),
      expect(role('heading', { name: 'Reply drafts', level: 1 })).toExist(),
      click(contactsLink),
      expect(role('heading', { name: 'Ana Souza', level: 1 })).toExist(),
      expect(contactsLink).toHaveAttr('aria-current', 'page'),
    )
  })

  test('the workspaces disclosure opens and picks a workspace', () => {
    scene(
      { update, view },
      given(init()),
      click(role('button', { name: 'Workspaces' })),
      expect(role('link', { name: 'Studio' })).toExist(),
      click(role('link', { name: 'Studio' })),
      expect(role('link', { name: 'Studio' })).toHaveAttr(
        'aria-current',
        'page',
      ),
      expect(role('link', { name: 'Personal' })).not.toHaveAttr('aria-current'),
    )
  })

  test('typing in the search field keeps the query in the Model', () => {
    scene(
      { update, view },
      given(init()),
      type(role('searchbox', { name: 'Search chats' }), 'Ana'),
      expect(role('searchbox', { name: 'Search chats' })).toHaveValue('Ana'),
    )
  })

  test('the menu button opens the navigation as a sheet', () => {
    scene(
      { update, view },
      given(init()),
      expect(selector('dialog')).not.toHaveAttr('data-open'),
      click(role('button', { name: 'Open navigation' })),
      Command.resolve(Dialog.ShowDialog, Dialog.Message.SucceededShowDialog()),
      Mount.resolve(
        Dialog.AcquireResources,
        Dialog.Message.SucceededAcquireResources(),
      ),
      Command.resolveAll(
        [
          Animation.WaitForPaint,
          Animation.Message.CompletedWaitForPaint({ generation: 1 }),
        ],
        [
          Animation.WaitForPaint,
          Animation.Message.CompletedWaitForPaint({ generation: 1 }),
        ],
      ),
      Command.resolve(
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 1 }),
      ),
      expect(selector('dialog')).toHaveAttr('data-open', ''),
      expect(role('navigation', { name: 'Main, mobile' })).toExist(),
      expect(role('button', { name: 'Sign out' })).toExist(),
    )
  })

  test('the account menu signs out and offers to sign back in', () => {
    scene(
      { update, view },
      given(init()),
      click(role('button', { name: 'Account menu' })),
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
      click(role('menuitem', { name: 'Sign out' })),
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
      expect(role('button', { name: 'Sign in' })).toExist(),
      expect(role('button', { name: 'Account menu' })).toBeAbsent(),
      click(role('button', { name: 'Sign in' })),
      expect(role('button', { name: 'Account menu' })).toExist(),
    )
  })
})
