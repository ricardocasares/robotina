import type { HtmlBuilder } from 'foldkit/html'
import { Mount, expect, given, role, scene, selector } from 'foldkit/scene'
import { describe, test } from 'vitest'

import { AnchorTooltip } from '@foldkit/ui/tooltip'

import * as Tooltip from './tooltip'

const acknowledgeAnchor = Mount.resolve(
  AnchorTooltip,
  Tooltip.Message.CompletedAnchorTooltip(),
)

type Options = Omit<Partial<Tooltip.ViewInputs>, 'buttonContent' | 'toTrigger'>

const view =
  (options: Options = {}) =>
  (model: Tooltip.Model, h: HtmlBuilder<Tooltip.Message>) =>
    Tooltip.view(
      model,
      {
        buttonContent: ['Copy'],
        content: ['Copy pairing code'],
        ...options,
      },
      h,
    )

const buttonView = (model: Tooltip.Model, h: HtmlBuilder<Tooltip.Message>) =>
  Tooltip.view(
    model,
    {
      toTrigger: ({ attributes, className }) =>
        h.button([...attributes, h.Class(className)], ['Copy']),
      content: ['Copy pairing code'],
    },
    h,
  )

const trigger = role('button', { name: 'Copy' })
const panel = selector('#test-panel')
const arrow = selector('#test-panel span')

const hiddenModel = Tooltip.init({ id: 'test' })
const visibleModel = Tooltip.update(
  hiddenModel,
  Tooltip.Message.FocusedTrigger(),
).model

describe('Tooltip', () => {
  test('a hidden tooltip renders only the outline Button trigger', () => {
    scene(
      { update: Tooltip.update, view: view() },
      given(hiddenModel),
      expect(trigger).toHaveAttr('aria-describedby', 'test-panel'),
      expect(trigger).toHaveAttr('type', 'button'),
      expect(trigger).toHaveClass('h-7'),
      expect(trigger).toHaveClass('border-border'),
      expect(trigger).not.toHaveAttr('data-open'),
      expect(panel).toBeAbsent(),
    )
  })

  test('the visible panel is the inverted bubble', () => {
    scene(
      { update: Tooltip.update, view: view() },
      given(visibleModel),
      acknowledgeAnchor,
      expect(trigger).toHaveAttr('data-open', ''),
      expect(panel).toHaveAttr('role', 'tooltip'),
      expect(panel).toHaveAttr('data-slot', 'tooltip-content'),
      expect(panel).toHaveText('Copy pairing code'),
      expect(panel).toHaveClass('z-50'),
      expect(panel).toHaveClass('inline-flex'),
      expect(panel).toHaveClass('w-fit'),
      expect(panel).toHaveClass('max-w-xs'),
      expect(panel).toHaveClass('items-center'),
      expect(panel).toHaveClass('gap-1.5'),
      expect(panel).toHaveClass('rounded-md'),
      expect(panel).toHaveClass('bg-foreground'),
      expect(panel).toHaveClass('px-3'),
      expect(panel).toHaveClass('py-1.5'),
      expect(panel).toHaveClass('text-xs'),
      expect(panel).toHaveClass('text-background'),
      expect(panel).toHaveStyle('pointerEvents', 'none'),
    )
  })

  test('a Kbd inside the bubble tightens the right padding and lifts above the arrow', () => {
    scene(
      { update: Tooltip.update, view: view() },
      given(visibleModel),
      acknowledgeAnchor,
      expect(panel).toHaveClass('has-data-[slot=kbd]:pr-1.5'),
      expect(panel).toHaveClass('**:data-[slot=kbd]:z-50'),
      expect(panel).toHaveClass('**:data-[slot=kbd]:rounded-sm'),
    )
  })

  test('the arrow is a rotated square that follows the placement', () => {
    scene(
      { update: Tooltip.update, view: view() },
      given(visibleModel),
      acknowledgeAnchor,
      expect(arrow).toHaveAttr('aria-hidden', 'true'),
      expect(arrow).toHaveClass('size-2.5'),
      expect(arrow).toHaveClass('rotate-45'),
      expect(arrow).toHaveClass('rounded-[2px]'),
      expect(arrow).toHaveClass('bg-foreground'),
      expect(arrow).toHaveClass('group-data-[placement=top]/tooltip:bottom-0'),
      expect(arrow).toHaveClass('group-data-[placement=bottom]/tooltip:top-0'),
      expect(arrow).toHaveClass('group-data-[placement=left]/tooltip:right-0'),
      expect(arrow).toHaveClass('group-data-[placement=right]/tooltip:left-0'),
    )
  })

  test('hasArrow false renders the bubble alone', () => {
    scene(
      { update: Tooltip.update, view: view({ hasArrow: false }) },
      given(visibleModel),
      acknowledgeAnchor,
      expect(panel).toHaveText('Copy pairing code'),
      expect(arrow).toBeAbsent(),
    )
  })

  test('the trigger variant, size and className and the panel className are overridable', () => {
    scene(
      {
        update: Tooltip.update,
        view: view({
          buttonVariant: 'ghost',
          buttonSize: 'icon',
          buttonClassName: 'text-muted-foreground',
          panelClassName: 'max-w-sm',
        }),
      },
      given(visibleModel),
      acknowledgeAnchor,
      expect(trigger).toHaveClass('size-7'),
      expect(trigger).toHaveClass('text-muted-foreground'),
      expect(trigger).not.toHaveClass('border-border'),
      expect(panel).toHaveClass('max-w-sm'),
      expect(panel).not.toHaveClass('max-w-xs'),
    )
  })

  test('toTrigger renders a custom trigger with the bundle and the Button classes', () => {
    scene(
      { update: Tooltip.update, view: buttonView },
      given(visibleModel),
      acknowledgeAnchor,
      expect(trigger).toHaveAttr('id', 'test-trigger'),
      expect(trigger).toHaveAttr('aria-describedby', 'test-panel'),
      expect(trigger).toHaveAttr('data-open', ''),
      expect(trigger).toHaveClass('border-border'),
      expect(trigger).toHaveHandler('mouseenter'),
    )
  })

  test('a disabled trigger carries the hook and ignores hover and focus', () => {
    scene(
      { update: Tooltip.update, view: view({ isDisabled: true }) },
      given(hiddenModel),
      expect(trigger).toHaveAttr('data-disabled', ''),
      expect(trigger).toHaveAttr('aria-disabled', 'true'),
      expect(trigger).toHaveClass('data-disabled:opacity-50'),
      expect(trigger).not.toHaveHandler('mouseenter'),
      expect(trigger).not.toHaveHandler('focus'),
    )
  })

  test('an icon trigger takes its name from ariaLabel', () => {
    scene(
      {
        update: Tooltip.update,
        view: view({ ariaLabel: 'Copy pairing code', buttonSize: 'icon' }),
      },
      given(hiddenModel),
      expect(role('button', { name: 'Copy pairing code' })).toHaveAttr(
        'aria-label',
        'Copy pairing code',
      ),
    )
  })
})
