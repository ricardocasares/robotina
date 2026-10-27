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

import * as Animation from './animation'

const Message = defineMessageUnion({
  ClickedToggle: {},
  ClickedInside: {},
  GotAnimationMessage: { message: Animation.Message },
})
type Message = typeof Message.Type

const Model = Schema.Struct({
  animation: Animation.Model,
  insideClickCount: Schema.Number,
})
type Model = typeof Model.Type

const readAnimation = (model: Model) => Option.some(model.animation)

const writeAnimation = (model: Model, nextAnimation: Animation.Model) =>
  modifyFields(model, { animation: () => nextAnimation })

const toGotAnimationMessage = (message: Animation.Message) =>
  Message.GotAnimationMessage({ message })

const foldAnimationOutMessage = (
  outMessage: Animation.OutMessage,
  { liftCommand }: Update.FoldContext<Animation.Message, Message>,
) =>
  Animation.OutMessage.match<Update.Step<Model, Message>>(outMessage, {
    StartedLeaveAnimating: () => stepModel => ({
      model: stepModel,
      commands: [
        liftCommand(Animation.defaultLeaveCommand(stepModel.animation)),
      ],
    }),
    TransitionedOut: () => stepModel => ({ model: stepModel }),
  })

const foldAnimation = Update.foldChild({
  update: Animation.update,
  read: readAnimation,
  write: writeAnimation,
  toParentMessage: toGotAnimationMessage,
  foldOutMessage: foldAnimationOutMessage,
})

const foldAnimationToggle = Update.foldChildStep({
  update: Animation.toggle,
  read: readAnimation,
  write: writeAnimation,
  toParentMessage: toGotAnimationMessage,
  foldOutMessage: foldAnimationOutMessage,
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedToggle: () => foldAnimationToggle(model),
    ClickedInside: () => ({
      model: modifyFields(model, { insideClickCount: count => count + 1 }),
    }),
    GotAnimationMessage: ({ message }) => foldAnimation(model, message),
  })

type Options = Readonly<{
  animateSize?: boolean
  className?: string
}>

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        h.button([h.OnClick(Message.ClickedToggle())], ['Toggle']),
        h.submodel({
          slotId: model.animation.id,
          model: model.animation,
          view: Animation.view,
          viewInputs: {
            toContent: () =>
              h.button(
                [h.OnClick(Message.ClickedInside())],
                [`Inside ${model.insideClickCount}`],
              ),
            ...options,
          },
          toParentMessage: toGotAnimationMessage,
        }),
      ],
    )

const panel = selector('#panel')
const initialHidden: Model = {
  animation: Animation.init({ id: 'panel' }),
  insideClickCount: 0,
}
const initialShown: Model = {
  animation: Animation.init({ id: 'panel', isShowing: true }),
  insideClickCount: 0,
}

describe('Animation', () => {
  test('a hidden panel renders nothing', () => {
    scene(
      { update, view: view() },
      given(initialHidden),
      expect(panel).toBeAbsent(),
    )
  })

  test('a shown panel carries the Mira transition recipe', () => {
    scene(
      { update, view: view() },
      given(initialShown),
      expect(panel).toHaveClass('transition'),
      expect(panel).toHaveClass('duration-100'),
      expect(panel).toHaveClass('ease-out'),
      expect(panel).toHaveClass('data-closed:opacity-0'),
      expect(panel).toHaveClass('data-closed:scale-95'),
      expect(panel).not.toHaveAttr('data-closed'),
      expect(panel).not.toHaveAttr('data-transition'),
    )
  })

  test('content with a handler dispatches through the parent', () => {
    scene(
      { update, view: view() },
      given(initialShown),
      click(role('button', { name: 'Inside 0' })),
      expect(text('Inside 1')).toExist(),
    )
  })

  test('toggling walks the enter phases and the data hooks', () => {
    scene(
      { update, view: view() },
      given(initialHidden),
      click(role('button', { name: 'Toggle' })),
      expect(panel).toHaveAttr('data-closed'),
      expect(panel).toHaveAttr('data-enter'),
      expect(panel).toHaveAttr('data-transition'),
      Command.resolve(
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ),
      expect(panel).not.toHaveAttr('data-closed'),
      expect(panel).toHaveAttr('data-enter'),
      Command.resolve(
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 1 }),
      ),
      expect(panel).not.toHaveAttr('data-enter'),
      expect(panel).not.toHaveAttr('data-transition'),
    )
  })

  test('toggling off walks the leave phases and unmounts the panel', () => {
    scene(
      { update, view: view() },
      given(initialShown),
      click(role('button', { name: 'Toggle' })),
      expect(panel).toHaveAttr('data-leave'),
      expect(panel).not.toHaveAttr('data-closed'),
      Command.resolve(
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ),
      expect(panel).toHaveAttr('data-closed'),
      expect(panel).toHaveAttr('data-leave'),
      Command.resolve(
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 1 }),
      ),
      expect(panel).toBeAbsent(),
    )
  })

  test("the consumer's className lands after the recipe", () => {
    scene(
      { update, view: view({ className: 'duration-300' }) },
      given(initialShown),
      expect(panel).toHaveClass('duration-300'),
      expect(panel).not.toHaveClass('duration-100'),
      expect(panel).toHaveClass('ease-out'),
    )
  })

  test('animateSize keeps a hidden panel mounted and collapsed', () => {
    scene(
      { update, view: view({ animateSize: true }) },
      given(initialHidden),
      expect(panel).toHaveAttr('data-closed'),
      expect(panel).toHaveClass('transition'),
      expect(selector('div[aria-hidden="true"]')).toExist(),
    )
  })

  test('the recipe is exported for panels that animate without the view', () => {
    scene(
      {
        update,
        view: (model: Model, h: HtmlBuilder<Message>) =>
          h.p([h.Class(Animation.className({ className: 'p-2' }))], ['Notice']),
      },
      given(initialHidden),
      expect(selector('p')).toHaveClass('data-closed:scale-95'),
      expect(selector('p')).toHaveClass('p-2'),
    )
  })
})
