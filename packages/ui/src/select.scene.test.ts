import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { change, expect, given, role, scene, selector } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Select from './select'

const Message = defineMessageUnion({
  SelectedModel: { value: Schema.String },
})
type Message = typeof Message.Type

const Model = Schema.Struct({ modelName: Schema.String })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    SelectedModel: ({ value }) => ({
      model: modifyFields(model, { modelName: () => value }),
    }),
  })

type Options = Readonly<{
  size?: Select.Size
  description?: ReadonlyArray<string>
  error?: ReadonlyArray<string>
  isDisabled?: boolean
  isInvalid?: boolean
  selectClassName?: string
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Select.view(
      {
        id: 'agent-model',
        value: model.modelName,
        onChange: value => Message.SelectedModel({ value }),
        label: ['Model'],
        children: [
          Select.option({ value: 'qwen3', children: ['Qwen3 0.6B'] }, h),
          Select.option({ value: 'gemma', children: ['Gemma 3 1B'] }, h),
          Select.option(
            { value: 'phi', children: ['Phi-4 mini'], isDisabled: true },
            h,
          ),
        ],
        ...options,
      },
      h,
    )

const control = role('combobox')
const label = selector('label')
const description = selector('#agent-model-description')
const error = selector('#agent-model-error')

describe('Select', () => {
  test("renders the label, Foldkit's attributes, the options and the chevron", () => {
    scene(
      { update, view: view() },
      given({ modelName: 'qwen3' }),
      expect(label).toHaveText('Model'),
      expect(label).toHaveAttr('htmlFor', 'agent-model'),
      expect(control).toHaveId('agent-model'),
      expect(control).toHaveClass('h-7'),
      expect(control).toHaveClass('appearance-none'),
      expect(control).toHaveClass('pr-6'),
      expect(control).toHaveAttr('data-size', 'default'),
      expect(selector('option')).toHaveText('Qwen3 0.6B'),
      expect(selector('option')).toHaveClass('bg-[Canvas]'),
      expect(selector('svg')).toExist(),
      expect(selector('svg')).toHaveClass('pointer-events-none'),
      expect(control).not.toHaveAttr('aria-describedby'),
    )
  })

  test('choosing an option dispatches the Message', () => {
    scene(
      { update, view: view() },
      given({ modelName: 'qwen3' }),
      change(control, 'gemma'),
      expect(control).toHaveValue('gemma'),
    )
  })

  test('the small size reads through data-size', () => {
    scene(
      { update, view: view({ size: 'sm' }) },
      given({ modelName: 'qwen3' }),
      expect(control).toHaveAttr('data-size', 'sm'),
      expect(control).toHaveClass('data-[size=sm]:h-6'),
      expect(selector('div div')).toHaveAttr('data-size', 'sm'),
    )
  })

  test('a description is linked to the select', () => {
    scene(
      { update, view: view({ description: ['Runs in your browser.'] }) },
      given({ modelName: 'qwen3' }),
      expect(control).toHaveAttr('aria-describedby', 'agent-model-description'),
      expect(description).toHaveText('Runs in your browser.'),
    )
  })

  test('an error marks the select invalid and joins aria-describedby', () => {
    scene(
      {
        update,
        view: view({
          description: ['Runs in your browser.'],
          error: ['Pick a model to continue.'],
        }),
      },
      given({ modelName: '' }),
      expect(error).toHaveText('Pick a model to continue.'),
      expect(error).toHaveClass('text-destructive'),
      expect(control).toHaveAttr('aria-invalid', 'true'),
      expect(control).toHaveAttr('data-invalid', ''),
      expect(control).toHaveAttr(
        'aria-describedby',
        'agent-model-description agent-model-error',
      ),
    )
  })

  test('a disabled select carries the hook and is disabled', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given({ modelName: 'qwen3' }),
      expect(control).toBeDisabled(),
      expect(control).toHaveAttr('data-disabled', ''),
      expect(control).toHaveClass('data-disabled:cursor-not-allowed'),
      expect(selector('div')).toHaveAttr('data-disabled', ''),
    )
  })

  test("the consumer's selectClassName wins over a default", () => {
    scene(
      { update, view: view({ selectClassName: 'h-9' }) },
      given({ modelName: 'qwen3' }),
      expect(control).toHaveClass('h-9'),
      expect(control).not.toHaveClass('h-7'),
    )
  })
})
