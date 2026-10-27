import {
  Command,
  Subscription,
  click,
  expect,
  given,
  role,
  scene,
  text,
  type as typeInto,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import { Tabs } from '@robotina/ui'

import {
  CopyPairingCode,
  GenerateSessionId,
  Message,
  init,
  update,
  view,
} from './login'

const focusedTab = Command.resolve(
  Tabs.FocusTab,
  Tabs.Message.CompletedFocusTab(),
)

const qrCode = role('img', { name: 'QR code to link this browser' })
const countdown = role('progressbar')
const refresh = role('button', { name: 'Refresh' })
const pairingTab = role('tab', { name: 'Pairing code' })
const phoneField = role('textbox', { name: 'WhatsApp number' })
const getCode = role('button', { name: 'Get code' })
const pairingCode = role('group', { name: /^Pairing code [A-Z2-9]{8}$/ })
const whyLink = role('button', { name: 'Why do I need to link?' })

const initialModel = init()

const expiringModel = modifyFields(initialModel, {
  secondsRemaining: () => 2,
})

describe('Link device', () => {
  test('the first render offers a QR code with a full countdown', () => {
    scene(
      { update, view },
      given(initialModel),
      expect(
        role('heading', { name: 'Link Robotina to your WhatsApp' }),
      ).toExist(),
      expect(
        text('Everything runs in your browser.', { exact: false }),
      ).toExist(),
      expect(role('tab', { name: 'QR code' })).toHaveAttr(
        'aria-selected',
        'true',
      ),
      expect(pairingTab).toHaveAttr('aria-selected', 'false'),
      expect(qrCode).toHaveAttr('data-session', '48213907'),
      expect(countdown).toHaveAttr('aria-valuenow', '60'),
      expect(refresh).toExist(),
      expect(phoneField).toBeAbsent(),
      expect(whyLink).toExist(),
    )
  })

  test('the side panel lists the three steps and the Beta badge', () => {
    scene(
      { update, view },
      given(initialModel),
      expect(text('Beta')).toExist(),
      expect(text('Open WhatsApp on your phone')).toExist(),
      expect(text('Tap Link a device')).toExist(),
      expect(text('Wait while your chats sync')).toExist(),
    )
  })

  test('every tick moves the countdown by a second', () => {
    scene(
      { update, view },
      given(expiringModel),
      expect(countdown).toHaveAttr('aria-valuenow', '2'),
      Subscription.emit(Message.Ticked()),
      expect(countdown).toHaveAttr('aria-valuenow', '1'),
    )
  })

  test('at zero the QR code is replaced and the countdown starts over', () => {
    scene(
      { update, view },
      given(modifyFields(initialModel, { secondsRemaining: () => 1 })),
      Subscription.emit(Message.Ticked()),
      Command.expectExact(GenerateSessionId()),
      expect(countdown).toHaveAttr('aria-valuenow', '0'),
      Command.resolve(
        GenerateSessionId,
        Message.CompletedGenerateSessionId({ sessionId: 7_301 }),
      ),
      expect(qrCode).toHaveAttr('data-session', '7301'),
      expect(countdown).toHaveAttr('aria-valuenow', '60'),
    )
  })

  test('Refresh swaps the QR code before the countdown ends', () => {
    scene(
      { update, view },
      given(expiringModel),
      click(refresh),
      Command.resolve(
        GenerateSessionId,
        Message.CompletedGenerateSessionId({ sessionId: 99 }),
      ),
      expect(qrCode).toHaveAttr('data-session', '99'),
      expect(countdown).toHaveAttr('aria-valuenow', '60'),
    )
  })

  test('the pairing tab validates the number, then shows a copyable code', () => {
    scene(
      { update, view },
      given(initialModel),
      click(pairingTab),
      focusedTab,
      expect(pairingTab).toHaveAttr('aria-selected', 'true'),
      expect(qrCode).toBeAbsent(),
      expect(phoneField).toExist(),
      expect(text('+55')).toExist(),
      expect(getCode).toBeDisabled(),
      typeInto(phoneField, '119'),
      expect(text('Use 10 or 11 digits, with no spaces.')).toExist(),
      expect(getCode).toBeDisabled(),
      typeInto(phoneField, '11912345678'),
      expect(getCode).toBeEnabled(),
      expect(pairingCode).toBeAbsent(),
      click(getCode),
      expect(pairingCode).toExist(),
      click(role('button', { name: 'Copy' })),
      Command.resolve(CopyPairingCode, Message.SucceededCopyPairingCode()),
      expect(role('button', { name: 'Copied' })).toExist(),
    )
  })

  test('a failed copy says so', () => {
    scene(
      { update, view },
      given(initialModel),
      click(pairingTab),
      focusedTab,
      typeInto(phoneField, '11912345678'),
      click(getCode),
      click(role('button', { name: 'Copy' })),
      Command.resolve(CopyPairingCode, Message.FailedCopyPairingCode()),
      expect(role('button', { name: 'Copy failed' })).toExist(),
    )
  })

  test('the footer link explains why linking is needed', () => {
    scene(
      { update, view },
      given(initialModel),
      expect(whyLink).toHaveAttr('aria-expanded', 'false'),
      expect(
        text('Robotina keeps no copy on a server.', { exact: false }),
      ).toBeAbsent(),
      click(whyLink),
      expect(whyLink).toHaveAttr('aria-expanded', 'true'),
      expect(
        text('Robotina keeps no copy on a server.', { exact: false }),
      ).toExist(),
    )
  })
})
