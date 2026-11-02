import { Option, Schema, String, pipe } from 'effect'

import type { AppState, HistorySync } from '@robotina/whatsapp'

import { ChatJid, decode, isLid, isPhoneNumber, userOf } from './chatJid'
import { PhoneNumber, format, fromJid as fromPhoneJid } from './phoneNumber'

/**
 * What the phone knows about a person, and which name to show for them: the
 * address-book name when the phone has one, else the name they chose for
 * themselves, else a business's verified name, else the number.
 */

export const Contact = Schema.Struct({
  jid: ChatJid,
  maybeLid: Schema.Option(ChatJid),
  maybePhoneNumber: Schema.Option(PhoneNumber),
  maybeSavedName: Schema.Option(Schema.String),
  maybePushName: Schema.Option(Schema.String),
  maybeVerifiedName: Schema.Option(Schema.String),
})
export type Contact = typeof Contact.Type

export const displayName = (contact: Contact): string =>
  Option.getOrElse(
    contact.maybeSavedName.pipe(
      Option.orElse(() => contact.maybePushName),
      Option.orElse(() => contact.maybeVerifiedName),
      Option.orElse(() => Option.map(contact.maybePhoneNumber, format)),
    ),
    () => userOf(contact.jid),
  )

const nonEmpty = (value: string | undefined): Option.Option<string> =>
  pipe(Option.fromNullishOr(value), Option.filter(String.isNonEmpty))

const decodeOptional = (raw: string | undefined): Option.Option<ChatJid> =>
  pipe(Option.fromNullishOr(raw), Option.flatMap(decode))

type Identity = Pick<Contact, 'jid' | 'maybeLid' | 'maybePhoneNumber'>

/**
 * Which JID a contact is filed under and what it knows about itself: the
 * phone-number JID when any of the identities is one, else the id. A LID id
 * is the contact's LID.
 */
const identityOf = (
  id: ChatJid,
  maybeKnownLid: Option.Option<ChatJid>,
  maybeKnownPhoneJid: Option.Option<ChatJid>,
): Identity => {
  const maybeLid = Option.firstSomeOf([
    Option.liftPredicate(id, isLid),
    Option.filter(maybeKnownLid, isLid),
  ])
  const maybePhoneJid = Option.firstSomeOf([
    Option.liftPredicate(id, isPhoneNumber),
    Option.filter(maybeKnownPhoneJid, isPhoneNumber),
  ])

  return {
    jid: Option.getOrElse(maybePhoneJid, () => id),
    maybeLid,
    maybePhoneNumber: Option.flatMap(maybePhoneJid, fromPhoneJid),
  }
}

/** A contact we only know the JID of, such as a sender seen in a message. */
export const fromJid = (jid: ChatJid): Contact => ({
  ...identityOf(jid, Option.none(), Option.none()),
  maybeSavedName: Option.none(),
  maybePushName: Option.none(),
  maybeVerifiedName: Option.none(),
})

/**
 * A contact as a history chunk lists it: `name` is the saved name, `notify`
 * the push name. A LID id with a known phone-number JID is filed under the
 * phone-number JID, with the LID kept. `None` when the id is not a `ChatJid`.
 */
export const fromHistory = (
  contact: HistorySync.HistoryContact,
): Option.Option<Contact> =>
  Option.map(decode(contact.id), id => ({
    ...identityOf(
      id,
      decodeOptional(contact.lid),
      decodeOptional(contact.phoneNumber),
    ),
    maybeSavedName: nonEmpty(contact.name),
    maybePushName: nonEmpty(contact.notify),
    maybeVerifiedName: nonEmpty(contact.verifiedName),
  }))

/** A saved contact from the app state: `name` (else `firstName`) is the saved name. `None` when the jid is not a `ChatJid`. */
export const fromAction = (
  action: Extract<AppState.Action, { readonly _tag: 'Contact' }>,
): Option.Option<Contact> =>
  Option.map(decode(action.jid), id => ({
    ...identityOf(id, decodeOptional(action.lid), decodeOptional(action.pn)),
    maybeSavedName: Option.firstSomeOf([
      nonEmpty(action.name),
      nonEmpty(action.firstName),
    ]),
    maybePushName: Option.none(),
    maybeVerifiedName: Option.none(),
  }))

/** The same contact when it already has that push name. */
export const withPushName = (contact: Contact, pushName: string): Contact =>
  Option.contains(contact.maybePushName, pushName)
    ? contact
    : { ...contact, maybePushName: Option.some(pushName) }

/** Every `Some` of `incoming` wins; a `None` keeps what existed. The JID stays the existing one. */
export const merge = (existing: Contact, incoming: Contact): Contact => ({
  jid: existing.jid,
  maybeLid: Option.orElse(incoming.maybeLid, () => existing.maybeLid),
  maybePhoneNumber: Option.orElse(
    incoming.maybePhoneNumber,
    () => existing.maybePhoneNumber,
  ),
  maybeSavedName: Option.orElse(
    incoming.maybeSavedName,
    () => existing.maybeSavedName,
  ),
  maybePushName: Option.orElse(
    incoming.maybePushName,
    () => existing.maybePushName,
  ),
  maybeVerifiedName: Option.orElse(
    incoming.maybeVerifiedName,
    () => existing.maybeVerifiedName,
  ),
})
