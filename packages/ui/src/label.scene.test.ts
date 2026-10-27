import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { expect, given, scene, selector } from 'foldkit/scene'
import { describe, test } from 'vitest'

import * as Label from './label'

const Message = defineMessageUnion({
  ClickedLabel: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({})
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedLabel: () => ({ model }),
  })

type Options = Readonly<{
  className?: string
}>

const view =
  (options: Options = {}) =>
  (_model: Model, h: HtmlBuilder<Message>) =>
    Label.view(
      {
        attributes: [h.For('pairing-code')],
        children: ['Pairing code'],
        ...options,
      },
      h,
    )

const label = selector('label')

describe('Label', () => {
  test('renders a label for its control with the Mira classes', () => {
    scene(
      { update, view: view() },
      given({}),
      expect(label).toHaveText('Pairing code'),
      expect(label).toHaveAttr('htmlFor', 'pairing-code'),
      expect(label).toHaveClass('text-xs/relaxed'),
      expect(label).toHaveClass('font-medium'),
      expect(label).toHaveClass('select-none'),
    )
  })

  test('dims through the group and peer data hooks', () => {
    scene(
      { update, view: view() },
      given({}),
      expect(label).toHaveClass('group-data-disabled:opacity-50'),
      expect(label).toHaveClass('group-data-disabled:pointer-events-none'),
      expect(label).toHaveClass('peer-data-disabled:opacity-50'),
      expect(label).toHaveClass('peer-data-disabled:cursor-not-allowed'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'text-sm' }) },
      given({}),
      expect(label).toHaveClass('text-sm'),
      expect(label).not.toHaveClass('text-xs/relaxed'),
    )
  })

  test('className alone styles another element', () => {
    scene(
      {
        update,
        view: (_model: Model, h: HtmlBuilder<Message>) =>
          h.span([h.Class(Label.className({ className: 'w-fit' }))], ['Name']),
      },
      given({}),
      expect(selector('span')).toHaveClass('font-medium'),
      expect(selector('span')).toHaveClass('w-fit'),
    )
  })
})
