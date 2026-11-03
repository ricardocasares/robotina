import { Match, Option, Result, Schema, String, pipe } from 'effect'

import { Jid, Proto } from '@robotina/whatsapp'
import type { AuthCreds, Me } from '@robotina/whatsapp'

import { decode as decodeChatJid } from './chatJid'
import { PhoneNumber, fromJid as phoneNumberFromJid } from './phoneNumber'

/**
 * What the stored credentials say about the linked account and about this
 * browser as one of its devices: who the account is, which device number
 * the phone gave this browser, when it linked it and from which platform,
 * and the protocol facts the WhatsApp settings page shows under "technical
 * details". Read once from `AuthStore.creds`; nothing here is live.
 */

export const AccountDetails = Schema.Struct({
  /** The device JID the credentials name, as stored (`5491112345678:12@s.whatsapp.net`). */
  meId: Schema.String,
  /** The account's number, from the user part of `meId`. */
  maybePhoneNumber: Schema.Option(PhoneNumber),
  /** This browser's device number on the account (`12` above); `None` for the primary device's own JID. */
  maybeDevice: Schema.Option(Schema.Int),
  /** The account's LID without the device (`123456789012345@lid`). */
  maybeLid: Schema.Option(Schema.String),
  /** The name in the credentials: a business's verified name from pairing, else the push name the client last stored. */
  maybeName: Schema.Option(Schema.String),
  /** The phone's platform as the server named it at pairing (`android`, `iphone`, `smba`, `smbi`, …). */
  maybePlatform: Schema.Option(Schema.String),
  /** Seconds: when the phone signed this device's identity, which is when it was linked. */
  maybeLinkedAt: Schema.Option(Schema.Int),
  /** The account key index the phone signed this device with. */
  maybeKeyIndex: Schema.Option(Schema.Int),
  /** Whether the account is a hosted (Cloud API) one rather than end-to-end encrypted on a phone. */
  isHosted: Schema.Boolean,
  /** This device's Signal registration id. */
  registrationId: Schema.Int,
  /** Whether the phone has shared the app-state keys that sync archive, pin, mute and read state. */
  hasAppStateKeys: Schema.Boolean,
  /** How many history-sync notifications the client has processed since linking. */
  processedHistoryChunks: Schema.Int,
})
export type AccountDetails = typeof AccountDetails.Type

const nonEmpty = (value: string | undefined): Option.Option<string> =>
  pipe(Option.fromNullishOr(value), Option.filter(String.isNonEmpty))

/** The phone's signed identity for this device; `None` without an account or when its bytes do not decode. */
const deviceIdentityOf = (
  creds: AuthCreds,
): Option.Option<Proto.ADVDeviceIdentity> =>
  pipe(
    Option.fromNullishOr(creds.account),
    Option.flatMap(account =>
      Result.getSuccess(Proto.ADVDeviceIdentity.decode(account.details)),
    ),
  )

const detailsOf = (creds: AuthCreds, me: Me): AccountDetails => {
  const maybeIdentity = deviceIdentityOf(creds)

  return {
    meId: me.id,
    maybePhoneNumber: pipe(
      decodeChatJid(me.id),
      Option.flatMap(phoneNumberFromJid),
    ),
    maybeDevice: pipe(
      Jid.decode(me.id),
      Option.flatMap(jid => Option.fromNullishOr(jid.device)),
      Option.filter(device => device > 0),
    ),
    maybeLid: pipe(
      nonEmpty(me.lid),
      Option.map(Jid.normalizeUser),
      Option.filter(String.isNonEmpty),
    ),
    maybeName: nonEmpty(me.name),
    maybePlatform: nonEmpty(creds.platform),
    maybeLinkedAt: pipe(
      maybeIdentity,
      Option.flatMap(identity => Option.fromNullishOr(identity.timestamp)),
      Option.map(Number),
      Option.filter(seconds => Number.isSafeInteger(seconds) && seconds > 0),
    ),
    maybeKeyIndex: pipe(
      maybeIdentity,
      Option.flatMap(identity => Option.fromNullishOr(identity.keyIndex)),
    ),
    isHosted: Option.exists(
      maybeIdentity,
      identity => identity.accountType === Proto.ADVEncryptionType.HOSTED,
    ),
    registrationId: creds.registrationId,
    hasAppStateKeys: Option.isSome(nonEmpty(creds.myAppStateKeyId)),
    processedHistoryChunks: creds.processedHistoryMessages.length,
  }
}

/** The details of the account the credentials are linked to; `None` when they name no account (`me` absent). */
export const fromCreds = (creds: AuthCreds): Option.Option<AccountDetails> =>
  pipe(
    Option.fromNullishOr(creds.me),
    Option.map(me => detailsOf(creds, me)),
  )

/** The phone's platform for the UI: `Android`, `iPhone`, `WhatsApp Business on Android`, …, else the raw name. */
export const platformLabel = (platform: string): string =>
  Match.value(String.toLowerCase(platform)).pipe(
    Match.withReturnType<string>(),
    Match.when('android', () => 'Android'),
    Match.whenOr('iphone', 'ios', () => 'iPhone'),
    Match.when('smba', () => 'WhatsApp Business on Android'),
    Match.when('smbi', () => 'WhatsApp Business on iPhone'),
    Match.when('web', () => 'WhatsApp Web'),
    Match.whenOr('desktop', 'windows', 'macos', () => 'Desktop'),
    Match.orElse(() => String.capitalize(platform)),
  )
