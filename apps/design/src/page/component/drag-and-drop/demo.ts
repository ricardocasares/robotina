import { Array, Match, Option, Schema, pipe } from 'effect'
import { Submodel, Subscription, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Badge, DragAndDrop, Item } from '@robotina/ui'

// MODEL

const Chat = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  preview: Schema.String,
  unread: Schema.Number,
})
type Chat = typeof Chat.Type

const Column = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  chats: Schema.Array(Chat),
})
type Column = typeof Column.Type

const Board = Schema.Struct({
  dragAndDrop: DragAndDrop.Model,
  columns: Schema.Array(Column),
  announcement: Schema.String,
})
type Board = typeof Board.Type

export const Model = Schema.Struct({
  pinned: Board,
  inbox: Board,
})
export type Model = typeof Model.Type

const ada: Chat = {
  id: 'ada',
  name: 'Ada Lovelace',
  preview: 'Can you send the invoice?',
  unread: 3,
}
const trip: Chat = {
  id: 'trip',
  name: 'Weekend trip',
  preview: 'Grace: I booked the cabin',
  unread: 12,
}
const alan: Chat = {
  id: 'alan',
  name: 'Alan Turing',
  preview: 'Voice message (0:42)',
  unread: 0,
}
const margaret: Chat = {
  id: 'margaret',
  name: 'Margaret Hamilton',
  preview: 'See you at the launch',
  unread: 1,
}
const katherine: Chat = {
  id: 'katherine',
  name: 'Katherine Johnson',
  preview: 'Thanks for the numbers',
  unread: 0,
}

export const init = (): Model => ({
  pinned: {
    dragAndDrop: DragAndDrop.init({ id: 'drag-and-drop-pinned' }),
    columns: [
      {
        id: 'pinned',
        label: 'Pinned chats',
        chats: [ada, trip, alan, margaret],
      },
    ],
    announcement: '',
  },
  inbox: {
    dragAndDrop: DragAndDrop.init({ id: 'drag-and-drop-inbox' }),
    columns: [
      { id: 'inbox', label: 'Inbox', chats: [ada, trip, margaret] },
      { id: 'archived', label: 'Archived', chats: [katherine] },
    ],
    announcement: '',
  },
})

// MESSAGE

export const Message = defineMessageUnion({
  GotPinnedDragAndDropMessage: { message: DragAndDrop.Message },
  GotInboxDragAndDropMessage: { message: DragAndDrop.Message },
})
export type Message = typeof Message.Type

// BOARD

const findChat = (
  columns: ReadonlyArray<Column>,
  chatId: string,
): Option.Option<Chat> =>
  pipe(
    columns,
    Array.flatMap(column => column.chats),
    Array.findFirst(chat => chat.id === chatId),
  )

const labelsOf = (columns: ReadonlyArray<Column>): DragAndDrop.ListLabels => ({
  itemLabel: chatId =>
    Option.match(findChat(columns, chatId), {
      onNone: () => chatId,
      onSome: chat => chat.name,
    }),
  containerLabel: containerId =>
    pipe(
      columns,
      Array.findFirst(column => column.id === containerId),
      Option.match({
        onNone: () => containerId,
        onSome: column => column.label,
      }),
    ),
})

const moveChat = (
  columns: ReadonlyArray<Column>,
  chatId: string,
  toContainerId: string,
  toIndex: number,
): ReadonlyArray<Column> => {
  const isKnownTarget = Array.some(
    columns,
    column => column.id === toContainerId,
  )

  return Option.match(findChat(columns, chatId), {
    onNone: () => columns,
    onSome: chat =>
      isKnownTarget
        ? Array.map(columns, column => {
            const otherChats = Array.filter(
              column.chats,
              other => other.id !== chatId,
            )

            return modifyFields(column, {
              chats: () =>
                column.id === toContainerId
                  ? pipe(
                      Array.insertAt(otherChats, toIndex, chat),
                      Option.getOrElse(() => [...otherChats, chat]),
                    )
                  : otherChats,
            })
          })
        : columns,
  })
}

type BoardLens = Readonly<{
  get: (model: Model) => Board
  set: (model: Model, nextBoard: Board) => Model
  toParentMessage: (message: DragAndDrop.Message) => Message
}>

const pinnedLens: BoardLens = {
  get: model => model.pinned,
  set: (model, nextPinned) => modifyFields(model, { pinned: () => nextPinned }),
  toParentMessage: message => Message.GotPinnedDragAndDropMessage({ message }),
}

const inboxLens: BoardLens = {
  get: model => model.inbox,
  set: (model, nextInbox) => modifyFields(model, { inbox: () => nextInbox }),
  toParentMessage: message => Message.GotInboxDragAndDropMessage({ message }),
}

const foldBoard = (lens: BoardLens) =>
  Update.foldChild({
    update: DragAndDrop.update,
    read: (model: Model) => Option.some(lens.get(model).dragAndDrop),
    write: (model, nextDragAndDrop) => {
      const board = lens.get(model)

      return lens.set(
        model,
        modifyFields(board, {
          dragAndDrop: () => nextDragAndDrop,
          announcement: announcement =>
            Option.getOrElse(
              DragAndDrop.maybeKeyboardAnnouncement(
                labelsOf(board.columns),
                board.dragAndDrop,
                nextDragAndDrop,
              ),
              () => announcement,
            ),
        }),
      )
    },
    toParentMessage: lens.toParentMessage,
    foldOutMessage: outMessage =>
      DragAndDrop.OutMessage.match<Update.Step<Model, Message>>(outMessage, {
        Reordered:
          ({ itemId, toContainerId, toIndex }) =>
          model => {
            const board = lens.get(model)

            return {
              model: lens.set(
                model,
                modifyFields(board, {
                  columns: columns =>
                    moveChat(columns, itemId, toContainerId, toIndex),
                  announcement: () =>
                    DragAndDrop.outMessageAnnouncement(
                      labelsOf(board.columns),
                      outMessage,
                    ),
                }),
              ),
            }
          },
        Cancelled: () => model => ({
          model: lens.set(
            model,
            modifyFields(lens.get(model), {
              announcement: () =>
                DragAndDrop.outMessageAnnouncement(
                  labelsOf(lens.get(model).columns),
                  outMessage,
                ),
            }),
          ),
        }),
      }),
  })

const foldPinned = foldBoard(pinnedLens)

const foldInbox = foldBoard(inboxLens)

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotPinnedDragAndDropMessage: ({ message: dragAndDropMessage }) =>
      foldPinned(model, dragAndDropMessage),
    GotInboxDragAndDropMessage: ({ message: dragAndDropMessage }) =>
      foldInbox(model, dragAndDropMessage),
  })

// SUBSCRIPTION

const liftDragAndDropSubscriptions = (
  lens: BoardLens,
  keyPrefix: string,
): Subscription.Subscriptions<Model, Message> =>
  Subscription.lift({
    [`${keyPrefix}Pointer`]: DragAndDrop.subscriptions.documentPointer,
    [`${keyPrefix}Escape`]: DragAndDrop.subscriptions.documentEscape,
    [`${keyPrefix}Keyboard`]: DragAndDrop.subscriptions.documentKeyboard,
    [`${keyPrefix}AutoScroll`]: DragAndDrop.subscriptions.autoScroll,
  })<Model, Message>({
    read: model => Option.some(lens.get(model).dragAndDrop),
    toParentMessage: lens.toParentMessage,
  })

export const subscriptions = Subscription.aggregate<Model, Message>()(
  liftDragAndDropSubscriptions(pinnedLens, 'pinned'),
  liftDragAndDropSubscriptions(inboxLens, 'inbox'),
)

// VIEW

const frameClassName = 'flex w-full max-w-md flex-col gap-3'

const initialsOf = (name: string): string =>
  Array.map(name.split(' '), word => word.charAt(0)).join('')

const avatarOf = (chat: Chat, h: HtmlBuilder<Message>): Html =>
  Avatar.view(
    {
      alt: chat.name,
      size: 'sm',
      maybeSrc: Option.none(),
      fallback: [initialsOf(chat.name)],
    },
    h,
  )

const pinnedRowContent =
  (h: HtmlBuilder<Message>) =>
  (chat: Chat): ReadonlyArray<Html> => [
    Item.media({ children: [avatarOf(chat, h)] }, h),
    Item.content({ children: [Item.title({ children: [chat.name] }, h)] }, h),
  ]

const inboxRowContent =
  (h: HtmlBuilder<Message>) =>
  (chat: Chat): ReadonlyArray<Html> => [
    Item.media({ children: [avatarOf(chat, h)] }, h),
    Item.content(
      {
        children: [
          Item.title({ children: [chat.name] }, h),
          Item.description({ children: [chat.preview] }, h),
        ],
      },
      h,
    ),
    chat.unread > 0 ? Badge.view({ children: [`${chat.unread}`] }, h) : h.empty,
  ]

const maybeDraggedChat = (board: Board): Option.Option<Chat> =>
  Option.flatMap(DragAndDrop.maybeDraggedItemId(board.dragAndDrop), chatId =>
    findChat(board.columns, chatId),
  )

const boardView = (
  board: Board,
  toParentMessage: (message: DragAndDrop.Message) => Message,
  itemToContent: (chat: Chat) => ReadonlyArray<Html>,
  h: HtmlBuilder<Message>,
): Html => {
  const maybeDraggedItem = maybeDraggedChat(board)

  return h.div(
    [h.Class('flex flex-col gap-3')],
    [
      ...Array.map(board.columns, column =>
        h.keyed('div')(
          column.id,
          [h.Class('flex flex-col gap-1')],
          [
            h.span(
              [h.Class('px-1 text-xs font-medium text-muted-foreground')],
              [column.label],
            ),
            DragAndDrop.list(
              {
                model: board.dragAndDrop,
                toParentMessage,
                containerId: column.id,
                label: column.label,
                items: column.chats,
                itemToId: chat => chat.id,
                maybeDraggedItem,
                itemToContent,
              },
              h,
            ),
          ],
        ),
      ),
      DragAndDrop.ghost(
        { model: board.dragAndDrop, maybeDraggedItem, itemToContent },
        h,
      ),
      DragAndDrop.liveRegion(board.announcement, h),
    ],
  )
}

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      boardView(
        model.pinned,
        pinnedLens.toParentMessage,
        pinnedRowContent(h),
        h,
      ),
      h.p(
        [h.Class('text-xs text-muted-foreground')],
        [
          'Drag a row, or focus one and press Space, move with the arrow keys and press Space again.',
        ],
      ),
    ],
  )

const stateRow = (
  label: string,
  hooks: ReadonlyArray<string>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.Class(DragAndDrop.itemClassName()),
      ...Array.map(hooks, hook => h.DataAttribute(hook, '')),
    ],
    [
      DragAndDrop.handle(h),
      Item.content({ children: [Item.title({ children: [label] }, h)] }, h),
    ],
  )

const stateGroup = (
  caption: string,
  children: ReadonlyArray<Html>,
  hooks: ReadonlyArray<string>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-1')],
    [
      h.span([h.Class('px-1 text-xs text-muted-foreground')], [caption]),
      h.div(
        [
          h.Class(DragAndDrop.containerClassName()),
          ...Array.map(hooks, hook => h.DataAttribute(hook, '')),
        ],
        children,
      ),
    ],
  )

const statesDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      stateGroup(
        'At rest, and being dragged with data-dragging',
        [
          stateRow('Ada Lovelace', [], h),
          stateRow('Weekend trip', ['dragging'], h),
        ],
        [],
        h,
      ),
      stateGroup(
        'Drop indicator, where the item will land',
        [
          stateRow('Alan Turing', [], h),
          DragAndDrop.indicator(h),
          stateRow('Margaret Hamilton', [], h),
        ],
        [],
        h,
      ),
      stateGroup(
        'Container under the item, with data-drag-over',
        [stateRow('Katherine Johnson', [], h)],
        ['drag-over'],
        h,
      ),
    ],
  )

const moveDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      boardView(model.inbox, inboxLens.toParentMessage, inboxRowContent(h), h),
      h.p(
        [h.Class('text-xs text-muted-foreground')],
        [
          'Drag a chat from Inbox to Archived. By keyboard, lift a row with Space, press Tab to change list and Space to drop.',
        ],
      ),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Drag and Drop.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('states', () => statesDemo(h)),
      Match.when('move', () => moveDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
