import { Predicate } from 'effect'
import { Submodel } from 'foldkit'
import type { ChildAttribute, Html, HtmlBuilder } from 'foldkit/html'

import { Tooltip as FoldkitTooltip } from '@foldkit/ui'
import type {
  AnchorConfig,
  ViewInputs as FoldkitViewInputs,
} from '@foldkit/ui/tooltip'

import * as Button from './button'
import { cn } from './cn'

/**
 * Tooltip: the shadcn Mira tooltip over Foldkit's `Tooltip` Submodel.
 *
 * The Model, Messages, `init` and the update helpers are Foldkit's own; this
 * module replaces the view. The trigger is a `Button` (outline by default,
 * `data-open` while the tip shows) and the panel is Mira's inverted bubble
 * with a small rotated-square arrow. Foldkit publishes no arrow bundle for a
 * tooltip, so the arrow sits at the centre of the edge facing the trigger and
 * follows `data-placement` when the panel flips; it points at the trigger for
 * the four centred placements. The panel carries `data-slot="tooltip-content"`
 * so a `Kbd` inside it inverts its colours. Foldkit's tooltip has no leave
 * lifecycle, so the bubble appears and disappears without a transition. A
 * trigger that needs its own handler (a button that does something) comes from
 * `toTrigger`, which receives Foldkit's trigger attributes and the Button
 * classes and runs in the caller's builder. The bubble's `content` is a plain
 * array: a tooltip is never interactive, and Foldkit rejects an element that
 * already carries a handler inside the inputs of `h.submodel`.
 *
 *   Tooltip.view(model, { buttonContent: ['Copy'], content: ['Copy pairing code'] }, h)
 */

export {
  Model,
  Message,
  OutMessage,
  init,
  update,
  triggerId,
  reflectShowDelay,
  type AnchorConfig,
  type Hidden,
  type InitConfig,
  type Shown,
} from '@foldkit/ui/tooltip'

const WRAPPER_CLASS_NAME = 'relative inline-block'

const PANEL_CLASS_NAME =
  'group/tooltip z-50 inline-flex w-fit max-w-xs items-center gap-1.5 overflow-visible! rounded-md bg-foreground px-3 py-1.5 text-xs text-background has-data-[slot=kbd]:pr-1.5 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm'

const ARROW_CLASS_NAME =
  'pointer-events-none absolute z-50 size-2.5 rotate-45 rounded-[2px] bg-foreground group-data-[placement=bottom]/tooltip:top-0 group-data-[placement=bottom]/tooltip:left-1/2 group-data-[placement=bottom]/tooltip:-translate-x-1/2 group-data-[placement=bottom]/tooltip:translate-y-[calc(2px_-_50%)] group-data-[placement=left]/tooltip:top-1/2 group-data-[placement=left]/tooltip:right-0 group-data-[placement=left]/tooltip:-translate-y-1/2 group-data-[placement=left]/tooltip:translate-x-[calc(50%_-_2px)] group-data-[placement=right]/tooltip:top-1/2 group-data-[placement=right]/tooltip:left-0 group-data-[placement=right]/tooltip:-translate-y-1/2 group-data-[placement=right]/tooltip:translate-x-[calc(2px_-_50%)] group-data-[placement=top]/tooltip:bottom-0 group-data-[placement=top]/tooltip:left-1/2 group-data-[placement=top]/tooltip:-translate-x-1/2 group-data-[placement=top]/tooltip:translate-y-[calc(50%_-_2px)]'

const ANCHOR: AnchorConfig = { placement: 'top', gap: 4, padding: 8 }

const ARROW_ANCHOR: AnchorConfig = { placement: 'top', gap: 10, padding: 8 }

/** What `toTrigger` receives: Foldkit's trigger attributes (id,
 *  `aria-describedby`, `data-open`, the hover and focus handlers) and the
 *  Button classes for the configured variant and size. */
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
    /** Where the bubble sits, merged over `top` with a 10px gap and 8px of
     *  viewport padding, or a 4px gap when `hasArrow` is false. */
    anchor?: AnchorConfig
    content: ReadonlyArray<Html | string>
    hasArrow?: boolean
    buttonVariant?: Button.Variant
    buttonSize?: Button.Size
    buttonClassName?: string
    panelClassName?: string
    className?: string
  }>

const arrowView = (h: HtmlBuilder<FoldkitTooltip.Message>): Html =>
  h.span([h.AriaHidden(true), h.Class(ARROW_CLASS_NAME)])

export const view = Submodel.defineView<
  FoldkitTooltip.Model,
  FoldkitTooltip.Message,
  ViewInputs
>((model, inputs, h) => {
  const {
    anchor,
    buttonContent,
    toTrigger,
    content,
    hasArrow = true,
    buttonVariant,
    buttonSize,
    buttonClassName,
    panelClassName,
    className,
    ...foldkitInputs
  } = inputs

  return FoldkitTooltip.view(
    model,
    {
      ...foldkitInputs,
      anchor: { ...(hasArrow ? ARROW_ANCHOR : ANCHOR), ...anchor },
      toView: ({ trigger, panel, isVisible }) => {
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
                  [...trigger, h.Class(triggerClassName)],
                  buttonContent ?? [],
                )
              : toTrigger({ attributes: trigger, className: triggerClassName }),
            ...(isVisible
              ? [
                  h.div(
                    [
                      ...panel,
                      h.DataAttribute('slot', 'tooltip-content'),
                      h.Class(cn(PANEL_CLASS_NAME, panelClassName)),
                    ],
                    [...content, ...(hasArrow ? [arrowView(h)] : [])],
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
