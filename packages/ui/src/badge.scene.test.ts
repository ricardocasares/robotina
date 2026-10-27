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

import * as Badge from './badge'

const Message = defineMessageUnion({
  ClickedMarkAllRead: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ unreadCount: Schema.Number })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedMarkAllRead: () => ({
      model: modifyFields(model, { unreadCount: () => 0 }),
    }),
  })

type Options = Readonly<{
  variant?: Badge.Variant
  className?: string
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        Badge.view(
          { children: [`${model.unreadCount} unread`], ...options },
          h,
        ),
        h.button(
          [
            h.OnClick(Message.ClickedMarkAllRead()),
            h.Class(Badge.className({ variant: 'outline' })),
          ],
          ['Mark all read'],
        ),
      ],
    )

const badge = selector('[data-slot="badge"]')
const markAllRead = role('button', { name: 'Mark all read' })

describe('Badge', () => {
  test('renders a span with the default Mira classes', () => {
    scene(
      { update, view: view() },
      given({ unreadCount: 3 }),
      expect(badge).toHaveText('3 unread'),
      expect(badge).toHaveAttr('data-variant', 'default'),
      expect(badge).toHaveClass('h-5'),
      expect(badge).toHaveClass('rounded-full'),
      expect(badge).toHaveClass('bg-primary'),
      expect(badge).toHaveClass('text-primary-foreground'),
    )
  })

  test('each variant picks its class table', () => {
    scene(
      { update, view: view({ variant: 'destructive' }) },
      given({ unreadCount: 3 }),
      expect(badge).toHaveAttr('data-variant', 'destructive'),
      expect(badge).toHaveClass('bg-destructive/10'),
      expect(badge).toHaveClass('text-destructive'),
      expect(badge).not.toHaveClass('bg-primary'),
    )

    scene(
      { update, view: view({ variant: 'outline' }) },
      given({ unreadCount: 3 }),
      expect(badge).toHaveClass('border-border'),
      expect(badge).toHaveClass('bg-input/20'),
    )

    scene(
      { update, view: view({ variant: 'link' }) },
      given({ unreadCount: 3 }),
      expect(badge).toHaveClass('text-primary'),
      expect(badge).toHaveClass('hover:underline'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'h-6' }) },
      given({ unreadCount: 3 }),
      expect(badge).toHaveClass('h-6'),
      expect(badge).not.toHaveClass('h-5'),
    )
  })

  test('className styles another element like a badge', () => {
    scene(
      { update, view: view() },
      given({ unreadCount: 3 }),
      expect(markAllRead).toHaveClass('rounded-full'),
      expect(markAllRead).toHaveClass('border-border'),
      expect(markAllRead).not.toHaveClass('bg-primary'),
    )
  })

  test('the badge follows the Model', () => {
    scene(
      { update, view: view() },
      given({ unreadCount: 3 }),
      click(markAllRead),
      expect(text('0 unread')).toExist(),
    )
  })
})
