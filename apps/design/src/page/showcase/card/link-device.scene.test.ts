import {
  Command,
  Subscription,
  click,
  expect,
  given,
  role,
  scene,
  selector,
  text,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import {
  CopyPairingCode,
  GenerateSessionId,
  Message,
  init,
  modulesPath,
  pairingCode,
  update,
  view,
} from './link-device'

const initialModel = init()

const refreshNow = role('button', { name: 'Refresh now' })
const copy = role('button', { name: 'Copy' })
const code = selector('#link-device-code')
const countdown = selector('#link-device-countdown')
const qr = selector('#link-device-qr')
const qrPath = selector('#link-device-qr path')

const NEXT_SESSION_ID = 424_242

const shownCode = (sessionId: number): string => {
  const characters = pairingCode(sessionId)
  return `${characters.slice(0, 4)}-${characters.slice(4)}`
}

describe('Link a device card', () => {
  test('shows the QR placeholder, the pairing code, the countdown and the steps', () => {
    scene(
      { update, view },
      given(initialModel),
      expect(text('Link a device')).toExist(),
      expect(qr).toHaveAttr('role', 'img'),
      expect(qr).toHaveClass('fill-foreground'),
      expect(qr).toHaveAttr('viewBox', '0 0 21 21'),
      expect(qrPath).toHaveAttr('d', modulesPath(initialModel.sessionId)),
      expect(code).toHaveText(shownCode(initialModel.sessionId)),
      expect(countdown).toHaveAttr('aria-valuenow', '60'),
      expect(text('60s')).toExist(),
      expect(text('Open WhatsApp on your phone')).toExist(),
      expect(text('Go to Settings, then Linked devices')).toExist(),
      expect(text('Tap Link a device and scan this code')).toExist(),
      expect(copy).toHaveClass('border-border'),
      expect(refreshNow).toHaveClass('hover:bg-muted'),
    )
  })

  test('each session id has its own pairing code', () => {
    scene(
      { update, view },
      given(initialModel),
      expect(code).toHaveText(shownCode(initialModel.sessionId)),
      expect(code).not.toHaveText(shownCode(NEXT_SESSION_ID)),
    )
  })

  test('refreshing now draws a new grid and a new code and restarts the countdown', () => {
    scene(
      { update, view },
      given({ ...initialModel, secondsRemaining: 12 }),
      expect(countdown).toHaveAttr('aria-valuenow', '12'),
      click(refreshNow),
      Command.resolve(
        GenerateSessionId,
        Message.CompletedGenerateSessionId({ sessionId: NEXT_SESSION_ID }),
      ),
      expect(code).toHaveText(shownCode(NEXT_SESSION_ID)),
      expect(qrPath).toHaveAttr('d', modulesPath(NEXT_SESSION_ID)),
      expect(qrPath).not.toHaveAttr('d', modulesPath(initialModel.sessionId)),
      expect(countdown).toHaveAttr('aria-valuenow', '60'),
    )
  })

  test('each second counts the bar down', () => {
    scene(
      { update, view },
      given(initialModel),
      Subscription.emit(Message.Ticked()),
      Subscription.emit(Message.Ticked()),
      Subscription.emit(Message.Ticked()),
      expect(countdown).toHaveAttr('aria-valuenow', '57'),
      expect(text('57s')).toExist(),
    )
  })

  test('when the countdown reaches zero a new code replaces the old one', () => {
    scene(
      { update, view },
      given({ ...initialModel, secondsRemaining: 3 }),
      Subscription.emit(Message.Ticked()),
      Subscription.emit(Message.Ticked()),
      expect(countdown).toHaveAttr('aria-valuenow', '1'),
      Subscription.emit(Message.Ticked()),
      expect(countdown).toHaveAttr('aria-valuenow', '0'),
      Command.resolve(
        GenerateSessionId,
        Message.CompletedGenerateSessionId({ sessionId: NEXT_SESSION_ID }),
      ),
      expect(code).toHaveText(shownCode(NEXT_SESSION_ID)),
      expect(countdown).toHaveAttr('aria-valuenow', '60'),
    )
  })

  test('copying reports the outcome on the button', () => {
    scene(
      { update, view },
      given(initialModel),
      click(copy),
      Command.resolve(CopyPairingCode, Message.SucceededCopyPairingCode()),
      expect(role('button', { name: 'Copied' })).toExist(),
    )

    scene(
      { update, view },
      given(initialModel),
      click(copy),
      Command.resolve(CopyPairingCode, Message.FailedCopyPairingCode()),
      expect(role('button', { name: 'Copy failed' })).toExist(),
    )
  })

  test('a new code resets the copy button', () => {
    scene(
      { update, view },
      given(initialModel),
      click(copy),
      Command.resolve(CopyPairingCode, Message.SucceededCopyPairingCode()),
      click(refreshNow),
      Command.resolve(
        GenerateSessionId,
        Message.CompletedGenerateSessionId({ sessionId: NEXT_SESSION_ID }),
      ),
      expect(copy).toExist(),
    )
  })
})
