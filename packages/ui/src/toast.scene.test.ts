import { Option, Schema } from 'effect'
import { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  Command,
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

import * as ToastKit from './toast'

const Payload = Schema.Struct({
  title: Schema.String,
  maybeDescription: Schema.Option(Schema.String),
  maybeUndoLabel: Schema.Option(Schema.String),
})

const Toast = ToastKit.make(Payload)

const Message = defineMessageUnion({
  GotToastMessage: { message: Toast.Message },
  ClickedUndo: { entryId: Schema.String },
})
type Message = typeof Message.Type

const Model = Schema.Struct({
  toast: Toast.Model,
  undoCount: Schema.Number,
  maybeLastDismissedTitle: Schema.Option(Schema.String),
})
type Model = typeof Model.Type

const foldToast = Update.foldChild({
  update: Toast.update,
  read: (model: Model) => Option.some(model.toast),
  write: (model, nextToast) => modifyFields(model, { toast: () => nextToast }),
  toParentMessage: message => Message.GotToastMessage({ message }),
  foldOutMessage: outMessage =>
    Toast.OutMessage.match<Update.Step<Model, Message>>(outMessage, {
      DismissedToast:
        ({ payload }) =>
        model => ({
          model: modifyFields(model, {
            maybeLastDismissedTitle: () => Option.some(payload.title),
          }),
        }),
    }),
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotToastMessage: ({ message: toastMessage }) =>
      foldToast(model, toastMessage),
    ClickedUndo: () => ({
      model: modifyFields(model, { undoCount: count => count + 1 }),
    }),
  })

type Entry = Readonly<{
  variant?: ToastKit.Variant
  description?: string
  undoLabel?: string
}>

const modelWith = (entries: ReadonlyArray<Entry>): Model => ({
  toast: entries.reduce(
    (toast, entry) =>
      Toast.show(toast, {
        variant: entry.variant ?? 'Info',
        payload: {
          title: 'Message deleted',
          maybeDescription: Option.fromUndefinedOr(entry.description),
          maybeUndoLabel: Option.fromUndefinedOr(entry.undoLabel),
        },
      }).model,
    Toast.init({ id: 'toast' }),
  ),
  undoCount: 0,
  maybeLastDismissedTitle: Option.none(),
})

type ViewOptions = Readonly<{
  containerClassName?: string
  entryClassName?: string
}>

const view =
  (options: ViewOptions = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        h.p(
          [],
          [
            Option.match(model.maybeLastDismissedTitle, {
              onNone: () => `Undone ${model.undoCount} times`,
              onSome: title => `Dismissed "${title}"`,
            }),
          ],
        ),
        h.submodel({
          slotId: model.toast.id,
          model: model.toast,
          view: Toast.view,
          viewInputs: {
            position: 'BottomRight',
            entryToContent: entry => ({
              title: [entry.payload.title],
              ...Option.match(entry.payload.maybeDescription, {
                onNone: () => ({}),
                onSome: description => ({ description: [description] }),
              }),
              ...Option.match(entry.payload.maybeUndoLabel, {
                onNone: () => ({}),
                onSome: label => ({
                  action: ToastKit.action(
                    {
                      onClick: Message.ClickedUndo({ entryId: entry.id }),
                      children: [label],
                    },
                    h,
                  ),
                }),
              }),
            }),
            ...options,
          },
          toParentMessage: message => Message.GotToastMessage({ message }),
        }),
      ],
    )

const container = selector('#toast')
const entry = selector('#toast-entry-0')
const close = role('button', { name: 'Dismiss notification' })

const LEAVE_TRANSITION_GENERATION = 2

describe('Toast', () => {
  test('keeps the live region in the DOM when empty', () => {
    scene(
      { update, view: view() },
      given(modelWith([])),
      expect(container).toHaveAttr('role', 'region'),
      expect(container).toHaveAttr('aria-live', 'polite'),
      expect(container).toHaveAttr('aria-label', 'Notifications'),
    )
  })

  test("the container's className reaches the container", () => {
    scene(
      { update, view: view({ containerClassName: 'gap-4' }) },
      given(modelWith([])),
      expect(container).toHaveClass('gap-4'),
    )
  })

  test('each entry carries the Mira surface and the lifecycle hooks', () => {
    scene(
      { update, view: view() },
      given(modelWith([{}])),
      expect(entry).toHaveClass('w-80'),
      expect(entry).toHaveClass('rounded-lg'),
      expect(entry).toHaveClass('bg-popover'),
      expect(entry).toHaveClass('text-popover-foreground'),
      expect(entry).toHaveClass('shadow-md'),
      expect(entry).toHaveClass('ring-foreground/10'),
      expect(entry).toHaveClass('duration-100'),
      expect(entry).toHaveClass('data-closed:opacity-0'),
      expect(entry).toHaveClass('data-closed:translate-y-2'),
      expect(entry).toHaveAttr('data-closed', ''),
      expect(entry).toHaveAttr('data-enter', ''),
    )
  })

  test("the entry's className merges with the default", () => {
    scene(
      { update, view: view({ entryClassName: 'w-96' }) },
      given(modelWith([{}])),
      expect(entry).toHaveClass('w-96'),
      expect(entry).not.toHaveClass('w-80'),
    )
  })

  test('renders the title, and the description only when given', () => {
    scene(
      { update, view: view() },
      given(modelWith([{}])),
      expect(entry).toContainText('Message deleted'),
      expect(selector('#toast-entry-0 .text-muted-foreground')).toBeAbsent(),
    )

    scene(
      { update, view: view() },
      given(modelWith([{ description: 'It will not come back.' }])),
      expect(selector('#toast-entry-0 .text-muted-foreground')).toHaveText(
        'It will not come back.',
      ),
    )
  })

  test('the variant picks its icon and Foldkit picks its role', () => {
    scene(
      { update, view: view() },
      given(modelWith([{ variant: 'Info' }])),
      expect(entry).toHaveAttr('role', 'status'),
      expect(selector('#toast-entry-0 path[d="M12 8h.01"]')).toExist(),
    )

    scene(
      { update, view: view() },
      given(modelWith([{ variant: 'Success' }])),
      expect(entry).toHaveAttr('role', 'status'),
      expect(selector('#toast-entry-0 path[d="m9 12 2 2 4-4"]')).toExist(),
    )

    scene(
      { update, view: view() },
      given(modelWith([{ variant: 'Warning' }])),
      expect(entry).toHaveAttr('role', 'alert'),
      expect(selector('#toast-entry-0 path[d="M12 17h.01"]')).toExist(),
    )

    scene(
      { update, view: view() },
      given(modelWith([{ variant: 'Error' }])),
      expect(entry).toHaveAttr('role', 'alert'),
      expect(selector('#toast-entry-0 path[d="m6 6 12 12"]')).toExist(),
    )
  })

  test('the variant icon is coloured by the entry data-variant', () => {
    scene(
      { update, view: view() },
      given(modelWith([{ variant: 'Error' }])),
      expect(entry).toHaveAttr('data-variant', 'Error'),
      expect(selector('#toast-entry-0 svg')).toHaveClass(
        'group-data-[variant=Error]/toast:text-destructive',
      ),
    )
  })

  test('the action is an extra-small button that reaches the parent', () => {
    scene(
      { update, view: view() },
      given(modelWith([{ undoLabel: 'Undo' }])),
      expect(role('button', { name: 'Undo' })).toHaveClass('h-5'),
      expect(role('button', { name: 'Undo' })).toHaveClass('border-border'),
      click(role('button', { name: 'Undo' })),
      expect(text('Undone 1 times')).toExist(),
    )
  })

  test('there is no action button unless the content has one', () => {
    scene(
      { update, view: view() },
      given(modelWith([{}])),
      expect(role('button', { name: 'Undo' })).toBeAbsent(),
    )
  })

  test('the close button is a ghost icon button', () => {
    scene(
      { update, view: view() },
      given(modelWith([{}])),
      expect(close).toHaveClass('size-5'),
      expect(close).toHaveClass('hover:bg-muted'),
      expect(close).not.toHaveClass('border-border'),
    )
  })

  test('closing leaves through the animation and reports the payload', () => {
    scene(
      { update, view: view() },
      given(modelWith([{}])),
      click(close),
      expect(entry).toHaveAttr('data-leave', ''),
      Command.resolve(
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({
          generation: LEAVE_TRANSITION_GENERATION,
        }),
      ),
      Command.resolve(
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({
          generation: LEAVE_TRANSITION_GENERATION,
        }),
      ),
      expect(entry).toBeAbsent(),
      expect(text('Dismissed "Message deleted"')).toExist(),
    )
  })
})
