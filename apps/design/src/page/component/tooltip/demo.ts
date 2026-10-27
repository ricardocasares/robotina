import { Array, Effect, Match, Option, Schema, String } from 'effect'
import { Command, Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Clipboard } from '@effect/platform-browser'
import { Icon, Tooltip } from '@robotina/ui'

// MODEL

const Side = Schema.Literals(['top', 'right', 'bottom', 'left'])
type Side = typeof Side.Type

const SIDES: ReadonlyArray<Side> = ['top', 'right', 'bottom', 'left']

const CopyStatus = Schema.Literals(['Idle', 'Copied', 'Failed'])
type CopyStatus = typeof CopyStatus.Type

const PAIRING_CODE = 'K7QP-4M2X'

const BASIC_ID = 'tooltip-basic'
const INSTANT_ID = 'tooltip-instant'
const SLOW_ID = 'tooltip-slow'
const SEARCH_ID = 'tooltip-search'
const INFO_ID = 'tooltip-info'
const DISABLED_ID = 'tooltip-disabled'

const placementId = (side: Side): string => `tooltip-${side}`

export const Model = Schema.Struct({
  tooltips: Schema.Array(Tooltip.Model),
  copyTooltip: Tooltip.Model,
  copyStatus: CopyStatus,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  tooltips: [
    Tooltip.init({ id: BASIC_ID }),
    ...Array.map(SIDES, side => Tooltip.init({ id: placementId(side) })),
    Tooltip.init({ id: INSTANT_ID, showDelay: 0 }),
    Tooltip.init({ id: SLOW_ID, showDelay: 1200 }),
    Tooltip.init({ id: SEARCH_ID }),
    Tooltip.init({ id: INFO_ID }),
    Tooltip.init({ id: DISABLED_ID }),
  ],
  copyTooltip: Tooltip.init({ id: 'tooltip-copy' }),
  copyStatus: 'Idle',
})

// MESSAGE

export const Message = defineMessageUnion({
  GotTooltipMessage: { id: Schema.String, message: Tooltip.Message },
  GotCopyTooltipMessage: { message: Tooltip.Message },
  ClickedCopyPairingCode: {},
  SucceededCopyToClipboard: {},
  FailedCopyToClipboard: {},
})
export type Message = typeof Message.Type

// COMMAND

const CopyToClipboard = Command.define('CopyToClipboard', {
  args: { text: Schema.String },
  messages: [Message.SucceededCopyToClipboard, Message.FailedCopyToClipboard],
  execute: ({ text }) =>
    Effect.gen(function* () {
      const clipboard = yield* Clipboard.Clipboard
      yield* clipboard.writeString(text)
      return Message.SucceededCopyToClipboard()
    }).pipe(
      Effect.catch(() => Effect.succeed(Message.FailedCopyToClipboard())),
      Effect.provide(Clipboard.layer),
    ),
})

// UPDATE

const ignoreTooltipOutMessage = Tooltip.OutMessage.match<
  Update.Step<Model, Message>
>({
  Shown: () => model => ({ model }),
  Hidden: () => model => ({ model }),
})

const foldTooltip = Update.foldChildAt({
  update: Tooltip.update,
  readAt: (model: Model, id: string) =>
    Array.findFirst(model.tooltips, tooltip => tooltip.id === id),
  writeAt: (model, id, nextTooltip) =>
    modifyFields(model, {
      tooltips: Array.map(tooltip =>
        tooltip.id === id ? nextTooltip : tooltip,
      ),
    }),
  toParentMessage: (id, message) => Message.GotTooltipMessage({ id, message }),
  foldOutMessage: () => ignoreTooltipOutMessage,
})

const foldCopyTooltipOutMessage = Tooltip.OutMessage.match<
  Update.Step<Model, Message>
>({
  Shown: () => model => ({ model }),
  Hidden: () => model => ({
    model: modifyFields(model, { copyStatus: () => 'Idle' }),
  }),
})

const foldCopyTooltip = Update.foldChild({
  update: Tooltip.update,
  read: (model: Model) => Option.some(model.copyTooltip),
  write: (model, nextCopyTooltip) =>
    modifyFields(model, { copyTooltip: () => nextCopyTooltip }),
  toParentMessage: message => Message.GotCopyTooltipMessage({ message }),
  foldOutMessage: foldCopyTooltipOutMessage,
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotTooltipMessage: ({ id, message: tooltipMessage }) =>
      foldTooltip(model, id, tooltipMessage),

    GotCopyTooltipMessage: ({ message: copyTooltipMessage }) =>
      foldCopyTooltip(model, copyTooltipMessage),

    ClickedCopyPairingCode: () => ({
      model,
      commands: [CopyToClipboard({ text: PAIRING_CODE })],
    }),

    SucceededCopyToClipboard: () => ({
      model: modifyFields(model, { copyStatus: () => 'Copied' }),
    }),

    FailedCopyToClipboard: () => ({
      model: modifyFields(model, { copyStatus: () => 'Failed' }),
    }),
  })

// VIEW

const KEY_CLASS_NAME =
  'pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center rounded-xs bg-background/20 px-1 font-sans text-[0.625rem] font-medium text-background select-none dark:bg-background/10'

const keyView = (key: string, h: HtmlBuilder<Message>): Html =>
  h.kbd([h.DataAttribute('slot', 'kbd'), h.Class(KEY_CLASS_NAME)], [key])

const tooltipView = (
  model: Model,
  id: string,
  viewInputs: Tooltip.ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(
    Array.findFirst(model.tooltips, tooltip => tooltip.id === id),
    {
      onNone: () => h.empty,
      onSome: tooltip =>
        h.submodel({
          slotId: id,
          model: tooltip,
          view: Tooltip.view,
          viewInputs,
          toParentMessage: message =>
            Message.GotTooltipMessage({ id, message }),
        }),
    },
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  tooltipView(
    model,
    BASIC_ID,
    {
      buttonContent: ['Mute'],
      content: ['Silence this chat for 8 hours'],
    },
    h,
  )

const placementsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap items-center justify-center gap-2')],
    Array.map(SIDES, side =>
      tooltipView(
        model,
        placementId(side),
        {
          anchor: { placement: side },
          buttonContent: [String.capitalize(side)],
          content: [`Shown on the ${side}`],
        },
        h,
      ),
    ),
  )

const delayDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-2')],
    [
      tooltipView(
        model,
        INSTANT_ID,
        {
          buttonContent: ['No delay'],
          content: ['Appears the moment you hover'],
        },
        h,
      ),
      tooltipView(
        model,
        SLOW_ID,
        {
          buttonContent: ['1.2 seconds'],
          content: ['Waits for you to rest on it'],
        },
        h,
      ),
    ],
  )

const shortcutDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-1')],
    [
      tooltipView(
        model,
        SEARCH_ID,
        {
          ariaLabel: 'Search chats',
          buttonVariant: 'ghost',
          buttonSize: 'icon',
          buttonContent: [Icon.search('')],
          content: ['Search chats', keyView('⌘K', h)],
        },
        h,
      ),
      tooltipView(
        model,
        INFO_ID,
        {
          ariaLabel: 'About encryption',
          buttonVariant: 'ghost',
          buttonSize: 'icon',
          buttonContent: [Icon.info('')],
          content: ['Messages are end-to-end encrypted'],
        },
        h,
      ),
    ],
  )

const disabledDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  tooltipView(
    model,
    DISABLED_ID,
    {
      isDisabled: true,
      buttonContent: ['Archive'],
      content: ['Archive this chat'],
    },
    h,
  )

const copyTipLabel = (copyStatus: CopyStatus): string =>
  Match.value(copyStatus).pipe(
    Match.when('Idle', () => 'Copy pairing code'),
    Match.when('Copied', () => 'Copied'),
    Match.when('Failed', () => 'Could not copy'),
    Match.exhaustive,
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-3')],
    [
      h.span(
        [h.Class('text-xs/relaxed text-muted-foreground')],
        ['Enter this code on your phone'],
      ),
      h.submodel({
        slotId: 'tooltip-copy',
        model: model.copyTooltip,
        view: Tooltip.view,
        viewInputs: {
          toTrigger: ({ attributes, className }) =>
            h.button(
              [
                ...attributes,
                h.Class(className),
                h.OnClick(Message.ClickedCopyPairingCode()),
              ],
              [h.span([h.Class('font-mono tracking-wider')], [PAIRING_CODE])],
            ),
          content: [copyTipLabel(model.copyStatus)],
        },
        toParentMessage: message => Message.GotCopyTooltipMessage({ message }),
      }),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Tooltip.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('placements', () => placementsDemo(model, h)),
      Match.when('delay', () => delayDemo(model, h)),
      Match.when('shortcut', () => shortcutDemo(model, h)),
      Match.when('disabled', () => disabledDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
