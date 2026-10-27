import { Array, Match, Option, Schema, String } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Button, HoverCard } from '@whatsabi/ui'

// MODEL

const Side = Schema.Literals(['top', 'right', 'bottom', 'left'])
type Side = typeof Side.Type

const SIDES: ReadonlyArray<Side> = ['top', 'right', 'bottom', 'left']

const CONTACT_NAME = 'Maria Santos'

const BASIC_ID = 'hover-card-basic'
const ANIMATED_ID = 'hover-card-animated'
const QUICK_ID = 'hover-card-quick'
const PATIENT_ID = 'hover-card-patient'

const placementId = (side: Side): string => `hover-card-${side}`

export const Model = Schema.Struct({
  hoverCards: Schema.Array(HoverCard.Model),
  contactCard: HoverCard.Model,
  maybeOpenedChat: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  hoverCards: [
    HoverCard.init({ id: BASIC_ID }),
    ...Array.map(SIDES, side => HoverCard.init({ id: placementId(side) })),
    HoverCard.init({ id: ANIMATED_ID, isAnimated: true }),
    HoverCard.init({ id: QUICK_ID, openDelay: 0, closeDelay: 100 }),
    HoverCard.init({ id: PATIENT_ID, openDelay: 800, closeDelay: 800 }),
  ],
  contactCard: HoverCard.init({ id: 'hover-card-contact', isAnimated: true }),
  maybeOpenedChat: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotHoverCardMessage: { id: Schema.String, message: HoverCard.Message },
  GotContactCardMessage: { message: HoverCard.Message },
  ClickedOpenChat: {},
})
export type Message = typeof Message.Type

// UPDATE

const ignoreHoverCardOutMessage = HoverCard.OutMessage.match<
  Update.Step<Model, Message>
>({
  Opened: () => model => ({ model }),
  Closed: () => model => ({ model }),
})

const foldHoverCard = Update.foldChildAt({
  update: HoverCard.update,
  readAt: (model: Model, id: string) =>
    Array.findFirst(model.hoverCards, hoverCard => hoverCard.id === id),
  writeAt: (model, id, nextHoverCard) =>
    modifyFields(model, {
      hoverCards: Array.map(hoverCard =>
        hoverCard.id === id ? nextHoverCard : hoverCard,
      ),
    }),
  toParentMessage: (id, message) =>
    Message.GotHoverCardMessage({ id, message }),
  foldOutMessage: () => ignoreHoverCardOutMessage,
})

const readContactCard = (model: Model) => Option.some(model.contactCard)

const writeContactCard = (model: Model, nextContactCard: HoverCard.Model) =>
  modifyFields(model, { contactCard: () => nextContactCard })

const toGotContactCardMessage = (message: HoverCard.Message): Message =>
  Message.GotContactCardMessage({ message })

const foldContactCard = Update.foldChild({
  update: HoverCard.update,
  read: readContactCard,
  write: writeContactCard,
  toParentMessage: toGotContactCardMessage,
  foldOutMessage: ignoreHoverCardOutMessage,
})

const foldContactCardClose = Update.foldChildStep({
  update: HoverCard.close,
  read: readContactCard,
  write: writeContactCard,
  toParentMessage: toGotContactCardMessage,
  foldOutMessage: ignoreHoverCardOutMessage,
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotHoverCardMessage: ({ id, message: hoverCardMessage }) =>
      foldHoverCard(model, id, hoverCardMessage),

    GotContactCardMessage: ({ message: contactCardMessage }) =>
      foldContactCard(model, contactCardMessage),

    ClickedOpenChat: () =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, {
            maybeOpenedChat: () => Option.some(CONTACT_NAME),
          }),
        }),
        foldContactCardClose,
      ]),
  })

// VIEW

const hoverCardView = (
  model: Model,
  id: string,
  viewInputs: HoverCard.ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(
    Array.findFirst(model.hoverCards, hoverCard => hoverCard.id === id),
    {
      onNone: () => h.empty,
      onSome: hoverCard =>
        h.submodel({
          slotId: id,
          model: hoverCard,
          view: HoverCard.view,
          viewInputs,
          toParentMessage: message =>
            Message.GotHoverCardMessage({ id, message }),
        }),
    },
  )

const summaryView = (
  heading: string,
  summary: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-1')],
    [
      h.div([h.Class('text-sm font-medium')], [heading]),
      h.p([h.Class('text-muted-foreground')], [summary]),
    ],
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  hoverCardView(
    model,
    BASIC_ID,
    {
      buttonContent: ['@whatsabi'],
      toContent: () => [
        summaryView(
          'Whatsabi',
          'A WhatsApp client for the browser, built with Effect and Foldkit.',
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
      hoverCardView(
        model,
        placementId(side),
        {
          anchor: { placement: side },
          buttonVariant: 'outline',
          buttonContent: [String.capitalize(side)],
          panelClassName: 'w-48',
          toContent: () => [
            h.p(
              [h.Class('text-muted-foreground')],
              [`Opens on the ${side} when there is room.`],
            ),
          ],
        },
        h,
      ),
    ),
  )

const animatedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  hoverCardView(
    model,
    ANIMATED_ID,
    {
      buttonContent: ['@whatsabi'],
      toContent: () => [
        summaryView(
          'Whatsabi',
          'Fades and scales in through the data-closed lifecycle.',
          h,
        ),
      ],
    },
    h,
  )

const delayDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-2')],
    [
      hoverCardView(
        model,
        QUICK_ID,
        {
          buttonVariant: 'outline',
          buttonContent: ['Quick'],
          panelClassName: 'w-56',
          toContent: () => [
            h.p(
              [h.Class('text-muted-foreground')],
              ['Opens at once and closes after 100ms.'],
            ),
          ],
        },
        h,
      ),
      hoverCardView(
        model,
        PATIENT_ID,
        {
          buttonVariant: 'outline',
          buttonContent: ['Patient'],
          panelClassName: 'w-56',
          toContent: () => [
            h.p(
              [h.Class('text-muted-foreground')],
              ['Waits 800ms to open and 800ms to close.'],
            ),
          ],
        },
        h,
      ),
    ],
  )

const contactContent = (h: HtmlBuilder<Message>): ReadonlyArray<Html> => [
  h.div(
    [h.Class('flex gap-3')],
    [
      Avatar.view(
        {
          alt: CONTACT_NAME,
          maybeSrc: Option.none(),
          fallback: ['MS'],
          size: 'lg',
        },
        h,
      ),
      h.div(
        [h.Class('flex min-w-0 flex-1 flex-col gap-2')],
        [
          h.div(
            [h.Class('flex flex-col')],
            [
              h.span([h.Class('text-sm font-medium')], [CONTACT_NAME]),
              h.span([h.Class('text-muted-foreground')], ['+34 612 345 678']),
            ],
          ),
          h.p(
            [h.Class('text-muted-foreground')],
            ['Landing at 9, can you pick me up? · 4 min ago'],
          ),
          Button.view(
            {
              onClick: Message.ClickedOpenChat(),
              size: 'sm',
              className: 'w-fit',
              children: ['Open chat'],
            },
            h,
          ),
        ],
      ),
    ],
  ),
]

const openedChatView = (
  maybeOpenedChat: Option.Option<string>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeOpenedChat, {
    onNone: () => h.empty,
    onSome: name =>
      h.p(
        [h.Class('text-xs/relaxed text-muted-foreground')],
        [`Opened the chat with ${name}.`],
      ),
  })

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-center gap-3')],
    [
      h.div(
        [h.Class('flex items-center gap-1 text-xs/relaxed')],
        [
          h.span([], ['Rafa asked']),
          h.submodel({
            slotId: 'hover-card-contact',
            model: model.contactCard,
            view: HoverCard.view,
            viewInputs: {
              buttonContent: ['@maria'],
              buttonClassName: 'h-auto p-0',
              toContent: () => contactContent(h),
            },
            toParentMessage: toGotContactCardMessage,
          }),
          h.span([], ['to bring the tickets.']),
        ],
      ),
      openedChatView(model.maybeOpenedChat, h),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Hover Card.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('placements', () => placementsDemo(model, h)),
      Match.when('animated', () => animatedDemo(model, h)),
      Match.when('delay', () => delayDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
