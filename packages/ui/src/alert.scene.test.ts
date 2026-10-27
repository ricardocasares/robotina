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

import * as Alert from './alert'
import * as Button from './button'
import * as Icon from './icon'

const Message = defineMessageUnion({
  ClickedRetry: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ retryCount: Schema.Number })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedRetry: () => ({
      model: modifyFields(model, { retryCount: count => count + 1 }),
    }),
  })

type Options = Readonly<{
  variant?: Alert.Variant
  role?: Alert.Role
  className?: string
  hasIcon?: boolean
  hasAction?: boolean
}>

const view =
  ({ hasIcon = true, hasAction = false, ...options }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        Alert.view(
          {
            title: ['Connection lost'],
            description: ['Messages will send when you are back online.'],
            ...(hasIcon ? { icon: Icon.triangleAlert('') } : {}),
            ...(hasAction
              ? {
                  action: Button.view(
                    {
                      onClick: Message.ClickedRetry(),
                      size: 'xs',
                      children: ['Retry'],
                    },
                    h,
                  ),
                }
              : {}),
            ...options,
          },
          h,
        ),
        h.p([], [`Retried ${model.retryCount} times`]),
      ],
    )

const alert = selector('[data-slot="alert"]')

describe('Alert', () => {
  test('renders the card surface with role=alert', () => {
    scene(
      { update, view: view() },
      given({ retryCount: 0 }),
      expect(role('alert')).toExist(),
      expect(alert).toHaveAttr('data-variant', 'default'),
      expect(alert).toHaveClass('rounded-lg'),
      expect(alert).toHaveClass('border'),
      expect(alert).toHaveClass('bg-card'),
      expect(alert).toHaveClass('text-card-foreground'),
    )
  })

  test('renders the icon, title and description in their slots', () => {
    scene(
      { update, view: view() },
      given({ retryCount: 0 }),
      expect(selector('[data-slot="alert"] svg')).toExist(),
      expect(selector('[data-slot="alert-title"]')).toHaveText(
        'Connection lost',
      ),
      expect(selector('[data-slot="alert-title"]')).toHaveClass('font-medium'),
      expect(selector('[data-slot="alert-description"]')).toHaveText(
        'Messages will send when you are back online.',
      ),
      expect(selector('[data-slot="alert-description"]')).toHaveClass(
        'text-muted-foreground',
      ),
    )
  })

  test('the destructive variant recolours the surface', () => {
    scene(
      { update, view: view({ variant: 'destructive' }) },
      given({ retryCount: 0 }),
      expect(alert).toHaveAttr('data-variant', 'destructive'),
      expect(alert).toHaveClass('text-destructive'),
      expect(alert).toHaveClass(
        '*:data-[slot=alert-description]:text-destructive/90',
      ),
      expect(alert).not.toHaveClass('text-card-foreground'),
    )
  })

  test('without an icon there is no svg to make room for', () => {
    scene(
      { update, view: view({ hasIcon: false }) },
      given({ retryCount: 0 }),
      expect(selector('[data-slot="alert"] svg')).toBeAbsent(),
    )
  })

  test('the status role does not interrupt a screen reader', () => {
    scene(
      { update, view: view({ role: 'status' }) },
      given({ retryCount: 0 }),
      expect(role('status')).toExist(),
      expect(role('alert')).toBeAbsent(),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'rounded-xl' }) },
      given({ retryCount: 0 }),
      expect(alert).toHaveClass('rounded-xl'),
      expect(alert).not.toHaveClass('rounded-lg'),
    )
  })

  test('the action sits in its slot and dispatches the parent Message', () => {
    scene(
      { update, view: view({ hasAction: true }) },
      given({ retryCount: 0 }),
      expect(selector('[data-slot="alert-action"]')).toHaveClass('absolute'),
      click(role('button', { name: 'Retry' })),
      expect(text('Retried 1 times')).toExist(),
    )
  })
})
