import {
  click,
  expect,
  given,
  role,
  scene,
  selector,
  text,
  type,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { init, update, view } from './account-access'

const passphrase = selector('#account-access-passphrase')
const confirmation = selector('#account-access-confirmation')
const reveal = role('button', { name: 'Show passphrase' })
const change = role('button', { name: 'Change passphrase' })
const passphraseError = selector('#account-access-passphrase-error')

describe('account access card', () => {
  test('renders the fields, a disabled change button and the device count', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Account access')).toExist(),
      expect(passphrase).toHaveAttr('type', 'password'),
      expect(confirmation).toHaveAttr('type', 'password'),
      expect(reveal).toExist(),
      expect(change).toBeDisabled(),
      expect(passphraseError).toBeAbsent(),
      expect(text('Signed in devices: 3')).toExist(),
      expect(role('button', { name: 'Review devices' })).toExist(),
    )
  })

  test('a short passphrase shows the length error', () => {
    scene(
      { update, view },
      given(init()),
      type(passphrase, 'short1'),
      expect(passphraseError).toHaveText('Use at least 12 characters.'),
      expect(passphrase).toHaveAttr('data-invalid', ''),
      expect(change).toBeDisabled(),
    )
  })

  test('a long passphrase without a digit shows the digit error', () => {
    scene(
      { update, view },
      given(init()),
      type(passphrase, 'correct horse battery'),
      expect(passphraseError).toHaveText('Include at least one digit.'),
    )
  })

  test('differing confirmations show an alert and keep the button disabled', () => {
    scene(
      { update, view },
      given(init()),
      type(passphrase, 'correct horse 42'),
      type(confirmation, 'correct horse 43'),
      expect(text('The passphrases differ')).toExist(),
      expect(confirmation).toHaveAttr('data-invalid', ''),
      expect(change).toBeDisabled(),
    )
  })

  test('matching valid passphrases enable the change button and changing resets the form', () => {
    scene(
      { update, view },
      given(init()),
      type(passphrase, 'correct horse 42'),
      type(confirmation, 'correct horse 42'),
      expect(text('The passphrases differ')).toBeAbsent(),
      expect(change).toBeEnabled(),
      click(change),
      expect(text('Passphrase changed')).toExist(),
      expect(passphrase).toHaveValue(''),
      expect(change).toBeDisabled(),
    )
  })

  test('the reveal button swaps both fields between password and text', () => {
    scene(
      { update, view },
      given(init()),
      click(reveal),
      expect(passphrase).toHaveAttr('type', 'text'),
      expect(confirmation).toHaveAttr('type', 'text'),
      expect(role('button', { name: 'Hide passphrase' })).toExist(),
      click(role('button', { name: 'Hide passphrase' })),
      expect(passphrase).toHaveAttr('type', 'password'),
    )
  })

  test('reviewing devices lists them', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Chrome on MacBook Pro')).toBeAbsent(),
      click(role('button', { name: 'Review devices' })),
      expect(text('Chrome on MacBook Pro')).toExist(),
      expect(text('Active now')).toExist(),
      click(role('button', { name: 'Hide devices' })),
      expect(text('Chrome on MacBook Pro')).toBeAbsent(),
    )
  })
})
