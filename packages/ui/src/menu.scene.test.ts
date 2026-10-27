import { Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'
import {
  Command,
  Mount,
  click,
  expect,
  given,
  role,
  scene,
  selector,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import {
  AnchorMenu,
  ClickItem,
  FocusButton,
  PortalMenuBackdrop,
} from '@foldkit/ui/menu'

import * as Menu from './menu'

type Action = 'Pin' | 'Mute' | 'Archive' | 'Delete'

const ACTIONS: ReadonlyArray<Action> = ['Pin', 'Mute', 'Archive', 'Delete']

const ActionMenu = Menu.create<Action>()

const acknowledgeAnchor = Mount.resolve(
  AnchorMenu,
  Menu.Message.CompletedAnchorMenu(),
)

const acknowledgeBackdrop = Mount.resolve(
  PortalMenuBackdrop,
  Menu.Message.CompletedPortalMenuBackdrop(),
)

const groupOf = (action: Action): string =>
  action === 'Delete' ? 'danger' : 'conversation'

type Options = Partial<Menu.ViewInputs<Action>>

const view =
  (options: Options = {}) =>
  (model: Menu.Model, h: HtmlBuilder<Menu.Message>) => {
    const itemToContent = (action: Action): Html => h.span([], [action])

    return ActionMenu.view(
      model,
      {
        items: ACTIONS,
        itemToContent,
        itemToVariant: action =>
          action === 'Delete' ? 'destructive' : 'default',
        isItemDisabled: action => action === 'Mute',
        itemGroupKey: groupOf,
        groupToHeading: groupKey =>
          groupKey === 'conversation'
            ? h.span([], ['Conversation'])
            : undefined,
        buttonContent: h.span([], ['Actions']),
        ariaLabel: 'Conversation actions',
        ...options,
      },
      h,
    )
  }

const trigger = role('button', { name: 'Conversation actions' })
const items = selector('#test-items')
const pin = role('menuitem', { name: 'Pin' })
const mute = role('menuitem', { name: 'Mute' })
const remove = role('menuitem', { name: 'Delete' })
const heading = selector('[role="presentation"]')
const separator = selector('[role="separator"]')

const closedModel = Menu.init({ id: 'test' })
const openModel = ActionMenu.update(
  closedModel,
  Menu.Message.Opened({ maybeActiveItemIndex: Option.some(0) }),
).model

describe('Menu', () => {
  test('a closed menu renders only the outline Button trigger', () => {
    scene(
      { update: ActionMenu.update, view: view() },
      given(closedModel),
      expect(trigger).toHaveAttr('aria-haspopup', 'menu'),
      expect(trigger).toHaveAttr('aria-expanded', 'false'),
      expect(trigger).toHaveClass('h-7'),
      expect(trigger).toHaveClass('border-border'),
      expect(trigger).not.toHaveAttr('data-open'),
      expect(items).toBeAbsent(),
    )
  })

  test('the open panel is the popover surface', () => {
    scene(
      { update: ActionMenu.update, view: view() },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(trigger).toHaveAttr('data-open', ''),
      expect(items).toHaveAttr('role', 'menu'),
      expect(items).toHaveClass('z-50'),
      expect(items).toHaveClass('min-w-32'),
      expect(items).toHaveClass('overflow-y-auto'),
      expect(items).toHaveClass('rounded-lg'),
      expect(items).toHaveClass('bg-popover'),
      expect(items).toHaveClass('p-1'),
      expect(items).toHaveClass('text-popover-foreground'),
      expect(items).toHaveClass('shadow-md'),
      expect(items).toHaveClass('ring-1'),
      expect(items).toHaveClass('ring-foreground/10'),
      expect(items).toHaveClass('transition'),
      expect(items).toHaveClass('data-closed:opacity-0'),
      expect(items).toHaveClass('data-closed:scale-95'),
    )
  })

  test('items carry the Mira row and the active and disabled hooks', () => {
    scene(
      { update: ActionMenu.update, view: view() },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(pin).toHaveClass('min-h-7'),
      expect(pin).toHaveClass('rounded-md'),
      expect(pin).toHaveClass('px-2'),
      expect(pin).toHaveClass('py-1'),
      expect(pin).toHaveClass('text-xs/relaxed'),
      expect(pin).toHaveClass('cursor-default'),
      expect(pin).toHaveClass('data-active:bg-accent'),
      expect(pin).toHaveClass('data-active:text-accent-foreground'),
      expect(pin).toHaveClass('data-disabled:opacity-50'),
      expect(pin).toHaveAttr('data-active', ''),
      expect(pin).not.toHaveAttr('data-disabled'),
      expect(mute).toHaveAttr('data-disabled', ''),
      expect(mute).toHaveAttr('aria-disabled', 'true'),
      expect(mute).not.toHaveAttr('data-active'),
    )
  })

  test('a group heading is the muted label above its items', () => {
    scene(
      { update: ActionMenu.update, view: view() },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(heading).toHaveText('Conversation'),
      expect(heading).toHaveClass('px-2'),
      expect(heading).toHaveClass('py-1.5'),
      expect(heading).toHaveClass('text-xs'),
      expect(heading).toHaveClass('text-muted-foreground'),
    )
  })

  test('a separator sits between groups', () => {
    scene(
      { update: ActionMenu.update, view: view() },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(separator).toHaveClass('-mx-1'),
      expect(separator).toHaveClass('my-1'),
      expect(separator).toHaveClass('h-px'),
      expect(separator).toHaveClass('bg-border/50'),
    )
  })

  test('the destructive variant tints the row and its icon', () => {
    scene(
      { update: ActionMenu.update, view: view() },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(remove).toHaveClass('text-destructive'),
      expect(remove).toHaveClass('data-active:bg-destructive/10'),
      expect(remove).toHaveClass('data-active:text-destructive'),
      expect(remove).toHaveClass('dark:data-active:bg-destructive/20'),
      expect(remove).toHaveClass('[&_svg]:text-destructive'),
      expect(pin).not.toHaveClass('text-destructive'),
    )
  })

  test('the trigger variant, size and className and the panel className are overridable', () => {
    scene(
      {
        update: ActionMenu.update,
        view: view({
          buttonVariant: 'ghost',
          buttonSize: 'sm',
          buttonClassName: 'w-40',
          itemsClassName: 'min-w-48',
          itemClassName: 'text-sm',
        }),
      },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(trigger).toHaveClass('h-6'),
      expect(trigger).toHaveClass('w-40'),
      expect(trigger).toHaveClass('hover:bg-muted'),
      expect(trigger).not.toHaveClass('border-border'),
      expect(items).toHaveClass('min-w-48'),
      expect(items).not.toHaveClass('min-w-32'),
      expect(pin).toHaveClass('text-sm'),
      expect(pin).not.toHaveClass('text-xs/relaxed'),
    )
  })

  test('choosing an item closes the menu', () => {
    scene(
      { update: ActionMenu.update, view: view() },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      click(pin),
      Command.resolveAll(
        [FocusButton, Menu.Message.CompletedFocusButton()],
        [ClickItem, Menu.Message.CompletedClickItem()],
      ),
      expect(items).toBeAbsent(),
      Mount.expectEnded(AnchorMenu, PortalMenuBackdrop),
    )
  })
})
