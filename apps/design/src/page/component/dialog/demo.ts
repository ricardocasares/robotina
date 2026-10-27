import { Array, Match, Option, Schema, pipe } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Button, Dialog, Switch } from '@robotina/ui'

// MODEL

const SheetSide = Schema.Literals(['right', 'left', 'top', 'bottom'])
type SheetSide = typeof SheetSide.Type

const SHEET_SIDES: ReadonlyArray<SheetSide> = ['right', 'left', 'top', 'bottom']

export const Model = Schema.Struct({
  basicDialog: Dialog.Model,
  animatedDialog: Dialog.Model,
  sheetDialog: Dialog.Model,
  sheetSide: SheetSide,
  isMuted: Schema.Boolean,
  confirmDialog: Dialog.Model,
  conversations: Schema.Array(Schema.String),
  maybeConversationToDelete: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  basicDialog: Dialog.init({ id: 'dialog-demo-basic' }),
  animatedDialog: Dialog.init({ id: 'dialog-demo-animated', isAnimated: true }),
  sheetDialog: Dialog.init({ id: 'dialog-demo-sheet', isAnimated: true }),
  sheetSide: 'right',
  isMuted: false,
  confirmDialog: Dialog.init({ id: 'dialog-demo-confirm', isAnimated: true }),
  conversations: ['Ana Souza', 'Design team', 'Mom'],
  maybeConversationToDelete: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  ClickedOpenBasicDialog: {},
  ClickedOpenAnimatedDialog: {},
  ClickedOpenSheet: { side: SheetSide },
  ToggledMuteNotifications: { isChecked: Schema.Boolean },
  ClickedDeleteConversation: { name: Schema.String },
  ClickedConfirmDelete: {},
  GotBasicDialogMessage: { message: Dialog.Message },
  GotAnimatedDialogMessage: { message: Dialog.Message },
  GotSheetDialogMessage: { message: Dialog.Message },
  GotConfirmDialogMessage: { message: Dialog.Message },
})
export type Message = typeof Message.Type

// UPDATE

const foldDialogOutMessage = Dialog.OutMessage.match<
  Update.Step<Model, Message>
>({
  Opened: () => stepModel => ({ model: stepModel }),
  Closed: () => stepModel => ({ model: stepModel }),
})

const foldBasicDialog = Update.foldChild({
  update: Dialog.update,
  read: (model: Model) => Option.some(model.basicDialog),
  write: (model, nextBasicDialog) =>
    modifyFields(model, { basicDialog: () => nextBasicDialog }),
  toParentMessage: message => Message.GotBasicDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

const openBasicDialog = Update.foldChildStep({
  update: Dialog.open,
  read: (model: Model) => Option.some(model.basicDialog),
  write: (model, nextBasicDialog) =>
    modifyFields(model, { basicDialog: () => nextBasicDialog }),
  toParentMessage: message => Message.GotBasicDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

const foldAnimatedDialog = Update.foldChild({
  update: Dialog.update,
  read: (model: Model) => Option.some(model.animatedDialog),
  write: (model, nextAnimatedDialog) =>
    modifyFields(model, { animatedDialog: () => nextAnimatedDialog }),
  toParentMessage: message => Message.GotAnimatedDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

const openAnimatedDialog = Update.foldChildStep({
  update: Dialog.open,
  read: (model: Model) => Option.some(model.animatedDialog),
  write: (model, nextAnimatedDialog) =>
    modifyFields(model, { animatedDialog: () => nextAnimatedDialog }),
  toParentMessage: message => Message.GotAnimatedDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

const foldSheetDialog = Update.foldChild({
  update: Dialog.update,
  read: (model: Model) => Option.some(model.sheetDialog),
  write: (model, nextSheetDialog) =>
    modifyFields(model, { sheetDialog: () => nextSheetDialog }),
  toParentMessage: message => Message.GotSheetDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

const openSheetDialog = Update.foldChildStep({
  update: Dialog.open,
  read: (model: Model) => Option.some(model.sheetDialog),
  write: (model, nextSheetDialog) =>
    modifyFields(model, { sheetDialog: () => nextSheetDialog }),
  toParentMessage: message => Message.GotSheetDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

const foldConfirmDialog = Update.foldChild({
  update: Dialog.update,
  read: (model: Model) => Option.some(model.confirmDialog),
  write: (model, nextConfirmDialog) =>
    modifyFields(model, { confirmDialog: () => nextConfirmDialog }),
  toParentMessage: message => Message.GotConfirmDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

const openConfirmDialog = Update.foldChildStep({
  update: Dialog.open,
  read: (model: Model) => Option.some(model.confirmDialog),
  write: (model, nextConfirmDialog) =>
    modifyFields(model, { confirmDialog: () => nextConfirmDialog }),
  toParentMessage: message => Message.GotConfirmDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

const closeConfirmDialog = Update.foldChildStep({
  update: Dialog.close,
  read: (model: Model) => Option.some(model.confirmDialog),
  write: (model, nextConfirmDialog) =>
    modifyFields(model, { confirmDialog: () => nextConfirmDialog }),
  toParentMessage: message => Message.GotConfirmDialogMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedOpenBasicDialog: () => openBasicDialog(model),

    ClickedOpenAnimatedDialog: () => openAnimatedDialog(model),

    ClickedOpenSheet: ({ side }) =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, { sheetSide: () => side }),
        }),
        openSheetDialog,
      ]),

    ToggledMuteNotifications: ({ isChecked }) => ({
      model: modifyFields(model, { isMuted: () => isChecked }),
    }),

    ClickedDeleteConversation: ({ name }) =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, {
            maybeConversationToDelete: () => Option.some(name),
          }),
        }),
        openConfirmDialog,
      ]),

    ClickedConfirmDelete: () =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, {
            conversations: conversations =>
              Array.filter(
                conversations,
                name =>
                  !Option.contains(stepModel.maybeConversationToDelete, name),
              ),
          }),
        }),
        closeConfirmDialog,
      ]),

    GotBasicDialogMessage: ({ message: dialogMessage }) =>
      foldBasicDialog(model, dialogMessage),

    GotAnimatedDialogMessage: ({ message: dialogMessage }) =>
      foldAnimatedDialog(model, dialogMessage),

    GotSheetDialogMessage: ({ message: dialogMessage }) =>
      foldSheetDialog(model, dialogMessage),

    GotConfirmDialogMessage: ({ message: dialogMessage }) =>
      foldConfirmDialog(model, dialogMessage),
  })

// VIEW

const linkDeviceContent =
  (h: HtmlBuilder<Message>) =>
  ({ title, description, closeButton }: Dialog.Content) => [
    Dialog.header(
      {
        children: [
          Dialog.title(
            { attributes: title, children: ['Link a new device'] },
            h,
          ),
          Dialog.description(
            {
              attributes: description,
              children: [
                'Open Robotina on your phone, choose Linked devices and scan the code.',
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
            {
              attributes: closeButton,
              variant: 'default',
              children: ['Got it'],
            },
            h,
          ),
        ],
      },
      h,
    ),
  ]

const linkDeviceDialog = (
  dialogModel: Dialog.Model,
  toParentMessage: (message: Dialog.Message) => Message,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: dialogModel.id,
    model: dialogModel,
    view: Dialog.view,
    viewInputs: { hasDescription: true, toContent: linkDeviceContent(h) },
    toParentMessage,
  })

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [],
    [
      Button.view(
        {
          onClick: Message.ClickedOpenBasicDialog(),
          variant: 'outline',
          children: ['Link a device'],
        },
        h,
      ),
      linkDeviceDialog(
        model.basicDialog,
        message => Message.GotBasicDialogMessage({ message }),
        h,
      ),
    ],
  )

const animatedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [],
    [
      Button.view(
        {
          onClick: Message.ClickedOpenAnimatedDialog(),
          variant: 'outline',
          children: ['Link a device, animated'],
        },
        h,
      ),
      linkDeviceDialog(
        model.animatedDialog,
        message => Message.GotAnimatedDialogMessage({ message }),
        h,
      ),
    ],
  )

const sideLabel = (side: SheetSide): string =>
  Match.value(side).pipe(
    Match.withReturnType<string>(),
    Match.when('right', () => 'Right'),
    Match.when('left', () => 'Left'),
    Match.when('top', () => 'Top'),
    Match.when('bottom', () => 'Bottom'),
    Match.exhaustive,
  )

const settingsSheetContent =
  (model: Model, h: HtmlBuilder<Message>) =>
  ({ title, description, closeButton }: Dialog.Content) => [
    Dialog.sheetHeader(
      {
        children: [
          Dialog.title({ attributes: title, children: ['Chat settings'] }, h),
          Dialog.description(
            {
              attributes: description,
              children: ['Applies to every conversation on this device.'],
            },
            h,
          ),
        ],
      },
      h,
    ),
    h.div(
      [h.Class('px-6')],
      [
        Switch.view(
          {
            id: 'dialog-demo-mute',
            isChecked: model.isMuted,
            onToggle: isChecked =>
              Message.ToggledMuteNotifications({ isChecked }),
            label: ['Mute notifications'],
            description: ['Chats stay quiet until you open them.'],
          },
          h,
        ),
      ],
    ),
    Dialog.sheetFooter(
      {
        children: [
          Dialog.closeButton(
            {
              attributes: closeButton,
              variant: 'default',
              children: ['Done'],
            },
            h,
          ),
        ],
      },
      h,
    ),
  ]

const sheetDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap justify-center gap-2')],
    [
      ...pipe(
        SHEET_SIDES,
        Array.map(side =>
          Button.view(
            {
              onClick: Message.ClickedOpenSheet({ side }),
              variant: 'outline',
              children: [sideLabel(side)],
            },
            h,
          ),
        ),
      ),
      h.submodel({
        slotId: model.sheetDialog.id,
        model: model.sheetDialog,
        view: Dialog.view,
        viewInputs: {
          hasDescription: true,
          variant: 'sheet',
          side: model.sheetSide,
          toContent: settingsSheetContent(model, h),
        },
        toParentMessage: message => Message.GotSheetDialogMessage({ message }),
      }),
    ],
  )

const deleteConversationContent =
  (name: string, h: HtmlBuilder<Message>) =>
  ({ title, description, closeButton }: Dialog.Content) => [
    Dialog.header(
      {
        children: [
          Dialog.title(
            { attributes: title, children: [`Delete "${name}"?`] },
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

const conversationRow = (name: string, h: HtmlBuilder<Message>): Html =>
  h.keyed('li')(
    name,
    [h.Class('flex items-center justify-between gap-4 py-1')],
    [
      h.span([h.Class('text-xs/relaxed')], [name]),
      Button.view(
        {
          onClick: Message.ClickedDeleteConversation({ name }),
          variant: 'ghost',
          size: 'sm',
          children: ['Delete'],
        },
        h,
      ),
    ],
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('w-64')],
    [
      Array.match(model.conversations, {
        onEmpty: () =>
          h.p(
            [h.Class('text-xs/relaxed text-muted-foreground')],
            ['No conversations left.'],
          ),
        onNonEmpty: conversations =>
          h.ul(
            [h.Class('flex flex-col')],
            Array.map(conversations, name => conversationRow(name, h)),
          ),
      }),
      h.submodel({
        slotId: model.confirmDialog.id,
        model: model.confirmDialog,
        view: Dialog.view,
        viewInputs: {
          hasDescription: true,
          toContent: deleteConversationContent(
            Option.getOrElse(
              model.maybeConversationToDelete,
              () => 'this conversation',
            ),
            h,
          ),
        },
        toParentMessage: message =>
          Message.GotConfirmDialogMessage({ message }),
      }),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Dialog.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.withReturnType<Html>(),
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('animated', () => animatedDemo(model, h)),
      Match.when('sheet', () => sheetDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
