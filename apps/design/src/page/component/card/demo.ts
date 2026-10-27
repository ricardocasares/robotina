import { Array, Match, Option, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Badge, Button, Card, Switch } from '@robotina/ui'

// MODEL

export const Model = Schema.Struct({
  openCount: Schema.Number,
  isMuted: Schema.Boolean,
  isAgentPaused: Schema.Boolean,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  openCount: 0,
  isMuted: false,
  isAgentPaused: false,
})

// MESSAGE

export const Message = defineMessageUnion({
  ClickedOpenChat: {},
  ClickedToggleAgentPaused: {},
  ToggledMute: { isMuted: Schema.Boolean },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedOpenChat: () => ({
      model: modifyFields(model, { openCount: count => count + 1 }),
    }),
    ClickedToggleAgentPaused: () => ({
      model: modifyFields(model, { isAgentPaused: isPaused => !isPaused }),
    }),
    ToggledMute: ({ isMuted }) => ({
      model: modifyFields(model, { isMuted: () => isMuted }),
    }),
  })

// VIEW

const cardFrameClassName = 'w-full max-w-sm'

const openChatButton = (h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'sm',
      onClick: Message.ClickedOpenChat(),
      children: ['Open chat'],
    },
    h,
  )

const weekendTripCard = (size: Card.Size, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      size,
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Weekend trip'] }, h),
              Card.description(
                { children: ['12 people, last message 4 min ago'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            children: [
              h.p(
                [],
                ['Grace: I booked the cabin, send me your arrival times.'],
              ),
            ],
          },
          h,
        ),
        Card.footer({ children: [openChatButton(h)] }, h),
      ],
    },
    h,
  )

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  h.div([h.Class(cardFrameClassName)], [weekendTripCard('default', h)])

const sizesDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full flex-wrap items-start justify-center gap-4')],
    [
      h.div([h.Class('w-64')], [weekendTripCard('default', h)]),
      h.div([h.Class('w-64')], [weekendTripCard('sm', h)]),
    ],
  )

const actionDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(cardFrameClassName)],
    [
      Card.view(
        {
          children: [
            Card.header(
              {
                className: 'border-b',
                children: [
                  Card.title({ children: ['Agent status'] }, h),
                  Card.description(
                    {
                      children: [
                        model.isAgentPaused
                          ? 'Paused. Nothing is drafted until you resume.'
                          : 'Replies on your behalf while you are away.',
                      ],
                    },
                    h,
                  ),
                  Card.action(
                    {
                      children: [
                        Button.view(
                          {
                            variant: 'outline',
                            size: 'xs',
                            onClick: Message.ClickedToggleAgentPaused(),
                            children: [
                              model.isAgentPaused ? 'Resume' : 'Pause',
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
            Card.content(
              { children: ['Drafting with gemma-3-1b on this device.'] },
              h,
            ),
            Card.footer(
              {
                className: 'border-t text-muted-foreground',
                children: ['Updated 2 min ago'],
              },
              h,
            ),
          ],
        },
        h,
      ),
    ],
  )

const participants = ['Ada Lovelace', 'Grace Hopper', 'Alan Turing']

const initialsOf = (name: string): string =>
  Array.map(name.split(' '), word => word.charAt(0)).join('')

const participantAvatar = (name: string, h: HtmlBuilder<Message>): Html =>
  Avatar.view(
    {
      alt: name,
      size: 'sm',
      maybeSrc: Option.none(),
      fallback: [initialsOf(name)],
    },
    h,
  )

const groupChatDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(cardFrameClassName)],
    [
      Card.view(
        {
          children: [
            Card.header(
              {
                children: [
                  Card.title({ children: ['Weekend trip'] }, h),
                  Card.description({ children: ['12 people'] }, h),
                  Card.action(
                    {
                      children: [
                        Badge.view(
                          {
                            variant: model.isMuted ? 'outline' : 'default',
                            children: ['3 unread'],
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
            Card.content(
              {
                className: 'flex flex-col gap-3',
                children: [
                  Avatar.group(
                    {
                      maybeOverflowCount: Option.some(9),
                      children: Array.map(participants, name =>
                        participantAvatar(name, h),
                      ),
                    },
                    h,
                  ),
                  h.p(
                    [h.Class('text-muted-foreground')],
                    ['Grace: I booked the cabin, send me your arrival times.'],
                  ),
                  Switch.view(
                    {
                      id: 'card-demo-mute',
                      isChecked: model.isMuted,
                      onToggle: isMuted => Message.ToggledMute({ isMuted }),
                      size: 'sm',
                      label: ['Mute notifications'],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            Card.footer(
              {
                className: 'justify-between border-t',
                children: [
                  h.span(
                    [h.Class('text-muted-foreground')],
                    [`Opened ${model.openCount} times`],
                  ),
                  openChatButton(h),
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

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Card.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('sizes', () => sizesDemo(h)),
      Match.when('action', () => actionDemo(model, h)),
      Match.when('group-chat', () => groupChatDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
