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

import * as Skeleton from './skeleton'

const Message = defineMessageUnion({
  ClickedLoadChats: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ hasLoaded: Schema.Boolean })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedLoadChats: () => ({
      model: modifyFields(model, { hasLoaded: () => true }),
    }),
  })

const view =
  (config: Skeleton.ViewConfig = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        h.button([h.OnClick(Message.ClickedLoadChats())], ['Load chats']),
        model.hasLoaded
          ? h.p([], ['Ana, Ben and 3 others'])
          : Skeleton.view(config, h),
      ],
    )

const skeleton = selector('[data-slot="skeleton"]')

describe('Skeleton', () => {
  test('renders the pulsing muted block', () => {
    scene(
      { update, view: view() },
      given({ hasLoaded: false }),
      expect(skeleton).toHaveClass('animate-pulse'),
      expect(skeleton).toHaveClass('rounded-md'),
      expect(skeleton).toHaveClass('bg-muted'),
    )
  })

  test('is decorative, hidden from assistive technology', () => {
    scene(
      { update, view: view() },
      given({ hasLoaded: false }),
      expect(skeleton).toHaveAttr('aria-hidden', 'true'),
    )
  })

  test('className gives it the shape of the content it stands in for', () => {
    scene(
      { update, view: view({ className: 'size-10 rounded-full' }) },
      given({ hasLoaded: false }),
      expect(skeleton).toHaveClass('size-10'),
      expect(skeleton).toHaveClass('rounded-full'),
      expect(skeleton).not.toHaveClass('rounded-md'),
    )
  })

  test('the real content replaces it once loaded', () => {
    scene(
      { update, view: view() },
      given({ hasLoaded: false }),
      click(role('button', { name: 'Load chats' })),
      expect(skeleton).toBeAbsent(),
      expect(text('Ana, Ben and 3 others')).toExist(),
    )
  })
})
