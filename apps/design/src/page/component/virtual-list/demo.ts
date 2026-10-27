import { Array, Match, Option, Schema, pipe } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Badge, Button, Item, VirtualList } from '@whatsabi/ui'

// DATA

const MESSAGE_COUNT = 10_000

const SENDERS: ReadonlyArray<string> = [
  'Ada Lovelace',
  'Grace Hopper',
  'Alan Turing',
  'Margaret Hamilton',
]

const LINES: ReadonlyArray<string> = [
  'Can you send the invoice?',
  'On my way, five minutes.',
  'Booked the cabin for Saturday.',
  'Voice message (0:42)',
  'See you at the launch.',
  'Thanks, that works for me.',
]

const ThreadMessage = Schema.Struct({
  id: Schema.Number,
  sender: Schema.String,
  text: Schema.String,
  time: Schema.String,
})
type ThreadMessage = typeof ThreadMessage.Type

const pick = (options: ReadonlyArray<string>, index: number): string =>
  pipe(
    Array.get(options, index % options.length),
    Option.getOrElse(() => ''),
  )

const timeOf = (id: number): string => {
  const minutesOfDay = id % 1440
  const hours = `${Math.floor(minutesOfDay / 60)}`.padStart(2, '0')
  const minutes = `${minutesOfDay % 60}`.padStart(2, '0')
  return `${hours}:${minutes}`
}

const messageAt = (id: number): ThreadMessage => ({
  id,
  sender: pick(SENDERS, id),
  text: pick(LINES, id * 3),
  time: timeOf(id),
})

const MESSAGES: ReadonlyArray<ThreadMessage> = Array.makeBy(
  MESSAGE_COUNT,
  messageAt,
)

const hasAttachment = (message: ThreadMessage): boolean => message.id % 4 === 0

// MODEL

export const Model = Schema.Struct({
  basicList: VirtualList.Model,
  variableList: VirtualList.Model,
  threadList: VirtualList.Model,
  thread: Schema.Array(ThreadMessage),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  basicList: VirtualList.init({ id: 'virtual-list-basic', rowHeightPx: 64 }),
  variableList: VirtualList.init({
    id: 'virtual-list-variable',
    rowHeightPx: 64,
  }),
  threadList: VirtualList.init({
    id: 'virtual-list-thread',
    rowHeightPx: 72,
    initialScroll: { target: VirtualList.ScrollTarget.End() },
    followEnd: { thresholdPx: 8 },
  }),
  thread: MESSAGES,
})

// MESSAGE

export const Message = defineMessageUnion({
  GotBasicListMessage: { message: VirtualList.Message },
  GotVariableListMessage: { message: VirtualList.Message },
  GotThreadListMessage: { message: VirtualList.Message },
  ClickedJumpToMiddle: {},
  ClickedJumpToFirstMessage: {},
  ClickedSendReply: {},
})
export type Message = typeof Message.Type

// UPDATE

const readBasicList = (model: Model) => Option.some(model.basicList)

const writeBasicList = (model: Model, nextBasicList: VirtualList.Model) =>
  modifyFields(model, { basicList: () => nextBasicList })

const toGotBasicListMessage = (message: VirtualList.Message) =>
  Message.GotBasicListMessage({ message })

const foldBasicList = Update.foldChild({
  update: VirtualList.update,
  read: readBasicList,
  write: writeBasicList,
  toParentMessage: toGotBasicListMessage,
})

const foldBasicListScrollToIndex = Update.foldChild({
  update: (basicList: VirtualList.Model, index: number) =>
    VirtualList.scrollToIndex(basicList, index, { alignment: 'Center' }),
  read: readBasicList,
  write: writeBasicList,
  toParentMessage: toGotBasicListMessage,
})

const foldVariableList = Update.foldChild({
  update: VirtualList.update,
  read: (model: Model) => Option.some(model.variableList),
  write: (model, nextVariableList) =>
    modifyFields(model, { variableList: () => nextVariableList }),
  toParentMessage: message => Message.GotVariableListMessage({ message }),
})

const readThreadList = (model: Model) => Option.some(model.threadList)

const writeThreadList = (model: Model, nextThreadList: VirtualList.Model) =>
  modifyFields(model, { threadList: () => nextThreadList })

const toGotThreadListMessage = (message: VirtualList.Message) =>
  Message.GotThreadListMessage({ message })

const foldThreadList = Update.foldChild({
  update: VirtualList.update,
  read: readThreadList,
  write: writeThreadList,
  toParentMessage: toGotThreadListMessage,
})

const foldThreadListScrollToIndex = Update.foldChild({
  update: (threadList: VirtualList.Model, index: number) =>
    VirtualList.scrollToIndex(threadList, index),
  read: readThreadList,
  write: writeThreadList,
  toParentMessage: toGotThreadListMessage,
})

const foldThreadListItemsChanged = Update.foldChild({
  update: VirtualList.informItemsChanged,
  read: readThreadList,
  write: writeThreadList,
  toParentMessage: toGotThreadListMessage,
})

const REPLIES: ReadonlyArray<string> = [
  'Sounds good, see you then.',
  'On it, give me a minute.',
  'Sent, check your inbox.',
]

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotBasicListMessage: ({ message: listMessage }) =>
      foldBasicList(model, listMessage),
    GotVariableListMessage: ({ message: listMessage }) =>
      foldVariableList(model, listMessage),
    GotThreadListMessage: ({ message: listMessage }) =>
      foldThreadList(model, listMessage),
    ClickedJumpToMiddle: () =>
      foldBasicListScrollToIndex(model, MESSAGE_COUNT / 2),
    ClickedJumpToFirstMessage: () => foldThreadListScrollToIndex(model, 0),
    ClickedSendReply: () => {
      const id = model.thread.length
      const nextThread = Array.append(model.thread, {
        id,
        sender: 'You',
        text: pick(REPLIES, id),
        time: 'Now',
      })

      return foldThreadListItemsChanged(
        modifyFields(model, { thread: () => nextThread }),
        Array.map(nextThread, ({ id: messageId }) => `${messageId}`),
      )
    },
  })

// VIEW

const frameClassName = 'flex w-full max-w-md flex-col gap-3'

const countFormat = new Intl.NumberFormat('en')

const initialsOf = (name: string): string =>
  Array.map(name.split(' '), word => word.charAt(0)).join('')

const messageRowContent = (
  message: ThreadMessage,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  Item.content(
    {
      children: [
        Item.title({ children: [message.sender] }, h),
        Item.description({ children: [message.text] }, h),
      ],
    },
    h,
  ),
  Item.actions(
    {
      children: [
        h.span([h.Class('text-muted-foreground tabular-nums')], [message.time]),
      ],
    },
    h,
  ),
]

const header = (caption: string, action: Html, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center justify-between gap-2')],
    [h.span([h.Class('text-xs text-muted-foreground')], [caption]), action],
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      header(
        `${countFormat.format(MESSAGE_COUNT)} messages, 64px each`,
        Button.view(
          {
            variant: 'outline',
            size: 'sm',
            onClick: Message.ClickedJumpToMiddle(),
            children: ['Jump to middle'],
          },
          h,
        ),
        h,
      ),
      h.submodel({
        slotId: model.basicList.id,
        model: model.basicList,
        view: VirtualList.view<ThreadMessage>(),
        viewInputs: {
          items: MESSAGES,
          itemToKey: message => `${message.id}`,
          itemToContent: message => messageRowContent(message, h),
          label: 'All messages',
          className: 'h-72',
        },
        toParentMessage: toGotBasicListMessage,
      }),
    ],
  )

const ATTACHMENT_ROW_HEIGHT_PX = 92

const REGULAR_ROW_HEIGHT_PX = 64

const variableDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      header(
        'Every fourth message carries a photo and is taller.',
        Badge.view({ variant: 'outline', children: ['Known heights'] }, h),
        h,
      ),
      h.submodel({
        slotId: model.variableList.id,
        model: model.variableList,
        view: VirtualList.view<ThreadMessage>(),
        viewInputs: {
          items: MESSAGES,
          itemToKey: message => `${message.id}`,
          itemToRowHeightPx: message =>
            hasAttachment(message)
              ? ATTACHMENT_ROW_HEIGHT_PX
              : REGULAR_ROW_HEIGHT_PX,
          itemToContent: message => [
            Item.content(
              {
                children: [
                  Item.title({ children: [message.sender] }, h),
                  Item.description({ children: [message.text] }, h),
                  hasAttachment(message)
                    ? Badge.view(
                        {
                          variant: 'secondary',
                          children: ['IMG_0412.jpg, 2.4 MB'],
                        },
                        h,
                      )
                    : h.empty,
                ],
              },
              h,
            ),
            Item.actions(
              {
                children: [
                  h.span(
                    [h.Class('text-muted-foreground tabular-nums')],
                    [message.time],
                  ),
                ],
              },
              h,
            ),
          ],
          label: 'Messages with photos',
          className: 'h-72',
        },
        toParentMessage: message => Message.GotVariableListMessage({ message }),
      }),
    ],
  )

const threadDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      header(
        `${countFormat.format(model.thread.length)} messages in this chat`,
        Button.view(
          {
            variant: 'outline',
            size: 'sm',
            onClick: Message.ClickedJumpToFirstMessage(),
            children: ['Jump to first'],
          },
          h,
        ),
        h,
      ),
      h.submodel({
        slotId: model.threadList.id,
        model: model.threadList,
        view: VirtualList.view<ThreadMessage>(),
        viewInputs: {
          items: model.thread,
          itemToKey: message => `${message.id}`,
          dynamicRowHeights: true,
          contentAlignment: 'End',
          itemToContent: message => [
            Item.media(
              {
                children: [
                  Avatar.view(
                    {
                      alt: message.sender,
                      size: 'sm',
                      maybeSrc: Option.none(),
                      fallback: [initialsOf(message.sender)],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            ...messageRowContent(message, h),
          ],
          label: 'Chat with Ada Lovelace',
          className: 'h-72',
        },
        toParentMessage: toGotThreadListMessage,
      }),
      Button.view(
        {
          size: 'sm',
          onClick: Message.ClickedSendReply(),
          children: ['Send a reply'],
        },
        h,
      ),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Virtual List.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('variable', () => variableDemo(model, h)),
      Match.when('thread', () => threadDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
