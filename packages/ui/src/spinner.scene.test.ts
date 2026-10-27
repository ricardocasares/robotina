import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { click, expect, given, role, scene, selector } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Button from './button'
import * as Spinner from './spinner'

const Message = defineMessageUnion({
  ClickedSend: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ isSending: Schema.Boolean })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedSend: () => ({
      model: modifyFields(model, { isSending: () => true }),
    }),
  })

type Options = Readonly<{
  size?: Spinner.Size
  label?: string
  className?: string
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        Button.view(
          {
            onClick: Message.ClickedSend(),
            children: ['Send'],
          },
          h,
        ),
        model.isSending ? Spinner.view(options, h) : h.empty,
      ],
    )

const spinner = role('status')
const glyph = selector('[data-slot="spinner"] svg')

describe('Spinner', () => {
  test('renders a named status around a spinning icon', () => {
    scene(
      { update, view: view() },
      given({ isSending: true }),
      expect(spinner).toHaveAttr('aria-label', 'Loading'),
      expect(glyph).toHaveClass('animate-spin'),
      expect(glyph).toHaveClass('size-4'),
      expect(glyph).toHaveAttr('aria-hidden', 'true'),
    )
  })

  test('the size picks its dimensions', () => {
    scene(
      { update, view: view({ size: 'sm' }) },
      given({ isSending: true }),
      expect(glyph).toHaveClass('size-3'),
      expect(glyph).not.toHaveClass('size-4'),
    )

    scene(
      { update, view: view({ size: 'lg' }) },
      given({ isSending: true }),
      expect(glyph).toHaveClass('size-6'),
    )
  })

  test('a label names what is loading', () => {
    scene(
      { update, view: view({ label: 'Sending message' }) },
      given({ isSending: true }),
      expect(role('status', { name: 'Sending message' })).toExist(),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'size-8 text-muted-foreground' }) },
      given({ isSending: true }),
      expect(glyph).toHaveClass('size-8'),
      expect(glyph).toHaveClass('text-muted-foreground'),
      expect(glyph).not.toHaveClass('size-4'),
    )
  })

  test('the spinner appears when the work starts', () => {
    scene(
      { update, view: view() },
      given({ isSending: false }),
      expect(spinner).toBeAbsent(),
      click(role('button', { name: 'Send' })),
      expect(spinner).toExist(),
    )
  })
})
