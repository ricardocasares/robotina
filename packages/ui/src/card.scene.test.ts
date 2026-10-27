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

import * as Card from './card'

const Message = defineMessageUnion({
  ClickedArchive: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ archiveCount: Schema.Number })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedArchive: () => ({
      model: modifyFields(model, { archiveCount: count => count + 1 }),
    }),
  })

type Options = Readonly<{
  size?: Card.Size
  className?: string
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Card.view(
      {
        children: [
          Card.header(
            {
              className: 'border-b',
              children: [
                Card.title({ children: ['Agent status'] }, h),
                Card.description({ children: ['Replies on your behalf.'] }, h),
                Card.action(
                  {
                    children: [
                      h.button(
                        [h.OnClick(Message.ClickedArchive())],
                        ['Archive'],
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
            { children: [`Archived ${model.archiveCount} times`] },
            h,
          ),
          Card.footer({ children: ['Updated just now'] }, h),
        ],
        ...options,
      },
      h,
    )

const card = selector('[data-slot="card"]')
const initial: Model = { archiveCount: 0 }

describe('Card', () => {
  test('renders the surface with the default Mira classes', () => {
    scene(
      { update, view: view() },
      given(initial),
      expect(card).toHaveClass('group/card'),
      expect(card).toHaveClass('rounded-lg'),
      expect(card).toHaveClass('bg-card'),
      expect(card).toHaveClass('text-card-foreground'),
      expect(card).toHaveClass('ring-1'),
      expect(card).toHaveClass('ring-foreground/10'),
      expect(card).toHaveClass('text-xs/relaxed'),
      expect(card).toHaveAttr('data-size', 'default'),
    )
  })

  test('the small size sets the spacing hook', () => {
    scene(
      { update, view: view({ size: 'sm' }) },
      given(initial),
      expect(card).toHaveAttr('data-size', 'sm'),
      expect(card).toHaveClass('data-[size=sm]:[--card-spacing:--spacing(3)]'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'rounded-none' }) },
      given(initial),
      expect(card).toHaveClass('rounded-none'),
      expect(card).not.toHaveClass('rounded-lg'),
    )
  })

  test('the parts carry their slots and classes', () => {
    scene(
      { update, view: view() },
      given(initial),
      expect(selector('[data-slot="card-header"]')).toHaveClass('grid'),
      expect(selector('[data-slot="card-header"]')).toHaveClass('border-b'),
      expect(selector('[data-slot="card-title"]')).toHaveClass('font-medium'),
      expect(selector('[data-slot="card-title"]')).toHaveText('Agent status'),
      expect(selector('[data-slot="card-description"]')).toHaveClass(
        'text-muted-foreground',
      ),
      expect(selector('[data-slot="card-action"]')).toHaveClass('col-start-2'),
      expect(selector('[data-slot="card-content"]')).toHaveClass(
        'px-(--card-spacing)',
      ),
      expect(selector('[data-slot="card-footer"]')).toHaveClass('items-center'),
    )
  })

  test('a handler inside a part dispatches the parent Message', () => {
    scene(
      { update, view: view() },
      given(initial),
      click(role('button', { name: 'Archive' })),
      expect(text('Archived 1 times')).toExist(),
    )
  })
})
