import { Array, Option, Schema, pipe } from 'effect'
import { Submodel, type Update } from 'foldkit'
import { type Html, type HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Button, Card, Empty, Icon, Item } from '@whatsabi/ui'

// DOMAIN

type Conversation = Readonly<{
  id: string
  name: string
  preview: string
  time: string
}>

const CONVERSATIONS: ReadonlyArray<Conversation> = [
  {
    id: 'ana',
    name: 'Ana Torres',
    preview: 'Did the agent book the flights?',
    time: '09:41',
  },
  {
    id: 'unsaved',
    name: '+44 7700 900123',
    preview: 'Hi, is the flat still available?',
    time: '08:15',
  },
  {
    id: 'trip',
    name: 'Weekend trip',
    preview: 'Ben: I booked the cabin',
    time: 'Yesterday',
  },
]

const initialsOf = (name: string): string =>
  name.startsWith('+')
    ? '#'
    : pipe(
        name.split(' '),
        Array.take(2),
        Array.map(word => word.charAt(0)),
        Array.join(''),
      )

const Inbox = defineTaggedUnion({
  Empty: {},
  Linked: {},
})
type Inbox = typeof Inbox.Type

// MODEL

export const Model = Schema.Struct({ inbox: Inbox })
export type Model = typeof Model.Type

export const init = (): Model => ({ inbox: Inbox.Empty() })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedLinkDevice: {},
  ClickedReset: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedLinkDevice: () => ({
      model: modifyFields(model, { inbox: () => Inbox.Linked() }),
    }),

    ClickedReset: () => ({
      model: modifyFields(model, { inbox: () => Inbox.Empty() }),
    }),
  })

// VIEW

const emptyContent = (h: HtmlBuilder<Message>): Html =>
  Empty.view(
    {
      className: 'border',
      children: [
        Empty.header(
          {
            children: [
              Empty.media(
                { variant: 'icon', children: [Icon.messageCircle('')] },
                h,
              ),
              Empty.title({ children: ['No conversations yet'] }, h),
              Empty.description(
                {
                  children: [
                    'Link a device and your chats will show up here, ready for the agent.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Empty.content(
          {
            children: [
              Button.view(
                {
                  onClick: Message.ClickedLinkDevice(),
                  children: ['Link a device'],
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

const conversationRow = (
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  Item.view(
    {
      key: conversation.id,
      variant: 'outline',
      size: 'sm',
      isListItem: true,
      children: [
        Item.media(
          {
            children: [
              Avatar.view(
                {
                  alt: conversation.name,
                  size: 'sm',
                  maybeSrc: Option.none(),
                  fallback: [initialsOf(conversation.name)],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Item.content(
          {
            children: [
              Item.title({ children: [conversation.name] }, h),
              Item.description({ children: [conversation.preview] }, h),
            ],
          },
          h,
        ),
        Item.actions(
          {
            className: 'self-start text-muted-foreground',
            children: [conversation.time],
          },
          h,
        ),
      ],
    },
    h,
  )

const linkedContent = (h: HtmlBuilder<Message>): Html =>
  Item.group(
    {
      className: 'gap-2',
      children: Array.map(CONVERSATIONS, conversation =>
        conversationRow(conversation, h),
      ),
    },
    h,
  )

const linkedFooter = (h: HtmlBuilder<Message>): Html =>
  Card.footer(
    {
      className: 'justify-between gap-2',
      children: [
        h.span(
          [h.Class('text-muted-foreground'), h.AriaLive('polite')],
          [`${CONVERSATIONS.length} chats synced from your phone`],
        ),
        Button.view(
          {
            variant: 'secondary',
            size: 'sm',
            onClick: Message.ClickedReset(),
            children: ['Reset'],
          },
          h,
        ),
      ],
    },
    h,
  )

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Inbox'] }, h),
              Card.description(
                { children: ['Chats from the devices you have linked.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            children: [
              Inbox.match<Html>(model.inbox, {
                Empty: () => emptyContent(h),
                Linked: () => linkedContent(h),
              }),
            ],
          },
          h,
        ),
        Inbox.match<Html>(model.inbox, {
          Empty: () => h.empty,
          Linked: () => linkedFooter(h),
        }),
      ],
    },
    h,
  ),
)
