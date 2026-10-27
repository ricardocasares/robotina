import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { click, expect, given, role, scene, selector } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Switch from './switch'

const Message = defineMessageUnion({
  ToggledNotifications: { isChecked: Schema.Boolean },
})
type Message = typeof Message.Type

const Model = Schema.Struct({ isChecked: Schema.Boolean })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledNotifications: ({ isChecked }) => ({
      model: modifyFields(model, { isChecked: () => isChecked }),
    }),
  })

type Options = Readonly<{
  size?: Switch.Size
  isDisabled?: boolean
  hasDescription?: boolean
}>

const view =
  ({ hasDescription = false, ...options }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Switch.view(
      {
        id: 'notifications',
        isChecked: model.isChecked,
        onToggle: isChecked => Message.ToggledNotifications({ isChecked }),
        label: ['Notifications'],
        ...(hasDescription
          ? { description: ['Ping when the agent needs you.'] }
          : {}),
        ...options,
      },
      h,
    )

const toggle = role('switch')
const label = selector('#notifications-label')

describe('Switch', () => {
  test('renders the track, the thumb and the label', () => {
    scene(
      { update, view: view() },
      given({ isChecked: false }),
      expect(toggle).toHaveAttr('aria-checked', 'false'),
      expect(toggle).toHaveClass('rounded-full'),
      expect(toggle).toHaveClass('bg-input'),
      expect(toggle).toHaveClass('h-[16.6px]'),
      expect(label).toHaveText('Notifications'),
      expect(toggle).not.toHaveAttr('aria-describedby'),
    )
  })

  test('a description is linked to the switch', () => {
    scene(
      { update, view: view({ hasDescription: true }) },
      given({ isChecked: false }),
      expect(toggle).toHaveAttr(
        'aria-describedby',
        'notifications-description',
      ),
      expect(selector('#notifications-description')).toHaveText(
        'Ping when the agent needs you.',
      ),
    )
  })

  test('clicking toggles through the parent Model', () => {
    scene(
      { update, view: view() },
      given({ isChecked: false }),
      click(toggle),
      expect(toggle).toHaveAttr('aria-checked', 'true'),
      expect(toggle).toHaveAttr('data-checked', ''),
    )
  })

  test('the small size uses its track dimensions', () => {
    scene(
      { update, view: view({ size: 'sm' }) },
      given({ isChecked: false }),
      expect(toggle).toHaveClass('h-[14px]'),
      expect(toggle).toHaveClass('w-[24px]'),
    )
  })

  test('a disabled switch carries the hook and is disabled', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given({ isChecked: false }),
      expect(toggle).toHaveAttr('data-disabled', ''),
      expect(toggle).toBeDisabled(),
    )
  })
})
