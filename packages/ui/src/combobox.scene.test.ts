import { Option } from 'effect'
import type { HtmlBuilder } from 'foldkit/html'
import {
  Command,
  Mount,
  click,
  expect,
  expectOutMessage,
  given,
  role,
  scene,
  selector,
  within,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import {
  AnchorCombobox,
  AttachComboboxPreventBlur,
  FocusInput,
  PortalComboboxBackdrop,
} from '@foldkit/ui/combobox'

import * as Combobox from './combobox'

const CONTACTS: ReadonlyArray<string> = [
  'Ana Ruiz',
  'Marcos Lima',
  'Sofia Reis',
]

const ContactCombobox = Combobox.create()
const ContactMultiCombobox = Combobox.createMulti()

const closed = Combobox.init({ id: 'contact' })

const opened = ContactCombobox.update(
  closed,
  Combobox.Message.Opened({ maybeActiveItemIndex: Option.some(1) }),
).model

const typed = ContactCombobox.update(
  closed,
  Combobox.Message.UpdatedInputValue({ value: 'zzz' }),
).model

type Options = Readonly<{
  items?: ReadonlyArray<string>
  maybeSelected?: string
  isToggleVisible?: boolean
  isDisabled?: boolean
  isInvalid?: boolean
  isReadOnly?: boolean
}>

const view =
  ({ items = CONTACTS, maybeSelected, ...options }: Options = {}) =>
  (model: Combobox.Model, h: HtmlBuilder<Combobox.Message>) =>
    ContactCombobox.view(
      model,
      {
        items,
        restingInputValue: maybeSelected ?? '',
        maybeSelectedValue: Option.fromNullishOr(maybeSelected),
        itemToContent: item => h.span([], [item]),
        itemToValue: item => item,
        itemToDisplayText: item => item,
        inputPlaceholder: 'Search contacts',
        emptyContent: ['No contacts found.'],
        isItemDisabled: item => item === 'Sofia Reis',
        ...options,
      },
      h,
    )

const multiView =
  (selectedValues: ReadonlyArray<string>) =>
  (model: Combobox.Model, h: HtmlBuilder<Combobox.Message>) =>
    ContactMultiCombobox.view(
      model,
      {
        items: CONTACTS,
        restingInputValue: '',
        selectedValues,
        itemToContent: item => h.span([], [item]),
        itemToValue: item => item,
        itemToDisplayText: item => item,
      },
      h,
    )

const input = selector('#contact-input')
const group = selector('#contact-input-wrapper')
const toggle = selector('#contact-button')
const panel = selector('#contact-items')
const emptyRow = role('status')
const marcos = role('option', { name: 'Marcos Lima' })
const ana = role('option', { name: 'Ana Ruiz' })
const sofia = role('option', { name: 'Sofia Reis' })

const acknowledgeToggle = Mount.resolve(
  AttachComboboxPreventBlur,
  Combobox.Message.CompletedAttachComboboxPreventBlur(),
)

const acknowledgeOpen = [
  acknowledgeToggle,
  Mount.resolve(AnchorCombobox, Combobox.Message.CompletedAnchorCombobox()),
  Mount.resolve(
    PortalComboboxBackdrop,
    Combobox.Message.CompletedPortalComboboxBackdrop(),
  ),
] as const

describe('Combobox', () => {
  test("the input group wraps Foldkit's input in Mira's input classes", () => {
    scene(
      { update: ContactCombobox.update, view: view() },
      given(closed),
      acknowledgeToggle,
      expect(input).toHaveAttr('role', 'combobox'),
      expect(input).toHaveAttr('placeholder', 'Search contacts'),
      expect(input).toHaveClass('h-7'),
      expect(input).toHaveClass('bg-transparent'),
      expect(group).toHaveClass('rounded-md'),
      expect(group).toHaveClass('border-input'),
      expect(group).toHaveClass('bg-input/20'),
      expect(group).toHaveClass('has-[input:focus-visible]:ring-2'),
      expect(panel).toBeAbsent(),
    )
  })

  test('the toggle is a labelled ghost button with a chevron', () => {
    scene(
      { update: ContactCombobox.update, view: view() },
      given(closed),
      acknowledgeToggle,
      expect(toggle).toHaveAttr('aria-label', 'Toggle suggestions'),
      expect(toggle).toHaveAttr('aria-haspopup', 'listbox'),
      expect(toggle).toHaveClass('hover:bg-muted'),
      expect(toggle).toHaveClass('size-6'),
      expect(within(toggle, selector('svg'))).toHaveClass('size-3.5'),
    )
  })

  test('the toggle can be hidden', () => {
    scene(
      {
        update: ContactCombobox.update,
        view: view({ isToggleVisible: false }),
      },
      given(closed),
      expect(toggle).toBeAbsent(),
    )
  })

  test('an invalid combobox marks the input and the group listens for it', () => {
    scene(
      { update: ContactCombobox.update, view: view({ isInvalid: true }) },
      given(closed),
      acknowledgeToggle,
      expect(input).toHaveAttr('data-invalid', ''),
      expect(input).toHaveAttr('aria-invalid', 'true'),
      expect(group).toHaveClass('has-data-invalid:border-destructive'),
    )
  })

  test('a disabled combobox carries the hook on the input and the toggle', () => {
    scene(
      { update: ContactCombobox.update, view: view({ isDisabled: true }) },
      given(closed),
      acknowledgeToggle,
      expect(input).toHaveAttr('data-disabled', ''),
      expect(input).toHaveClass('data-disabled:opacity-50'),
      expect(toggle).toHaveAttr('data-disabled', ''),
      expect(toggle).toHaveClass('data-disabled:opacity-50'),
    )
  })

  test('a read-only combobox freezes the input', () => {
    scene(
      { update: ContactCombobox.update, view: view({ isReadOnly: true }) },
      given(closed),
      acknowledgeToggle,
      expect(input).toHaveAttr('aria-readonly', 'true'),
      expect(input).toHaveAttr('data-readonly', ''),
    )
  })

  test('the open panel shares the popover surface and option look with Listbox', () => {
    scene(
      {
        update: ContactCombobox.update,
        view: view({ maybeSelected: 'Ana Ruiz' }),
      },
      given(opened),
      expect(panel).toHaveAttr('role', 'listbox'),
      expect(panel).toHaveClass('rounded-lg'),
      expect(panel).toHaveClass('bg-popover'),
      expect(panel).toHaveClass('w-(--button-width)'),
      expect(marcos).toHaveAttr('data-active', ''),
      expect(marcos).toHaveClass('data-active:bg-accent'),
      expect(ana).toHaveAttr('data-selected', ''),
      expect(within(ana, selector('svg'))).toExist(),
      expect(within(marcos, selector('svg'))).toBeAbsent(),
      expect(sofia).toHaveAttr('data-disabled', ''),
      ...acknowledgeOpen,
    )
  })

  test('with no results the row replaces the panel', () => {
    scene(
      { update: ContactCombobox.update, view: view({ items: [] }) },
      given(typed),
      expect(panel).toBeAbsent(),
      expect(emptyRow).toHaveText('No contacts found.'),
      expect(emptyRow).toHaveClass('text-muted-foreground'),
      expect(emptyRow).toHaveClass('bg-popover'),
      acknowledgeToggle,
    )
  })

  test('the status stays silent while there are results', () => {
    scene(
      { update: ContactCombobox.update, view: view() },
      given(typed),
      expect(emptyRow).toBeEmpty(),
      expect(emptyRow).toHaveClass('sr-only'),
      ...acknowledgeOpen,
    )
  })

  test('clicking an option hands the value to the parent', () => {
    scene(
      { update: ContactCombobox.update, view: view() },
      given(opened),
      ...acknowledgeOpen,
      click(ana),
      expectOutMessage(Combobox.OutMessage.Selected({ value: 'Ana Ruiz' })),
      Command.resolve(FocusInput, Combobox.Message.CompletedFocusInput()),
      Mount.expectEnded(AnchorCombobox, PortalComboboxBackdrop),
    )
  })

  test('a multiple combobox marks every selected option', () => {
    scene(
      {
        update: ContactMultiCombobox.update,
        view: multiView(['Ana Ruiz', 'Sofia Reis']),
      },
      given(opened),
      expect(panel).toHaveAttr('aria-multiselectable', 'true'),
      expect(ana).toHaveAttr('data-selected', ''),
      expect(sofia).toHaveAttr('data-selected', ''),
      expect(marcos).not.toHaveAttr('data-selected'),
      ...acknowledgeOpen,
    )
  })
})
