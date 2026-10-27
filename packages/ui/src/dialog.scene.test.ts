import { Option, Schema } from 'effect'
import { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  Command,
  Mount,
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

import { Animation } from '@foldkit/ui'

import * as Dialog from './dialog'

const Message = defineMessageUnion({
  ClickedDeleteConversation: {},
  ClickedConfirmDelete: {},
  GotDialogMessage: { message: Dialog.Message },
})
type Message = typeof Message.Type

const Model = Schema.Struct({
  dialog: Dialog.Model,
  deletedCount: Schema.Number,
})
type Model = typeof Model.Type

const foldDialog = Update.foldChild({
  update: Dialog.update,
  read: (model: Model) => Option.some(model.dialog),
  write: (model, nextDialog) =>
    modifyFields(model, { dialog: () => nextDialog }),
  toParentMessage: message => Message.GotDialogMessage({ message }),
  foldOutMessage: Dialog.OutMessage.match<Update.Step<Model, Message>>({
    Opened: () => stepModel => ({ model: stepModel }),
    Closed: () => stepModel => ({ model: stepModel }),
  }),
})

const foldDialogOpen = Update.foldChildStep({
  update: Dialog.open,
  read: (model: Model) => Option.some(model.dialog),
  write: (model, nextDialog) =>
    modifyFields(model, { dialog: () => nextDialog }),
  toParentMessage: message => Message.GotDialogMessage({ message }),
  foldOutMessage: Dialog.OutMessage.match<Update.Step<Model, Message>>({
    Opened: () => stepModel => ({ model: stepModel }),
    Closed: () => stepModel => ({ model: stepModel }),
  }),
})

const foldDialogClose = Update.foldChildStep({
  update: Dialog.close,
  read: (model: Model) => Option.some(model.dialog),
  write: (model, nextDialog) =>
    modifyFields(model, { dialog: () => nextDialog }),
  toParentMessage: message => Message.GotDialogMessage({ message }),
  foldOutMessage: Dialog.OutMessage.match<Update.Step<Model, Message>>({
    Opened: () => stepModel => ({ model: stepModel }),
    Closed: () => stepModel => ({ model: stepModel }),
  }),
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedDeleteConversation: () => foldDialogOpen(model),
    ClickedConfirmDelete: () =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, {
            deletedCount: count => count + 1,
          }),
        }),
        foldDialogClose,
      ]),
    GotDialogMessage: ({ message: dialogMessage }) =>
      foldDialog(model, dialogMessage),
  })

type Options = Readonly<{
  variant?: Dialog.Variant
  side?: Dialog.Side
  showCloseButton?: boolean
  className?: string
  backdropClassName?: string
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        h.button(
          [h.OnClick(Message.ClickedDeleteConversation())],
          ['Delete conversation'],
        ),
        h.p([], [`Deleted ${model.deletedCount} conversations`]),
        h.submodel({
          slotId: model.dialog.id,
          model: model.dialog,
          view: Dialog.view,
          viewInputs: {
            hasDescription: true,
            toContent: ({ title, description, closeButton }) => [
              Dialog.header(
                {
                  children: [
                    Dialog.title(
                      { attributes: title, children: ['Delete conversation?'] },
                      h,
                    ),
                    Dialog.description(
                      {
                        attributes: description,
                        children: ['The chat with Ana is removed for you.'],
                      },
                      h,
                    ),
                  ],
                },
                h,
              ),
              Dialog.footer(
                {
                  children: [
                    Dialog.closeButton(
                      { attributes: closeButton, children: ['Cancel'] },
                      h,
                    ),
                    h.button(
                      [h.OnClick(Message.ClickedConfirmDelete())],
                      ['Delete'],
                    ),
                  ],
                },
                h,
              ),
            ],
            ...options,
          },
          toParentMessage: message => Message.GotDialogMessage({ message }),
        }),
      ],
    )

const initialModel = (isAnimated = false): Model => ({
  dialog: Dialog.init({ id: 'delete-chat', isAnimated }),
  deletedCount: 0,
})

const trigger = role('button', { name: 'Delete conversation' })
const cancel = role('button', { name: 'Cancel' })
const confirm = role('button', { name: 'Delete' })
const closeIcon = role('button', { name: 'Close' })
const nativeDialog = selector('dialog')
const backdrop = selector('[data-slot="dialog-overlay"]')
const panel = selector('#delete-chat-panel')

const shown = () =>
  Command.resolve(Dialog.ShowDialog, Dialog.Message.SucceededShowDialog())
const acquired = () =>
  Mount.resolve(
    Dialog.AcquireResources,
    Dialog.Message.SucceededAcquireResources(),
  )
const closed = () =>
  Command.resolve(Dialog.CloseDialog, Dialog.Message.CompletedCloseDialog())
const released = () => Mount.expectEnded(Dialog.AcquireResources)

const open = () => [click(trigger), shown(), acquired()] as const

const paintedAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation }),
  )

const paintedAfterOpening = () =>
  Command.resolveAll(
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
  )

const settledAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation }),
  )

describe('Dialog', () => {
  test('renders only the native dialog element while closed', () => {
    scene(
      { update, view: view() },
      given(initialModel()),
      expect(nativeDialog).toExist(),
      expect(nativeDialog).not.toHaveAttr('data-open'),
      expect(backdrop).not.toExist(),
      expect(panel).not.toExist(),
    )
  })

  test("opening renders Foldkit's attributes and the Mira dialog classes", () => {
    scene(
      { update, view: view() },
      given(initialModel()),
      ...open(),
      expect(nativeDialog).toHaveAttr('data-open', ''),
      expect(nativeDialog).toHaveAttr('aria-modal', 'true'),
      expect(nativeDialog).toHaveAttr(
        'aria-labelledby',
        'delete-chat-dialog-title',
      ),
      expect(nativeDialog).toHaveAttr(
        'aria-describedby',
        'delete-chat-dialog-description',
      ),
      expect(backdrop).toHaveClass('bg-black/80'),
      expect(backdrop).toHaveClass('fixed'),
      expect(backdrop).toHaveClass('supports-backdrop-filter:backdrop-blur-xs'),
      expect(panel).toHaveClass('rounded-xl'),
      expect(panel).toHaveClass('bg-popover'),
      expect(panel).toHaveClass('-translate-y-1/2'),
      expect(panel).toHaveClass('sm:max-w-sm'),
      expect(panel).toHaveAttr('data-variant', 'dialog'),
      expect(selector('#delete-chat-dialog-title')).toHaveText(
        'Delete conversation?',
      ),
      expect(selector('#delete-chat-dialog-title')).toHaveClass('text-sm'),
      expect(selector('#delete-chat-dialog-description')).toHaveClass(
        'text-muted-foreground',
      ),
    )
  })

  test('the close button is a ghost icon button that closes the dialog', () => {
    scene(
      { update, view: view() },
      given(initialModel()),
      ...open(),
      expect(closeIcon).toHaveAttr('type', 'button'),
      expect(closeIcon).toHaveClass('size-6'),
      expect(closeIcon).toHaveClass('absolute'),
      expect(closeIcon).toHaveClass('top-2'),
      click(closeIcon),
      closed(),
      released(),
      expect(nativeDialog).not.toHaveAttr('data-open'),
      expect(panel).not.toExist(),
    )
  })

  test('the close button can be left out', () => {
    scene(
      { update, view: view({ showCloseButton: false }) },
      given(initialModel()),
      ...open(),
      expect(closeIcon).not.toExist(),
      expect(cancel).toExist(),
    )
  })

  test('the closeButton bundle on Cancel closes without a Message of ours', () => {
    scene(
      { update, view: view() },
      given(initialModel()),
      ...open(),
      click(cancel),
      closed(),
      released(),
      expect(panel).not.toExist(),
      expect(text('Deleted 0 conversations')).toExist(),
    )
  })

  test("a button of the parent's own dispatches the parent's Message", () => {
    scene(
      { update, view: view() },
      given(initialModel()),
      ...open(),
      click(confirm),
      closed(),
      released(),
      expect(text('Deleted 1 conversations')).toExist(),
      expect(panel).not.toExist(),
    )
  })

  test('the footer stacks on a phone and aligns right from sm', () => {
    scene(
      { update, view: view() },
      given(initialModel()),
      ...open(),
      expect(selector('[data-slot="dialog-footer"]')).toHaveClass(
        'flex-col-reverse',
      ),
      expect(selector('[data-slot="dialog-footer"]')).toHaveClass(
        'sm:justify-end',
      ),
      expect(selector('[data-slot="dialog-header"]')).toHaveClass('gap-1'),
    )
  })

  test('the sheet pins the panel to a side and slides from it', () => {
    scene(
      { update, view: view({ variant: 'sheet' }) },
      given(initialModel()),
      ...open(),
      expect(panel).toHaveAttr('data-variant', 'sheet'),
      expect(panel).toHaveAttr('data-side', 'right'),
      expect(panel).toHaveClass('inset-y-0'),
      expect(panel).toHaveClass('right-0'),
      expect(panel).toHaveClass('w-3/4'),
      expect(panel).toHaveClass('border-l'),
      expect(panel).toHaveClass('data-closed:translate-x-10'),
      expect(panel).toHaveClass('duration-200'),
      expect(panel).not.toHaveClass('rounded-xl'),
      expect(closeIcon).toHaveClass('top-4'),
      expect(closeIcon).toHaveClass('right-4'),
    )
  })

  test('the sheet can open from the left', () => {
    scene(
      { update, view: view({ variant: 'sheet', side: 'left' }) },
      given(initialModel()),
      ...open(),
      expect(panel).toHaveAttr('data-side', 'left'),
      expect(panel).toHaveClass('left-0'),
      expect(panel).toHaveClass('border-r'),
      expect(panel).toHaveClass('data-closed:-translate-x-10'),
      expect(panel).not.toHaveClass('right-0'),
    )
  })

  test("the consumer's classNames win over the defaults", () => {
    scene(
      {
        update,
        view: view({
          className: 'sm:max-w-md',
          backdropClassName: 'bg-black/50',
        }),
      },
      given(initialModel()),
      ...open(),
      expect(panel).toHaveClass('sm:max-w-md'),
      expect(panel).not.toHaveClass('sm:max-w-sm'),
      expect(backdrop).toHaveClass('bg-black/50'),
      expect(backdrop).not.toHaveClass('bg-black/80'),
    )
  })

  test('animated, it carries the lifecycle hooks through enter', () => {
    scene(
      { update, view: view() },
      given(initialModel(true)),
      click(trigger),
      shown(),
      acquired(),
      expect(panel).toHaveAttr('data-closed', ''),
      expect(panel).toHaveAttr('data-enter', ''),
      expect(panel).toHaveAttr('data-transition', ''),
      expect(backdrop).toHaveAttr('data-closed', ''),
      expect(panel).toHaveClass('data-closed:scale-95'),
      expect(panel).toHaveClass('data-closed:opacity-0'),
      expect(backdrop).toHaveClass('data-closed:opacity-0'),
      paintedAfterOpening(),
      expect(panel).not.toHaveAttr('data-closed'),
      expect(panel).toHaveAttr('data-enter', ''),
      settledAt(1),
      expect(panel).not.toHaveAttr('data-transition'),
      expect(panel).not.toHaveAttr('data-enter'),
    )
  })

  test('animated, closing plays the leave before the dialog closes', () => {
    scene(
      { update, view: view() },
      given(initialModel(true)),
      click(trigger),
      shown(),
      acquired(),
      paintedAfterOpening(),
      settledAt(1),
      click(cancel),
      expect(panel).toHaveAttr('data-leave', ''),
      expect(panel).toHaveAttr('data-transition', ''),
      paintedAt(2),
      expect(panel).toHaveAttr('data-closed', ''),
      expect(panel).toHaveAttr('data-leave', ''),
      settledAt(2),
      closed(),
      released(),
      expect(panel).not.toExist(),
    )
  })
})
