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

import * as Textarea from './textarea'

const Message = defineMessageUnion({
  UpdatedNote: { value: Schema.String },
})
type Message = typeof Message.Type

const Model = Schema.Struct({ note: Schema.String })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedNote: ({ value }) => ({
      model: modifyFields(model, { note: () => value }),
    }),
  })

type Options = Readonly<{
  description?: ReadonlyArray<string>
  error?: ReadonlyArray<string>
  isDisabled?: boolean
  isReadOnly?: boolean
  isInvalid?: boolean
  textareaClassName?: string
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Textarea.view(
      {
        id: 'status-note',
        value: model.note,
        onInput: value => Message.UpdatedNote({ value }),
        placeholder: 'Remind me to call back',
        label: ['Note to self'],
        ...options,
      },
      h,
    )

const control = role('textbox')
const label = selector('label')
const description = selector('#status-note-description')
const error = selector('#status-note-error')

describe('Textarea', () => {
  test("renders the label, Foldkit's attributes and the default Mira classes", () => {
    scene(
      { update, view: view() },
      given({ note: '' }),
      expect(label).toHaveText('Note to self'),
      expect(label).toHaveAttr('htmlFor', 'status-note'),
      expect(selector('textarea')).toExist(),
      expect(control).toHaveId('status-note'),
      expect(control).toHaveAttr('placeholder', 'Remind me to call back'),
      expect(control).toHaveClass('min-h-16'),
      expect(control).toHaveClass('field-sizing-content'),
      expect(control).toHaveClass('resize-none'),
      expect(control).toHaveClass('rounded-md'),
      expect(control).not.toHaveAttr('aria-describedby'),
    )
  })

  test('typing dispatches the Message and the value follows the Model', () => {
    scene(
      { update, view: view() },
      given({ note: '' }),
      typeInto(control, 'Call back after lunch'),
      expect(control).toHaveValue('Call back after lunch'),
    )
  })

  test('a description is linked to the textarea', () => {
    scene(
      { update, view: view({ description: ['Only you can see this.'] }) },
      given({ note: '' }),
      expect(control).toHaveAttr('aria-describedby', 'status-note-description'),
      expect(description).toHaveText('Only you can see this.'),
    )
  })

  test('an error marks the textarea invalid and joins aria-describedby', () => {
    scene(
      {
        update,
        view: view({
          description: ['Only you can see this.'],
          error: ['A note can be 200 characters at most.'],
        }),
      },
      given({ note: '' }),
      expect(error).toHaveText('A note can be 200 characters at most.'),
      expect(error).toHaveClass('text-destructive'),
      expect(control).toHaveAttr('aria-invalid', 'true'),
      expect(control).toHaveAttr('data-invalid', ''),
      expect(control).toHaveAttr(
        'aria-describedby',
        'status-note-description status-note-error',
      ),
    )
  })

  test('a disabled textarea carries the hook and is disabled', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given({ note: 'Archived' }),
      expect(control).toBeDisabled(),
      expect(control).toHaveAttr('data-disabled', ''),
      expect(control).toHaveClass('data-disabled:opacity-50'),
    )
  })

  test('a read-only textarea carries the hook and stays enabled', () => {
    scene(
      { update, view: view({ isReadOnly: true }) },
      given({ note: 'Archived' }),
      expect(control).toHaveAttr('readOnly', 'true'),
      expect(control).toHaveAttr('data-readonly', ''),
      expect(control).toHaveClass('data-readonly:border-dashed'),
      expect(control).toBeEnabled(),
    )
  })

  test("the consumer's textareaClassName wins over a default", () => {
    scene(
      { update, view: view({ textareaClassName: 'min-h-24' }) },
      given({ note: '' }),
      expect(control).toHaveClass('min-h-24'),
      expect(control).not.toHaveClass('min-h-16'),
    )
  })
})
