import { Array, Duration, Match, Option, Record, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Button, Toast as ToastKit } from '@robotina/ui'

import { type Payload, Toast, ToastAction } from './toastModule'

// DOMAIN

const BASIC_DEMO = 'basic'
const VARIANTS_DEMO = 'variants'
const ACTION_DEMO = 'action'
const SENT_DEMO = 'sent'

const DEMO_NAMES: ReadonlyArray<string> = [
  BASIC_DEMO,
  VARIANTS_DEMO,
  ACTION_DEMO,
  SENT_DEMO,
]

const TOAST_DURATION = Duration.seconds(6)

type ToastModel = typeof Toast.Model.Type
type ToastMessage = typeof Toast.Message.Type
type ToastEntry = typeof Toast.Entry.Type
type ToastInput = ToastKit.ShowInput<Payload>

const stackPosition = (demo: string): ToastKit.Position =>
  Match.value(demo).pipe(
    Match.withReturnType<ToastKit.Position>(),
    Match.when(VARIANTS_DEMO, () => 'BottomCenter'),
    Match.when(ACTION_DEMO, () => 'TopRight'),
    Match.when(SENT_DEMO, () => 'TopCenter'),
    Match.orElse(() => 'BottomRight'),
  )

const payloadOf = (
  title: string,
  description: string,
  maybeAction: Option.Option<ToastAction> = Option.none(),
): Payload => ({
  title,
  maybeDescription: Option.some(description),
  maybeAction,
})

const variantInput = (variant: ToastKit.Variant): ToastInput =>
  Match.value(variant).pipe(
    Match.withReturnType<ToastInput>(),
    Match.when('Info', () => ({
      variant,
      payload: payloadOf('Chat archived', 'Find it under Archived chats.'),
    })),
    Match.when('Success', () => ({
      variant,
      payload: payloadOf('Message sent', 'Delivered to Ana Torres.'),
    })),
    Match.when('Warning', () => ({
      variant,
      payload: payloadOf(
        'Storage almost full',
        'Clear some media to keep syncing.',
      ),
    })),
    Match.when('Error', () => ({
      variant,
      payload: payloadOf(
        'Message not sent',
        'Check your connection and try again.',
      ),
    })),
    Match.exhaustive,
  )

const stickyInput: ToastInput = {
  sticky: true,
  payload: payloadOf('Model download paused', 'Stays until you close it.'),
}

const deletedInput: ToastInput = {
  payload: payloadOf(
    'Message deleted',
    'It was removed from this chat.',
    Option.some('Undo'),
  ),
}

const offlineInput: ToastInput = {
  variant: 'Error',
  payload: payloadOf(
    'Message not sent',
    'You are offline.',
    Option.some('Retry'),
  ),
}

const followUpInput = (action: ToastAction): ToastInput =>
  Match.value(action).pipe(
    Match.withReturnType<ToastInput>(),
    Match.when('Undo', () => ({
      variant: 'Success',
      payload: payloadOf('Message restored', 'It is back in this chat.'),
    })),
    Match.when('Retry', () => ({
      variant: 'Success',
      payload: payloadOf('Message sent', 'Delivered to Ana Torres.'),
    })),
    Match.exhaustive,
  )

// MODEL

export const Model = Schema.Struct({
  toasts: Schema.Record(Schema.String, Toast.Model),
  maybeLastDismissedTitle: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  toasts: Record.fromEntries(
    Array.map(DEMO_NAMES, demo => [
      demo,
      Toast.init({ id: `toast-demo-${demo}`, defaultDuration: TOAST_DURATION }),
    ]),
  ),
  maybeLastDismissedTitle: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotToastMessage: { stackId: Schema.String, message: Toast.Message },
  ClickedShowToast: { demo: Schema.String, variant: ToastKit.Variant },
  ClickedShowStickyToast: { demo: Schema.String },
  ClickedDismissAllToasts: { demo: Schema.String },
  ClickedDeleteMessage: {},
  ClickedSendMessage: {},
  ClickedSendWhileOffline: {},
  ClickedToastAction: {
    demo: Schema.String,
    entryId: Schema.String,
    action: ToastAction,
  },
})
export type Message = typeof Message.Type

// UPDATE

const foldDismissedToast = (outMessage: typeof Toast.OutMessage.Type) =>
  Toast.OutMessage.match<Update.Step<Model, Message>>(outMessage, {
    DismissedToast:
      ({ payload }) =>
      model => ({
        model: modifyFields(model, {
          maybeLastDismissedTitle: () => Option.some(payload.title),
        }),
      }),
  })

const toastFold = (demo: string) => ({
  read: (model: Model) => Record.get(model.toasts, demo),
  write: (model: Model, nextToast: ToastModel) =>
    modifyFields(model, {
      toasts: toasts => Record.set(toasts, demo, nextToast),
    }),
  toParentMessage: (message: ToastMessage) =>
    Message.GotToastMessage({ stackId: demo, message }),
  foldOutMessage: foldDismissedToast,
})

const foldToast = (demo: string) =>
  Update.foldChild({ update: Toast.update, ...toastFold(demo) })

const foldToastShow = (demo: string) =>
  Update.foldChild({ update: Toast.show, ...toastFold(demo) })

const foldToastDismiss = (demo: string) =>
  Update.foldChild({ update: Toast.dismiss, ...toastFold(demo) })

const foldToastDismissAll = (demo: string) =>
  Update.foldChildStep({ update: Toast.dismissAll, ...toastFold(demo) })

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotToastMessage: ({ stackId, message: toastMessage }) =>
      foldToast(stackId)(model, toastMessage),

    ClickedShowToast: ({ demo, variant }) =>
      foldToastShow(demo)(model, variantInput(variant)),

    ClickedShowStickyToast: ({ demo }) =>
      foldToastShow(demo)(model, stickyInput),

    ClickedDismissAllToasts: ({ demo }) => foldToastDismissAll(demo)(model),

    ClickedDeleteMessage: () => foldToastShow(ACTION_DEMO)(model, deletedInput),

    ClickedSendMessage: () =>
      foldToastShow(SENT_DEMO)(model, variantInput('Success')),

    ClickedSendWhileOffline: () =>
      foldToastShow(SENT_DEMO)(model, offlineInput),

    ClickedToastAction: ({ demo, entryId, action }) =>
      Update.combine(model, [
        foldToastDismiss(demo)(entryId),
        foldToastShow(demo)(followUpInput(action)),
      ]),
  })

// VIEW

const toastContent = (
  demo: string,
  entry: ToastEntry,
  h: HtmlBuilder<Message>,
): ToastKit.EntryContent => ({
  title: [entry.payload.title],
  ...Option.match(entry.payload.maybeDescription, {
    onNone: () => ({}),
    onSome: description => ({ description: [description] }),
  }),
  ...Option.match(entry.payload.maybeAction, {
    onNone: () => ({}),
    onSome: action => ({
      action: ToastKit.action(
        {
          onClick: Message.ClickedToastAction({
            demo,
            entryId: entry.id,
            action,
          }),
          children: [action],
        },
        h,
      ),
    }),
  }),
})

const toastStack = (
  model: Model,
  demo: string,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(Record.get(model.toasts, demo), {
    onNone: () => h.empty,
    onSome: toast =>
      h.submodel({
        slotId: toast.id,
        model: toast,
        view: Toast.view,
        viewInputs: {
          position: stackPosition(demo),
          ariaLabel: `Notifications from the ${demo} demo`,
          entryToContent: entry => toastContent(demo, entry, h),
        },
        toParentMessage: message =>
          Message.GotToastMessage({ stackId: demo, message }),
      }),
  })

const hint = (text: string, h: HtmlBuilder<Message>): Html =>
  h.p([h.Class('text-xs/relaxed text-muted-foreground')], [text])

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-center gap-3')],
    [
      Button.view(
        {
          onClick: Message.ClickedShowToast({
            demo: BASIC_DEMO,
            variant: 'Info',
          }),
          variant: 'outline',
          children: ['Archive chat'],
        },
        h,
      ),
      hint('Hover the toast to pause its timer; leave and it restarts.', h),
      toastStack(model, BASIC_DEMO, h),
    ],
  )

const variantButton = (
  variant: ToastKit.Variant,
  h: HtmlBuilder<Message>,
): Html =>
  Button.view(
    {
      onClick: Message.ClickedShowToast({ demo: VARIANTS_DEMO, variant }),
      variant: 'outline',
      children: [variant],
    },
    h,
  )

const variantsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-center gap-3')],
    [
      h.div(
        [h.Class('flex flex-wrap justify-center gap-2')],
        [
          variantButton('Info', h),
          variantButton('Success', h),
          variantButton('Warning', h),
          variantButton('Error', h),
        ],
      ),
      h.div(
        [h.Class('flex flex-wrap justify-center gap-2')],
        [
          Button.view(
            {
              onClick: Message.ClickedShowStickyToast({ demo: VARIANTS_DEMO }),
              variant: 'secondary',
              children: ['Sticky'],
            },
            h,
          ),
          Button.view(
            {
              onClick: Message.ClickedDismissAllToasts({
                demo: VARIANTS_DEMO,
              }),
              variant: 'ghost',
              children: ['Dismiss all'],
            },
            h,
          ),
        ],
      ),
      toastStack(model, VARIANTS_DEMO, h),
    ],
  )

const actionDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-center gap-3')],
    [
      Button.view(
        {
          onClick: Message.ClickedDeleteMessage(),
          variant: 'outline',
          children: ['Delete message'],
        },
        h,
      ),
      hint('Undo dismisses the toast and shows a new one.', h),
      toastStack(model, ACTION_DEMO, h),
    ],
  )

const sentDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-center gap-3')],
    [
      h.div(
        [h.Class('flex flex-wrap justify-center gap-2')],
        [
          Button.view(
            {
              onClick: Message.ClickedSendMessage(),
              children: ['Send to Ana'],
            },
            h,
          ),
          Button.view(
            {
              onClick: Message.ClickedSendWhileOffline(),
              variant: 'outline',
              children: ['Send while offline'],
            },
            h,
          ),
        ],
      ),
      hint(
        Option.match(model.maybeLastDismissedTitle, {
          onNone: () => 'Nothing dismissed yet.',
          onSome: title => `Last dismissed: ${title}`,
        }),
        h,
      ),
      toastStack(model, SENT_DEMO, h),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Toast.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when(BASIC_DEMO, () => basicDemo(model, h)),
      Match.when(VARIANTS_DEMO, () => variantsDemo(model, h)),
      Match.when(ACTION_DEMO, () => actionDemo(model, h)),
      Match.when(SENT_DEMO, () => sentDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
