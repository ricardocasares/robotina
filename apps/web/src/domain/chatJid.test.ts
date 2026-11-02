import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import {
  ChatJid,
  decode,
  isLid,
  isPhoneNumber,
  isStatusBroadcast,
  kindOf,
  serverOf,
  userOf,
} from './chatJid'

const jid = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

describe('decode', () => {
  test('accepts a phone-number, LID, group, broadcast, newsletter and bot JID', () => {
    expect(decode('5491112345678@s.whatsapp.net')).toStrictEqual(
      Option.some('5491112345678@s.whatsapp.net'),
    )
    expect(decode('123456@lid')).toStrictEqual(Option.some('123456@lid'))
    expect(decode('120363001234567890@g.us')).toStrictEqual(
      Option.some('120363001234567890@g.us'),
    )
    expect(decode('status@broadcast')).toStrictEqual(
      Option.some('status@broadcast'),
    )
    expect(decode('120363001234567890@newsletter')).toStrictEqual(
      Option.some('120363001234567890@newsletter'),
    )
    expect(decode('867051314767696@bot')).toStrictEqual(
      Option.some('867051314767696@bot'),
    )
  })

  test('strips the device and agent of a user JID', () => {
    expect(decode('5491112345678:12@s.whatsapp.net')).toStrictEqual(
      Option.some('5491112345678@s.whatsapp.net'),
    )
    expect(decode('123456:3@lid')).toStrictEqual(Option.some('123456@lid'))
  })

  test('maps the legacy c.us server', () => {
    expect(decode('5491112345678@c.us')).toStrictEqual(
      Option.some('5491112345678@s.whatsapp.net'),
    )
  })

  test('rejects anything that is not a chat address', () => {
    expect(decode('')).toStrictEqual(Option.none())
    expect(decode('nope')).toStrictEqual(Option.none())
    expect(decode('5491112345678@example.com')).toStrictEqual(Option.none())
    expect(decode('@s.whatsapp.net')).toStrictEqual(Option.none())
  })
})

describe('parts', () => {
  test('splits the user and the server', () => {
    expect(userOf(jid('5491112345678@s.whatsapp.net'))).toBe('5491112345678')
    expect(serverOf(jid('5491112345678@s.whatsapp.net'))).toBe('s.whatsapp.net')
  })

  test('tells LIDs and phone numbers apart', () => {
    expect(isLid(jid('123456@lid'))).toBe(true)
    expect(isLid(jid('5491112345678@s.whatsapp.net'))).toBe(false)
    expect(isPhoneNumber(jid('5491112345678@s.whatsapp.net'))).toBe(true)
    expect(isPhoneNumber(jid('123456@lid'))).toBe(false)
  })

  test('knows the status broadcast', () => {
    expect(isStatusBroadcast(jid('status@broadcast'))).toBe(true)
    expect(isStatusBroadcast(jid('1234@broadcast'))).toBe(false)
  })
})

describe('kindOf', () => {
  test('maps every server to a kind', () => {
    expect(kindOf(jid('5491112345678@s.whatsapp.net'))).toBe('Person')
    expect(kindOf(jid('123456@lid'))).toBe('Person')
    expect(kindOf(jid('120363001234567890@g.us'))).toBe('Group')
    expect(kindOf(jid('1234@broadcast'))).toBe('Broadcast')
    expect(kindOf(jid('120363001234567890@newsletter'))).toBe('Newsletter')
    expect(kindOf(jid('867051314767696@bot'))).toBe('Bot')
  })
})
