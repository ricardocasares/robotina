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
  type as typeInto,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as InputGroup from './inputGroup'
import * as Kbd from './kbd'

const Message = defineMessageUnion({
  UpdatedNumber: { value: Schema.String },
  ClickedPaste: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({
  number: Schema.String,
  pasteCount: Schema.Number,
})
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedNumber: ({ value }) => ({
      model: modifyFields(model, { number: () => value }),
    }),
    ClickedPaste: () => ({
      model: modifyFields(model, { pasteCount: count => count + 1 }),
    }),
  })

type Options = Readonly<{
  error?: ReadonlyArray<string>
  isDisabled?: boolean
  isReadOnly?: boolean
  hasAddons?: boolean
}>

const view =
  ({ hasAddons = true, ...options }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        InputGroup.view(
          {
            id: 'whatsapp-number',
            value: model.number,
            onInput: value => Message.UpdatedNumber({ value }),
            label: ['WhatsApp number'],
            ...(hasAddons
              ? {
                  inlineStart: [InputGroup.text({ children: ['+55'] }, h)],
                  inlineEnd: [
                    InputGroup.button(
                      {
                        children: ['Paste'],
                        onClick: Message.ClickedPaste(),
                      },
                      h,
                    ),
                    Kbd.view({ children: ['⌘V'] }, h),
                  ],
                }
              : {}),
            ...options,
          },
          h,
        ),
        h.p([], [`Pasted ${model.pasteCount} times`]),
      ],
    )

const control = role('textbox')
const group = selector('div.relative')
const start = selector('[data-align="inline-start"]')
const end = selector('[data-align="inline-end"]')

describe('InputGroup', () => {
  test("renders the label, the group and Foldkit's input attributes", () => {
    scene(
      { update, view: view() },
      given({ number: '', pasteCount: 0 }),
      expect(selector('label')).toHaveText('WhatsApp number'),
      expect(control).toHaveId('whatsapp-number'),
      expect(group).toHaveClass('h-7'),
      expect(group).toHaveClass('rounded-md'),
      expect(group).toHaveClass('has-[input:focus-visible]:ring-ring/30'),
      expect(control).toHaveClass('border-0'),
      expect(control).toHaveClass('bg-transparent'),
      expect(control).toHaveClass('focus-visible:ring-0'),
      expect(control).not.toHaveClass('border'),
    )
  })

  test('typing dispatches the Message and the value follows the Model', () => {
    scene(
      { update, view: view() },
      given({ number: '', pasteCount: 0 }),
      typeInto(control, '11 91234 5678'),
      expect(control).toHaveValue('11 91234 5678'),
    )
  })

  test('the addons sit on either side of the input', () => {
    scene(
      { update, view: view() },
      given({ number: '', pasteCount: 0 }),
      expect(start).toContainText('+55'),
      expect(start).toHaveClass('order-first'),
      expect(start).toHaveClass('pl-2'),
      expect(end).toContainText('Paste'),
      expect(end).toContainText('⌘V'),
      expect(end).toHaveClass('order-last'),
      expect(end).toHaveClass('pr-2'),
      expect(selector('kbd')).toHaveAttr('data-slot', 'kbd'),
    )
  })

  test('without addons the group holds the input alone', () => {
    scene(
      { update, view: view({ hasAddons: false }) },
      given({ number: '', pasteCount: 0 }),
      expect(start).toBeAbsent(),
      expect(end).toBeAbsent(),
      expect(control).toExist(),
    )
  })

  test('a button addon is a ghost button that dispatches its Message', () => {
    scene(
      { update, view: view() },
      given({ number: '', pasteCount: 0 }),
      expect(role('button', { name: 'Paste' })).toHaveClass('h-5'),
      expect(role('button', { name: 'Paste' })).toHaveClass('px-1'),
      expect(role('button', { name: 'Paste' })).toHaveClass('shadow-none'),
      click(role('button', { name: 'Paste' })),
      expect(text('Pasted 1 times')).toExist(),
    )
  })

  test('an error marks the input invalid inside the group', () => {
    scene(
      { update, view: view({ error: ['Enter a full number.'] }) },
      given({ number: '', pasteCount: 0 }),
      expect(selector('#whatsapp-number-error')).toHaveText(
        'Enter a full number.',
      ),
      expect(control).toHaveAttr('aria-invalid', 'true'),
      expect(control).toHaveAttr('data-invalid', ''),
      expect(control).toHaveAttr('aria-describedby', 'whatsapp-number-error'),
      expect(group).toHaveClass('has-data-invalid:border-destructive'),
    )
  })

  test('a disabled group carries the hook on the group and the input', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given({ number: '', pasteCount: 0 }),
      expect(control).toBeDisabled(),
      expect(control).toHaveAttr('data-disabled', ''),
      expect(group).toHaveAttr('data-disabled', ''),
      expect(start).toHaveClass('group-data-disabled/input-group:opacity-50'),
    )
  })

  test('a read-only group carries the hook on the input', () => {
    scene(
      { update, view: view({ isReadOnly: true }) },
      given({ number: '+55 11 91234 5678', pasteCount: 0 }),
      expect(control).toHaveAttr('data-readonly', ''),
      expect(group).toHaveClass('has-data-readonly:border-dashed'),
    )
  })
})
