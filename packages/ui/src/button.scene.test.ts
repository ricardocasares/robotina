import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { click, expect, given, role, scene, text } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Button from './button'

const Message = defineMessageUnion({
  ClickedSave: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ saveCount: Schema.Number })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedSave: () => ({
      model: modifyFields(model, { saveCount: count => count + 1 }),
    }),
  })

type Options = Readonly<{
  variant?: Button.Variant
  size?: Button.Size
  className?: string
  isDisabled?: boolean
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        Button.view(
          { onClick: Message.ClickedSave(), children: ['Save'], ...options },
          h,
        ),
        h.p([], [`Saved ${model.saveCount} times`]),
      ],
    )

const save = role('button', { name: 'Save' })

describe('Button', () => {
  test("renders Foldkit's attributes and the default Mira classes", () => {
    scene(
      { update, view: view() },
      given({ saveCount: 0 }),
      expect(save).toHaveAttr('type', 'button'),
      expect(save).toHaveClass('h-7'),
      expect(save).toHaveClass('rounded-md'),
      expect(save).toHaveClass('bg-primary'),
    )
  })

  test('the variant and size pick their class tables', () => {
    scene(
      { update, view: view({ variant: 'outline', size: 'sm' }) },
      given({ saveCount: 0 }),
      expect(save).toHaveClass('border-border'),
      expect(save).toHaveClass('h-6'),
      expect(save).not.toHaveClass('bg-primary'),
      expect(save).not.toHaveClass('h-7'),
    )
  })

  test('the tint variant takes its colours from the hue it sits under', () => {
    scene(
      { update, view: view({ variant: 'tint' }) },
      given({ saveCount: 0 }),
      expect(save).toHaveClass('bg-tint-soft'),
      expect(save).toHaveClass('text-tint-text'),
      expect(save).toHaveClass('data-open:bg-tint-soft'),
      expect(save).not.toHaveClass('bg-primary'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'h-9' }) },
      given({ saveCount: 0 }),
      expect(save).toHaveClass('h-9'),
      expect(save).not.toHaveClass('h-7'),
    )
  })

  test('clicking dispatches the Message', () => {
    scene(
      { update, view: view() },
      given({ saveCount: 0 }),
      click(save),
      expect(text('Saved 1 times')).toExist(),
    )
  })

  test('a disabled button carries the hook and is disabled', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given({ saveCount: 0 }),
      expect(save).toHaveAttr('aria-disabled', 'true'),
      expect(save).toHaveAttr('data-disabled', ''),
      expect(save).toBeDisabled(),
    )
  })
})
