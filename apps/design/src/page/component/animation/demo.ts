import { Match, Option, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Animation, Badge, Button, Icon, Item } from '@robotina/ui'

// MODEL

export const Model = Schema.Struct({
  reply: Animation.Model,
  details: Animation.Model,
  notice: Animation.Model,
  noticeUnmountCount: Schema.Number,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  reply: Animation.init({ id: 'animation-reply', isShowing: true }),
  details: Animation.init({ id: 'animation-details' }),
  notice: Animation.init({ id: 'animation-notice', isShowing: true }),
  noticeUnmountCount: 0,
})

// MESSAGE

export const Message = defineMessageUnion({
  GotReplyMessage: { message: Animation.Message },
  GotDetailsMessage: { message: Animation.Message },
  GotNoticeMessage: { message: Animation.Message },
  ClickedToggleReply: {},
  ClickedToggleDetails: {},
  ClickedToggleNotice: {},
})
export type Message = typeof Message.Type

// UPDATE

const foldOutMessageOf =
  (
    animationOf: (model: Model) => Animation.Model,
    onTransitionedOut: Update.Step<Model, Message>,
  ) =>
  (
    outMessage: Animation.OutMessage,
    { liftCommand }: Update.FoldContext<Animation.Message, Message>,
  ) =>
    Animation.OutMessage.match<Update.Step<Model, Message>>(outMessage, {
      StartedLeaveAnimating: () => model => ({
        model,
        commands: [
          liftCommand(Animation.defaultLeaveCommand(animationOf(model))),
        ],
      }),
      TransitionedOut: () => onTransitionedOut,
    })

const keepModel: Update.Step<Model, Message> = model => ({ model })

const readReply = (model: Model) => Option.some(model.reply)

const writeReply = (model: Model, nextReply: Animation.Model) =>
  modifyFields(model, { reply: () => nextReply })

const toGotReplyMessage = (message: Animation.Message) =>
  Message.GotReplyMessage({ message })

const foldReply = Update.foldChild({
  update: Animation.update,
  read: readReply,
  write: writeReply,
  toParentMessage: toGotReplyMessage,
  foldOutMessage: foldOutMessageOf(model => model.reply, keepModel),
})

const foldReplyToggle = Update.foldChildStep({
  update: Animation.toggle,
  read: readReply,
  write: writeReply,
  toParentMessage: toGotReplyMessage,
})

const readDetails = (model: Model) => Option.some(model.details)

const writeDetails = (model: Model, nextDetails: Animation.Model) =>
  modifyFields(model, { details: () => nextDetails })

const toGotDetailsMessage = (message: Animation.Message) =>
  Message.GotDetailsMessage({ message })

const foldDetails = Update.foldChild({
  update: Animation.update,
  read: readDetails,
  write: writeDetails,
  toParentMessage: toGotDetailsMessage,
  foldOutMessage: foldOutMessageOf(model => model.details, keepModel),
})

const foldDetailsToggle = Update.foldChildStep({
  update: Animation.toggle,
  read: readDetails,
  write: writeDetails,
  toParentMessage: toGotDetailsMessage,
})

const readNotice = (model: Model) => Option.some(model.notice)

const writeNotice = (model: Model, nextNotice: Animation.Model) =>
  modifyFields(model, { notice: () => nextNotice })

const toGotNoticeMessage = (message: Animation.Message) =>
  Message.GotNoticeMessage({ message })

const countNoticeUnmount: Update.Step<Model, Message> = model => ({
  model: modifyFields(model, { noticeUnmountCount: count => count + 1 }),
})

const foldNotice = Update.foldChild({
  update: Animation.update,
  read: readNotice,
  write: writeNotice,
  toParentMessage: toGotNoticeMessage,
  foldOutMessage: foldOutMessageOf(model => model.notice, countNoticeUnmount),
})

const foldNoticeToggle = Update.foldChildStep({
  update: Animation.toggle,
  read: readNotice,
  write: writeNotice,
  toParentMessage: toGotNoticeMessage,
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotReplyMessage: ({ message: animationMessage }) =>
      foldReply(model, animationMessage),
    GotDetailsMessage: ({ message: animationMessage }) =>
      foldDetails(model, animationMessage),
    GotNoticeMessage: ({ message: animationMessage }) =>
      foldNotice(model, animationMessage),
    ClickedToggleReply: () => foldReplyToggle(model),
    ClickedToggleDetails: () => foldDetailsToggle(model),
    ClickedToggleNotice: () => foldNoticeToggle(model),
  })

// VIEW

const frameClassName = 'flex w-full max-w-md flex-col items-start gap-3'

const panelClassName =
  'w-full rounded-lg border border-border bg-card p-3 text-xs/relaxed text-card-foreground'

const toggleButton = (
  label: string,
  onClick: Message,
  h: HtmlBuilder<Message>,
): Html =>
  Button.view({ variant: 'outline', size: 'sm', onClick, children: [label] }, h)

const replyDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      toggleButton(
        model.reply.isShowing ? 'Hide the draft' : 'Show the draft',
        Message.ClickedToggleReply(),
        h,
      ),
      h.submodel({
        slotId: model.reply.id,
        model: model.reply,
        view: Animation.view,
        viewInputs: {
          className: panelClassName,
          toContent: () =>
            h.p(
              [],
              [
                'Drafted reply to Ada: "On my way, five minutes. Can you send the invoice again?"',
              ],
            ),
        },
        toParentMessage: toGotReplyMessage,
      }),
    ],
  )

const detailsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      Item.view(
        {
          variant: 'outline',
          className: 'items-start',
          children: [
            Item.media({ variant: 'icon', children: [Icon.monitor('')] }, h),
            Item.content(
              {
                children: [
                  Item.title({ children: ['MacBook Air'] }, h),
                  Item.description({ children: ['Linked 12 days ago'] }, h),
                ],
              },
              h,
            ),
            Item.actions(
              {
                children: [
                  Button.view(
                    {
                      variant: 'ghost',
                      size: 'icon-sm',
                      onClick: Message.ClickedToggleDetails(),
                      attributes: [
                        h.AriaLabel(
                          model.details.isShowing
                            ? 'Hide device details'
                            : 'Show device details',
                        ),
                        h.AriaExpanded(model.details.isShowing),
                      ],
                      children: [
                        model.details.isShowing
                          ? Icon.chevronUp('')
                          : Icon.chevronDown(''),
                      ],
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
      ),
      h.submodel({
        slotId: model.details.id,
        model: model.details,
        view: Animation.view,
        viewInputs: {
          animateSize: true,
          className: 'w-full px-1 text-xs/relaxed text-muted-foreground',
          toContent: () =>
            h.dl(
              [h.Class('grid grid-cols-[auto_1fr] gap-x-4 gap-y-1')],
              [
                h.dt([], ['Platform']),
                h.dd([h.Class('text-foreground')], ['macOS 15']),
                h.dt([], ['Last active']),
                h.dd([h.Class('text-foreground')], ['4 minutes ago']),
                h.dt([], ['Location']),
                h.dd([h.Class('text-foreground')], ['Lisbon, Portugal']),
              ],
            ),
        },
        toParentMessage: toGotDetailsMessage,
      }),
    ],
  )

const noticeDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      h.div(
        [h.Class('flex flex-wrap items-center gap-2')],
        [
          toggleButton(
            model.notice.isShowing ? 'Hide the notice' : 'Show the notice',
            Message.ClickedToggleNotice(),
            h,
          ),
          Badge.view(
            {
              variant: 'secondary',
              children: [`Phase: ${model.notice.transitionState}`],
            },
            h,
          ),
          Badge.view(
            {
              variant: 'outline',
              children: [`Unmounted ${model.noticeUnmountCount} times`],
            },
            h,
          ),
        ],
      ),
      h.submodel({
        slotId: model.notice.id,
        model: model.notice,
        view: Animation.view,
        viewInputs: {
          className: panelClassName,
          toContent: () =>
            h.p([], ['Reconnected to WhatsApp. 3 messages were waiting.']),
        },
        toParentMessage: toGotNoticeMessage,
      }),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Animation.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => replyDemo(model, h)),
      Match.when('size', () => detailsDemo(model, h)),
      Match.when('lifecycle', () => noticeDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
