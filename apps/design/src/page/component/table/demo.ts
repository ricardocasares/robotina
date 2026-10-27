import { Array, Match, Option, Schema, pipe } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Badge, Button, Table } from '@whatsabi/ui'

// DATA

type Device = Readonly<{
  id: string
  name: string
  platform: string
  lastSeen: string
}>

const DEVICES: ReadonlyArray<Device> = [
  { id: 'phone', name: 'iPhone 15', platform: 'iOS', lastSeen: 'Now' },
  {
    id: 'laptop',
    name: 'MacBook Air',
    platform: 'macOS',
    lastSeen: '4 min ago',
  },
  {
    id: 'desktop',
    name: 'Office PC',
    platform: 'Windows',
    lastSeen: 'Yesterday',
  },
  {
    id: 'tablet',
    name: 'iPad mini',
    platform: 'iPadOS',
    lastSeen: '3 days ago',
  },
]

type Conversation = Readonly<{
  name: string
  preview: string
  unread: number
  time: string
}>

const CONVERSATIONS: ReadonlyArray<Conversation> = [
  {
    name: 'Ada Lovelace',
    preview: 'Can you send the invoice?',
    unread: 3,
    time: '09:41',
  },
  {
    name: 'Weekend trip',
    preview: 'Grace: I booked the cabin',
    unread: 12,
    time: '09:12',
  },
  {
    name: 'Alan Turing',
    preview: 'Voice message (0:42)',
    unread: 0,
    time: 'Yesterday',
  },
  {
    name: 'Margaret Hamilton',
    preview: 'See you at the launch',
    unread: 1,
    time: 'Monday',
  },
]

// MODEL

export const Model = Schema.Struct({
  selectedDeviceIds: Schema.Array(Schema.String),
  maybeOpenConversationName: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  selectedDeviceIds: ['laptop'],
  maybeOpenConversationName: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  ToggledDevice: { deviceId: Schema.String },
  ClickedConversation: { name: Schema.String },
})
export type Message = typeof Message.Type

// UPDATE

const toggleMember = (
  ids: ReadonlyArray<string>,
  id: string,
): ReadonlyArray<string> =>
  Array.contains(ids, id)
    ? Array.filter(ids, other => other !== id)
    : [...ids, id]

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledDevice: ({ deviceId }) => ({
      model: modifyFields(model, {
        selectedDeviceIds: ids => toggleMember(ids, deviceId),
      }),
    }),
    ClickedConversation: ({ name }) => ({
      model: modifyFields(model, {
        maybeOpenConversationName: maybeOpenName =>
          Option.contains(maybeOpenName, name)
            ? Option.none()
            : Option.some(name),
      }),
    }),
  })

// VIEW

const frameClassName = 'w-full max-w-lg'

const rightAligned = 'text-right'

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      Table.view(
        {
          caption: ['Devices linked to this account.'],
          head: [
            Table.row(
              {
                children: [
                  Table.head({ children: ['Device'] }, h),
                  Table.head({ children: ['Platform'] }, h),
                  Table.head(
                    { children: ['Last seen'], className: rightAligned },
                    h,
                  ),
                ],
              },
              h,
            ),
          ],
          body: Array.map(DEVICES, device =>
            Table.row(
              {
                key: device.id,
                children: [
                  Table.cell(
                    { children: [device.name], className: 'font-medium' },
                    h,
                  ),
                  Table.cell({ children: [device.platform] }, h),
                  Table.cell(
                    { children: [device.lastSeen], className: rightAligned },
                    h,
                  ),
                ],
              },
              h,
            ),
          ),
        },
        h,
      ),
    ],
  )

const totalUnread: number = pipe(
  CONVERSATIONS,
  Array.map(conversation => conversation.unread),
  Array.reduce(0, (sum, unread) => sum + unread),
)

const footerDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      Table.view(
        {
          head: [
            Table.row(
              {
                children: [
                  Table.head({ children: ['Chat'] }, h),
                  Table.head(
                    { children: ['Unread'], className: rightAligned },
                    h,
                  ),
                ],
              },
              h,
            ),
          ],
          body: Array.map(CONVERSATIONS, conversation =>
            Table.row(
              {
                key: conversation.name,
                children: [
                  Table.cell({ children: [conversation.name] }, h),
                  Table.cell(
                    {
                      children: [`${conversation.unread}`],
                      className: rightAligned,
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
          ),
          footer: [
            Table.row(
              {
                children: [
                  Table.cell({ children: ['Total'] }, h),
                  Table.cell(
                    { children: [`${totalUnread}`], className: rightAligned },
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

const selectionDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      Table.view(
        {
          caption: [
            `${model.selectedDeviceIds.length} of ${DEVICES.length} devices selected.`,
          ],
          head: [
            Table.row(
              {
                children: [
                  Table.head({ children: ['Device'] }, h),
                  Table.head({ children: ['Platform'] }, h),
                  Table.head(
                    { children: ['Last seen'], className: rightAligned },
                    h,
                  ),
                ],
              },
              h,
            ),
          ],
          body: Array.map(DEVICES, device => {
            const isSelected = Array.contains(
              model.selectedDeviceIds,
              device.id,
            )

            return Table.row(
              {
                key: device.id,
                isSelected,
                children: [
                  Table.cell(
                    {
                      className: 'py-1',
                      children: [
                        Button.view(
                          {
                            variant: 'ghost',
                            size: 'sm',
                            className: 'font-medium',
                            attributes: [
                              h.AriaPressed(isSelected ? 'true' : 'false'),
                            ],
                            onClick: Message.ToggledDevice({
                              deviceId: device.id,
                            }),
                            children: [device.name],
                          },
                          h,
                        ),
                      ],
                    },
                    h,
                  ),
                  Table.cell({ children: [device.platform] }, h),
                  Table.cell(
                    { children: [device.lastSeen], className: rightAligned },
                    h,
                  ),
                ],
              },
              h,
            )
          }),
        },
        h,
      ),
    ],
  )

const initialsOf = (name: string): string =>
  Array.map(name.split(' '), word => word.charAt(0)).join('')

const conversationsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('w-full max-w-2xl')],
    [
      Table.view(
        {
          caption: ['Your conversations, newest first.'],
          head: [
            Table.row(
              {
                children: [
                  Table.head({ children: ['Chat'] }, h),
                  Table.head({ children: ['Last message'] }, h),
                  Table.head(
                    { children: ['Unread'], className: rightAligned },
                    h,
                  ),
                  Table.head(
                    { children: ['Time'], className: rightAligned },
                    h,
                  ),
                ],
              },
              h,
            ),
          ],
          body: Array.map(CONVERSATIONS, conversation =>
            Table.row(
              {
                key: conversation.name,
                isSelected: Option.contains(
                  model.maybeOpenConversationName,
                  conversation.name,
                ),
                children: [
                  Table.cell(
                    {
                      children: [
                        h.div(
                          [h.Class('flex items-center gap-2')],
                          [
                            Avatar.view(
                              {
                                alt: conversation.name,
                                size: 'sm',
                                maybeSrc: Option.none(),
                                fallback: [initialsOf(conversation.name)],
                              },
                              h,
                            ),
                            Button.view(
                              {
                                variant: 'link',
                                size: 'sm',
                                className: 'px-0 font-medium text-foreground',
                                onClick: Message.ClickedConversation({
                                  name: conversation.name,
                                }),
                                children: [conversation.name],
                              },
                              h,
                            ),
                          ],
                        ),
                      ],
                    },
                    h,
                  ),
                  Table.cell(
                    {
                      className: 'max-w-48 truncate text-muted-foreground',
                      children: [conversation.preview],
                    },
                    h,
                  ),
                  Table.cell(
                    {
                      className: rightAligned,
                      children: [
                        conversation.unread > 0
                          ? Badge.view(
                              { children: [`${conversation.unread}`] },
                              h,
                            )
                          : h.empty,
                      ],
                    },
                    h,
                  ),
                  Table.cell(
                    {
                      className: `${rightAligned} text-muted-foreground`,
                      children: [conversation.time],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
          ),
        },
        h,
      ),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Table.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('footer', () => footerDemo(h)),
      Match.when('selection', () => selectionDemo(model, h)),
      Match.when('conversations', () => conversationsDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
