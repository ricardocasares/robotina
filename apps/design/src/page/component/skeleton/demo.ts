import { Array, Duration, Effect, Match, Schema } from 'effect'
import { Command, Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, Skeleton } from '@whatsabi/ui'

// DOMAIN

const LOAD_DURATION = Duration.seconds(2)

type Chat = Readonly<{ name: string; initials: string; preview: string }>

const CHATS: ReadonlyArray<Chat> = [
  {
    name: 'Ana Torres',
    initials: 'AT',
    preview: 'Can you send the invoice?',
  },
  {
    name: 'Weekend hike',
    initials: 'WH',
    preview: 'Ben: Meet at the trailhead at 8',
  },
  { name: 'Mum', initials: 'M', preview: 'Call me when you land' },
]

const ChatsStatus = defineTaggedUnion({
  Loading: {},
  Loaded: {},
})
type ChatsStatus = typeof ChatsStatus.Type

// MODEL

export const Model = Schema.Struct({ chatsStatus: ChatsStatus })
export type Model = typeof Model.Type

export const init = (): Model => ({ chatsStatus: ChatsStatus.Loaded() })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedRefreshChats: {},
  CompletedWaitForChats: {},
})
export type Message = typeof Message.Type

// COMMAND

const WaitForChats = Command.define('WaitForChats', {
  messages: [Message.CompletedWaitForChats],
  execute: Effect.sleep(LOAD_DURATION).pipe(
    Effect.as(Message.CompletedWaitForChats()),
  ),
})

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedRefreshChats: () =>
      ChatsStatus.matchOrElse<Update.Return<Model, Message>>(
        model.chatsStatus,
        { Loading: () => ({ model }) },
        () => ({
          model: modifyFields(model, {
            chatsStatus: () => ChatsStatus.Loading(),
          }),
          commands: [WaitForChats()],
        }),
      ),

    CompletedWaitForChats: () => ({
      model: modifyFields(model, { chatsStatus: () => ChatsStatus.Loaded() }),
    }),
  })

// VIEW

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-2')],
    [
      Skeleton.view({ className: 'h-4 w-48' }, h),
      Skeleton.view({ className: 'h-4 w-40' }, h),
      Skeleton.view({ className: 'h-4 w-32' }, h),
    ],
  )

const shapesDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full max-w-sm flex-col gap-4')],
    [
      h.div(
        [h.Class('flex items-center gap-3')],
        [
          Skeleton.view({ className: 'size-10 shrink-0 rounded-full' }, h),
          h.div(
            [h.Class('flex flex-1 flex-col gap-2')],
            [
              Skeleton.view({ className: 'h-3 w-32' }, h),
              Skeleton.view({ className: 'h-3 w-full' }, h),
            ],
          ),
        ],
      ),
      Skeleton.view({ className: 'h-24 w-full rounded-lg' }, h),
    ],
  )

const cardDemo = (h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Skeleton.view({ className: 'h-4 w-2/3' }, h),
              Skeleton.view({ className: 'h-3 w-1/2' }, h),
            ],
          },
          h,
        ),
        Card.content(
          {
            children: [Skeleton.view({ className: 'aspect-video w-full' }, h)],
          },
          h,
        ),
      ],
    },
    h,
  )

const chatRow = (chat: Chat, h: HtmlBuilder<Message>): Html =>
  h.keyed('li')(
    chat.name,
    [h.Class('flex items-center gap-3 px-3 py-2')],
    [
      h.div(
        [
          h.Class(
            'flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-[0.625rem] font-medium',
          ),
        ],
        [chat.initials],
      ),
      h.div(
        [h.Class('min-w-0')],
        [
          h.p([h.Class('truncate font-medium')], [chat.name]),
          h.p([h.Class('truncate text-muted-foreground')], [chat.preview]),
        ],
      ),
    ],
  )

const chatPlaceholderRow = (chat: Chat, h: HtmlBuilder<Message>): Html =>
  h.keyed('li')(
    chat.name,
    [h.Class('flex items-center gap-3 px-3 py-2')],
    [
      Skeleton.view({ className: 'size-8 shrink-0 rounded-full' }, h),
      h.div(
        [h.Class('flex flex-1 flex-col gap-2')],
        [
          Skeleton.view({ className: 'h-3 w-24' }, h),
          Skeleton.view({ className: 'h-3 w-full' }, h),
        ],
      ),
    ],
  )

const chatsDemo = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isLoading = ChatsStatus.match<boolean>(model.chatsStatus, {
    Loading: () => true,
    Loaded: () => false,
  })

  return h.div(
    [
      h.Class('flex w-full max-w-sm flex-col gap-3 text-xs/relaxed'),
      h.AriaBusy(isLoading),
    ],
    [
      h.div(
        [h.Class('flex items-center justify-between')],
        [
          h.p([h.Class('text-sm font-medium')], ['Chats']),
          Button.view(
            {
              onClick: Message.ClickedRefreshChats(),
              isDisabled: isLoading,
              variant: 'outline',
              size: 'sm',
              children: ['Refresh'],
            },
            h,
          ),
        ],
      ),
      h.ul(
        [
          h.Class(
            'divide-y divide-border rounded-lg ring-1 ring-foreground/10',
          ),
        ],
        ChatsStatus.match<ReadonlyArray<Html>>(model.chatsStatus, {
          Loading: () => Array.map(CHATS, chat => chatPlaceholderRow(chat, h)),
          Loaded: () => Array.map(CHATS, chat => chatRow(chat, h)),
        }),
      ),
    ],
  )
}

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Skeleton.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('shapes', () => shapesDemo(h)),
      Match.when('card', () => cardDemo(h)),
      Match.when('chats', () => chatsDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
