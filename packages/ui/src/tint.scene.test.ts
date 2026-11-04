import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { click, expect, given, role, scene, selector } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Tint from './tint'

const Message = defineMessageUnion({
  ClickedRecolour: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ hue: Schema.Number })
type Model = typeof Model.Type

const NEXT_HUE = 300

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedRecolour: () => ({
      model: modifyFields(model, { hue: () => NEXT_HUE }),
    }),
  })

type DotOptions = Readonly<{ className?: string }>

const view =
  (options: DotOptions = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        h.span(
          [
            ...Tint.attributes(model.hue, h),
            h.DataAttribute('slot', 'chip'),
            h.Class('bg-tint-soft text-tint-text'),
          ],
          ['Sales', Tint.dot(model.hue, h, options)],
        ),
        h.button([h.OnClick(Message.ClickedRecolour())], ['Recolour']),
      ],
    )

const chip = selector('[data-slot="chip"]')
const dot = selector('[data-slot="tint-dot"]')

describe('Tint', () => {
  test('attributes mark an element as tinted and set its hue', () => {
    scene(
      { update, view: view() },
      given({ hue: 212 }),
      expect(chip).toHaveAttr('data-tint', ''),
      expect(chip).toHaveStyle('--tint-hue', '212'),
      expect(chip).toHaveClass('bg-tint-soft'),
      expect(chip).toHaveClass('text-tint-text'),
    )
  })

  test('a hue of zero is still a hue', () => {
    scene(
      { update, view: view() },
      given({ hue: 0 }),
      expect(chip).toHaveAttr('data-tint', ''),
      expect(chip).toHaveStyle('--tint-hue', '0'),
      expect(dot).toHaveStyle('--tint-hue', '0'),
    )
  })

  test('the hue follows the Model', () => {
    scene(
      { update, view: view() },
      given({ hue: 212 }),
      expect(chip).toHaveStyle('--tint-hue', '212'),
      expect(dot).toHaveStyle('--tint-hue', '212'),
      click(role('button', { name: 'Recolour' })),
      expect(chip).toHaveStyle('--tint-hue', '300'),
      expect(dot).toHaveStyle('--tint-hue', '300'),
    )
  })

  test('dot is a small round swatch of the hue, hidden from assistive technology', () => {
    scene(
      { update, view: view() },
      given({ hue: 212 }),
      expect(dot).toHaveAttr('data-tint', ''),
      expect(dot).toHaveStyle('--tint-hue', '212'),
      expect(dot).toHaveAttr('aria-hidden', 'true'),
      expect(dot).toHaveClass('bg-tint'),
      expect(dot).toHaveClass('size-2'),
      expect(dot).toHaveClass('rounded-full'),
      expect(dot).toHaveClass('shrink-0'),
    )
  })

  test("the consumer's className wins over the dot's size", () => {
    scene(
      { update, view: view({ className: 'size-3' }) },
      given({ hue: 212 }),
      expect(dot).toHaveClass('size-3'),
      expect(dot).not.toHaveClass('size-2'),
      expect(dot).toHaveClass('bg-tint'),
    )
  })

  test('dot carries its own hue, so it needs no tinted parent', () => {
    scene(
      {
        update,
        view: (model: Model, h: HtmlBuilder<Message>) =>
          h.div([], [Tint.dot(model.hue, h)]),
      },
      given({ hue: 90 }),
      expect(dot).toHaveAttr('data-tint', ''),
      expect(dot).toHaveStyle('--tint-hue', '90'),
    )
  })
})
