import {
  Command,
  Mount,
  click,
  expect,
  focus,
  given,
  role,
  scene,
  selector,
  text,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { Animation } from '@foldkit/ui'
import { HoverCard } from '@whatsabi/ui'

import { init, update, view } from './contact-hover-card'

const acknowledgeAnchor = Mount.resolve(
  HoverCard.AnchorHoverCard,
  HoverCard.Message.CompletedAnchorHoverCard(),
)

const paintedAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation }),
  )

const settledAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation }),
  )

const ana = role('button', { name: 'Ana Souza' })
const marcos = role('button', { name: 'Marcos Lima' })
const anaPanel = selector('#contact-card-ana-panel')
const marcosPanel = selector('#contact-card-marcos-panel')
const openChat = role('button', { name: 'Open chat' })
const lastOpened = selector('#contact-hover-card-last-opened')

describe('Contact hover card', () => {
  test('lists three contacts with their status and no card open', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Contacts')).toExist(),
      expect(ana).toHaveAttr('aria-expanded', 'false'),
      expect(marcos).toExist(),
      expect(role('button', { name: 'Beatriz Costa' })).toExist(),
      expect(text('Available')).toExist(),
      expect(text('At the gym')).toExist(),
      expect(text('In a meeting until 3 pm')).toExist(),
      expect(anaPanel).toBeAbsent(),
      expect(lastOpened).toHaveText('No chat opened yet.'),
    )
  })

  test('focusing a name opens its card with the phone, last message and last seen', () => {
    scene(
      { update, view },
      given(init()),
      focus(marcos),
      acknowledgeAnchor,
      paintedAt(1),
      settledAt(1),
      expect(marcosPanel).toExist(),
      expect(marcosPanel).toContainText('+351 912 345 678'),
      expect(marcosPanel).toContainText(
        'Sent you the invoice, check your email.',
      ),
      expect(marcosPanel).toContainText('last seen 12 minutes ago'),
      expect(marcos).toHaveAttr('aria-expanded', 'true'),
      expect(openChat).toHaveClass('bg-primary'),
      expect(anaPanel).toBeAbsent(),
    )
  })

  test('Open chat records which chat was opened and closes the card', () => {
    scene(
      { update, view },
      given(init()),
      focus(ana),
      acknowledgeAnchor,
      paintedAt(1),
      settledAt(1),
      click(openChat),
      paintedAt(2),
      settledAt(2),
      Mount.expectEnded(HoverCard.AnchorHoverCard),
      expect(anaPanel).toBeAbsent(),
      expect(lastOpened).toHaveText('Last opened the chat with Ana Souza.'),
    )
  })
})
