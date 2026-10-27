import { Effect, Match, Option, Predicate, Schema, pipe } from 'effect'
import { Mount, Submodel, Update } from 'foldkit'
import { type ChildAttribute, type Html, childAttributes } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Animation, HoverIntent } from '@foldkit/ui'
import { AnchorConfig, anchorSetup } from '@foldkit/ui/anchor'
import {
  type InitConfig as HoverIntentInitConfig,
  OutMessage,
} from '@foldkit/ui/hoverIntent'

import * as Button from './button'
import { cn } from './cn'

/**
 * Hover Card: the shadcn Mira hover card over Foldkit's `HoverIntent`.
 *
 * HoverIntent is headless: it owns the pointer, focus and Escape intent for a
 * trigger and its panel, and nothing else. This module is the Submodel that
 * finishes it. It positions the panel with Foldkit's Anchor runtime through
 * its own `AnchorHoverCard` Mount (the same positioning Popover and Tooltip
 * use, so the card flips at the viewport edge), and it drives Foldkit's
 * `Animation` lifecycle so `isAnimated: true` fades and scales the card
 * through `data-closed`. Its Model holds the HoverIntent and Animation Models
 * and its OutMessages are HoverIntent's `Opened` and `Closed`.
 *
 * The panel renders next to its trigger rather than in the portal root
 * (`portal: false`), so Tab from the trigger reaches the controls inside the
 * card. Pass `anchor: { portal: true }` when an ancestor clips overflow.
 * The trigger is a `Button` (a link look by default) and carries `data-open`
 * while the card shows. A trigger that is not a plain button (an `<a>` with an
 * `href`) comes from `toTrigger`, which receives the trigger attributes and
 * the Button classes and runs in the caller's builder.
 *
 * The card content is a function, `toContent`, because Foldkit runs a function
 * in the caller's builder while it rejects an element that already carries a
 * handler (an "Open chat" button); it also means the content is only built
 * while the card is visible.
 *
 *   HoverCard.view(model, { buttonContent: ['@maria'], toContent: () => [profile] }, h)
 */

export { OutMessage }
export type { AnchorConfig }

// MODEL

export const Model = Schema.Struct({
  id: Schema.String,
  isAnimated: Schema.Boolean,
  hoverIntent: HoverIntent.Model,
  animation: Animation.Model,
})
export type Model = typeof Model.Type

// MESSAGE

export const Message = defineMessageUnion({
  GotHoverIntentMessage: { message: HoverIntent.Message },
  GotAnimationMessage: { message: Animation.Message },
  CompletedAnchorHoverCard: {},
})
export type Message = typeof Message.Type

// INIT

/** `openDelay` and `closeDelay` are HoverIntent's (200ms and 300ms by
 *  default). `isAnimated` coordinates the panel's enter and leave. */
export type InitConfig = HoverIntentInitConfig &
  Readonly<{
    id: string
    isAnimated?: boolean
  }>

/** The DOM id of the trigger, derived from the card's base id. */
export const triggerId = (id: string): string => `${id}-trigger`

/** The DOM id of the panel, derived from the card's base id. */
export const panelId = (id: string): string => `${id}-panel`

export const init = (config: InitConfig): Model => {
  const { id, isAnimated = false, ...hoverIntentConfig } = config

  return {
    id,
    isAnimated,
    hoverIntent: HoverIntent.init(hoverIntentConfig),
    animation: Animation.init({ id: panelId(id) }),
  }
}

// MOUNT

/** The anchor-positioning Mount this Hover Card renders on its panel. Exposed
 *  so Scene tests can resolve it with `Message.CompletedAnchorHoverCard()`. */
export const AnchorHoverCard = Mount.define('AnchorHoverCard', {
  args: { buttonId: Schema.String, anchor: AnchorConfig },
  messages: [Message.CompletedAnchorHoverCard],
  execute: ({ element, buttonId, anchor }) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          anchorSetup(element, {
            buttonId,
            anchor,
            interceptTab: false,
          }),
        ),
        cleanup => Effect.sync(cleanup),
      )
      return Message.CompletedAnchorHoverCard()
    }),
})

// UPDATE

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage>

const foldAnimationOutMessage = (
  outMessage: Animation.OutMessage,
  { liftCommand }: Update.FoldContext<Animation.Message, Message>,
) =>
  Animation.OutMessage.match<Update.Step<Model, Message>>(outMessage, {
    StartedLeaveAnimating: () => model => ({
      model,
      commands: [liftCommand(Animation.defaultLeaveCommand(model.animation))],
    }),
    TransitionedOut: () => model => ({ model }),
  })

const foldAnimation = Update.foldChild({
  update: Animation.update,
  read: (model: Model) => Option.some(model.animation),
  write: (model, nextAnimation) =>
    modifyFields(model, { animation: () => nextAnimation }),
  toParentMessage: message => Message.GotAnimationMessage({ message }),
  foldOutMessage: foldAnimationOutMessage,
})

const foldAnimationShow = Update.foldChildStep({
  update: Animation.show,
  read: (model: Model) => Option.some(model.animation),
  write: (model, nextAnimation) =>
    modifyFields(model, { animation: () => nextAnimation }),
  toParentMessage: message => Message.GotAnimationMessage({ message }),
})

const foldAnimationHide = Update.foldChildStep({
  update: Animation.hide,
  read: (model: Model) => Option.some(model.animation),
  write: (model, nextAnimation) =>
    modifyFields(model, { animation: () => nextAnimation }),
  toParentMessage: message => Message.GotAnimationMessage({ message }),
})

const foldHoverIntentOutMessage = OutMessage.match<
  Update.StepWithOutMessage<Model, Message, OutMessage>
>({
  Opened: () => model =>
    pipe(
      model.isAnimated ? foldAnimationShow(model) : { model },
      Update.withOutMessage(OutMessage.Opened()),
    ),
  Closed: () => model =>
    pipe(
      model.isAnimated ? foldAnimationHide(model) : { model },
      Update.withOutMessage(OutMessage.Closed()),
    ),
})

const foldHoverIntent = Update.foldChild({
  update: HoverIntent.update,
  read: (model: Model) => Option.some(model.hoverIntent),
  write: (model, nextHoverIntent) =>
    modifyFields(model, { hoverIntent: () => nextHoverIntent }),
  toParentMessage: message => Message.GotHoverIntentMessage({ message }),
  foldOutMessage: foldHoverIntentOutMessage,
})

const foldHoverIntentClose = Update.foldChildStep({
  update: HoverIntent.close,
  read: (model: Model) => Option.some(model.hoverIntent),
  write: (model, nextHoverIntent) =>
    modifyFields(model, { hoverIntent: () => nextHoverIntent }),
  toParentMessage: message => Message.GotHoverIntentMessage({ message }),
  foldOutMessage: foldHoverIntentOutMessage,
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotHoverIntentMessage: ({ message: hoverIntentMessage }) =>
      foldHoverIntent(model, hoverIntentMessage),

    GotAnimationMessage: ({ message: animationMessage }) =>
      foldAnimation(model, animationMessage),

    CompletedAnchorHoverCard: () => ({ model }),
  })

/** Closes the card at once, for example after the card's own action ran. It
 *  stays closed until the pointer and focus have both left the trigger. */
export const close = (model: Model): UpdateReturn => foldHoverIntentClose(model)

// VIEW

const WRAPPER_CLASS_NAME = 'relative inline-block'

const PANEL_CLASS_NAME =
  'group/hover-card z-50 w-72 rounded-lg bg-popover p-2.5 text-xs/relaxed text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden transition duration-100 ease-out data-closed:scale-95 data-closed:opacity-0 data-[placement=bottom]:origin-top data-[placement=left]:origin-right data-[placement=right]:origin-left data-[placement=top]:origin-bottom'

const ANCHOR: AnchorConfig = {
  placement: 'bottom',
  gap: 4,
  padding: 8,
  portal: false,
}

/** What `toTrigger` receives: the HoverIntent handlers plus the trigger's id,
 *  `aria-expanded`, `aria-controls` and `data-open`, and the Button classes
 *  for the configured variant and size. */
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

export type ViewInputs = TriggerInputs &
  Readonly<{
    /** Where the card sits, merged over `bottom`, centred, 4px from the
     *  trigger, with 8px of viewport padding and `portal: false` so the card
     *  stays beside the trigger in the DOM. */
    anchor?: AnchorConfig
    /** Builds the card content when the card is visible. It runs in the
     *  caller's builder, so a handler inside it dispatches the caller's
     *  Messages. */
    toContent: () => ReadonlyArray<Html | string>
    /** Accessible name for an icon-only trigger. */
    ariaLabel?: string
    buttonVariant?: Button.Variant
    buttonSize?: Button.Size
    buttonClassName?: string
    panelClassName?: string
    className?: string
  }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) => {
    const {
      anchor,
      buttonContent,
      toTrigger,
      toContent,
      ariaLabel,
      buttonVariant,
      buttonSize,
      buttonClassName,
      panelClassName,
      className,
    } = inputs

    const { id, animation } = model

    const isLeaving =
      animation.transitionState === 'LeaveStart' ||
      animation.transitionState === 'LeaveAnimating'

    const transitionAttributes = Match.value(animation.transitionState).pipe(
      Match.when('EnterStart', () => [
        h.DataAttribute('closed', ''),
        h.DataAttribute('enter', ''),
        h.DataAttribute('transition', ''),
      ]),
      Match.when('EnterAnimating', () => [
        h.DataAttribute('enter', ''),
        h.DataAttribute('transition', ''),
      ]),
      Match.when('LeaveStart', () => [
        h.DataAttribute('leave', ''),
        h.DataAttribute('transition', ''),
      ]),
      Match.when('LeaveAnimating', () => [
        h.DataAttribute('closed', ''),
        h.DataAttribute('leave', ''),
        h.DataAttribute('transition', ''),
      ]),
      Match.orElse(() => []),
    )

    return h.submodel({
      slotId: `${id}-intent`,
      model: model.hoverIntent,
      view: HoverIntent.view,
      viewInputs: {
        focusTriggerSelector: `#${triggerId(id)}`,
        toView: ({ trigger, panel, isVisible: isOpen }) => {
          const isVisible = isOpen || isLeaving

          const triggerAttributes = [
            ...trigger,
            ...childAttributes([
              h.Id(triggerId(id)),
              ...(Predicate.isUndefined(ariaLabel)
                ? []
                : [h.AriaLabel(ariaLabel)]),
              h.AriaExpanded(isVisible),
              ...(isVisible
                ? [h.AriaControls(panelId(id)), h.DataAttribute('open', '')]
                : []),
            ]),
          ]

          const triggerClassName = Button.className({
            variant: buttonVariant ?? 'link',
            size: buttonSize,
            className: buttonClassName,
          })

          return h.div(
            [h.Class(cn(WRAPPER_CLASS_NAME, className))],
            [
              Predicate.isUndefined(toTrigger)
                ? h.button(
                    [
                      ...triggerAttributes,
                      h.Type('button'),
                      h.Class(triggerClassName),
                    ],
                    buttonContent ?? [],
                  )
                : toTrigger({
                    attributes: triggerAttributes,
                    className: triggerClassName,
                  }),
              ...(isVisible
                ? [
                    h.div(
                      [
                        ...panel,
                        h.Id(panelId(id)),
                        h.Style({
                          position: 'absolute',
                          margin: '0',
                          visibility: 'hidden',
                        }),
                        h.OnMount(
                          AnchorHoverCard({
                            buttonId: triggerId(id),
                            anchor: { ...ANCHOR, ...anchor },
                          }),
                        ),
                        ...transitionAttributes,
                        ...(isOpen ? [h.DataAttribute('open', '')] : []),
                        h.Class(cn(PANEL_CLASS_NAME, panelClassName)),
                      ],
                      toContent(),
                    ),
                  ]
                : []),
            ],
          )
        },
      },
      toParentMessage: message => Message.GotHoverIntentMessage({ message }),
    })
  },
)
