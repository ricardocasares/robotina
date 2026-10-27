import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  expect,
  given,
  role,
  scene,
  selector,
  type as typeInto,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Input from './input'

const Message = defineMessageUnion({
  UpdatedContactName: { value: Schema.String },
})
type Message = typeof Message.Type

const Model = Schema.Struct({ contactName: Schema.String })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedContactName: ({ value }) => ({
      model: modifyFields(model, { contactName: () => value }),
    }),
  })

type Options = Readonly<{
  description?: ReadonlyArray<string>
  error?: ReadonlyArray<string>
  isDisabled?: boolean
  isReadOnly?: boolean
  isInvalid?: boolean
  className?: string
  inputClassName?: string
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Input.view(
      {
        id: 'contact-name',
        value: model.contactName,
        onInput: value => Message.UpdatedContactName({ value }),
        placeholder: 'Ada Lovelace',
        label: ['Contact name'],
        ...options,
      },
      h,
    )

const field = selector('div')
const control = role('textbox')
const label = selector('label')
const description = selector('#contact-name-description')
const error = selector('#contact-name-error')

describe('Input', () => {
  test("renders the label, Foldkit's attributes and the default Mira classes", () => {
    scene(
      { update, view: view() },
      given({ contactName: '' }),
      expect(label).toHaveText('Contact name'),
      expect(label).toHaveAttr('htmlFor', 'contact-name'),
      expect(control).toHaveId('contact-name'),
      expect(control).toHaveAttr('type', 'text'),
      expect(control).toHaveAttr('placeholder', 'Ada Lovelace'),
      expect(control).toHaveClass('h-7'),
      expect(control).toHaveClass('rounded-md'),
      expect(control).toHaveClass('bg-input/20'),
      expect(control).toHaveClass('focus-visible:ring-ring/30'),
      expect(control).not.toHaveAttr('aria-describedby'),
      expect(description).toBeAbsent(),
      expect(error).toBeAbsent(),
    )
  })

  test('typing dispatches the Message and the value follows the Model', () => {
    scene(
      { update, view: view() },
      given({ contactName: '' }),
      typeInto(control, 'Ada Lovelace'),
      expect(control).toHaveValue('Ada Lovelace'),
    )
  })

  test('a description is linked to the input', () => {
    scene(
      { update, view: view({ description: ['As it appears in WhatsApp.'] }) },
      given({ contactName: '' }),
      expect(control).toHaveAttr(
        'aria-describedby',
        'contact-name-description',
      ),
      expect(description).toHaveText('As it appears in WhatsApp.'),
      expect(description).toHaveClass('text-muted-foreground'),
    )
  })

  test('an error marks the input invalid and joins aria-describedby', () => {
    scene(
      {
        update,
        view: view({
          description: ['As it appears in WhatsApp.'],
          error: ['Enter a contact name.'],
        }),
      },
      given({ contactName: '' }),
      expect(error).toHaveText('Enter a contact name.'),
      expect(error).toHaveAttr('role', 'alert'),
      expect(error).toHaveClass('text-destructive'),
      expect(control).toHaveAttr('aria-invalid', 'true'),
      expect(control).toHaveAttr('data-invalid', ''),
      expect(control).toHaveAttr(
        'aria-describedby',
        'contact-name-description contact-name-error',
      ),
      expect(field).toHaveAttr('data-invalid', ''),
    )
  })

  test('an error without a description is the only described-by id', () => {
    scene(
      { update, view: view({ error: ['Enter a contact name.'] }) },
      given({ contactName: '' }),
      expect(control).toHaveAttr('aria-describedby', 'contact-name-error'),
    )
  })

  test('isInvalid alone marks the input invalid without a message', () => {
    scene(
      { update, view: view({ isInvalid: true }) },
      given({ contactName: '' }),
      expect(control).toHaveAttr('aria-invalid', 'true'),
      expect(control).toHaveClass('data-invalid:border-destructive'),
      expect(error).toBeAbsent(),
      expect(control).not.toHaveAttr('aria-describedby'),
    )
  })

  test('a disabled input carries the hook on the control and the field', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given({ contactName: 'Ada Lovelace' }),
      expect(control).toBeDisabled(),
      expect(control).toHaveAttr('data-disabled', ''),
      expect(control).toHaveClass('data-disabled:opacity-50'),
      expect(field).toHaveAttr('data-disabled', ''),
    )
  })

  test('a read-only input carries the hook and stays enabled', () => {
    scene(
      { update, view: view({ isReadOnly: true }) },
      given({ contactName: 'Ada Lovelace' }),
      expect(control).toHaveAttr('readOnly', 'true'),
      expect(control).toHaveAttr('data-readonly', ''),
      expect(control).toHaveClass('data-readonly:border-dashed'),
      expect(control).toBeEnabled(),
    )
  })

  test("the consumer's classNames win over the defaults", () => {
    scene(
      {
        update,
        view: view({ className: 'max-w-xs', inputClassName: 'h-9' }),
      },
      given({ contactName: '' }),
      expect(field).toHaveClass('max-w-xs'),
      expect(control).toHaveClass('h-9'),
      expect(control).not.toHaveClass('h-7'),
    )
  })
})
