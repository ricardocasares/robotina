import { Duration } from 'effect'
import * as Story from 'foldkit/story'
import { describe, expect, test } from 'vitest'

import { Animation, HoverIntent } from '@foldkit/ui'

import * as HoverCard from './hoverCard'

const fromHoverIntent = (message: HoverIntent.Message): HoverCard.Message =>
  HoverCard.Message.GotHoverIntentMessage({ message })

const focusedTrigger = Story.message(
  fromHoverIntent(HoverIntent.Message.FocusedTrigger()),
)

const pressedEscape = Story.message(
  fromHoverIntent(HoverIntent.Message.PressedEscape({ source: 'Trigger' })),
)

const animated = Story.given(HoverCard.init({ id: 'card', isAnimated: true }))

const settledOpen = Story.steps(
  animated,
  focusedTrigger,
  Story.Command.resolve(
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation: 1 }),
  ),
  Story.Command.resolve(
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation: 1 }),
  ),
)

describe('HoverCard', () => {
  test('init hands the delays to HoverIntent and names the animation after the panel', () => {
    const model = HoverCard.init({
      id: 'card',
      openDelay: 100,
      closeDelay: Duration.seconds(1),
    })

    expect(model.hoverIntent.openDelay).toStrictEqual(Duration.millis(100))
    expect(model.hoverIntent.closeDelay).toStrictEqual(Duration.seconds(1))
    expect(model.animation.id).toBe('card-panel')
    expect(model.isAnimated).toBe(false)
  })

  test('opening reports Opened and leaves a plain card without a lifecycle', () => {
    Story.story(
      HoverCard.update,
      Story.given(HoverCard.init({ id: 'card' })),
      focusedTrigger,
      Story.expectOutMessage(HoverCard.OutMessage.Opened()),
      Story.model(model => {
        expect(model.hoverIntent.isOpen).toBe(true)
        expect(model.animation.transitionState).toBe('Idle')
      }),
    )
  })

  test('an animated card enters through the Animation lifecycle', () => {
    Story.story(
      HoverCard.update,
      animated,
      focusedTrigger,
      Story.expectOutMessage(HoverCard.OutMessage.Opened()),
      Story.model(model => {
        expect(model.animation.transitionState).toBe('EnterStart')
      }),
      Story.Command.resolve(
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ),
      Story.model(model => {
        expect(model.animation.transitionState).toBe('EnterAnimating')
      }),
      Story.Command.resolve(
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 1 }),
      ),
      Story.model(model => {
        expect(model.animation.transitionState).toBe('Idle')
      }),
    )
  })

  test('an animated card stays mounted until its leave settles', () => {
    Story.story(
      HoverCard.update,
      settledOpen,
      pressedEscape,
      Story.expectOutMessage(HoverCard.OutMessage.Closed()),
      Story.model(model => {
        expect(model.hoverIntent.isOpen).toBe(false)
        expect(model.animation.transitionState).toBe('LeaveStart')
      }),
      Story.Command.resolve(
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 2 }),
      ),
      Story.model(model => {
        expect(model.animation.transitionState).toBe('LeaveAnimating')
      }),
      Story.Command.resolve(
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 2 }),
      ),
      Story.model(model => {
        expect(model.animation.transitionState).toBe('Idle')
      }),
    )
  })

  test('close dismisses an open card and reports Closed', () => {
    const open = HoverCard.update(
      HoverCard.init({ id: 'card' }),
      fromHoverIntent(HoverIntent.Message.FocusedTrigger()),
    )
    const closed = HoverCard.close(open.model)

    expect(closed.model.hoverIntent.isOpen).toBe(false)
    expect(closed.outMessage).toStrictEqual(HoverCard.OutMessage.Closed())
  })

  test('close on a closed card reports nothing', () => {
    const closed = HoverCard.close(HoverCard.init({ id: 'card' }))

    expect(closed.outMessage).toBeUndefined()
  })
})
