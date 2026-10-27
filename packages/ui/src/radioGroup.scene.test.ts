import { Option, Schema } from 'effect'
import { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  Command,
  click,
  expect,
  given,
  keydown,
  role,
  scene,
  selector,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as RadioGroup from './radioGroup'

const GROUP_ID = 'digest'
const options: ReadonlyArray<string> = ['Daily', 'Weekly', 'Never']

const Digest = RadioGroup.create()

const Message = defineMessageUnion({
  GotDigestMessage: { message: RadioGroup.Message },
})
type Message = typeof Message.Type

const Model = Schema.Struct({
  digest: RadioGroup.Model,
  maybeSelectedValue: Schema.Option(Schema.String),
})
type Model = typeof Model.Type

const modelWith = (maybeSelectedValue: Option.Option<string>): Model => ({
  digest: RadioGroup.init({ id: GROUP_ID }),
  maybeSelectedValue,
})

const nothingSelected = modelWith(Option.none())

const foldDigestOutMessage = RadioGroup.OutMessage.match<
  Update.Step<Model, Message>
>({
  Selected:
    ({ value }) =>
    model => ({
      model: modifyFields(model, {
        maybeSelectedValue: () => Option.some(value),
      }),
    }),
})

const foldDigest = Update.foldChild({
  update: Digest.update,
  read: (model: Model) => Option.some(model.digest),
  write: (model, nextDigest) =>
    modifyFields(model, { digest: () => nextDigest }),
  toParentMessage: message => Message.GotDigestMessage({ message }),
  foldOutMessage: foldDigestOutMessage,
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotDigestMessage: ({ message }) => foldDigest(model, message),
  })

type Overrides = Omit<
  Partial<RadioGroup.ViewInputs>,
  'options' | 'selectedValue' | 'ariaLabel'
>

const view =
  (overrides: Overrides = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.submodel({
      slotId: GROUP_ID,
      model: model.digest,
      view: Digest.view,
      viewInputs: {
        options,
        selectedValue: model.maybeSelectedValue,
        ariaLabel: 'Email digest',
        optionToLabel: value => [value],
        ...overrides,
      },
      toParentMessage: message => Message.GotDigestMessage({ message }),
    })

const resolveFocusOption = Command.resolve(
  RadioGroup.FocusOption,
  RadioGroup.Message.CompletedFocusOption(),
)

const group = role('radiogroup')
const option = (index: number) => selector(`#${GROUP_ID}-option-${index}`)
const optionLabel = (index: number) =>
  selector(`#${GROUP_ID}-option-${index}-label`)
const optionDescription = (index: number) =>
  selector(`#${GROUP_ID}-option-${index}-description`)
const dot = (index: number) => selector(`#${GROUP_ID}-option-${index} .size-2`)
const hiddenInput = selector('input[type="hidden"]')

describe('RadioGroup', () => {
  test('renders a vertical grid of round options', () => {
    scene(
      { update, view: view() },
      given(nothingSelected),
      expect(group).toHaveAttr('aria-label', 'Email digest'),
      expect(group).toHaveAttr('aria-orientation', 'vertical'),
      expect(group).toHaveClass('grid'),
      expect(group).toHaveClass('gap-3'),
      expect(option(0)).toHaveAttr('aria-checked', 'false'),
      expect(option(0)).toHaveAttr('type', 'button'),
      expect(option(0)).toHaveClass('size-4'),
      expect(option(0)).toHaveClass('rounded-full'),
      expect(option(0)).toHaveClass('border-input'),
      expect(optionLabel(1)).toHaveText('Weekly'),
      expect(dot(0)).not.toExist(),
      expect(hiddenInput).not.toExist(),
    )
  })

  test('a horizontal group lays the options out in a wrapping row', () => {
    scene(
      { update, view: view({ orientation: 'Horizontal' }) },
      given(nothingSelected),
      expect(group).toHaveAttr('aria-orientation', 'horizontal'),
      expect(group).toHaveClass('flex'),
      expect(group).toHaveClass('flex-wrap'),
      expect(group).not.toHaveClass('grid'),
    )
  })

  test('the selected option carries the hook and the dot', () => {
    scene(
      { update, view: view() },
      given(modelWith(Option.some('Weekly'))),
      expect(option(1)).toHaveAttr('aria-checked', 'true'),
      expect(option(1)).toHaveAttr('data-checked', ''),
      expect(option(1)).toHaveClass('data-checked:bg-primary'),
      expect(dot(1)).toExist(),
      expect(dot(1)).toHaveClass('bg-primary-foreground'),
      expect(option(0)).not.toHaveAttr('data-checked'),
      expect(dot(0)).not.toExist(),
    )
  })

  test('clicking an option selects it through the parent Model', () => {
    scene(
      { update, view: view() },
      given(nothingSelected),
      click(option(1)),
      resolveFocusOption,
      expect(option(1)).toHaveAttr('aria-checked', 'true'),
      expect(option(1)).toHaveAttr('data-checked', ''),
      expect(option(1)).toHaveAttr('data-active', ''),
      expect(option(0)).toHaveAttr('aria-checked', 'false'),
    )
  })

  test('clicking the label selects its option', () => {
    scene(
      { update, view: view() },
      given(nothingSelected),
      click(optionLabel(2)),
      resolveFocusOption,
      expect(option(2)).toHaveAttr('aria-checked', 'true'),
    )
  })

  test('the arrow keys move the selection', () => {
    scene(
      { update, view: view() },
      given(modelWith(Option.some('Daily'))),
      keydown(option(0), 'ArrowDown'),
      resolveFocusOption,
      expect(option(1)).toHaveAttr('aria-checked', 'true'),
      expect(dot(1)).toExist(),
    )
  })

  test('a disabled option carries the hook, is disabled and fades', () => {
    scene(
      {
        update,
        view: view({ isOptionDisabled: value => value === 'Never' }),
      },
      given(nothingSelected),
      expect(option(2)).toHaveAttr('data-disabled', ''),
      expect(option(2)).toBeDisabled(),
      expect(option(2)).not.toHaveHandler('click'),
      expect(optionLabel(2)).not.toHaveHandler('click'),
      expect(option(0)).not.toHaveAttr('data-disabled'),
      expect(optionLabel(0)).toHaveHandler('click'),
      expect(selector('div.opacity-50')).toExist(),
    )
  })

  test('a read-only group carries the hook and does not select', () => {
    scene(
      { update, view: view({ isReadOnly: true }) },
      given(modelWith(Option.some('Daily'))),
      expect(group).toHaveAttr('aria-readonly', 'true'),
      expect(group).toHaveAttr('data-readonly', ''),
      expect(option(0)).toHaveAttr('data-readonly', ''),
      expect(option(1)).not.toHaveHandler('click'),
      expect(optionLabel(1)).not.toHaveHandler('click'),
      expect(selector('div.opacity-50')).not.toExist(),
    )
  })

  test('descriptions link only to the options that have one', () => {
    scene(
      {
        update,
        view: view({
          optionToDescription: value =>
            value === 'Weekly' ? ['Every Monday morning.'] : undefined,
        }),
      },
      given(nothingSelected),
      expect(option(0)).not.toHaveAttr('aria-describedby'),
      expect(option(1)).toHaveAttr(
        'aria-describedby',
        `${GROUP_ID}-option-1-description`,
      ),
      expect(optionDescription(1)).toHaveText('Every Monday morning.'),
      expect(optionDescription(0)).not.toExist(),
    )
  })

  test('a named group renders the hidden input once an option is selected', () => {
    scene(
      { update, view: view({ name: 'digest' }) },
      given(nothingSelected),
      expect(hiddenInput).not.toExist(),
      click(option(0)),
      resolveFocusOption,
      expect(hiddenInput).toHaveAttr('name', 'digest'),
      expect(hiddenInput).toHaveAttr('value', 'Daily'),
    )
  })

  test("the consumer's className reaches the group", () => {
    scene(
      { update, view: view({ className: 'max-w-sm' }) },
      given(nothingSelected),
      expect(group).toHaveClass('max-w-sm'),
    )
  })
})
