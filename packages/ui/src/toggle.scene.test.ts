import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { click, expect, given, role, scene } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Toggle from './toggle'

const Message = defineMessageUnion({
  ToggledMute: { isPressed: Schema.Boolean },
  ToggledPin: { isPressed: Schema.Boolean },
})
type Message = typeof Message.Type

const Model = Schema.Struct({
  isMuted: Schema.Boolean,
  isPinned: Schema.Boolean,
})
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledMute: ({ isPressed }) => ({
      model: modifyFields(model, { isMuted: () => isPressed }),
    }),
    ToggledPin: ({ isPressed }) => ({
      model: modifyFields(model, { isPinned: () => isPressed }),
    }),
  })

const idle: Model = { isMuted: false, isPinned: false }

type Options = Readonly<{
  variant?: Toggle.Variant
  size?: Toggle.Size
  className?: string
  isDisabled?: boolean
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Toggle.view(
      {
        isPressed: model.isMuted,
        onToggle: isPressed => Message.ToggledMute({ isPressed }),
        children: ['Mute'],
        ...options,
      },
      h,
    )

type GroupOptions = Readonly<{
  orientation?: Toggle.Orientation
  spacing?: Toggle.Spacing
  className?: string
}>

const groupView =
  (options: GroupOptions = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Toggle.group(
      {
        ariaLabel: 'Chat actions',
        variant: 'outline',
        children: [
          Toggle.view(
            {
              isPressed: model.isMuted,
              onToggle: isPressed => Message.ToggledMute({ isPressed }),
              variant: 'outline',
              children: ['Mute'],
            },
            h,
          ),
          Toggle.view(
            {
              isPressed: model.isPinned,
              onToggle: isPressed => Message.ToggledPin({ isPressed }),
              variant: 'outline',
              children: ['Pin'],
            },
            h,
          ),
        ],
        ...options,
      },
      h,
    )

const mute = role('button', { name: 'Mute' })
const pin = role('button', { name: 'Pin' })
const group = role('group')

describe('Toggle', () => {
  test("renders Foldkit's attributes and the default Mira classes", () => {
    scene(
      { update, view: view() },
      given(idle),
      expect(mute).toHaveAttr('type', 'button'),
      expect(mute).toHaveAttr('aria-pressed', 'false'),
      expect(mute).not.toHaveAttr('data-pressed'),
      expect(mute).toHaveAttr('data-variant', 'default'),
      expect(mute).toHaveAttr('data-size', 'default'),
      expect(mute).toHaveClass('h-7'),
      expect(mute).toHaveClass('min-w-7'),
      expect(mute).toHaveClass('rounded-md'),
      expect(mute).toHaveClass('bg-transparent'),
      expect(mute).toHaveClass('data-pressed:bg-muted'),
    )
  })

  test('a pressed toggle is announced and carries the hook', () => {
    scene(
      { update, view: view() },
      given({ isMuted: true, isPinned: false }),
      expect(mute).toHaveAttr('aria-pressed', 'true'),
      expect(mute).toHaveAttr('data-pressed', ''),
    )
  })

  test('clicking dispatches the new state through the parent Model', () => {
    scene(
      { update, view: view() },
      given(idle),
      click(mute),
      expect(mute).toHaveAttr('aria-pressed', 'true'),
      expect(mute).toHaveAttr('data-pressed', ''),
      click(mute),
      expect(mute).toHaveAttr('aria-pressed', 'false'),
      expect(mute).not.toHaveAttr('data-pressed'),
    )
  })

  test('the variant and size pick their class tables', () => {
    scene(
      { update, view: view({ variant: 'outline', size: 'sm' }) },
      given(idle),
      expect(mute).toHaveAttr('data-variant', 'outline'),
      expect(mute).toHaveAttr('data-size', 'sm'),
      expect(mute).toHaveClass('border-input'),
      expect(mute).toHaveClass('h-6'),
      expect(mute).toHaveClass('min-w-6'),
      expect(mute).not.toHaveClass('h-7'),
    )
  })

  test('the large size is taller than the default', () => {
    scene(
      { update, view: view({ size: 'lg' }) },
      given(idle),
      expect(mute).toHaveClass('h-8'),
      expect(mute).toHaveClass('px-2.5'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'h-9' }) },
      given(idle),
      expect(mute).toHaveClass('h-9'),
      expect(mute).not.toHaveClass('h-7'),
    )
  })

  test('a disabled toggle carries the hook and is disabled', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given(idle),
      expect(mute).toHaveAttr('data-disabled', ''),
      expect(mute).toHaveAttr('aria-disabled', 'true'),
      expect(mute).toBeDisabled(),
      expect(mute).not.toHaveHandler('click'),
      expect(mute).toHaveClass('data-disabled:opacity-50'),
    )
  })
})

describe('Toggle.group', () => {
  test('lays the toggles out in a labelled row with a gap', () => {
    scene(
      { update, view: groupView() },
      given(idle),
      expect(group).toHaveAttr('aria-label', 'Chat actions'),
      expect(group).toHaveAttr('data-orientation', 'horizontal'),
      expect(group).toHaveAttr('data-horizontal', ''),
      expect(group).toHaveAttr('data-spacing', '2'),
      expect(group).toHaveAttr('data-variant', 'outline'),
      expect(group).toHaveClass('flex'),
      expect(group).toHaveClass('w-fit'),
      expect(group).toHaveClass('gap-2'),
      expect(mute).toExist(),
      expect(pin).toExist(),
    )
  })

  test('a vertical group stacks the toggles', () => {
    scene(
      { update, view: groupView({ orientation: 'vertical' }) },
      given(idle),
      expect(group).toHaveAttr('data-orientation', 'vertical'),
      expect(group).toHaveAttr('data-vertical', ''),
      expect(group).not.toHaveAttr('data-horizontal'),
      expect(group).toHaveClass('data-vertical:flex-col'),
    )
  })

  test('zero spacing joins the toggles into one segmented control', () => {
    scene(
      { update, view: groupView({ spacing: 0 }) },
      given(idle),
      expect(group).toHaveAttr('data-spacing', '0'),
      expect(group).toHaveClass('gap-0'),
      expect(group).not.toHaveClass('gap-2'),
      expect(mute).toHaveClass(
        'group-data-[spacing=0]/toggle-group:rounded-none',
      ),
    )
  })

  test('each toggle in the group keeps its own pressed state', () => {
    scene(
      { update, view: groupView() },
      given(idle),
      click(pin),
      expect(pin).toHaveAttr('aria-pressed', 'true'),
      expect(mute).toHaveAttr('aria-pressed', 'false'),
    )
  })

  test("the consumer's className reaches the group", () => {
    scene(
      { update, view: groupView({ className: 'w-full' }) },
      given(idle),
      expect(group).toHaveClass('w-full'),
      expect(group).not.toHaveClass('w-fit'),
    )
  })
})
