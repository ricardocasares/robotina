import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { click, expect, given, role, scene, selector } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Checkbox from './checkbox'

const Message = defineMessageUnion({
  ToggledNews: { isChecked: Schema.Boolean },
})
type Message = typeof Message.Type

const Model = Schema.Struct({ isChecked: Schema.Boolean })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledNews: ({ isChecked }) => ({
      model: modifyFields(model, { isChecked: () => isChecked }),
    }),
  })

type Options = Readonly<{
  isIndeterminate?: boolean
  isDisabled?: boolean
  isReadOnly?: boolean
  hasDescription?: boolean
  name?: string
  className?: string
}>

const view =
  ({ hasDescription = false, ...options }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Checkbox.view(
      {
        id: 'news',
        isChecked: model.isChecked,
        onToggle: isChecked => Message.ToggledNews({ isChecked }),
        label: ['Product news'],
        ...(hasDescription
          ? { description: ['Monthly notes on what shipped.'] }
          : {}),
        ...options,
      },
      h,
    )

const checkbox = role('checkbox')
const label = selector('#news-label')
const checkIcon = selector('[role="checkbox"] path[d="M20 6 9 17l-5-5"]')
const minusIcon = selector('[role="checkbox"] path[d="M5 12h14"]')
const hiddenInput = selector('input[type="hidden"]')

describe('Checkbox', () => {
  test('renders the box and the label without an indicator', () => {
    scene(
      { update, view: view() },
      given({ isChecked: false }),
      expect(checkbox).toHaveAttr('aria-checked', 'false'),
      expect(checkbox).toHaveAttr('type', 'button'),
      expect(checkbox).toHaveClass('size-4'),
      expect(checkbox).toHaveClass('rounded-[4px]'),
      expect(checkbox).toHaveClass('border-input'),
      expect(checkbox).not.toHaveAttr('data-checked'),
      expect(label).toHaveText('Product news'),
      expect(checkbox).not.toHaveAttr('aria-describedby'),
      expect(checkIcon).not.toExist(),
      expect(minusIcon).not.toExist(),
      expect(hiddenInput).not.toExist(),
    )
  })

  test('a checked box carries the hook and shows the check', () => {
    scene(
      { update, view: view() },
      given({ isChecked: true }),
      expect(checkbox).toHaveAttr('aria-checked', 'true'),
      expect(checkbox).toHaveAttr('data-checked', ''),
      expect(checkbox).toHaveClass('data-checked:bg-primary'),
      expect(checkIcon).toExist(),
      expect(minusIcon).not.toExist(),
    )
  })

  test('clicking toggles through the parent Model', () => {
    scene(
      { update, view: view() },
      given({ isChecked: false }),
      click(checkbox),
      expect(checkbox).toHaveAttr('aria-checked', 'true'),
      expect(checkbox).toHaveAttr('data-checked', ''),
      expect(checkIcon).toExist(),
    )
  })

  test('clicking the label toggles the box', () => {
    scene(
      { update, view: view() },
      given({ isChecked: false }),
      click(label),
      expect(checkbox).toHaveAttr('aria-checked', 'true'),
    )
  })

  test('an indeterminate box is mixed and shows the minus', () => {
    scene(
      { update, view: view({ isIndeterminate: true }) },
      given({ isChecked: false }),
      expect(checkbox).toHaveAttr('aria-checked', 'mixed'),
      expect(checkbox).toHaveAttr('data-indeterminate', ''),
      expect(checkbox).not.toHaveAttr('data-checked'),
      expect(checkbox).toHaveClass('data-indeterminate:bg-primary'),
      expect(minusIcon).toExist(),
      expect(checkIcon).not.toExist(),
    )
  })

  test('a disabled box carries the hook, is disabled and fades', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given({ isChecked: false }),
      expect(checkbox).toHaveAttr('data-disabled', ''),
      expect(checkbox).toBeDisabled(),
      expect(checkbox).not.toHaveHandler('click'),
      expect(selector('div.opacity-50')).toExist(),
    )
  })

  test('a read-only box carries the hook and does not react', () => {
    scene(
      { update, view: view({ isReadOnly: true }) },
      given({ isChecked: true }),
      expect(checkbox).toHaveAttr('data-readonly', ''),
      expect(checkbox).toHaveAttr('aria-readonly', 'true'),
      expect(checkbox).not.toHaveHandler('click'),
      expect(selector('div.opacity-50')).not.toExist(),
    )
  })

  test('a description is linked to the box', () => {
    scene(
      { update, view: view({ hasDescription: true }) },
      given({ isChecked: false }),
      expect(checkbox).toHaveAttr('aria-describedby', 'news-description'),
      expect(selector('#news-description')).toHaveText(
        'Monthly notes on what shipped.',
      ),
      expect(selector('div.items-start')).toExist(),
    )
  })

  test('a named checkbox renders the hidden input', () => {
    scene(
      { update, view: view({ name: 'news' }) },
      given({ isChecked: true }),
      expect(hiddenInput).toHaveAttr('name', 'news'),
      expect(hiddenInput).toHaveAttr('value', 'on'),
    )
  })

  test("the consumer's className reaches the field", () => {
    scene(
      { update, view: view({ className: 'w-64' }) },
      given({ isChecked: false }),
      expect(selector('div.w-64')).toExist(),
    )
  })
})
