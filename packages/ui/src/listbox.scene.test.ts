import { Option, String } from 'effect'
import type { HtmlBuilder } from 'foldkit/html'
import {
  Command,
  Mount,
  all,
  click,
  expect,
  expectAll,
  expectOutMessage,
  given,
  role,
  scene,
  selector,
  text,
  within,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import {
  AnchorListbox,
  FocusButton,
  PortalListboxBackdrop,
} from '@foldkit/ui/listbox'

import * as Listbox from './listbox'

const MODELS: ReadonlyArray<string> = [
  'Whisper tiny',
  'Whisper base',
  'Qwen 2.5',
]

const ModelListbox = Listbox.create()
const ModelMultiListbox = Listbox.createMulti()

const closed = Listbox.init({ id: 'model' })

const opened = ModelListbox.update(
  closed,
  Listbox.Message.Opened({ maybeActiveItemIndex: Option.some(1) }),
).model

type Options = Readonly<{
  maybeSelected?: string
  size?: Listbox.Size
  isDisabled?: boolean
  isInvalid?: boolean
  isReadOnly?: boolean
  isGrouped?: boolean
}>

const view =
  ({ maybeSelected, isGrouped = false, ...options }: Options = {}) =>
  (model: Listbox.Model, h: HtmlBuilder<Listbox.Message>) =>
    ModelListbox.view(
      model,
      {
        items: MODELS,
        maybeSelectedValue: Option.fromNullishOr(maybeSelected),
        itemToContent: item => h.span([], [item]),
        maybeButtonContent: Option.map(
          Option.fromNullishOr(maybeSelected),
          item => h.span([], [item]),
        ),
        placeholder: ['Pick a model'],
        isItemDisabled: item => item === 'Qwen 2.5',
        ...(isGrouped
          ? {
              itemGroupKey: item =>
                String.startsWith('Whisper')(item) ? 'Speech' : 'Chat',
              groupToHeading: groupKey => h.span([], [groupKey]),
            }
          : {}),
        ...options,
      },
      h,
    )

const multiView =
  (selectedValues: ReadonlyArray<string>) =>
  (model: Listbox.Model, h: HtmlBuilder<Listbox.Message>) =>
    ModelMultiListbox.view(
      model,
      {
        items: MODELS,
        selectedValues,
        itemToContent: item => h.span([], [item]),
        maybeButtonContent: Option.none(),
        placeholder: ['Pick models'],
      },
      h,
    )

const trigger = selector('#model-button')
const panel = selector('#model-items')
const whisperBase = role('option', { name: 'Whisper base' })
const whisperTiny = role('option', { name: 'Whisper tiny' })
const qwen = role('option', { name: 'Qwen 2.5' })

const acknowledgeOpen = [
  Mount.resolve(AnchorListbox, Listbox.Message.CompletedAnchorListbox()),
  Mount.resolve(
    PortalListboxBackdrop,
    Listbox.Message.CompletedPortalListboxBackdrop(),
  ),
] as const

describe('Listbox', () => {
  test("the trigger carries Foldkit's attributes and Mira's select classes", () => {
    scene(
      { update: ModelListbox.update, view: view() },
      given(closed),
      expect(trigger).toHaveAttr('aria-haspopup', 'listbox'),
      expect(trigger).toHaveAttr('aria-expanded', 'false'),
      expect(trigger).toHaveClass('rounded-md'),
      expect(trigger).toHaveClass('border-input'),
      expect(trigger).toHaveClass('bg-input/20'),
      expect(trigger).toHaveClass('h-7'),
      expect(trigger).not.toHaveClass('h-6'),
      expect(panel).toBeAbsent(),
    )
  })

  test('the placeholder is muted and a value replaces it', () => {
    scene(
      { update: ModelListbox.update, view: view() },
      given(closed),
      expect(text('Pick a model')).toHaveClass('text-muted-foreground'),
    )

    scene(
      {
        update: ModelListbox.update,
        view: view({ maybeSelected: 'Qwen 2.5' }),
      },
      given(closed),
      expect(trigger).toContainText('Qwen 2.5'),
      expect(text('Pick a model')).toBeAbsent(),
    )
  })

  test('the small size uses the shorter trigger', () => {
    scene(
      { update: ModelListbox.update, view: view({ size: 'sm' }) },
      given(closed),
      expect(trigger).toHaveClass('h-6'),
      expect(trigger).not.toHaveClass('h-7'),
    )
  })

  test('an invalid listbox carries the hook and the destructive classes', () => {
    scene(
      { update: ModelListbox.update, view: view({ isInvalid: true }) },
      given(closed),
      expect(trigger).toHaveAttr('data-invalid', ''),
      expect(trigger).toHaveClass('data-invalid:border-destructive'),
    )
  })

  test('a disabled listbox carries the hook and cannot open', () => {
    scene(
      { update: ModelListbox.update, view: view({ isDisabled: true }) },
      given(closed),
      expect(trigger).toHaveAttr('data-disabled', ''),
      expect(trigger).toHaveAttr('aria-disabled', 'true'),
      expect(trigger).toHaveClass('data-disabled:opacity-50'),
      expect(trigger).not.toHaveHandler('click'),
    )
  })

  test('the open panel is a popover surface as wide as the trigger', () => {
    scene(
      { update: ModelListbox.update, view: view() },
      given(opened),
      expect(trigger).toHaveAttr('data-open', ''),
      expect(trigger).toHaveAttr('aria-expanded', 'true'),
      expect(panel).toHaveAttr('role', 'listbox'),
      expect(panel).toHaveClass('rounded-lg'),
      expect(panel).toHaveClass('bg-popover'),
      expect(panel).toHaveClass('w-(--button-width)'),
      expect(panel).toHaveClass('data-closed:opacity-0'),
      ...acknowledgeOpen,
    )
  })

  test('options show the active highlight, the check and the disabled hook', () => {
    scene(
      {
        update: ModelListbox.update,
        view: view({ maybeSelected: 'Whisper tiny' }),
      },
      given(opened),
      expect(whisperBase).toHaveAttr('data-active', ''),
      expect(whisperBase).toHaveClass('data-active:bg-accent'),
      expect(whisperBase).toHaveClass('min-h-7'),
      expect(whisperTiny).toHaveAttr('data-selected', ''),
      expect(whisperTiny).toHaveAttr('aria-selected', 'true'),
      expect(within(whisperTiny, selector('svg'))).toExist(),
      expect(within(whisperBase, selector('svg'))).toBeAbsent(),
      expect(qwen).toHaveAttr('data-disabled', ''),
      expect(qwen).toHaveClass('data-disabled:opacity-50'),
      ...acknowledgeOpen,
    )
  })

  test('groups get a heading and a separator', () => {
    scene(
      { update: ModelListbox.update, view: view({ isGrouped: true }) },
      given(opened),
      expect(text('Speech')).toExist(),
      expect(selector('#model-heading-Chat')).toHaveClass(
        'text-muted-foreground',
      ),
      expectAll(all.role('separator')).toHaveCount(1),
      expect(role('separator')).toHaveClass('bg-border/50'),
      ...acknowledgeOpen,
    )
  })

  test('clicking an option hands the value to the parent and closes', () => {
    scene(
      { update: ModelListbox.update, view: view() },
      given(opened),
      ...acknowledgeOpen,
      click(whisperTiny),
      expectOutMessage(Listbox.OutMessage.Selected({ value: 'Whisper tiny' })),
      Command.resolve(FocusButton, Listbox.Message.CompletedFocusButton()),
      Mount.expectEnded(AnchorListbox, PortalListboxBackdrop),
      expect(panel).toBeAbsent(),
    )
  })

  test('a read-only listbox opens but does not commit', () => {
    scene(
      { update: ModelListbox.update, view: view({ isReadOnly: true }) },
      given(opened),
      expect(trigger).toHaveAttr('data-readonly', ''),
      expect(panel).toHaveAttr('aria-readonly', 'true'),
      expect(whisperBase).toHaveAttr('data-readonly', ''),
      expect(whisperBase).not.toHaveHandler('click'),
      ...acknowledgeOpen,
    )
  })

  test('a multiple listbox marks every selected option', () => {
    scene(
      {
        update: ModelMultiListbox.update,
        view: multiView(['Whisper tiny', 'Qwen 2.5']),
      },
      given(opened),
      expect(panel).toHaveAttr('aria-multiselectable', 'true'),
      expect(whisperTiny).toHaveAttr('data-selected', ''),
      expect(qwen).toHaveAttr('data-selected', ''),
      expect(whisperBase).not.toHaveAttr('data-selected'),
      ...acknowledgeOpen,
    )
  })
})
