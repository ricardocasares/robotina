import { Array, Duration, Effect, Match, Option, Schema } from 'effect'
import { Command, Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, Icon } from '@robotina/ui'

// MODEL

const VARIANTS: ReadonlyArray<Button.Variant> = [
  'default',
  'secondary',
  'outline',
  'ghost',
  'destructive',
  'link',
]

const TEXT_SIZES: ReadonlyArray<Button.Size> = ['xs', 'sm', 'default', 'lg']

const ICON_SIZES: ReadonlyArray<Button.Size> = [
  'icon-xs',
  'icon-sm',
  'icon',
  'icon-lg',
]

const LinkStatus = defineTaggedUnion({
  Idle: {},
  Linking: {},
  Linked: {},
})
type LinkStatus = typeof LinkStatus.Type

export const Model = Schema.Struct({
  sentCount: Schema.Number,
  maybeClickedVariant: Schema.Option(Schema.String),
  linkStatus: LinkStatus,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  sentCount: 0,
  maybeClickedVariant: Option.none(),
  linkStatus: LinkStatus.Idle(),
})

// MESSAGE

export const Message = defineMessageUnion({
  ClickedSendReply: {},
  ClickedVariant: { variant: Schema.String },
  ClickedLinkDevice: {},
  CompletedLinkDevice: {},
  ClickedUnlinkDevice: {},
})
export type Message = typeof Message.Type

// UPDATE

const LinkDevice = Command.define('LinkDevice', {
  messages: [Message.CompletedLinkDevice],
  execute: Effect.sleep(Duration.seconds(1.5)).pipe(
    Effect.as(Message.CompletedLinkDevice()),
  ),
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedSendReply: () => ({
      model: modifyFields(model, { sentCount: count => count + 1 }),
    }),

    ClickedVariant: ({ variant }) => ({
      model: modifyFields(model, {
        maybeClickedVariant: () => Option.some(variant),
      }),
    }),

    ClickedLinkDevice: () =>
      LinkStatus.match(model.linkStatus, {
        Idle: () => ({
          model: modifyFields(model, {
            linkStatus: () => LinkStatus.Linking(),
          }),
          commands: [LinkDevice()],
        }),
        Linking: () => ({ model }),
        Linked: () => ({ model }),
      }),

    CompletedLinkDevice: () =>
      LinkStatus.match(model.linkStatus, {
        Idle: () => ({ model }),
        Linking: () => ({
          model: modifyFields(model, { linkStatus: () => LinkStatus.Linked() }),
        }),
        Linked: () => ({ model }),
      }),

    ClickedUnlinkDevice: () => ({
      model: modifyFields(model, { linkStatus: () => LinkStatus.Idle() }),
    }),
  })

// VIEW

const ROW_CLASS_NAME = 'flex flex-wrap items-center gap-2'

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-center gap-3')],
    [
      Button.view(
        {
          onClick: Message.ClickedSendReply(),
          children: ['Send reply'],
        },
        h,
      ),
      h.p(
        [h.Class('text-xs text-muted-foreground')],
        [`Sent ${model.sentCount} replies.`],
      ),
    ],
  )

const variantsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-center gap-3')],
    [
      h.div(
        [h.Class(ROW_CLASS_NAME)],
        Array.map(VARIANTS, variant =>
          Button.view(
            {
              variant,
              onClick: Message.ClickedVariant({ variant }),
              children: [variant],
            },
            h,
          ),
        ),
      ),
      h.p(
        [h.Class('text-xs text-muted-foreground')],
        [
          Option.match(model.maybeClickedVariant, {
            onNone: () => 'Click one.',
            onSome: variant => `You clicked ${variant}.`,
          }),
        ],
      ),
    ],
  )

const sizesDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-center gap-4')],
    [
      h.div(
        [h.Class(ROW_CLASS_NAME)],
        Array.map(TEXT_SIZES, size =>
          Button.view({ variant: 'outline', size, children: [size] }, h),
        ),
      ),
      h.div(
        [h.Class(ROW_CLASS_NAME)],
        Array.map(ICON_SIZES, size =>
          Button.view(
            {
              variant: 'outline',
              size,
              attributes: [h.AriaLabel(`Search (${size})`)],
              children: [Icon.search('')],
            },
            h,
          ),
        ),
      ),
    ],
  )

const statesDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(ROW_CLASS_NAME)],
    [
      Button.view({ children: ['Send reply'] }, h),
      Button.view({ isDisabled: true, children: ['Send reply'] }, h),
      Button.view(
        { variant: 'outline', isDisabled: true, children: ['Cancel'] },
        h,
      ),
      Button.view(
        {
          variant: 'destructive',
          isDisabled: true,
          children: ['Unlink device'],
        },
        h,
      ),
    ],
  )

const linkDescription = (status: LinkStatus): string =>
  LinkStatus.match(status, {
    Idle: () => 'Pair Robotina with the phone in your hand.',
    Linking: () => 'Waiting for WhatsApp to confirm…',
    Linked: () => 'Linked. Replies can now go out from this device.',
  })

const linkLabel = (status: LinkStatus): string =>
  LinkStatus.match(status, {
    Idle: () => 'Link device',
    Linking: () => 'Linking…',
    Linked: () => 'Linked',
  })

const canLink = (status: LinkStatus): boolean =>
  LinkStatus.match(status, {
    Idle: () => true,
    Linking: () => false,
    Linked: () => false,
  })

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Link this device'] }, h),
              Card.description(
                { children: [linkDescription(model.linkStatus)] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'justify-end gap-2',
            children: [
              Button.view(
                {
                  variant: 'outline',
                  isDisabled: canLink(model.linkStatus),
                  onClick: Message.ClickedUnlinkDevice(),
                  children: ['Unlink'],
                },
                h,
              ),
              Button.view(
                {
                  isDisabled: !canLink(model.linkStatus),
                  onClick: Message.ClickedLinkDevice(),
                  children: [linkLabel(model.linkStatus)],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Button.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('variants', () => variantsDemo(model, h)),
      Match.when('sizes', () => sizesDemo(h)),
      Match.when('states', () => statesDemo(h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
