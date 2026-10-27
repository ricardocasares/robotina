import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { expect, given, role, scene, selector } from 'foldkit/scene'
import { describe, test } from 'vitest'

import * as Fieldset from './fieldset'

const Message = defineMessageUnion({
  ClickedFieldset: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({})
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedFieldset: () => ({ model }),
  })

type Options = Readonly<{
  variant?: Fieldset.Variant
  isDisabled?: boolean
  hasDescription?: boolean
  className?: string
}>

const view =
  ({ hasDescription = false, ...options }: Options = {}) =>
  (_model: Model, h: HtmlBuilder<Message>) =>
    Fieldset.view(
      {
        id: 'notifications',
        legend: ['Notifications'],
        ...(hasDescription
          ? { description: ['Choose what pings your phone.'] }
          : {}),
        children: [
          Fieldset.group(
            { children: [h.p([h.Id('first-field')], ['Replies'])] },
            h,
          ),
        ],
        ...options,
      },
      h,
    )

const group = role('group')
const legend = selector('legend')
const description = selector('#notifications-description')

describe('Fieldset', () => {
  test('renders a fieldset, its legend and its children', () => {
    scene(
      { update, view: view() },
      given({}),
      expect(group).toHaveId('notifications'),
      expect(group).toHaveClass('flex'),
      expect(group).toHaveClass('flex-col'),
      expect(group).toHaveClass('gap-4'),
      expect(legend).toHaveText('Notifications'),
      expect(legend).toHaveId('notifications-legend'),
      expect(legend).toHaveClass('text-sm'),
      expect(legend).toHaveClass('font-medium'),
      expect(selector('#first-field')).toHaveText('Replies'),
      expect(selector('#first-field')).toExist(),
      expect(group).not.toHaveAttr('aria-describedby'),
      expect(description).toBeAbsent(),
    )
  })

  test('a description is linked to the fieldset', () => {
    scene(
      { update, view: view({ hasDescription: true }) },
      given({}),
      expect(group).toHaveAttr('aria-describedby', 'notifications-description'),
      expect(description).toHaveText('Choose what pings your phone.'),
      expect(description).toHaveClass('text-muted-foreground'),
    )
  })

  test('the label variant uses the caption size', () => {
    scene(
      { update, view: view({ variant: 'label' }) },
      given({}),
      expect(legend).toHaveClass('text-xs/relaxed'),
      expect(legend).not.toHaveClass('text-sm'),
    )
  })

  test('a disabled fieldset carries the hook and is disabled', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given({}),
      expect(group).toBeDisabled(),
      expect(group).toHaveAttr('data-disabled', ''),
      expect(group).toHaveClass('data-disabled:opacity-50'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'gap-2' }) },
      given({}),
      expect(group).toHaveClass('gap-2'),
      expect(group).not.toHaveClass('gap-4'),
    )
  })

  test('the group stacks fields in a column', () => {
    scene(
      { update, view: view() },
      given({}),
      expect(selector('div')).toHaveClass('flex-col'),
      expect(selector('div')).toHaveClass('w-full'),
    )
  })
})
