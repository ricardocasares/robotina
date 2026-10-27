import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { expect, given, scene, selector } from 'foldkit/scene'
import { describe, test } from 'vitest'

import * as Kbd from './kbd'

const Message = defineMessageUnion({
  ClickedKey: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({})
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedKey: () => ({ model }),
  })

const keyView =
  (className?: string) => (_model: Model, h: HtmlBuilder<Message>) =>
    Kbd.view({ children: ['K'], ...(className ? { className } : {}) }, h)

const chordView = (_model: Model, h: HtmlBuilder<Message>) =>
  Kbd.group(
    {
      children: [
        Kbd.view({ children: ['⌘'] }, h),
        Kbd.view({ children: ['K'] }, h),
      ],
    },
    h,
  )

describe('Kbd', () => {
  test('renders a kbd chip with the Mira classes', () => {
    scene(
      { update, view: keyView() },
      given({}),
      expect(selector('kbd')).toHaveText('K'),
      expect(selector('kbd')).toHaveAttr('data-slot', 'kbd'),
      expect(selector('kbd')).toHaveClass('h-5'),
      expect(selector('kbd')).toHaveClass('rounded-xs'),
      expect(selector('kbd')).toHaveClass('bg-muted'),
      expect(selector('kbd')).toHaveClass('text-muted-foreground'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: keyView('bg-background') },
      given({}),
      expect(selector('kbd')).toHaveClass('bg-background'),
      expect(selector('kbd')).not.toHaveClass('bg-muted'),
    )
  })

  test('a group holds several keys in a row', () => {
    scene(
      { update, view: chordView },
      given({}),
      expect(selector('[data-slot="kbd-group"]')).toHaveClass('inline-flex'),
      expect(selector('[data-slot="kbd-group"]')).toHaveClass('gap-1'),
      expect(selector('[data-slot="kbd-group"]')).toContainText('⌘'),
      expect(selector('[data-slot="kbd-group"]')).toContainText('K'),
    )
  })
})
