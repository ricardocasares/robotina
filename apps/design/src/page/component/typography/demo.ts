import { Match, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Badge, Button, Typography } from '@robotina/ui'

// MODEL

export const Model = Schema.Struct({
  hasReadReleaseNotes: Schema.Boolean,
})
export type Model = typeof Model.Type

export const init = (): Model => ({ hasReadReleaseNotes: false })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedToggleReleaseNotesRead: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedToggleReleaseNotesRead: () => ({
      model: modifyFields(model, {
        hasReadReleaseNotes: hasRead => !hasRead,
      }),
    }),
  })

// VIEW

const frameClassName = 'w-full max-w-prose'

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      h.h1([h.Class(Typography.h1)], ['Your chats, one place']),
      h.p(
        [h.Class(Typography.lead)],
        ['Robotina reads your WhatsApp conversations and answers for you.'],
      ),
      h.p(
        [h.Class(Typography.p)],
        [
          'Link a device once, pick a model that runs in your browser, and the agent drafts replies you can send, edit or ignore.',
        ],
      ),
    ],
  )

const headingsDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      h.h1([h.Class(Typography.h1)], ['Conversations']),
      h.h2([h.Class(Typography.h2)], ['Pinned chats']),
      h.h3([h.Class(Typography.h3)], ['Family group']),
      h.h4([h.Class(Typography.h4)], ['Unread since Monday']),
    ],
  )

const textDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      h.p(
        [h.Class(Typography.p)],
        [
          'Replies are drafted with ',
          h.code([h.Class(Typography.inlineCode)], ['gemma-3-1b']),
          ' on your device, so nothing leaves the browser.',
        ],
      ),
      h.blockquote(
        [h.Class(Typography.blockquote)],
        ['"Sorry, I only saw this now. Can we move dinner to eight?"'],
      ),
      h.ul(
        [h.Class(Typography.list)],
        [
          h.li([], ['Ada asked about the invoice']),
          h.li([], ['Grace sent a voice note']),
          h.li([], ['Alan shared the schedule']),
        ],
      ),
    ],
  )

const emphasisDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-3')],
    [
      h.div([h.Class(Typography.large)], ['Ada Lovelace']),
      h.p([h.Class(Typography.small)], ['Last seen today at 09:41']),
      h.p([h.Class(Typography.muted)], ['Messages are end-to-end encrypted.']),
    ],
  )

const releaseNotesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.article(
    [h.Class(frameClassName)],
    [
      h.div(
        [h.Class('flex items-center justify-between gap-2')],
        [
          h.h2([h.Class(Typography.h3)], ['What is new in 0.4']),
          Badge.view(
            {
              variant: model.hasReadReleaseNotes ? 'secondary' : 'default',
              children: [model.hasReadReleaseNotes ? 'Read' : 'New'],
            },
            h,
          ),
        ],
      ),
      h.p(
        [h.Class(Typography.p)],
        [
          'The agent now keeps a ',
          h.code([h.Class(Typography.inlineCode)], ['memory']),
          ' of each contact, so a reply to your sister reads differently from a reply to your landlord.',
        ],
      ),
      h.blockquote(
        [h.Class(Typography.blockquote)],
        ['Drafts stay local until you press send.'],
      ),
      h.ul(
        [h.Class(Typography.list)],
        [
          h.li([], ['Pick a model per chat']),
          h.li([], ['Search across every conversation']),
          h.li([], ['Schedule a message for later']),
        ],
      ),
      Button.view(
        {
          variant: 'outline',
          size: 'sm',
          onClick: Message.ClickedToggleReleaseNotesRead(),
          children: [
            model.hasReadReleaseNotes ? 'Mark as new' : 'Mark as read',
          ],
        },
        h,
      ),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class(Typography.muted)],
    [`There is no "${demo}" demo for Typography.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('headings', () => headingsDemo(h)),
      Match.when('text', () => textDemo(h)),
      Match.when('emphasis', () => emphasisDemo(h)),
      Match.when('release-notes', () => releaseNotesDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
