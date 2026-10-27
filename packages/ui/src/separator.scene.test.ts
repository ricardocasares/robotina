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

import * as Separator from './separator'

const Message = defineMessageUnion({
  ClickedSignOut: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ signOutCount: Schema.Number })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedSignOut: () => ({
      model: modifyFields(model, { signOutCount: count => count + 1 }),
    }),
  })

const view =
  (config: Separator.ViewConfig = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        h.p([], ['Ana Souza']),
        Separator.view(config, h),
        h.button([h.OnClick(Message.ClickedSignOut())], ['Sign out']),
        h.p([], [`Signed out ${model.signOutCount} times`]),
      ],
    )

const separator = selector('[data-slot="separator"]')
const signOut = role('button', { name: 'Sign out' })

describe('Separator', () => {
  test('renders a decorative horizontal hairline by default', () => {
    scene(
      { update, view: view() },
      given({ signOutCount: 0 }),
      expect(separator).toHaveAttr('role', 'none'),
      expect(separator).toHaveAttr('data-orientation', 'horizontal'),
      expect(separator).toHaveAttr('data-horizontal', ''),
      expect(separator).not.toHaveAttr('aria-orientation'),
      expect(separator).toHaveClass('bg-border'),
      expect(separator).toHaveClass('shrink-0'),
      expect(separator).toHaveClass('data-horizontal:h-px'),
      expect(separator).toHaveClass('data-horizontal:w-full'),
    )
  })

  test('the vertical orientation carries its own hook', () => {
    scene(
      { update, view: view({ orientation: 'vertical' }) },
      given({ signOutCount: 0 }),
      expect(separator).toHaveAttr('data-orientation', 'vertical'),
      expect(separator).toHaveAttr('data-vertical', ''),
      expect(separator).not.toHaveAttr('data-horizontal'),
      expect(separator).toHaveClass('data-vertical:w-px'),
      expect(separator).toHaveClass('data-vertical:self-stretch'),
    )
  })

  test('a meaningful separator is announced with its orientation', () => {
    scene(
      { update, view: view({ isDecorative: false, orientation: 'vertical' }) },
      given({ signOutCount: 0 }),
      expect(separator).toHaveAttr('role', 'separator'),
      expect(separator).toHaveAttr('aria-orientation', 'vertical'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'bg-foreground' }) },
      given({ signOutCount: 0 }),
      expect(separator).toHaveClass('bg-foreground'),
      expect(separator).not.toHaveClass('bg-border'),
    )
  })

  test('the content around it stays interactive', () => {
    scene(
      { update, view: view() },
      given({ signOutCount: 0 }),
      click(signOut),
      click(signOut),
      expect(text('Signed out 2 times')).toExist(),
      expect(separator).toExist(),
    )
  })
})
