import { Duration, Match, Option, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import { type Html, type HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Avatar,
  Badge,
  Button,
  Card,
  Dialog,
  Icon,
  Menu,
  Toast as ToastKit,
} from '@whatsabi/ui'

import {
  type Payload,
  Toast,
  type ToastAction,
} from './conversation-actions.toast'

// DOMAIN

const CONTACT_NAME = 'Ana Souza'

const LAST_MESSAGE = 'Landing at 9, can you pick me up?'

const INITIAL_UNREAD_COUNT = 3

const TOAST_DURATION = Duration.seconds(6)

const Action = Schema.Literals([
  'Open',
  'Mark as read',
  'Mute',
  'Delete conversation',
])
type Action = typeof Action.Type

const ACTIONS: ReadonlyArray<Action> = Action.literals

const ConversationStatus = defineTaggedUnion({
  Listed: {},
  Deleted: {},
})
type ConversationStatus = typeof ConversationStatus.Type

const LastAction = defineTaggedUnion({
  Nothing: {},
  Opened: {},
  MarkedAsRead: {},
  Muted: {},
  Unmuted: {},
  Restored: {},
})
type LastAction = typeof LastAction.Type

const ActionsMenu = Menu.create<Action>()

type ToastInput = ToastKit.ShowInput<Payload>

const deletedToastInput: ToastInput = {
  payload: {
    title: 'Conversation deleted',
    maybeDescription: Option.some(
      `Your chat with ${CONTACT_NAME} is gone from this device.`,
    ),
    maybeAction: Option.some('Undo'),
  },
}

// MODEL

export const Model = Schema.Struct({
  actionsMenu: Menu.Model,
  deleteDialog: Dialog.Model,
  toast: Toast.Model,
  conversationStatus: ConversationStatus,
  unreadCount: Schema.Number,
  isMuted: Schema.Boolean,
  lastAction: LastAction,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  actionsMenu: Menu.init({ id: 'conversation-actions-menu', isAnimated: true }),
  deleteDialog: Dialog.init({
    id: 'conversation-actions-delete',
    isAnimated: true,
  }),
  toast: Toast.init({
    id: 'conversation-actions-toast',
    defaultDuration: TOAST_DURATION,
  }),
  conversationStatus: ConversationStatus.Listed(),
  unreadCount: INITIAL_UNREAD_COUNT,
  isMuted: false,
  lastAction: LastAction.Nothing(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotActionsMenuMessage: { message: Menu.Message },
  GotDeleteDialogMessage: { message: Dialog.Message },
  GotToastMessage: { message: Toast.Message },
  ClickedConfirmDelete: {},
  ClickedRestoreConversation: {},
})
export type Message = typeof Message.Type

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

type UpdateStep = Update.Step<Model, Message>

const ignoreDialogOutMessage = Dialog.OutMessage.match<UpdateStep>({
  Opened: () => model => ({ model }),
  Closed: () => model => ({ model }),
})

const ignoreToastOutMessage = Toast.OutMessage.match<UpdateStep>({
  DismissedToast: () => model => ({ model }),
})

const readDeleteDialog = (model: Model) => Option.some(model.deleteDialog)

const writeDeleteDialog = (model: Model, nextDeleteDialog: Dialog.Model) =>
  modifyFields(model, { deleteDialog: () => nextDeleteDialog })

const toGotDeleteDialogMessage = (message: Dialog.Message): Message =>
  Message.GotDeleteDialogMessage({ message })

const foldDeleteDialog = Update.foldChild({
  update: Dialog.update,
  read: readDeleteDialog,
  write: writeDeleteDialog,
  toParentMessage: toGotDeleteDialogMessage,
  foldOutMessage: ignoreDialogOutMessage,
})

const openDeleteDialog = Update.foldChildStep({
  update: Dialog.open,
  read: readDeleteDialog,
  write: writeDeleteDialog,
  toParentMessage: toGotDeleteDialogMessage,
  foldOutMessage: ignoreDialogOutMessage,
})

const closeDeleteDialog = Update.foldChildStep({
  update: Dialog.close,
  read: readDeleteDialog,
  write: writeDeleteDialog,
  toParentMessage: toGotDeleteDialogMessage,
  foldOutMessage: ignoreDialogOutMessage,
})

const readToast = (model: Model) => Option.some(model.toast)

const writeToast = (model: Model, nextToast: typeof Toast.Model.Type) =>
  modifyFields(model, { toast: () => nextToast })

const toGotToastMessage = (message: typeof Toast.Message.Type): Message =>
  Message.GotToastMessage({ message })

const foldToast = Update.foldChild({
  update: Toast.update,
  read: readToast,
  write: writeToast,
  toParentMessage: toGotToastMessage,
  foldOutMessage: ignoreToastOutMessage,
})

const showToast = Update.foldChild({
  update: Toast.show,
  read: readToast,
  write: writeToast,
  toParentMessage: toGotToastMessage,
  foldOutMessage: ignoreToastOutMessage,
})

const dismissAllToasts = Update.foldChildStep({
  update: Toast.dismissAll,
  read: readToast,
  write: writeToast,
  toParentMessage: toGotToastMessage,
  foldOutMessage: ignoreToastOutMessage,
})

const openChat: UpdateStep = model => ({
  model: modifyFields(model, {
    unreadCount: () => 0,
    lastAction: () => LastAction.Opened(),
  }),
})

const markAsRead: UpdateStep = model => ({
  model: modifyFields(model, {
    unreadCount: () => 0,
    lastAction: () => LastAction.MarkedAsRead(),
  }),
})

const toggleMute: UpdateStep = model => ({
  model: modifyFields(model, {
    isMuted: isMuted => !isMuted,
    lastAction: () =>
      model.isMuted ? LastAction.Unmuted() : LastAction.Muted(),
  }),
})

const stepForAction = (action: Action): UpdateStep =>
  Match.value(action).pipe(
    Match.withReturnType<UpdateStep>(),
    Match.when('Open', () => openChat),
    Match.when('Mark as read', () => markAsRead),
    Match.when('Mute', () => toggleMute),
    Match.when('Delete conversation', () => openDeleteDialog),
    Match.exhaustive,
  )

const foldActionsMenu = Update.foldChild({
  update: ActionsMenu.update,
  read: (model: Model) => Option.some(model.actionsMenu),
  write: (model, nextActionsMenu) =>
    modifyFields(model, { actionsMenu: () => nextActionsMenu }),
  toParentMessage: message => Message.GotActionsMenuMessage({ message }),
  foldOutMessage: Menu.OutMessage.match<UpdateStep, Menu.OutMessage<Action>>({
    Selected: ({ value }) => stepForAction(value),
  }),
})

const restoreConversation: UpdateStep = model => ({
  model: modifyFields(model, {
    conversationStatus: () => ConversationStatus.Listed(),
    lastAction: () => LastAction.Restored(),
  }),
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotActionsMenuMessage: ({ message: menuMessage }) =>
      foldActionsMenu(model, menuMessage),

    GotDeleteDialogMessage: ({ message: dialogMessage }) =>
      foldDeleteDialog(model, dialogMessage),

    GotToastMessage: ({ message: toastMessage }) =>
      foldToast(model, toastMessage),

    ClickedConfirmDelete: () =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, {
            conversationStatus: () => ConversationStatus.Deleted(),
          }),
        }),
        showToast(deletedToastInput),
        closeDeleteDialog,
      ]),

    ClickedRestoreConversation: () =>
      Update.combine(model, [restoreConversation, dismissAllToasts]),
  })

// VIEW

const actionIcon = (action: Action): Html =>
  Match.value(action).pipe(
    Match.withReturnType<Html>(),
    Match.when('Open', () => Icon.messageSquare('')),
    Match.when('Mark as read', () => Icon.check('')),
    Match.when('Mute', () => Icon.bellOff('')),
    Match.when('Delete conversation', () => Icon.trash('')),
    Match.exhaustive,
  )

const actionLabel = (action: Action, isMuted: boolean): string =>
  action === 'Mute' && isMuted ? 'Unmute' : action

const isDangerous = (action: Action): boolean =>
  action === 'Delete conversation'

const groupOf = (action: Action): string =>
  isDangerous(action) ? 'danger' : 'conversation'

const variantOf = (action: Action): Menu.ItemVariant =>
  isDangerous(action) ? 'destructive' : 'default'

const actionContent = (
  action: Action,
  isMuted: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [h.Class('flex items-center gap-2')],
    [actionIcon(action), h.span([], [actionLabel(action, isMuted)])],
  )

const actionsMenu = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: 'conversation-actions-menu',
    model: model.actionsMenu,
    view: ActionsMenu.view,
    viewInputs: {
      items: ACTIONS,
      itemToContent: action => actionContent(action, model.isMuted, h),
      itemToVariant: variantOf,
      itemGroupKey: groupOf,
      isItemDisabled: action =>
        action === 'Mark as read' && model.unreadCount === 0,
      buttonContent: Icon.ellipsis(''),
      buttonVariant: 'ghost',
      buttonSize: 'icon',
      ariaLabel: 'Conversation actions',
      anchor: { placement: 'bottom-end', gap: 4, padding: 8 },
    },
    toParentMessage: message => Message.GotActionsMenuMessage({ message }),
  })

const unreadBadge = (model: Model, h: HtmlBuilder<Message>): Html =>
  model.unreadCount === 0
    ? h.empty
    : Badge.view(
        {
          variant: model.isMuted ? 'secondary' : 'default',
          children: [
            `${model.unreadCount}`,
            h.span([h.Class('sr-only')], [' unread messages']),
          ],
        },
        h,
      )

const conversationRow = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-3')],
    [
      Avatar.view(
        { alt: CONTACT_NAME, maybeSrc: Option.none(), fallback: ['AS'] },
        h,
      ),
      h.div(
        [h.Class('flex min-w-0 flex-1 flex-col')],
        [
          h.div(
            [h.Class('flex items-center gap-1.5')],
            [
              h.span([h.Class('font-medium')], [CONTACT_NAME]),
              model.isMuted
                ? Icon.bellOff('size-3 text-muted-foreground')
                : h.empty,
            ],
          ),
          h.span([h.Class('truncate text-muted-foreground')], [LAST_MESSAGE]),
        ],
      ),
      unreadBadge(model, h),
      actionsMenu(model, h),
    ],
  )

const emptyConversation = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-start gap-2')],
    [
      h.p(
        [h.Class('text-muted-foreground')],
        ['No conversation here. Undo from the notice, or bring it back now.'],
      ),
      Button.view(
        {
          onClick: Message.ClickedRestoreConversation(),
          variant: 'outline',
          children: ['Restore conversation'],
        },
        h,
      ),
    ],
  )

const deleteDialogContent =
  (h: HtmlBuilder<Message>) =>
  ({ title, description, closeButton }: Dialog.Content) => [
    Dialog.header(
      {
        children: [
          Dialog.title(
            { attributes: title, children: [`Delete "${CONTACT_NAME}"?`] },
            h,
          ),
          Dialog.description(
            {
              attributes: description,
              children: [
                'The chat disappears from this device. Your other devices keep their copy.',
              ],
            },
            h,
          ),
        ],
      },
      h,
    ),
    Dialog.footer(
      {
        children: [
          Dialog.closeButton(
            { attributes: closeButton, children: ['Cancel'] },
            h,
          ),
          Button.view(
            {
              onClick: Message.ClickedConfirmDelete(),
              variant: 'destructive',
              children: ['Delete'],
            },
            h,
          ),
        ],
      },
      h,
    ),
  ]

const deleteDialog = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.deleteDialog.id,
    model: model.deleteDialog,
    view: Dialog.view,
    viewInputs: {
      hasDescription: true,
      toContent: deleteDialogContent(h),
    },
    toParentMessage: toGotDeleteDialogMessage,
  })

const toastAction = (action: ToastAction, h: HtmlBuilder<Message>): Html =>
  Match.value(action).pipe(
    Match.withReturnType<Html>(),
    Match.when('Undo', () =>
      ToastKit.action(
        {
          onClick: Message.ClickedRestoreConversation(),
          children: ['Undo'],
        },
        h,
      ),
    ),
    Match.exhaustive,
  )

const toastContent =
  (h: HtmlBuilder<Message>) =>
  (entry: typeof Toast.Entry.Type): ToastKit.EntryContent => ({
    title: [entry.payload.title],
    ...Option.match(entry.payload.maybeDescription, {
      onNone: () => ({}),
      onSome: description => ({ description: [description] }),
    }),
    ...Option.match(entry.payload.maybeAction, {
      onNone: () => ({}),
      onSome: action => ({ action: toastAction(action, h) }),
    }),
  })

const toastStack = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.toast.id,
    model: model.toast,
    view: Toast.view,
    viewInputs: {
      position: 'BottomRight',
      ariaLabel: 'Conversation notifications',
      entryToContent: toastContent(h),
    },
    toParentMessage: toGotToastMessage,
  })

const lastActionText = (lastAction: LastAction): string =>
  LastAction.match(lastAction, {
    Nothing: () => 'Nothing chosen yet.',
    Opened: () => `Opened the chat with ${CONTACT_NAME}.`,
    MarkedAsRead: () => 'Marked the chat as read.',
    Muted: () => 'Muted notifications for this chat.',
    Unmuted: () => 'Notifications are back on.',
    Restored: () => 'Brought the conversation back.',
  })

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      className: 'w-full',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Conversation actions'] }, h),
              Card.description(
                { children: ['Open the menu to manage this chat.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            children: [
              ConversationStatus.match(model.conversationStatus, {
                Listed: () => conversationRow(model, h),
                Deleted: () => emptyConversation(h),
              }),
              deleteDialog(model, h),
              toastStack(model, h),
            ],
          },
          h,
        ),
        Card.footer(
          {
            children: [
              h.p(
                [
                  h.Id('conversation-actions-last-action'),
                  h.Class('text-muted-foreground'),
                ],
                [lastActionText(model.lastAction)],
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  ),
)
