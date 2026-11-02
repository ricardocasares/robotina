import { Option, Schema } from 'effect'
import { describe, expect, test } from 'vitest'

import { type ChatJid, decode } from './chatJid'
import { PhoneNumber, format, fromInput, fromJid } from './phoneNumber'

const jid = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const isPhoneNumber = Schema.is(PhoneNumber)

describe('PhoneNumber', () => {
  test('accepts 5 to 15 digits', () => {
    expect(isPhoneNumber('12345')).toBe(true)
    expect(isPhoneNumber('5491112345678')).toBe(true)
    expect(isPhoneNumber('123456789012345')).toBe(true)
  })

  test('rejects fewer than 5 and more than 15 digits', () => {
    expect(isPhoneNumber('1234')).toBe(false)
    expect(isPhoneNumber('1234567890123456')).toBe(false)
  })

  test('rejects anything that is not only digits', () => {
    expect(isPhoneNumber('')).toBe(false)
    expect(isPhoneNumber('+5491112345678')).toBe(false)
    expect(isPhoneNumber('549 111 2345')).toBe(false)
    expect(isPhoneNumber('54911123abc')).toBe(false)
  })
})

describe('fromJid', () => {
  test('is the user part of a phone-number JID', () => {
    expect(fromJid(jid('5491112345678@s.whatsapp.net'))).toStrictEqual(
      Option.some('5491112345678'),
    )
  })

  test('ignores the device of the JID', () => {
    expect(fromJid(jid('5491112345678:12@s.whatsapp.net'))).toStrictEqual(
      Option.some('5491112345678'),
    )
  })

  test('is none for a LID, a group and a broadcast', () => {
    expect(fromJid(jid('123456789012345@lid'))).toStrictEqual(Option.none())
    expect(fromJid(jid('120363025246125486@g.us'))).toStrictEqual(Option.none())
    expect(fromJid(jid('status@broadcast'))).toStrictEqual(Option.none())
  })

  test('is none when the user part is not a plausible number', () => {
    expect(fromJid(jid('abc@s.whatsapp.net'))).toStrictEqual(Option.none())
    expect(fromJid(jid('12@s.whatsapp.net'))).toStrictEqual(Option.none())
  })
})

describe('fromInput', () => {
  test('reads plain digits', () => {
    expect(fromInput('5491112345678')).toStrictEqual(
      Option.some('5491112345678'),
    )
  })

  test('drops the plus, spaces, dashes, dots and parentheses', () => {
    expect(fromInput('+54 9 11 1234-5678')).toStrictEqual(
      Option.some('5491112345678'),
    )
    expect(fromInput('(549) 111.2345.678')).toStrictEqual(
      Option.some('5491112345678'),
    )
  })

  test('is none for letters, an empty string and too few or too many digits', () => {
    expect(fromInput('call me')).toStrictEqual(Option.none())
    expect(fromInput('')).toStrictEqual(Option.none())
    expect(fromInput('+ - ()')).toStrictEqual(Option.none())
    expect(fromInput('1234')).toStrictEqual(Option.none())
    expect(fromInput('1234567890123456')).toStrictEqual(Option.none())
  })
})

describe('format', () => {
  test('puts the plus back in front', () => {
    const number = Option.getOrThrow(fromInput('5491112345678'))

    expect(format(number)).toBe('+5491112345678')
  })

  test('round-trips what fromInput read', () => {
    const number = Option.getOrThrow(fromInput('+54 9 11 1234 5678'))

    expect(fromInput(format(number))).toStrictEqual(Option.some(number))
  })
})
