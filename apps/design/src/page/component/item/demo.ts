import { Array, Match, Option, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Badge, Button, Icon, Item } from '@robotina/ui'

import { componentRouter } from '../../../route'

// DATA

type Contact = Readonly<{
  name: string
  status: string
}>

const CONTACTS: ReadonlyArray<Contact> = [
  { name: 'Ada Lovelace', status: 'Online' },
  { name: 'Grace Hopper', status: 'Last seen today at 09:41' },
  { name: 'Alan Turing', status: 'Last seen yesterday' },
]

// MODEL

export const Model = Schema.Struct({
  maybeMessagedName: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

export const init = (): Model => ({ maybeMessagedName: Option.none() })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedMessageContact: { name: Schema.String },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedMessageContact: ({ name }) => ({
      model: modifyFields(model, {
        maybeMessagedName: () => Option.some(name),
      }),
    }),
  })

// VIEW

const frameClassName = 'w-full max-w-md'

const initialsOf = (name: string): string =>
  Array.map(name.split(' '), word => word.charAt(0)).join('')

const portraitOf = (name: string): string => {
  const hue = (name.length * 47) % 360
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 55% 62%)"/><circle cx="32" cy="25" r="11" fill="hsl(${hue} 55% 92%)"/><path d="M10 64c2-15 12-22 22-22s20 7 22 22z" fill="hsl(${hue} 55% 92%)"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const textBlock = (
  title: string,
  description: string,
  h: HtmlBuilder<Message>,
): Html =>
  Item.content(
    {
      children: [
        Item.title({ children: [title] }, h),
        Item.description({ children: [description] }, h),
      ],
    },
    h,
  )

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      Item.view(
        {
          children: [
            textBlock('Ada Lovelace', 'Sent you a voice message (0:42).', h),
          ],
        },
        h,
      ),
    ],
  )

const VARIANTS: ReadonlyArray<Item.Variant> = ['default', 'outline', 'muted']

const variantsDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(`${frameClassName} flex flex-col gap-3`)],
    Array.map(VARIANTS, variant =>
      Item.view(
        {
          key: variant,
          variant,
          children: [
            textBlock(`Variant: ${variant}`, 'Sent you a voice message.', h),
          ],
        },
        h,
      ),
    ),
  )

const SIZES: ReadonlyArray<Item.Size> = ['default', 'sm', 'xs']

const sizesDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(`${frameClassName} flex flex-col gap-3`)],
    Array.map(SIZES, size =>
      Item.view(
        {
          key: size,
          size,
          variant: 'outline',
          children: [
            textBlock(`Size: ${size}`, 'Sent you a voice message.', h),
          ],
        },
        h,
      ),
    ),
  )

const mediaDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(`${frameClassName} flex flex-col gap-3`)],
    [
      Item.view(
        {
          variant: 'outline',
          children: [
            Item.media(
              { variant: 'icon', children: [Icon.circleCheck('')] },
              h,
            ),
            textBlock(
              'Device linked',
              'Your MacBook Air can read your chats.',
              h,
            ),
            Item.actions(
              {
                children: [
                  Badge.view({ variant: 'secondary', children: ['New'] }, h),
                ],
              },
              h,
            ),
          ],
        },
        h,
      ),
      Item.view(
        {
          variant: 'outline',
          children: [
            Item.media(
              {
                variant: 'image',
                children: [
                  h.img([
                    h.Src(portraitOf('Grace Hopper')),
                    h.Alt('Grace Hopper'),
                  ]),
                ],
              },
              h,
            ),
            textBlock('Grace Hopper', 'Photo, 2.4 MB', h),
          ],
        },
        h,
      ),
      Item.view(
        {
          variant: 'muted',
          children: [
            Item.header(
              {
                children: [
                  Item.title({ children: ['Backup'] }, h),
                  Badge.view({ variant: 'outline', children: ['Daily'] }, h),
                ],
              },
              h,
            ),
            Item.content(
              {
                children: [
                  Item.description(
                    {
                      children: [
                        'Chats are saved to your browser every night.',
                      ],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            Item.footer(
              {
                className: 'text-muted-foreground',
                children: ['Last run at 03:00', 'Next run tomorrow at 03:00'],
              },
              h,
            ),
          ],
        },
        h,
      ),
    ],
  )

const linkDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      Item.view(
        {
          variant: 'outline',
          href: componentRouter({ slug: 'avatar' }),
          children: [
            Item.media({ variant: 'icon', children: [Icon.info('')] }, h),
            textBlock('Avatars', 'Pictures and initials for your contacts.', h),
            Item.actions({ children: [Icon.chevronRight('size-4')] }, h),
          ],
        },
        h,
      ),
    ],
  )

const messageContactButton = (name: string, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'sm',
      onClick: Message.ClickedMessageContact({ name }),
      children: ['Message'],
    },
    h,
  )

const contactsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(`${frameClassName} flex flex-col gap-3`)],
    [
      Item.group(
        {
          children: Array.map(CONTACTS, contact =>
            Item.view(
              {
                key: contact.name,
                variant: 'outline',
                isListItem: true,
                children: [
                  Item.media(
                    {
                      children: [
                        Avatar.view(
                          {
                            alt: contact.name,
                            maybeSrc: Option.none(),
                            fallback: [initialsOf(contact.name)],
                          },
                          h,
                        ),
                      ],
                    },
                    h,
                  ),
                  textBlock(contact.name, contact.status, h),
                  Item.actions(
                    { children: [messageContactButton(contact.name, h)] },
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
      h.p(
        [h.Class('text-xs text-muted-foreground'), h.AriaLive('polite')],
        [
          Option.match(model.maybeMessagedName, {
            onNone: () => 'Pick a contact to start a chat.',
            onSome: name => `Starting a chat with ${name}.`,
          }),
        ],
      ),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Item.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('variants', () => variantsDemo(h)),
      Match.when('sizes', () => sizesDemo(h)),
      Match.when('media', () => mediaDemo(h)),
      Match.when('link', () => linkDemo(h)),
      Match.when('contacts', () => contactsDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
