import {
  Command,
  Mount,
  click,
  expect,
  given,
  role,
  scene,
  selector,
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
import { Dialog, Menu, Toast as ToastKit } from '@robotina/ui'

import { type Model, init, update, view } from './conversation-actions'
import { Toast } from './conversation-actions.toast'

const TOAST_ENTRY_ID = 'conversation-actions-toast-entry-0'

const STALE_TIMER_VERSION = 99

const trigger = role('button', { name: 'Conversation actions' })
const items = selector('#conversation-actions-menu-items')
const separator = selector('[role="separator"]')
const openItem = role('menuitem', { name: 'Open' })
const markAsRead = role('menuitem', { name: 'Mark as read' })
const mute = role('menuitem', { name: 'Mute' })
const deleteItem = role('menuitem', { name: 'Delete conversation' })
const row = text('Ana Souza')
const unreadBadge = selector('[data-slot="badge"]')
const lastAction = selector('#conversation-actions-last-action')
const confirmDelete = role('button', { name: 'Delete' })
const cancel = role('button', { name: 'Cancel' })
const undo = role('button', { name: 'Undo' })
const restore = role('button', { name: 'Restore conversation' })
const panel = selector('#conversation-actions-delete-panel')
const toastEntry = selector(`#${TOAST_ENTRY_ID}`)

const paintedAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForPaint({ generation }),
    Animation.Message.CompletedWaitForPaint({ generation }),
  )

const settledAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation }),
  )

const toastSettledAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForAnimationSettled({ id: TOAST_ENTRY_ID, generation }),
    Animation.Message.EndedAnimation({ generation }),
  )

const timerFiredFor = (version: number) =>
  Command.resolve(
    ToastKit.WaitBeforeDismissal,
    Toast.Message.CompletedWaitBeforeDismissal({
      entryId: TOAST_ENTRY_ID,
      version,
    }),
  )

const openMenu = [
  click(trigger),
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
  Mount.resolve(PortalMenuBackdrop, Menu.Message.CompletedPortalMenuBackdrop()),
] as const

const chooseItem = (item: ReturnType<typeof role>) =>
  [
    click(item),
    Command.resolve(FocusButton, Menu.Message.CompletedFocusButton()),
    paintedAt(2),
    Command.resolve(
      DetectMovementOrAnimationEnd,
      Menu.Message.GotAnimationMessage({
        message: Animation.Message.EndedAnimation({ generation: 2 }),
      }),
    ),
    Mount.expectEnded(AnchorMenu, PortalMenuBackdrop),
  ] as const

const openedDialog = [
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
  settledAt(1),
] as const

const closedDialog = [
  paintedAt(2),
  settledAt(2),
  Command.resolve(Dialog.CloseDialog, Dialog.Message.CompletedCloseDialog()),
  Mount.expectEnded(Dialog.AcquireResources),
] as const

const confirmedDelete = (timerVersion: number) =>
  [
    click(confirmDelete),
    paintedAt(1),
    paintedAt(2),
    toastSettledAt(1),
    settledAt(2),
    Command.resolve(Dialog.CloseDialog, Dialog.Message.CompletedCloseDialog()),
    Mount.expectEnded(Dialog.AcquireResources),
    timerFiredFor(timerVersion),
  ] as const

const toastLeaves = [paintedAt(2), toastSettledAt(2)] as const

const modelAskingToDelete = (): Model => {
  const model = init()

  return {
    ...model,
    deleteDialog: Dialog.open(model.deleteDialog).model,
  }
}

const askedToDelete = [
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
  settledAt(1),
] as const

const deleteFlow = [
  ...openMenu,
  ...chooseItem(deleteItem),
  ...openedDialog,
] as const

describe('Conversation actions card', () => {
  test('shows the conversation with its unread count and a closed menu', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Conversation actions')).toExist(),
      expect(row).toExist(),
      expect(text('Landing at 9, can you pick me up?')).toExist(),
      expect(unreadBadge).toContainText('3'),
      expect(trigger).toHaveAttr('aria-haspopup', 'menu'),
      expect(trigger).toHaveAttr('aria-expanded', 'false'),
      expect(trigger).toHaveClass('hover:bg-muted'),
      expect(items).toBeAbsent(),
      expect(lastAction).toHaveText('Nothing chosen yet.'),
    )
  })

  test('opening the menu lists the actions with delete in its own group', () => {
    scene(
      { update, view },
      given(init()),
      ...openMenu,
      expect(items).toHaveAttr('role', 'menu'),
      expect(openItem).toExist(),
      expect(markAsRead).toExist(),
      expect(mute).toExist(),
      expect(deleteItem).toHaveClass('text-destructive'),
      expect(separator).toExist(),
    )
  })

  test('Mark as read clears the unread badge', () => {
    scene(
      { update, view },
      given(init()),
      ...openMenu,
      ...chooseItem(markAsRead),
      expect(unreadBadge).toBeAbsent(),
      expect(lastAction).toHaveText('Marked the chat as read.'),
    )
  })

  test('Mute softens the badge', () => {
    scene(
      { update, view },
      given(init()),
      ...openMenu,
      ...chooseItem(mute),
      expect(lastAction).toHaveText('Muted notifications for this chat.'),
      expect(unreadBadge).toHaveAttr('data-variant', 'secondary'),
    )
  })

  test('choosing Delete conversation asks for confirmation first', () => {
    scene(
      { update, view },
      given(init()),
      ...deleteFlow,
      expect(panel).toExist(),
      expect(confirmDelete).toHaveClass('text-destructive'),
      expect(cancel).toExist(),
      expect(row).toExist(),
      click(cancel),
      ...closedDialog,
      expect(panel).toBeAbsent(),
      expect(row).toExist(),
      expect(toastEntry).toBeAbsent(),
    )
  })

  test('confirming the delete removes the row and shows the Undo toast', () => {
    scene(
      { update, view },
      given(modelAskingToDelete()),
      ...askedToDelete,
      ...confirmedDelete(STALE_TIMER_VERSION),
      expect(row).toBeAbsent(),
      expect(toastEntry).toContainText('Conversation deleted'),
      expect(undo).toExist(),
      expect(restore).toExist(),
      click(undo),
      ...toastLeaves,
    )
  })

  test('Undo on the toast brings the conversation back', () => {
    scene(
      { update, view },
      given(modelAskingToDelete()),
      ...askedToDelete,
      ...confirmedDelete(STALE_TIMER_VERSION),
      click(undo),
      ...toastLeaves,
      expect(row).toExist(),
      expect(toastEntry).toBeAbsent(),
      expect(lastAction).toHaveText('Brought the conversation back.'),
    )
  })

  test('the toast leaves on its own after its time is up', () => {
    scene(
      { update, view },
      given(modelAskingToDelete()),
      ...askedToDelete,
      ...confirmedDelete(0),
      ...toastLeaves,
      expect(toastEntry).toBeAbsent(),
      expect(row).toBeAbsent(),
      expect(restore).toExist(),
    )
  })

  test('Restore conversation brings the row back after the toast is gone', () => {
    scene(
      { update, view },
      given(modelAskingToDelete()),
      ...askedToDelete,
      ...confirmedDelete(0),
      ...toastLeaves,
      click(restore),
      expect(row).toExist(),
      expect(restore).toBeAbsent(),
    )
  })
})
