import { Option, Schema } from 'effect'

import { type ChatJid, isPhoneNumber, userOf } from './chatJid'

/**
 * A phone number as WhatsApp carries it: the E.164 digits without the plus.
 * It comes from a `s.whatsapp.net` JID or from what a person typed, and is
 * shown with the plus back in front.
 */

const PHONE_NUMBER_PATTERN = /^\d{5,15}$/

export const PhoneNumber = Schema.String.check(
  Schema.isPattern(PHONE_NUMBER_PATTERN),
).pipe(Schema.brand('PhoneNumber'))
export type PhoneNumber = typeof PhoneNumber.Type

const isPhoneNumberString = Schema.is(PhoneNumber)

const toPhoneNumber = (digits: string): Option.Option<PhoneNumber> =>
  isPhoneNumberString(digits) ? Option.some(digits) : Option.none()

/** The number behind a phone-number JID; `None` for a LID, a group or anything else. */
export const fromJid = (jid: ChatJid): Option.Option<PhoneNumber> =>
  isPhoneNumber(jid) ? toPhoneNumber(userOf(jid)) : Option.none()

/** What a person typed, with the plus, spaces, dashes, dots and parentheses dropped. */
export const fromInput = (raw: string): Option.Option<PhoneNumber> =>
  toPhoneNumber(raw.replace(/[\s+\-.()]/g, ''))

export const format = (phoneNumber: PhoneNumber): string => `+${phoneNumber}`
