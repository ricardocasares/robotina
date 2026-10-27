import type { HtmlBuilder } from 'foldkit/html'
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
  AnchorPopover,
  FocusButton,
  PortalPopoverBackdrop,
} from '@foldkit/ui/popover'

import * as Popover from './popover'

const acknowledgeAnchor = Mount.resolve(
  AnchorPopover,
  Popover.Message.CompletedAnchorPopover(),
)

const acknowledgeBackdrop = Mount.resolve(
  PortalPopoverBackdrop,
  Popover.Message.CompletedPortalPopoverBackdrop(),
)

type Options = Omit<
  Partial<Popover.ViewInputs>,
  'buttonContent' | 'toTrigger' | 'toContent'
> &
  Readonly<{ hasParts?: boolean }>

const view =
  ({ hasParts = false, ...options }: Options = {}) =>
  (model: Popover.Model, h: HtmlBuilder<Popover.Message>) =>
    Popover.view(
      model,
      {
        buttonContent: ['Dimensions'],
        toContent: () =>
          hasParts
            ? [
                Popover.header(
                  {
                    children: [
                      Popover.title({ children: ['Dimensions'] }, h),
                      Popover.description(
                        { children: ['Set the dimensions for the layer.'] },
                        h,
                      ),
                    ],
                  },
                  h,
                ),
              ]
            : [h.p([], ['Width and height'])],
        ...options,
      },
      h,
    )

const linkView = (model: Popover.Model, h: HtmlBuilder<Popover.Message>) =>
  Popover.view(
    model,
    {
      toTrigger: ({ attributes, className }) =>
        h.a([...attributes, h.Class(className), h.Href('#')], ['Dimensions']),
      toContent: () => [h.p([], ['Width and height'])],
    },
    h,
  )

const trigger = role('button', { name: 'Dimensions' })
const panel = selector('#test-panel')
const backdrop = selector('.inset-0')
const arrow = selector('#test-arrow')

const closedModel = Popover.init({ id: 'test' })
const openModel = Popover.update(
  closedModel,
  Popover.Message.RequestedOpen(),
).model
const enteringModel = Popover.update(
  Popover.init({ id: 'test', isAnimated: true }),
  Popover.Message.RequestedOpen(),
).model

describe('Popover', () => {
  test('a closed popover renders only the outline Button trigger', () => {
    scene(
      { update: Popover.update, view: view() },
      given(closedModel),
      expect(trigger).toHaveAttr('aria-expanded', 'false'),
      expect(trigger).toHaveAttr('type', 'button'),
      expect(trigger).toHaveClass('h-7'),
      expect(trigger).toHaveClass('border-border'),
      expect(trigger).not.toHaveAttr('data-open'),
      expect(panel).toBeAbsent(),
      expect(backdrop).toBeAbsent(),
    )
  })

  test('the open panel is the popover surface', () => {
    scene(
      { update: Popover.update, view: view() },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(trigger).toHaveAttr('data-open', ''),
      expect(trigger).toHaveAttr('aria-controls', 'test-panel'),
      expect(panel).toHaveClass('z-50'),
      expect(panel).toHaveClass('flex'),
      expect(panel).toHaveClass('w-72'),
      expect(panel).toHaveClass('flex-col'),
      expect(panel).toHaveClass('gap-4'),
      expect(panel).toHaveClass('rounded-lg'),
      expect(panel).toHaveClass('bg-popover'),
      expect(panel).toHaveClass('p-2.5'),
      expect(panel).toHaveClass('text-xs'),
      expect(panel).toHaveClass('text-popover-foreground'),
      expect(panel).toHaveClass('shadow-md'),
      expect(panel).toHaveClass('ring-1'),
      expect(panel).toHaveClass('ring-foreground/10'),
      expect(panel).toHaveClass('outline-hidden'),
      expect(panel).toHaveText('Width and height'),
      expect(backdrop).toHaveClass('fixed'),
      expect(arrow).toBeAbsent(),
    )
  })

  test("the panel carries Foldkit's lifecycle transition", () => {
    scene(
      { update: Popover.update, view: view() },
      given(enteringModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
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
        update: Popover.update,
        view: view({
          buttonVariant: 'ghost',
          buttonSize: 'sm',
          buttonClassName: 'w-40',
          panelClassName: 'w-96',
        }),
      },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(trigger).toHaveClass('h-6'),
      expect(trigger).toHaveClass('w-40'),
      expect(trigger).toHaveClass('hover:bg-muted'),
      expect(trigger).not.toHaveClass('border-border'),
      expect(panel).toHaveClass('w-96'),
      expect(panel).not.toHaveClass('w-72'),
    )
  })

  test('toTrigger renders a custom trigger with the bundle and the Button classes', () => {
    const link = role('link', { name: 'Dimensions' })

    scene(
      { update: Popover.update, view: linkView },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(link).toHaveAttr('id', 'test-button'),
      expect(link).toHaveAttr('aria-expanded', 'true'),
      expect(link).toHaveAttr('data-open', ''),
      expect(link).toHaveClass('border-border'),
      expect(link).toHaveHandler('click'),
    )
  })

  test('hasArrow draws the arrow from the arrow bundle', () => {
    scene(
      { update: Popover.update, view: view({ hasArrow: true }) },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(arrow).toExist(),
      expect(arrow).toHaveAttr('aria-hidden', 'true'),
      expect(arrow).toHaveClass('absolute'),
      expect(arrow).toHaveClass('size-4'),
      expect(arrow).toHaveClass('left-(--arrow-x)'),
      expect(arrow).toHaveClass('top-(--arrow-y)'),
      expect(arrow).toHaveClass('group-data-[placement=bottom]/popover:-top-2'),
      expect(arrow).toHaveClass('group-data-[placement=top]/popover:-bottom-2'),
      expect(arrow).toHaveClass('group-data-[placement=left]/popover:-right-2'),
      expect(arrow).toHaveClass('group-data-[placement=right]/popover:-left-2'),
      expect(selector('#test-arrow path')).toHaveClass('fill-popover'),
    )
  })

  test('the header, title and description parts carry the Mira text styles', () => {
    scene(
      { update: Popover.update, view: view({ hasParts: true }) },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      expect(selector('#test-panel .text-sm')).toHaveClass('font-medium'),
      expect(selector('#test-panel .text-sm')).toHaveText('Dimensions'),
      expect(selector('#test-panel p')).toHaveClass('text-muted-foreground'),
      expect(selector('#test-panel p')).toHaveText(
        'Set the dimensions for the layer.',
      ),
    )
  })

  test('clicking the trigger opens the panel', () => {
    scene(
      { update: Popover.update, view: view() },
      given(closedModel),
      click(trigger),
      expect(panel).toExist(),
      expect(trigger).toHaveAttr('aria-expanded', 'true'),
      acknowledgeAnchor,
      acknowledgeBackdrop,
    )
  })

  test('clicking the backdrop closes the panel', () => {
    scene(
      { update: Popover.update, view: view() },
      given(openModel),
      acknowledgeAnchor,
      acknowledgeBackdrop,
      click(backdrop),
      Command.resolve(FocusButton, Popover.Message.CompletedFocusButton()),
      expect(panel).toBeAbsent(),
      Mount.expectEnded(AnchorPopover, PortalPopoverBackdrop),
    )
  })

  test('a disabled trigger carries the hook and cannot open', () => {
    scene(
      { update: Popover.update, view: view({ isDisabled: true }) },
      given(closedModel),
      expect(trigger).toHaveAttr('data-disabled', ''),
      expect(trigger).toHaveAttr('aria-disabled', 'true'),
      expect(trigger).toHaveClass('data-disabled:opacity-50'),
      expect(trigger).not.toHaveHandler('click'),
    )
  })
})
