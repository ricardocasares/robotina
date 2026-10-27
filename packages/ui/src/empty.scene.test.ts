import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  click,
  expect,
  given,
  role,
  scene,
  selector,
  text,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Button from './button'
import * as Empty from './empty'
import * as Icon from './icon'

const Message = defineMessageUnion({
  ClickedStartChat: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ chatCount: Schema.Number })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedStartChat: () => ({
      model: modifyFields(model, { chatCount: count => count + 1 }),
    }),
  })

type Options = Readonly<{
  mediaVariant?: Empty.MediaVariant
  className?: string
}>

const view =
  ({ mediaVariant = 'default', ...rootOptions }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        Empty.view(
          {
            ...rootOptions,
            children: [
              Empty.header(
                {
                  children: [
                    Empty.media(
                      {
                        variant: mediaVariant,
                        children: [Icon.search('')],
                      },
                      h,
                    ),
                    Empty.title({ children: ['No conversations yet'] }, h),
                    Empty.description(
                      { children: ['Start a chat to see it here.'] },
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
                        children: ['New chat'],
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
        h.p([], [`${model.chatCount} chats`]),
      ],
    )

const empty = selector('[data-slot="empty"]')
const media = selector('[data-slot="empty-icon"]')

describe('Empty', () => {
  test('renders the centred column and its parts', () => {
    scene(
      { update, view: view() },
      given({ chatCount: 0 }),
      expect(empty).toHaveClass('flex'),
      expect(empty).toHaveClass('flex-col'),
      expect(empty).toHaveClass('items-center'),
      expect(empty).toHaveClass('border-dashed'),
      expect(empty).toHaveClass('text-center'),
      expect(selector('[data-slot="empty-header"]')).toHaveClass('max-w-sm'),
      expect(selector('[data-slot="empty-title"]')).toHaveText(
        'No conversations yet',
      ),
      expect(selector('[data-slot="empty-title"]')).toHaveClass('text-sm'),
      expect(selector('[data-slot="empty-description"]')).toHaveText(
        'Start a chat to see it here.',
      ),
      expect(selector('[data-slot="empty-content"]')).toHaveClass('max-w-sm'),
    )
  })

  test('the default media is transparent', () => {
    scene(
      { update, view: view() },
      given({ chatCount: 0 }),
      expect(media).toHaveAttr('data-variant', 'default'),
      expect(media).toHaveClass('bg-transparent'),
      expect(media).not.toHaveClass('size-8'),
    )
  })

  test('the icon media is a muted rounded square', () => {
    scene(
      { update, view: view({ mediaVariant: 'icon' }) },
      given({ chatCount: 0 }),
      expect(media).toHaveAttr('data-variant', 'icon'),
      expect(media).toHaveClass('size-8'),
      expect(media).toHaveClass('rounded-md'),
      expect(media).toHaveClass('bg-muted'),
      expect(media).not.toHaveClass('bg-transparent'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'border rounded-lg' }) },
      given({ chatCount: 0 }),
      expect(empty).toHaveClass('border'),
      expect(empty).toHaveClass('rounded-lg'),
      expect(empty).not.toHaveClass('rounded-xl'),
    )
  })

  test('the action in the content dispatches the parent Message', () => {
    scene(
      { update, view: view() },
      given({ chatCount: 0 }),
      click(role('button', { name: 'New chat' })),
      expect(text('1 chats')).toExist(),
    )
  })
})
