import { Array, Match, Option, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Badge, Button, Card, Icon, Menu, Table } from '@whatsabi/ui'

// DOMAIN

type Action = 'Open' | 'Mark read' | 'Archive'

const ACTIONS: ReadonlyArray<Action> = ['Open', 'Mark read', 'Archive']

const RowMenu = Menu.create<Action>()

const RECENT_LIMIT = 4

type Seed = Readonly<{
  id: string
  name: string
  preview: string
  unreadCount: number
  time: string
}>

const SEEDS: ReadonlyArray<Seed> = [
  {
    id: 'ada',
    name: 'Ada Lovelace',
    preview: 'Can you send the invoice?',
    unreadCount: 3,
    time: '09:41',
  },
  {
    id: 'trip',
    name: 'Weekend trip',
    preview: 'Grace: I booked the cabin',
    unreadCount: 12,
    time: '09:12',
  },
  {
    id: 'unsaved',
    name: '+44 7700 900482',
    preview: 'Hi, is the flat still available?',
    unreadCount: 1,
    time: '08:57',
  },
  {
    id: 'alan',
    name: 'Alan Turing',
    preview: 'Voice message (0:42)',
    unreadCount: 0,
    time: 'Yesterday',
  },
  {
    id: 'margaret',
    name: 'Margaret Hamilton',
    preview: 'See you at the launch',
    unreadCount: 1,
    time: 'Monday',
  },
  {
    id: 'mum',
    name: 'Mum',
    preview: 'Call me when you land',
    unreadCount: 0,
    time: 'Sunday',
  },
  {
    id: 'katherine',
    name: 'Katherine Johnson',
    preview: 'The numbers check out',
    unreadCount: 0,
    time: 'Saturday',
  },
]

const menuId = (conversationId: string): string =>
  `recent-conversations-menu-${conversationId}`

const initialsOf = (name: string): string =>
  name.startsWith('+')
    ? '#'
    : Array.map(name.split(' ').slice(0, 2), word => word.charAt(0)).join('')

const Conversation = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  preview: Schema.String,
  unreadCount: Schema.Number,
  time: Schema.String,
  menu: Menu.Model,
})
type Conversation = typeof Conversation.Type

const Listing = defineTaggedUnion({
  Recent: {},
  All: {},
})
type Listing = typeof Listing.Type

// MODEL

export const Model = Schema.Struct({
  conversations: Schema.Array(Conversation),
  listing: Listing,
  maybeOpenConversationId: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  conversations: Array.map(SEEDS, seed => ({
    id: seed.id,
    name: seed.name,
    preview: seed.preview,
    unreadCount: seed.unreadCount,
    time: seed.time,
    menu: Menu.init({ id: menuId(seed.id), isAnimated: true }),
  })),
  listing: Listing.Recent(),
  maybeOpenConversationId: Option.none(),
})

const totalUnread = (model: Model): number =>
  Array.reduce(
    model.conversations,
    0,
    (sum, conversation) => sum + conversation.unreadCount,
  )

const visibleConversations = (model: Model): ReadonlyArray<Conversation> =>
  Listing.match<ReadonlyArray<Conversation>>(model.listing, {
    Recent: () => Array.take(model.conversations, RECENT_LIMIT),
    All: () => model.conversations,
  })

// MESSAGE

export const Message = defineMessageUnion({
  GotRowMenuMessage: { conversationId: Schema.String, message: Menu.Message },
  ClickedViewAll: {},
  ClickedShowRecent: {},
})
export type Message = typeof Message.Type

// UPDATE

const markRead = (conversationId: string) =>
  Array.map((conversation: Conversation) =>
    conversation.id === conversationId
      ? modifyFields(conversation, { unreadCount: () => 0 })
      : conversation,
  )

const applyAction = (
  model: Model,
  conversationId: string,
  action: Action,
): Model =>
  Match.value(action).pipe(
    Match.when('Open', () =>
      modifyFields(model, {
        maybeOpenConversationId: () => Option.some(conversationId),
      }),
    ),
    Match.when('Mark read', () =>
      modifyFields(model, { conversations: markRead(conversationId) }),
    ),
    Match.when('Archive', () =>
      modifyFields(model, {
        conversations: Array.filter(
          conversation => conversation.id !== conversationId,
        ),
        maybeOpenConversationId: maybeOpenId =>
          Option.filter(maybeOpenId, openId => openId !== conversationId),
      }),
    ),
    Match.exhaustive,
  )

const foldRowMenu = Update.foldChildAt({
  update: RowMenu.update,
  readAt: (model: Model, conversationId: string) =>
    Option.map(
      Array.findFirst(
        model.conversations,
        conversation => conversation.id === conversationId,
      ),
      conversation => conversation.menu,
    ),
  writeAt: (model, conversationId, nextMenu) =>
    modifyFields(model, {
      conversations: Array.map(conversation =>
        conversation.id === conversationId
          ? modifyFields(conversation, { menu: () => nextMenu })
          : conversation,
      ),
    }),
  toParentMessage: (conversationId, message) =>
    Message.GotRowMenuMessage({ conversationId, message }),
  foldOutMessage: conversationId =>
    Menu.OutMessage.match<Update.Step<Model, Message>, Menu.OutMessage<Action>>(
      {
        Selected:
          ({ value }) =>
          model => ({ model: applyAction(model, conversationId, value) }),
      },
    ),
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotRowMenuMessage: ({ conversationId, message: menuMessage }) =>
      foldRowMenu(model, conversationId, menuMessage),

    ClickedViewAll: () => ({
      model: modifyFields(model, { listing: () => Listing.All() }),
    }),

    ClickedShowRecent: () => ({
      model: modifyFields(model, { listing: () => Listing.Recent() }),
    }),
  })

// VIEW

const rightAligned = 'text-right'

const rowMenuView = (
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: menuId(conversation.id),
    model: conversation.menu,
    view: RowMenu.view,
    viewInputs: {
      items: ACTIONS,
      itemToContent: action => h.span([], [action]),
      isItemDisabled: action =>
        action === 'Mark read' && conversation.unreadCount === 0,
      buttonContent: Icon.ellipsis(''),
      buttonVariant: 'ghost',
      buttonSize: 'icon-sm',
      ariaLabel: `Actions for ${conversation.name}`,
      anchor: { placement: 'bottom-end', gap: 4, padding: 8 },
    },
    toParentMessage: message =>
      Message.GotRowMenuMessage({ conversationId: conversation.id, message }),
  })

const chatCell = (conversation: Conversation, h: HtmlBuilder<Message>): Html =>
  Table.cell(
    {
      className: 'w-full max-w-0',
      children: [
        h.div(
          [h.Class('flex items-center gap-2')],
          [
            Avatar.view(
              {
                alt: conversation.name,
                size: 'sm',
                maybeSrc: Option.none(),
                fallback: [initialsOf(conversation.name)],
              },
              h,
            ),
            h.div(
              [h.Class('flex min-w-0 flex-col')],
              [
                h.span([h.Class('truncate font-medium')], [conversation.name]),
                h.span(
                  [
                    h.Class(
                      conversation.unreadCount > 0
                        ? 'truncate text-foreground'
                        : 'truncate text-muted-foreground',
                    ),
                  ],
                  [conversation.preview],
                ),
              ],
            ),
          ],
        ),
      ],
    },
    h,
  )

const conversationRow = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  Table.row(
    {
      key: conversation.id,
      isSelected: Option.contains(
        model.maybeOpenConversationId,
        conversation.id,
      ),
      children: [
        chatCell(conversation, h),
        Table.cell(
          {
            className: rightAligned,
            children: [
              conversation.unreadCount > 0
                ? Badge.view({ children: [`${conversation.unreadCount}`] }, h)
                : h.empty,
            ],
          },
          h,
        ),
        Table.cell(
          {
            className: `${rightAligned} text-muted-foreground`,
            children: [conversation.time],
          },
          h,
        ),
        Table.cell(
          { className: 'py-1 pl-0', children: [rowMenuView(conversation, h)] },
          h,
        ),
      ],
    },
    h,
  )

const conversationsTable = (
  model: Model,
  conversations: ReadonlyArray<Conversation>,
  h: HtmlBuilder<Message>,
): Html =>
  Table.view(
    {
      head: [
        Table.row(
          {
            children: [
              Table.head({ children: ['Chat'] }, h),
              Table.head({ children: ['Unread'], className: rightAligned }, h),
              Table.head({ children: ['Time'], className: rightAligned }, h),
              Table.head(
                {
                  children: [h.span([h.Class('sr-only')], ['Actions'])],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
      body: Array.map(conversations, conversation =>
        conversationRow(model, conversation, h),
      ),
    },
    h,
  )

const noConversations = (h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('px-2 py-6 text-center text-muted-foreground')],
    ['Nothing here. New chats will show up in this list.'],
  )

const listingButton = (model: Model, h: HtmlBuilder<Message>): Html =>
  Listing.match<Html>(model.listing, {
    Recent: () =>
      Button.view(
        {
          variant: 'outline',
          size: 'sm',
          isDisabled: model.conversations.length <= RECENT_LIMIT,
          onClick: Message.ClickedViewAll(),
          children: ['View all'],
        },
        h,
      ),
    All: () =>
      Button.view(
        {
          variant: 'outline',
          size: 'sm',
          onClick: Message.ClickedShowRecent(),
          children: ['Show recent'],
        },
        h,
      ),
  })

const unreadBadge = (model: Model, h: HtmlBuilder<Message>): Html => {
  const unread = totalUnread(model)

  return Badge.view(
    {
      variant: 'secondary',
      children: [unread > 0 ? `${unread} unread` : 'All caught up'],
    },
    h,
  )
}

export const view = Submodel.defineView<Model, Message>((model, h) => {
  const conversations = visibleConversations(model)

  return Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Recent conversations'] }, h),
              Card.description(
                { children: ['Your latest chats, newest first.'] },
                h,
              ),
              Card.action({ children: [unreadBadge(model, h)] }, h),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'px-2',
            children: [
              Array.match(conversations, {
                onEmpty: () => noConversations(h),
                onNonEmpty: nonEmptyConversations =>
                  conversationsTable(model, nonEmptyConversations, h),
              }),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'justify-between gap-2',
            children: [
              h.span(
                [h.Class('text-muted-foreground'), h.AriaLive('polite')],
                [
                  `Showing ${conversations.length} of ${model.conversations.length}`,
                ],
              ),
              listingButton(model, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )
})
