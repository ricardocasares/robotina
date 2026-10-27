import { Array, Match, Option, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import { type Html, type HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Button, Empty, Icon } from '@robotina/ui'

// DOMAIN

const CONTACTS: ReadonlyArray<string> = [
  'Ana Torres',
  'Ben Okafor',
  'Mum',
  'Priya Nair',
]

// MODEL

export const Model = Schema.Struct({
  conversations: Schema.Array(Schema.String),
})
export type Model = typeof Model.Type

export const init = (): Model => ({ conversations: [] })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedStartChat: {},
  ClickedArchiveAll: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedStartChat: () => ({
      model: Option.match(Array.get(CONTACTS, model.conversations.length), {
        onNone: () => model,
        onSome: contact =>
          modifyFields(model, {
            conversations: conversations =>
              Array.append(conversations, contact),
          }),
      }),
    }),

    ClickedArchiveAll: () => ({
      model: modifyFields(model, { conversations: () => [] }),
    }),
  })

// VIEW

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  Empty.view(
    {
      className: 'max-w-sm border',
      children: [
        Empty.header(
          {
            children: [
              Empty.title({ children: ['No archived chats'] }, h),
              Empty.description(
                { children: ['Chats you archive will wait for you here.'] },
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

const mediaDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full flex-wrap justify-center gap-4')],
    [
      Empty.view(
        {
          className: 'max-w-56 border',
          children: [
            Empty.header(
              {
                children: [
                  Empty.media(
                    { children: [Icon.search('size-6 text-muted-foreground')] },
                    h,
                  ),
                  Empty.title({ children: ['No results'] }, h),
                  Empty.description(
                    { children: ['Try a different name or number.'] },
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
      Empty.view(
        {
          className: 'max-w-56 border',
          children: [
            Empty.header(
              {
                children: [
                  Empty.media(
                    { variant: 'icon', children: [Icon.search('')] },
                    h,
                  ),
                  Empty.title({ children: ['No results'] }, h),
                  Empty.description(
                    { children: ['Try a different name or number.'] },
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
    ],
  )

const emptyInbox = (h: HtmlBuilder<Message>): Html =>
  Empty.view(
    {
      className: 'max-w-sm border',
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
                    'Start a chat and it will show up here, ready for the agent to help with.',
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
                  onClick: Message.ClickedStartChat(),
                  children: ['Start a chat'],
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

const conversationRow = (contact: string, h: HtmlBuilder<Message>): Html =>
  h.keyed('li')(contact, [h.Class('px-3 py-2 font-medium')], [contact])

const inbox = (
  conversations: ReadonlyArray<string>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex w-full max-w-sm flex-col gap-3 text-xs/relaxed')],
    [
      h.ul(
        [
          h.Class(
            'divide-y divide-border rounded-lg ring-1 ring-foreground/10',
          ),
        ],
        Array.map(conversations, contact => conversationRow(contact, h)),
      ),
      h.div(
        [h.Class('flex items-center gap-2')],
        [
          Button.view(
            {
              onClick: Message.ClickedStartChat(),
              isDisabled: conversations.length >= CONTACTS.length,
              variant: 'outline',
              size: 'sm',
              children: ['Start another chat'],
            },
            h,
          ),
          Button.view(
            {
              onClick: Message.ClickedArchiveAll(),
              variant: 'ghost',
              size: 'sm',
              children: ['Archive all'],
            },
            h,
          ),
        ],
      ),
    ],
  )

const inboxDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Array.match(model.conversations, {
    onEmpty: () => emptyInbox(h),
    onNonEmpty: conversations => inbox(conversations, h),
  })

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Empty.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('media', () => mediaDemo(h)),
      Match.when('inbox', () => inboxDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
