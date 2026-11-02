import { Array, Result } from 'effect'
import {
  Command,
  Subscription,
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
  type as typeInto,
  withViewInputs,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { encode } from 'uqr'
import { describe, test } from 'vitest'

import { SessionState } from '../../../domain/session'
import {
  CopyPairingCode,
  Message,
  type Model,
  OutMessage,
  RequestPairingCode,
  informConnecting,
  informPairing,
  init,
  receiveQrCode,
  update,
  view,
} from './page'

const QR_DATA = '2@ref,publicKey,identityKey,advSecret'

const TYPED_NUMBER = '+54 9 11 1234-5678'

const DIGITS = '5491112345678'

const CODE = 'WXYZ1234'

const SCAN_INSTRUCTIONS =
  'Open WhatsApp on your phone, go to Settings, Linked devices, Link a device, and scan this code.'

const sceneView = withViewInputs(view, {
  session: SessionState.Pairing({ attempt: 1 }),
})

const showingCode = receiveQrCode(init(), QR_DATA).model

const atSecond = (seconds: number): Model =>
  modifyFields(showingCode, {
    qr: qr =>
      qr._tag === 'Showing' ? { ...qr, secondsRemaining: seconds } : qr,
  })

const qrImage = role('img', { name: 'QR code to link this browser' })
const countdown = role('progressbar')
const refresh = role('button', { name: 'Refresh' })
const phoneToggle = role('button', {
  name: 'Link with phone number instead',
})
const phoneField = role('textbox', { name: 'WhatsApp number' })
const closedPhoneField = selector('[inert] #chat-link-phone-number')
const getCode = role('button', { name: 'Get code' })
const pairingCodeGroup = role('group', { name: `Pairing code ${CODE}` })

const withNumberTyped = (model: Model): Model =>
  update(model, Message.UpdatedPhoneNumber({ value: TYPED_NUMBER })).model

const requestingModel = (): Model =>
  update(withNumberTyped(init()), Message.ClickedGetCode()).model

const issuedModel = (): Model =>
  update(
    requestingModel(),
    Message.SucceededRequestPairingCode({ phoneNumber: DIGITS, code: CODE }),
  ).model

const phonePanelOpen = (model: Model): Model =>
  modifyFields(model, { isPhonePanelOpen: () => true })

describe('the QR code', () => {
  test('shows once the connection hands one out, with the instructions and a full countdown', () => {
    scene(
      { update, view: sceneView() },
      given(showingCode),
      expect(qrImage).toExist(),
      expect(text('Link Robotina to your WhatsApp')).toExist(),
      expect(text(SCAN_INSTRUCTIONS)).toExist(),
      expect(countdown).toHaveAttr('aria-valuenow', '60'),
      expect(countdown).toHaveAttr('aria-valuemax', '60'),
      expect(text('The code refreshes in')).toExist(),
      expect(text('60s')).toExist(),
      expect(refresh).toExist(),
      expect(role('status')).not.toExist(),
    )
  })

  test('is drawn from the code: one square per dark module, sized by the matrix', () => {
    const { size, data } = encode(QR_DATA, { ecc: 'M', border: 0 })
    const squares = Array.flatMap(data, (row, y) =>
      Array.filterMap(row, (isDark, x) =>
        isDark ? Result.succeed(`M${x} ${y}h1v1h-1z`) : Result.failVoid,
      ),
    )

    scene(
      { update, view: sceneView() },
      given(showingCode),
      expect(qrImage).toHaveAttr('viewBox', `0 0 ${size} ${size}`),
      expect(qrImage).toHaveAttr('shape-rendering', 'crispEdges'),
      expect(selector('svg[role="img"] path')).toHaveClass('fill-black'),
      expect(selector('svg[role="img"] path')).toHaveAttr(
        'd',
        Array.join(squares, ''),
      ),
    )
  })

  test('draws the next code in its place, with a countdown of twenty seconds', () => {
    const next = receiveQrCode(atSecond(7), 'a different code').model
    const { size } = encode('a different code', { ecc: 'M', border: 0 })

    scene(
      { update, view: sceneView() },
      given(next),
      expect(qrImage).toHaveAttr('viewBox', `0 0 ${size} ${size}`),
      expect(countdown).toHaveAttr('aria-valuemax', '20'),
      expect(countdown).toHaveAttr('aria-valuenow', '20'),
    )
  })

  test('waits with a spinner until the first code arrives', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(role('status', { name: 'Getting a code' })).toExist(),
      expect(text('Getting a code from WhatsApp…')).toExist(),
      expect(qrImage).not.toExist(),
      expect(countdown).not.toExist(),
      expect(refresh).not.toExist(),
      expect(phoneToggle).toExist(),
    )
  })
})

describe('the countdown', () => {
  test('moves a second with every tick', () => {
    scene(
      { update, view: sceneView() },
      given(atSecond(2)),
      expect(countdown).toHaveAttr('aria-valuenow', '2'),
      expect(text('2s')).toExist(),
      Subscription.emit(Message.Ticked()),
      expect(countdown).toHaveAttr('aria-valuenow', '1'),
      expect(text('1s')).toExist(),
      expect(text('Getting a new code…')).not.toExist(),
    )
  })

  test('is empty at zero and says the next code is on its way', () => {
    scene(
      { update, view: sceneView() },
      given(atSecond(1)),
      Subscription.emit(Message.Ticked()),
      expect(countdown).toHaveAttr('aria-valuenow', '0'),
      expect(text('0s')).toExist(),
      expect(text('Getting a new code…')).toExist(),
      Subscription.emit(Message.Ticked()),
      expect(countdown).toHaveAttr('aria-valuenow', '0'),
      expect(qrImage).toExist(),
    )
  })

  test('starts over with the next code', () => {
    scene(
      { update, view: sceneView() },
      given(atSecond(0)),
      expect(text('Getting a new code…')).toExist(),
      given(receiveQrCode(atSecond(0), 'next').model),
      expect(countdown).toHaveAttr('aria-valuenow', '20'),
      expect(text('Getting a new code…')).not.toExist(),
    )
  })
})

describe('Refresh', () => {
  test('asks the parent for a new connection', () => {
    scene(
      { update, view: sceneView() },
      given(showingCode),
      click(refresh),
      expectOutMessage(OutMessage.RequestedRefresh()),
    )
  })

  test('puts the page back to waiting once the parent starts the attempt', () => {
    scene(
      {
        update,
        view: sceneView({ session: SessionState.Connecting({ attempt: 2 }) }),
      },
      given(informConnecting(showingCode).model),
      expect(qrImage).not.toExist(),
      expect(role('status', { name: 'Connecting…' })).toExist(),
      expect(text('Connecting…')).toExist(),
      expect(refresh).not.toExist(),
    )
  })
})

describe('the phone number panel', () => {
  test('starts closed and opens from its button', () => {
    scene(
      { update, view: sceneView() },
      given(showingCode),
      expect(phoneToggle).toHaveAttr('aria-expanded', 'false'),
      expect(closedPhoneField).toExist(),
      click(phoneToggle),
      expect(phoneToggle).toHaveAttr('aria-expanded', 'true'),
      expect(closedPhoneField).not.toExist(),
      expect(phoneField).toExist(),
      expect(text('+')).toExist(),
      expect(
        text(
          'The number your phone is registered with, with the country code.',
        ),
      ).toExist(),
      click(phoneToggle),
      expect(phoneToggle).toHaveAttr('aria-expanded', 'false'),
      expect(closedPhoneField).toExist(),
    )
  })

  test('gets a code only for a valid number', () => {
    scene(
      { update, view: sceneView() },
      given(phonePanelOpen(showingCode)),
      expect(getCode).toBeDisabled(),
      typeInto(phoneField, '123'),
      expect(text('Use 7 to 15 digits, with the country code.')).toExist(),
      expect(getCode).toBeDisabled(),
      typeInto(phoneField, TYPED_NUMBER),
      expect(text('Use 7 to 15 digits, with the country code.')).not.toExist(),
      expect(getCode).toBeEnabled(),
    )
  })

  test('asks for the number when the field is emptied', () => {
    scene(
      { update, view: sceneView() },
      given(phonePanelOpen(showingCode)),
      typeInto(phoneField, '5'),
      typeInto(phoneField, ''),
      expect(text('Enter the number your WhatsApp account uses.')).toExist(),
      expect(getCode).toBeDisabled(),
    )
  })

  test('requests the code for the digits, then shows it in eight boxes', () => {
    scene(
      { update, view: sceneView() },
      given(phonePanelOpen(showingCode)),
      typeInto(phoneField, TYPED_NUMBER),
      click(getCode),
      Command.expectExact(RequestPairingCode({ phoneNumber: DIGITS })),
      expect(role('button', { name: /Requesting/ })).toBeDisabled(),
      expect(getCode).not.toExist(),
      expect(pairingCodeGroup).not.toExist(),
      Command.resolve(
        RequestPairingCode,
        Message.SucceededRequestPairingCode({
          phoneNumber: DIGITS,
          code: CODE,
        }),
      ),
      expect(pairingCodeGroup).toExist(),
      expectAll(all.selector('kbd')).toHaveCount(8),
      expect(
        text(
          `Enter this code in WhatsApp on +${DIGITS}: Linked devices, Link with phone number.`,
        ),
      ).toExist(),
      expect(role('button', { name: 'Copy' })).toExist(),
      expect(getCode).toBeEnabled(),
    )
  })

  test('puts a dash between the two halves of the code', () => {
    scene(
      { update, view: sceneView() },
      given(phonePanelOpen(issuedModel())),
      expect(selector('[aria-label="Pairing code WXYZ1234"]')).toContainText(
        'WXYZ-1234',
      ),
    )
  })

  test('copies the code and says so', () => {
    scene(
      { update, view: sceneView() },
      given(phonePanelOpen(issuedModel())),
      click(role('button', { name: 'Copy' })),
      Command.expectExact(CopyPairingCode({ code: CODE })),
      Command.resolve(CopyPairingCode, Message.SucceededCopyPairingCode()),
      expect(role('button', { name: 'Copied' })).toExist(),
    )
  })

  test('says when the copy failed', () => {
    scene(
      { update, view: sceneView() },
      given(phonePanelOpen(issuedModel())),
      click(role('button', { name: 'Copy' })),
      Command.resolve(CopyPairingCode, Message.FailedCopyPairingCode()),
      expect(role('button', { name: 'Copy failed' })).toExist(),
    )
  })

  test('shows why the code was refused, and offers to ask again', () => {
    scene(
      { update, view: sceneView() },
      given(phonePanelOpen(withNumberTyped(showingCode))),
      click(getCode),
      Command.resolve(
        RequestPairingCode,
        Message.FailedRequestPairingCode({
          phoneNumber: DIGITS,
          reason: 'Not ready to pair yet. Refresh and try again.',
        }),
      ),
      expect(text('Not ready to pair yet. Refresh and try again.')).toHaveClass(
        'text-destructive',
      ),
      expect(getCode).toBeEnabled(),
      click(getCode),
      Command.expectExact(RequestPairingCode({ phoneNumber: DIGITS })),
      Command.resolve(
        RequestPairingCode,
        Message.SucceededRequestPairingCode({
          phoneNumber: DIGITS,
          code: CODE,
        }),
      ),
      expect(pairingCodeGroup).toExist(),
      expect(
        text('Not ready to pair yet. Refresh and try again.'),
      ).not.toExist(),
    )
  })

  test('renews the code when the connection restarts and pairs again', () => {
    const renewing = informConnecting(phonePanelOpen(issuedModel())).model

    scene(
      {
        update,
        view: sceneView({ session: SessionState.Connecting({ attempt: 2 }) }),
      },
      given(renewing),
      expect(text('Getting a new code…')).toExist(),
      expect(pairingCodeGroup).not.toExist(),
      expect(getCode).toBeDisabled(),
      given(informPairing(renewing).model),
      expect(role('button', { name: /Requesting/ })).toExist(),
    )
  })
})

describe('the session', () => {
  test('the code expired: says so and offers Refresh', () => {
    scene(
      {
        update,
        view: sceneView({ session: SessionState.Expired({ attempt: 1 }) }),
      },
      given(showingCode),
      expect(text('The code expired. Get a new one.')).toExist(),
      expect(qrImage).not.toExist(),
      expect(countdown).not.toExist(),
      expect(refresh).toExist(),
      click(refresh),
      expectOutMessage(OutMessage.RequestedRefresh()),
    )
  })

  test('the connection failed: gives the reason and offers Try again', () => {
    scene(
      {
        update,
        view: sceneView({
          session: SessionState.Failed({ attempt: 1, reason: 'no network' }),
        }),
      },
      given(init()),
      expect(text('Could not connect: no network')).toExist(),
      expect(role('button', { name: 'Try again' })).toExist(),
      expect(qrImage).not.toExist(),
      click(role('button', { name: 'Try again' })),
      expectOutMessage(OutMessage.RequestedRefresh()),
    )
  })

  test('another client took over: offers Reconnect', () => {
    scene(
      {
        update,
        view: sceneView({ session: SessionState.Replaced({ attempt: 1 }) }),
      },
      given(init()),
      expect(
        text(
          'WhatsApp is open in another browser or app. Reconnect to use it here.',
        ),
      ).toExist(),
      expect(role('button', { name: 'Reconnect' })).toExist(),
      click(role('button', { name: 'Reconnect' })),
      expectOutMessage(OutMessage.RequestedRefresh()),
    )
  })

  test('waiting to reconnect: says so and has no button to press', () => {
    scene(
      {
        update,
        view: sceneView({
          session: SessionState.Reconnecting({
            attempt: 1,
            code: 428,
            reason: 'closed',
          }),
        }),
      },
      given(showingCode),
      expect(text('Reconnecting…')).toExist(),
      expect(qrImage).not.toExist(),
      expect(refresh).not.toExist(),
      expect(role('button', { name: 'Reconnect' })).not.toExist(),
    )
  })

  test.each([
    ['connecting', SessionState.Connecting({ attempt: 1 }), 'Connecting…'],
    ['opening', SessionState.Opening({ attempt: 1 }), 'Logging in…'],
    ['idle', SessionState.Idle(), 'Not connected'],
    ['logged out', SessionState.LoggedOut(), 'Logged out'],
  ])('%s: a spinner and one line saying so', (_, session, line) => {
    scene(
      { update, view: sceneView({ session }) },
      given(init()),
      expect(role('status', { name: line })).toExist(),
      expect(text(line)).toExist(),
      expect(qrImage).not.toExist(),
      expect(refresh).not.toExist(),
    )
  })

  test('the title is always there', () => {
    scene(
      { update, view: sceneView({ session: SessionState.LoggedOut() }) },
      given(init()),
      expect(text('Link Robotina to your WhatsApp')).toExist(),
    )
  })
})
