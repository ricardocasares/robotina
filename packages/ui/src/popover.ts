import { Predicate } from 'effect'
import { Submodel } from 'foldkit'
import type { ChildAttribute, Html, HtmlBuilder } from 'foldkit/html'

import { Popover as FoldkitPopover } from '@foldkit/ui'
import type {
  AnchorConfig,
  ViewInputs as FoldkitViewInputs,
} from '@foldkit/ui/popover'

import * as Button from './button'
import { cn } from './cn'

/**
 * Popover: the shadcn Mira popover over Foldkit's `Popover` Submodel.
 *
 * The Model, Messages, `init` and the update helpers are Foldkit's own; this
 * module replaces the view. The trigger is a `Button` (outline by default,
 * `data-open` while the panel is open), the panel is a popover surface that
 * holds any content, and an optional arrow is drawn from Foldkit's `arrow`
 * bundle and follows `data-placement` when the panel flips. Pass
 * `isAnimated: true` to `init` and the panel fades and scales through
 * Foldkit's `data-closed` lifecycle. `header`, `title` and `description` are
 * the Mira text parts for the panel content. A trigger that is not a plain
 * button (an avatar, a link) comes from `toTrigger`, which receives Foldkit's
 * trigger attributes and the Button classes and runs in the caller's
 * builder:
 *
 * The panel content is a function, `toContent`, because Foldkit runs a
 * function in the caller's builder while it rejects an element that already
 * carries a handler; it also means the content is only built while the panel
 * is visible.
 *
 *   Popover.view(model, { buttonContent: ['Dimensions'], toContent: () => [Popover.title({ children: ['Dimensions'] }, h)] }, h)
 */

export {
  Model,
  Message,
  OutMessage,
  init,
  update,
  open,
  close,
  buttonId,
  arrowId,
  type AnchorConfig,
  type Closed,
  type InitConfig,
  type Opened,
} from '@foldkit/ui/popover'

const WRAPPER_CLASS_NAME = 'relative inline-block'

const PANEL_CLASS_NAME =
  'group/popover z-50 flex w-72 flex-col gap-4 rounded-lg bg-popover p-2.5 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden transition duration-100 ease-out data-closed:scale-95 data-closed:opacity-0 data-[placement=bottom]:origin-top data-[placement=left]:origin-right data-[placement=right]:origin-left data-[placement=top]:origin-bottom'

const BACKDROP_CLASS_NAME = 'fixed inset-0 z-40'

const ARROW_CLASS_NAME =
  'pointer-events-none absolute size-4 left-(--arrow-x) top-(--arrow-y) group-data-[placement=bottom]/popover:-top-2 group-data-[placement=left]/popover:-right-2 group-data-[placement=left]/popover:rotate-90 group-data-[placement=right]/popover:-left-2 group-data-[placement=right]/popover:-rotate-90 group-data-[placement=top]/popover:-bottom-2 group-data-[placement=top]/popover:rotate-180'

const ARROW_FILL_CLASS_NAME = 'fill-popover stroke-none'

const ARROW_OUTLINE_CLIP_CLASS_NAME = 'overflow-hidden'

const ARROW_OUTLINE_CLASS_NAME =
  'fill-none stroke-foreground/10 stroke-1 [stroke-linejoin:round]'

const HEADER_CLASS_NAME = 'flex flex-col gap-1 text-xs'

const TITLE_CLASS_NAME = 'text-sm font-medium'

const DESCRIPTION_CLASS_NAME = 'text-muted-foreground'

const ANCHOR: AnchorConfig = { placement: 'bottom', gap: 4, padding: 8 }

const ARROW_ANCHOR: AnchorConfig = { placement: 'bottom', gap: 10, padding: 8 }

const ARROW_PADDING = 12

/** What `toTrigger` receives: Foldkit's trigger attributes (id, `aria-expanded`,
 *  `aria-controls`, `data-open`, the handlers) and the Button classes for the
 *  configured variant and size. */
export type TriggerRender = Readonly<{
  attributes: ReadonlyArray<ChildAttribute>
  className: string
}>

type TriggerInputs =
  | Readonly<{
      buttonContent: ReadonlyArray<Html | string>
      toTrigger?: never
    }>
  | Readonly<{
      toTrigger: (render: TriggerRender) => Html
      buttonContent?: never
    }>

export type ViewInputs = Omit<FoldkitViewInputs, 'toView' | 'anchor'> &
  TriggerInputs &
  Readonly<{
    /** Where the panel sits, merged over `bottom` with a 4px gap and 8px of
     *  viewport padding, or a 10px gap when `hasArrow` is true so the arrow
     *  clears the trigger. */
    anchor?: AnchorConfig
    /** Builds the panel content when the panel is visible. It runs in the
     *  caller's builder, so a handler inside it dispatches the caller's
     *  Messages. */
    toContent: () => ReadonlyArray<Html | string>
    hasArrow?: boolean
    buttonVariant?: Button.Variant
    buttonSize?: Button.Size
    buttonClassName?: string
    panelClassName?: string
    className?: string
  }>

const arrowView = (
  arrow: ReadonlyArray<ChildAttribute>,
  h: HtmlBuilder<FoldkitPopover.Message>,
): Html =>
  h.svg(
    [...arrow, h.Class(ARROW_CLASS_NAME), h.ViewBox('0 0 16 16')],
    [
      h.path([
        h.Class(ARROW_FILL_CLASS_NAME),
        h.D('M 0.5 8 L 8 0.5 L 15.5 8 V 10 H 0.5 Z'),
      ]),
      h.svg(
        [
          h.Class(ARROW_OUTLINE_CLIP_CLASS_NAME),
          h.Width('16'),
          h.Height('8'),
          h.ViewBox('0 0 16 8'),
        ],
        [
          h.path([
            h.Class(ARROW_OUTLINE_CLASS_NAME),
            h.D('M 0.5 8 L 8 0.5 L 15.5 8'),
          ]),
        ],
      ),
    ],
  )

export const view = Submodel.defineView<
  FoldkitPopover.Model,
  FoldkitPopover.Message,
  ViewInputs
>((model, inputs, h) => {
  const {
    anchor,
    buttonContent,
    toTrigger,
    toContent,
    hasArrow = false,
    buttonVariant,
    buttonSize,
    buttonClassName,
    panelClassName,
    className,
    ...foldkitInputs
  } = inputs

  return FoldkitPopover.view(
    model,
    {
      arrowPadding: ARROW_PADDING,
      ...foldkitInputs,
      anchor: { ...(hasArrow ? ARROW_ANCHOR : ANCHOR), ...anchor },
      toView: ({ button, panel, backdrop, arrow, isVisible }) => {
        const triggerClassName = Button.className({
          variant: buttonVariant ?? 'outline',
          size: buttonSize,
          className: buttonClassName,
        })

        return h.div(
          [h.Class(cn(WRAPPER_CLASS_NAME, className))],
          [
            Predicate.isUndefined(toTrigger)
              ? h.button(
                  [...button, h.Class(triggerClassName)],
                  buttonContent ?? [],
                )
              : toTrigger({ attributes: button, className: triggerClassName }),
            ...(isVisible
              ? [
                  h.div([...backdrop, h.Class(BACKDROP_CLASS_NAME)]),
                  h.div(
                    [...panel, h.Class(cn(PANEL_CLASS_NAME, panelClassName))],
                    [
                      ...(hasArrow ? [arrowView(arrow, h)] : []),
                      ...toContent(),
                    ],
                  ),
                ]
              : []),
          ],
        )
      },
    },
    h,
  )
})

export type PartConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export const header = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div([h.Class(cn(HEADER_CLASS_NAME, config.className))], config.children)

export const title = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div([h.Class(cn(TITLE_CLASS_NAME, config.className))], config.children)

export const description = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.p([h.Class(cn(DESCRIPTION_CLASS_NAME, config.className))], config.children)
