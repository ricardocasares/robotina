import { Match, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Card, Separator, Switch } from '@robotina/ui'

// MODEL

export const Model = Schema.Struct({
  isMuted: Schema.Boolean,
  isPreviewShown: Schema.Boolean,
})
export type Model = typeof Model.Type

export const init = (): Model => ({ isMuted: false, isPreviewShown: true })

// MESSAGE

export const Message = defineMessageUnion({
  ToggledMuteNotifications: { isChecked: Schema.Boolean },
  ToggledMessagePreview: { isChecked: Schema.Boolean },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledMuteNotifications: ({ isChecked }) => ({
      model: modifyFields(model, { isMuted: () => isChecked }),
    }),

    ToggledMessagePreview: ({ isChecked }) => ({
      model: modifyFields(model, { isPreviewShown: () => isChecked }),
    }),
  })

// VIEW

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('w-64')],
    [
      h.div(
        [h.Class('flex flex-col gap-1')],
        [
          h.h4([h.Class('text-sm font-medium')], ['Robotina']),
          h.p(
            [h.Class('text-xs/relaxed text-muted-foreground')],
            ['Your chats, with an agent that helps.'],
          ),
        ],
      ),
      Separator.view({ className: 'my-3' }, h),
      h.p([h.Class('text-xs/relaxed')], ['Open a chat to get started.']),
    ],
  )

const verticalDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex h-5 items-center gap-3 text-xs/relaxed')],
    [
      h.span([], ['Chats']),
      Separator.view({ orientation: 'vertical' }, h),
      h.span([], ['Contacts']),
      Separator.view({ orientation: 'vertical' }, h),
      h.span([], ['Agent']),
    ],
  )

const meaningfulDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-64 flex-col gap-3 text-xs/relaxed')],
    [
      h.p([], ['Pinned: Ana Souza, Design team']),
      Separator.view({ isDecorative: false }, h),
      h.p([], ['Everything else, newest first']),
    ],
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-72',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Notifications'] }, h),
              Card.description(
                { children: ['Choose how Robotina gets your attention.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-3',
            children: [
              Switch.view(
                {
                  id: 'separator-demo-mute',
                  isChecked: model.isMuted,
                  onToggle: isChecked =>
                    Message.ToggledMuteNotifications({ isChecked }),
                  label: ['Mute notifications'],
                  description: ['Chats stay quiet until you open them.'],
                },
                h,
              ),
              Separator.view({}, h),
              Switch.view(
                {
                  id: 'separator-demo-preview',
                  isChecked: model.isPreviewShown,
                  onToggle: isChecked =>
                    Message.ToggledMessagePreview({ isChecked }),
                  label: ['Show message previews'],
                  description: ['The first line appears in the notification.'],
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
    [`There is no "${demo}" demo for Separator.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.withReturnType<Html>(),
      Match.when('basic', () => basicDemo(h)),
      Match.when('vertical', () => verticalDemo(h)),
      Match.when('meaningful', () => meaningfulDemo(h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
