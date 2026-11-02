import { Match, Option, Schema, String, pipe } from 'effect'

import { Jid } from '@robotina/whatsapp'

/**
 * A WhatsApp chat address as the UI uses it: `user@server` with one of the
 * servers the client speaks to, and never a device or agent suffix. A string
 * from the network becomes a `ChatJid` through `decode` exactly once, at the
 * boundary; routes, the stores and the pages carry the branded type and
 * cannot hold anything else.
 */

const SERVER_PATTERN =
  's\\.whatsapp\\.net|lid|g\\.us|broadcast|newsletter|bot|hosted|hosted\\.lid'

const CHAT_JID_PATTERN = new RegExp(`^[^@/\\s:]+@(${SERVER_PATTERN})$`)

export const ChatJid = Schema.String.check(
  Schema.isPattern(CHAT_JID_PATTERN),
).pipe(Schema.brand('ChatJid'))
export type ChatJid = typeof ChatJid.Type

const isChatJid = Schema.is(ChatJid)

/** Normalises a JID from the network (device and agent stripped, `c.us` mapped) and accepts it when it is well formed. */
export const decode = (raw: string): Option.Option<ChatJid> => {
  const normalized = Jid.normalizeUser(raw)

  return isChatJid(normalized) ? Option.some(normalized) : Option.none()
}

export const userOf = (jid: ChatJid): string =>
  pipe(
    String.indexOf('@')(jid),
    Option.match({
      onNone: () => jid,
      onSome: at => jid.slice(0, at),
    }),
  )

export const serverOf = (jid: ChatJid): string =>
  pipe(
    String.indexOf('@')(jid),
    Option.match({
      onNone: () => '',
      onSome: at => jid.slice(at + 1),
    }),
  )

export const ChatKind = Schema.Literals([
  'Person',
  'Group',
  'Broadcast',
  'Newsletter',
  'Bot',
])
export type ChatKind = typeof ChatKind.Type

export const kindOf = (jid: ChatJid): ChatKind =>
  Match.value(serverOf(jid)).pipe(
    Match.withReturnType<ChatKind>(),
    Match.when('g.us', () => 'Group'),
    Match.when('broadcast', () => 'Broadcast'),
    Match.when('newsletter', () => 'Newsletter'),
    Match.when('bot', () => 'Bot'),
    Match.orElse(() => 'Person'),
  )

export const isLid = (jid: ChatJid): boolean =>
  serverOf(jid) === 'lid' || serverOf(jid) === 'hosted.lid'

export const isPhoneNumber = (jid: ChatJid): boolean =>
  serverOf(jid) === 's.whatsapp.net'

export const isStatusBroadcast = (jid: ChatJid): boolean =>
  jid === Jid.STATUS_BROADCAST
