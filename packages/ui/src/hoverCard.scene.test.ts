import type { HtmlBuilder } from 'foldkit/html'
import {
  Command,
  Mount,
  expect,
  focus,
  given,
  hover,
  role,
  scene,
  selector,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { HoverIntent } from '@foldkit/ui'

import * as HoverCard from './hoverCard'

const acknowledgeAnchor = Mount.resolve(
  HoverCard.AnchorHoverCard,
  HoverCard.Message.CompletedAnchorHoverCard(),
)

const fromHoverIntent = (message: HoverIntent.Message): HoverCard.Message =>
  HoverCard.Message.GotHoverIntentMessage({ message })

type Options = Omit<
  Partial<HoverCard.ViewInputs>,
  'buttonContent' | 'toTrigger'
>

const view =
  (options: Options = {}) =>
  (model: HoverCard.Model, h: HtmlBuilder<HoverCard.Message>) =>
    HoverCard.view(
      model,
      {
        buttonContent: ['@maria'],
        toContent: () => [h.p([], ['Maria Santos, last seen 4 minutes ago'])],
        ...options,
      },
      h,
    )

const linkView = (model: HoverCard.Model, h: HtmlBuilder<HoverCard.Message>) =>
  HoverCard.view(
    model,
    {
      toTrigger: ({ attributes, className }) =>
        h.a([...attributes, h.Class(className), h.Href('/maria')], ['@maria']),
      toContent: () => [h.p([], ['Maria Santos, last seen 4 minutes ago'])],
    },
    h,
  )

const trigger = role('button', { name: '@maria' })
const panel = selector('#test-panel')

const closedModel = HoverCard.init({ id: 'test' })
const openModel = HoverCard.update(
  closedModel,
  fromHoverIntent(HoverIntent.Message.FocusedTrigger()),
).model
const enteringModel = HoverCard.update(
  HoverCard.init({ id: 'test', isAnimated: true }),
  fromHoverIntent(HoverIntent.Message.FocusedTrigger()),
).model

describe('HoverCard', () => {
  test('a closed card renders only the link Button trigger', () => {
    scene(
      { update: HoverCard.update, view: view() },
      given(closedModel),
      expect(trigger).toHaveAttr('id', 'test-trigger'),
      expect(trigger).toHaveAttr('type', 'button'),
      expect(trigger).toHaveAttr('aria-expanded', 'false'),
      expect(trigger).toHaveClass('text-primary'),
      expect(trigger).toHaveClass('hover:underline'),
      expect(trigger).toHaveHandler('mouseenter'),
      expect(trigger).toHaveHandler('focus'),
      expect(trigger).not.toHaveAttr('data-open'),
      expect(panel).toBeAbsent(),
    )
  })

  test('the open panel is the popover surface with hover intent handlers', () => {
    scene(
      { update: HoverCard.update, view: view() },
      given(openModel),
      acknowledgeAnchor,
      expect(trigger).toHaveAttr('data-open', ''),
      expect(trigger).toHaveAttr('aria-expanded', 'true'),
      expect(trigger).toHaveAttr('aria-controls', 'test-panel'),
      expect(panel).toHaveAttr('data-open', ''),
      expect(panel).toHaveText('Maria Santos, last seen 4 minutes ago'),
      expect(panel).toHaveClass('z-50'),
      expect(panel).toHaveClass('w-72'),
      expect(panel).toHaveClass('rounded-lg'),
      expect(panel).toHaveClass('bg-popover'),
      expect(panel).toHaveClass('p-2.5'),
      expect(panel).toHaveClass('text-xs/relaxed'),
      expect(panel).toHaveClass('text-popover-foreground'),
      expect(panel).toHaveClass('shadow-md'),
      expect(panel).toHaveClass('ring-1'),
      expect(panel).toHaveClass('ring-foreground/10'),
      expect(panel).toHaveClass('outline-hidden'),
      expect(panel).toHaveHandler('mouseenter'),
      expect(panel).toHaveHandler('mouseleave'),
      expect(panel).toHaveHandler('focusin'),
      expect(panel).toHaveHandler('focusout'),
      expect(panel).toHaveStyle('position', 'absolute'),
      expect(panel).toHaveStyle('visibility', 'hidden'),
      expect(panel).toHaveHook('insert'),
    )
  })

  test('toTrigger renders a link with the intent handlers and the Button classes', () => {
    const link = role('link', { name: '@maria' })

    scene(
      { update: HoverCard.update, view: linkView },
      given(openModel),
      acknowledgeAnchor,
      expect(link).toHaveAttr('id', 'test-trigger'),
      expect(link).toHaveAttr('href', '/maria'),
      expect(link).toHaveAttr('aria-expanded', 'true'),
      expect(link).toHaveAttr('data-open', ''),
      expect(link).not.toHaveAttr('type'),
      expect(link).toHaveClass('hover:underline'),
      expect(link).toHaveHandler('mouseenter'),
      expect(link).toHaveHandler('focus'),
    )
  })

  test("the panel carries Foldkit's lifecycle transition", () => {
    scene(
      { update: HoverCard.update, view: view() },
      given(enteringModel),
      acknowledgeAnchor,
      expect(panel).toHaveAttr('data-closed', ''),
      expect(panel).toHaveAttr('data-enter', ''),
      expect(panel).toHaveClass('transition'),
      expect(panel).toHaveClass('duration-100'),
      expect(panel).toHaveClass('ease-out'),
      expect(panel).toHaveClass('data-closed:opacity-0'),
      expect(panel).toHaveClass('data-closed:scale-95'),
    )
  })

  test('the trigger variant, size and className and the panel className are overridable', () => {
    scene(
      {
        update: HoverCard.update,
        view: view({
          buttonVariant: 'outline',
          buttonSize: 'sm',
          buttonClassName: 'w-40',
          panelClassName: 'w-96',
        }),
      },
      given(openModel),
      acknowledgeAnchor,
      expect(trigger).toHaveClass('border-border'),
      expect(trigger).toHaveClass('h-6'),
      expect(trigger).toHaveClass('w-40'),
      expect(trigger).not.toHaveClass('hover:underline'),
      expect(panel).toHaveClass('w-96'),
      expect(panel).not.toHaveClass('w-72'),
    )
  })

  test('an icon trigger takes its name from ariaLabel', () => {
    scene(
      {
        update: HoverCard.update,
        view: view({ ariaLabel: 'Preview Maria Santos', buttonSize: 'icon' }),
      },
      given(closedModel),
      expect(role('button', { name: 'Preview Maria Santos' })).toHaveAttr(
        'aria-label',
        'Preview Maria Santos',
      ),
    )
  })

  test('focusing the trigger opens the card at once', () => {
    scene(
      { update: HoverCard.update, view: view() },
      given(closedModel),
      focus(trigger),
      expect(panel).toExist(),
      acknowledgeAnchor,
    )
  })

  test('hovering the trigger opens the card after the open delay', () => {
    scene(
      { update: HoverCard.update, view: view() },
      given(closedModel),
      hover(trigger),
      expect(panel).toBeAbsent(),
      Command.resolve(
        HoverIntent.WaitBeforeOpening,
        HoverIntent.Message.CompletedWaitBeforeOpening({ version: 1 }),
      ),
      expect(panel).toExist(),
      acknowledgeAnchor,
    )
  })
})
