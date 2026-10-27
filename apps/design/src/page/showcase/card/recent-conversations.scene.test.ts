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
  ClickItem,
  DetectMovementOrAnimationEnd,
  FocusButton,
  FocusItems,
  PortalMenuBackdrop,
} from '@foldkit/ui/menu'
import { Menu } from '@robotina/ui'

import { init, update, view } from './recent-conversations'

const actionsButton = (name: string) =>
  role('button', { name: `Actions for ${name}` })

const rowOf = (name: string) => role('row', { name: new RegExp(name) })

const openActions = (name: string) =>
  [
    click(actionsButton(name)),
    Command.resolveAll(
      [FocusItems, Menu.Message.CompletedFocusItems()],
      [
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ],
      [
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 1 }),
      ],
    ),
    Mount.resolve(AnchorMenu, Menu.Message.CompletedAnchorMenu()),
    Mount.resolve(
      PortalMenuBackdrop,
      Menu.Message.CompletedPortalMenuBackdrop(),
    ),
  ] as const

const settleSelection = () =>
  [
    Command.resolveAll(
      [FocusButton, Menu.Message.CompletedFocusButton()],
      [ClickItem, Menu.Message.CompletedClickItem()],
      [
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 2 }),
      ],
      [
        DetectMovementOrAnimationEnd,
        Menu.Message.GotAnimationMessage({
          message: Animation.Message.EndedAnimation({ generation: 2 }),
        }),
      ],
    ),
    Mount.expectEnded(AnchorMenu, PortalMenuBackdrop),
  ] as const

const chooseAction = (action: string) =>
  [click(role('menuitem', { name: action })), ...settleSelection()] as const

const bodyRows = all.selector('tbody tr')
const bodyBadges = all.selector('tbody [data-slot="badge"]')

describe('Recent conversations card', () => {
  test('lists the latest chats with their unread badges and times', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Recent conversations')).toExist(),
      expect(text('Your latest chats, newest first.')).toExist(),
      expect(text('Ada Lovelace')).toExist(),
      expect(text('Can you send the invoice?')).toExist(),
      expect(text('+44 7700 900482')).toExist(),
      expect(text('09:41')).toExist(),
      expect(text('Yesterday')).toExist(),
      expect(text('17 unread')).toExist(),
      expectAll(bodyRows).toHaveCount(4),
      expectAll(bodyBadges).toHaveCount(3),
      expect(actionsButton('Ada Lovelace')).toHaveAttr('aria-haspopup', 'menu'),
    )
  })

  test('the footer reveals every conversation and folds back', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Showing 4 of 7')).toExist(),
      expect(text('Katherine Johnson')).toBeAbsent(),
      click(role('button', { name: 'View all' })),
      expectAll(bodyRows).toHaveCount(7),
      expect(text('Katherine Johnson')).toExist(),
      expect(text('Showing 7 of 7')).toExist(),
      click(role('button', { name: 'Show recent' })),
      expectAll(bodyRows).toHaveCount(4),
      expect(text('Katherine Johnson')).toBeAbsent(),
    )
  })

  test('the row menu offers Open, Mark read and Archive', () => {
    scene(
      { update, view },
      given(init()),
      ...openActions('Ada Lovelace'),
      expect(actionsButton('Ada Lovelace')).toHaveAttr('aria-expanded', 'true'),
      expect(role('menuitem', { name: 'Open' })).toExist(),
      expect(role('menuitem', { name: 'Mark read' })).toExist(),
      expect(role('menuitem', { name: 'Archive' })).toExist(),
      ...chooseAction('Open'),
    )
  })

  test('mark read clears that row badge and lowers the unread total', () => {
    scene(
      { update, view },
      given(init()),
      ...openActions('Ada Lovelace'),
      ...chooseAction('Mark read'),
      expect(rowOf('Ada Lovelace')).toExist(),
      expectAll(bodyBadges).toHaveCount(2),
      expect(text('14 unread')).toExist(),
      expect(text('17 unread')).toBeAbsent(),
    )
  })

  test('archive removes the row and pulls the next chat up', () => {
    scene(
      { update, view },
      given(init()),
      ...openActions('Ada Lovelace'),
      ...chooseAction('Archive'),
      expect(text('Ada Lovelace')).toBeAbsent(),
      expect(text('Showing 4 of 6')).toExist(),
      expect(text('Margaret Hamilton')).toExist(),
    )
  })

  test('open highlights the chosen row', () => {
    scene(
      { update, view },
      given(init()),
      expect(rowOf('Weekend trip')).not.toHaveAttr('data-selected'),
      ...openActions('Weekend trip'),
      ...chooseAction('Open'),
      expect(rowOf('Weekend trip')).toHaveAttr('data-selected', ''),
    )
  })

  test('a chat with nothing unread cannot be marked read', () => {
    scene(
      { update, view },
      given(init()),
      ...openActions('Alan Turing'),
      expect(role('menuitem', { name: 'Mark read' })).toHaveAttr(
        'data-disabled',
        '',
      ),
      expect(role('menuitem', { name: 'Open' })).not.toHaveAttr(
        'data-disabled',
      ),
      ...chooseAction('Archive'),
    )
  })
})
