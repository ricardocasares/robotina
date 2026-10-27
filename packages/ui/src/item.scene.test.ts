import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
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

import * as Item from './item'

const Message = defineMessageUnion({
  ClickedContact: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ openCount: Schema.Number })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedContact: () => ({
      model: modifyFields(model, { openCount: count => count + 1 }),
    }),
  })

type Options = Readonly<{
  variant?: Item.Variant
  size?: Item.Size
  href?: string
  isListItem?: boolean
  key?: string
  className?: string
}>

const contactParts = (h: HtmlBuilder<Message>): ReadonlyArray<Html> => [
  Item.media({ variant: 'icon', children: ['M'] }, h),
  Item.content(
    {
      children: [
        Item.title({ children: ['Ada Lovelace'] }, h),
        Item.description({ children: ['Sent you a voice note.'] }, h),
      ],
    },
    h,
  ),
  Item.actions({ children: ['Open'] }, h),
]

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        Item.view(
          {
            children: contactParts(h),
            attributes: [h.OnClick(Message.ClickedContact())],
            ...options,
          },
          h,
        ),
        h.p([], [`Opened ${model.openCount} times`]),
      ],
    )

const groupedView = (model: Model, h: HtmlBuilder<Message>) =>
  Item.group(
    {
      children: [
        Item.view({ isListItem: true, size: 'sm', children: ['Ada'] }, h),
        Item.separator({}, h),
        Item.view({ isListItem: true, size: 'sm', children: ['Grace'] }, h),
      ],
    },
    h,
  )

const row = selector('[data-slot="item"]')
const initial: Model = { openCount: 0 }

describe('Item', () => {
  test('renders a div with the default Mira classes and its hooks', () => {
    scene(
      { update, view: view() },
      given(initial),
      expect(row).toHaveClass('group/item'),
      expect(row).toHaveClass('flex-wrap'),
      expect(row).toHaveClass('rounded-md'),
      expect(row).toHaveClass('border-transparent'),
      expect(row).toHaveClass('gap-2.5'),
      expect(row).toHaveClass('px-3'),
      expect(row).toHaveClass('py-2.5'),
      expect(row).toHaveAttr('data-variant', 'default'),
      expect(row).toHaveAttr('data-size', 'default'),
      expect(role('link')).toBeAbsent(),
    )
  })

  test('the variant picks the border and background', () => {
    scene(
      { update, view: view({ variant: 'outline' }) },
      given(initial),
      expect(row).toHaveClass('border-border'),
      expect(row).not.toHaveClass('border-transparent'),
      expect(row).toHaveAttr('data-variant', 'outline'),
    )

    scene(
      { update, view: view({ variant: 'muted' }) },
      given(initial),
      expect(row).toHaveClass('bg-muted/50'),
      expect(row).toHaveClass('border-transparent'),
    )
  })

  test('the size picks the padding and sets the group hook', () => {
    scene(
      { update, view: view({ size: 'xs' }) },
      given(initial),
      expect(row).toHaveClass('px-2.5'),
      expect(row).toHaveClass('py-2'),
      expect(row).not.toHaveClass('px-3'),
      expect(row).toHaveAttr('data-size', 'xs'),
    )

    scene(
      { update, view: view({ size: 'sm' }) },
      given(initial),
      expect(row).toHaveAttr('data-size', 'sm'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'px-4' }) },
      given(initial),
      expect(row).toHaveClass('px-4'),
      expect(row).not.toHaveClass('px-3'),
    )
  })

  test('an href renders a link that takes the hover background', () => {
    scene(
      { update, view: view({ href: '/chats/ada' }) },
      given(initial),
      expect(role('link')).toHaveAttr('href', '/chats/ada'),
      expect(role('link')).toHaveClass('hover:bg-muted'),
      expect(role('link')).toHaveClass('group/item'),
    )
  })

  test('a keyed row renders like any other, as a link or a div', () => {
    scene(
      { update, view: view({ key: 'ada' }) },
      given(initial),
      expect(row).toHaveClass('group/item'),
      expect(role('link')).toBeAbsent(),
    )

    scene(
      { update, view: view({ key: 'ada', href: '/chats/ada' }) },
      given(initial),
      expect(role('link')).toHaveAttr('href', '/chats/ada'),
    )
  })

  test('a plain row does not carry the hover background', () => {
    scene(
      { update, view: view() },
      given(initial),
      expect(row).not.toHaveClass('hover:bg-muted'),
    )
  })

  test('the parts carry their classes and slots', () => {
    scene(
      { update, view: view() },
      given(initial),
      expect(selector('[data-slot="item-media"]')).toHaveAttr(
        'data-variant',
        'icon',
      ),
      expect(selector('[data-slot="item-media"]')).toHaveClass('shrink-0'),
      expect(selector('[data-slot="item-content"]')).toHaveClass('flex-1'),
      expect(selector('[data-slot="item-title"]')).toHaveClass('font-medium'),
      expect(selector('[data-slot="item-title"]')).toHaveText('Ada Lovelace'),
      expect(selector('[data-slot="item-description"]')).toHaveClass(
        'text-muted-foreground',
      ),
      expect(selector('[data-slot="item-actions"]')).toHaveClass('gap-2'),
    )
  })

  test('the media variant picks its sizing', () => {
    scene(
      {
        update,
        view: (model: Model, h: HtmlBuilder<Message>) =>
          Item.media({ variant: 'image', children: [] }, h),
      },
      given(initial),
      expect(selector('[data-slot="item-media"]')).toHaveClass('size-8'),
      expect(selector('[data-slot="item-media"]')).toHaveClass('rounded-sm'),
    )
  })

  test('header and footer span the full row', () => {
    scene(
      {
        update,
        view: (model: Model, h: HtmlBuilder<Message>) =>
          Item.view(
            {
              children: [
                Item.header({ children: ['Pinned'] }, h),
                Item.footer({ children: ['2 min ago'] }, h),
              ],
            },
            h,
          ),
      },
      given(initial),
      expect(selector('[data-slot="item-header"]')).toHaveClass('basis-full'),
      expect(selector('[data-slot="item-footer"]')).toHaveClass('basis-full'),
      expect(text('2 min ago')).toExist(),
    )
  })

  test('a group is a list of list items with a hairline between', () => {
    scene(
      { update, view: groupedView },
      given(initial),
      expect(role('list')).toHaveClass('flex-col'),
      expect(role('list')).toHaveClass('has-data-[size=sm]:gap-2.5'),
      expect(role('listitem', { name: 'Ada' })).toExist(),
      expect(role('listitem', { name: 'Grace' })).toExist(),
      expect(selector('[data-slot="separator"]')).toHaveClass('my-2'),
      expect(selector('[data-slot="separator"]')).toHaveAttr(
        'data-orientation',
        'horizontal',
      ),
    )
  })

  test('a handler in attributes dispatches the Message', () => {
    scene(
      { update, view: view() },
      given(initial),
      click(row),
      expect(text('Opened 1 times')).toExist(),
    )
  })
})
