import { Array, Match, Option, Schema, String } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Button, Popover } from '@robotina/ui'

// MODEL

const Side = Schema.Literals(['top', 'right', 'bottom', 'left'])
type Side = typeof Side.Type

const SIDES: ReadonlyArray<Side> = ['top', 'right', 'bottom', 'left']

const MuteDuration = Schema.Literals(['8 hours', '1 week', 'Always'])
type MuteDuration = typeof MuteDuration.Type

const MUTE_DURATIONS: ReadonlyArray<MuteDuration> = [
  '8 hours',
  '1 week',
  'Always',
]

const BASIC_ID = 'popover-basic'
const ARROW_ID = 'popover-arrow'
const ANIMATED_ID = 'popover-animated'
const DISABLED_ID = 'popover-disabled'

const placementId = (side: Side): string => `popover-${side}`

export const Model = Schema.Struct({
  popovers: Schema.Array(Popover.Model),
  mutePopover: Popover.Model,
  maybeMuteDuration: Schema.Option(MuteDuration),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  popovers: [
    Popover.init({ id: BASIC_ID }),
    ...Array.map(SIDES, side => Popover.init({ id: placementId(side) })),
    Popover.init({ id: ARROW_ID }),
    Popover.init({ id: ANIMATED_ID, isAnimated: true }),
    Popover.init({ id: DISABLED_ID }),
  ],
  mutePopover: Popover.init({ id: 'popover-mute', isAnimated: true }),
  maybeMuteDuration: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotPopoverMessage: { id: Schema.String, message: Popover.Message },
  GotMutePopoverMessage: { message: Popover.Message },
  ClickedMuteDuration: { duration: MuteDuration },
  ClickedUnmute: {},
})
export type Message = typeof Message.Type

// UPDATE

const ignorePopoverOutMessage = Popover.OutMessage.match<
  Update.Step<Model, Message>
>({
  Opened: () => model => ({ model }),
  Closed: () => model => ({ model }),
})

const foldPopover = Update.foldChildAt({
  update: Popover.update,
  readAt: (model: Model, id: string) =>
    Array.findFirst(model.popovers, popover => popover.id === id),
  writeAt: (model, id, nextPopover) =>
    modifyFields(model, {
      popovers: Array.map(popover =>
        popover.id === id ? nextPopover : popover,
      ),
    }),
  toParentMessage: (id, message) => Message.GotPopoverMessage({ id, message }),
  foldOutMessage: () => ignorePopoverOutMessage,
})

const readMutePopover = (model: Model) => Option.some(model.mutePopover)

const writeMutePopover = (model: Model, nextMutePopover: Popover.Model) =>
  modifyFields(model, { mutePopover: () => nextMutePopover })

const toGotMutePopoverMessage = (message: Popover.Message): Message =>
  Message.GotMutePopoverMessage({ message })

const foldMutePopover = Update.foldChild({
  update: Popover.update,
  read: readMutePopover,
  write: writeMutePopover,
  toParentMessage: toGotMutePopoverMessage,
  foldOutMessage: ignorePopoverOutMessage,
})

const foldMutePopoverClose = Update.foldChildStep({
  update: Popover.close,
  read: readMutePopover,
  write: writeMutePopover,
  toParentMessage: toGotMutePopoverMessage,
  foldOutMessage: ignorePopoverOutMessage,
})

const chooseMuteDuration = (
  model: Model,
  maybeMuteDuration: Option.Option<MuteDuration>,
) =>
  Update.combine(model, [
    stepModel => ({
      model: modifyFields(stepModel, {
        maybeMuteDuration: () => maybeMuteDuration,
      }),
    }),
    foldMutePopoverClose,
  ])

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotPopoverMessage: ({ id, message: popoverMessage }) =>
      foldPopover(model, id, popoverMessage),

    GotMutePopoverMessage: ({ message: mutePopoverMessage }) =>
      foldMutePopover(model, mutePopoverMessage),

    ClickedMuteDuration: ({ duration }) =>
      chooseMuteDuration(model, Option.some(duration)),

    ClickedUnmute: () => chooseMuteDuration(model, Option.none()),
  })

// VIEW

const popoverView = (
  model: Model,
  id: string,
  viewInputs: Popover.ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(
    Array.findFirst(model.popovers, popover => popover.id === id),
    {
      onNone: () => h.empty,
      onSome: popover =>
        h.submodel({
          slotId: id,
          model: popover,
          view: Popover.view,
          viewInputs,
          toParentMessage: message =>
            Message.GotPopoverMessage({ id, message }),
        }),
    },
  )

const headerView = (
  heading: string,
  summary: string,
  h: HtmlBuilder<Message>,
): Html =>
  Popover.header(
    {
      children: [
        Popover.title({ children: [heading] }, h),
        Popover.description({ children: [summary] }, h),
      ],
    },
    h,
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  popoverView(
    model,
    BASIC_ID,
    {
      buttonContent: ['Sync status'],
      toContent: () => [
        headerView(
          'Sync status',
          'Your phone is connected. New messages arrive within a few seconds.',
          h,
        ),
      ],
    },
    h,
  )

const placementsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap items-center justify-center gap-2')],
    Array.map(SIDES, side =>
      popoverView(
        model,
        placementId(side),
        {
          anchor: { placement: side },
          buttonContent: [String.capitalize(side)],
          panelClassName: 'w-48',
          toContent: () => [
            Popover.description(
              { children: [`Opens on the ${side} when there is room.`] },
              h,
            ),
          ],
        },
        h,
      ),
    ),
  )

const arrowDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  popoverView(
    model,
    ARROW_ID,
    {
      hasArrow: true,
      buttonContent: ['Linked devices'],
      toContent: () => [
        headerView(
          'Linked devices',
          'Robotina Web on Chrome and your phone are paired.',
          h,
        ),
      ],
    },
    h,
  )

const animatedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  popoverView(
    model,
    ANIMATED_ID,
    {
      buttonContent: ['Storage'],
      toContent: () => [
        headerView(
          'Storage',
          'Media you have not opened in 30 days is cleared from this device.',
          h,
        ),
      ],
    },
    h,
  )

const disabledDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  popoverView(
    model,
    DISABLED_ID,
    {
      isDisabled: true,
      buttonContent: ['Broadcast lists'],
      toContent: () => [headerView('Broadcast lists', 'Not available yet.', h)],
    },
    h,
  )

const muteTriggerLabel = (
  maybeMuteDuration: Option.Option<MuteDuration>,
): string =>
  Option.match(maybeMuteDuration, {
    onNone: () => 'Mute',
    onSome: duration => `Muted for ${duration}`,
  })

const muteOptions = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-0.5')],
    [
      ...Array.map(MUTE_DURATIONS, duration =>
        Button.view(
          {
            onClick: Message.ClickedMuteDuration({ duration }),
            variant: 'ghost',
            className: 'justify-start',
            children: [duration],
          },
          h,
        ),
      ),
      Option.match(model.maybeMuteDuration, {
        onNone: () => h.empty,
        onSome: () =>
          Button.view(
            {
              onClick: Message.ClickedUnmute(),
              variant: 'ghost',
              className: 'justify-start',
              children: ['Turn notifications back on'],
            },
            h,
          ),
      }),
    ],
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-3')],
    [
      h.span([h.Class('text-xs/relaxed font-medium')], ['Maria Santos']),
      h.submodel({
        slotId: 'popover-mute',
        model: model.mutePopover,
        view: Popover.view,
        viewInputs: {
          anchor: { placement: 'bottom-end' },
          buttonContent: [muteTriggerLabel(model.maybeMuteDuration)],
          panelClassName: 'w-60',
          toContent: () => [
            headerView(
              'Mute notifications',
              'The chat stays in your list but stops pinging you.',
              h,
            ),
            muteOptions(model, h),
          ],
        },
        toParentMessage: toGotMutePopoverMessage,
      }),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Popover.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('placements', () => placementsDemo(model, h)),
      Match.when('arrow', () => arrowDemo(model, h)),
      Match.when('animated', () => animatedDemo(model, h)),
      Match.when('disabled', () => disabledDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
