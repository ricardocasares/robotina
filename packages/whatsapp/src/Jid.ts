/**
 * WhatsApp JIDs: `user[_agent][:device]@server`.
 *
 * Pure string helpers shared by the binary codec, the Signal address code and
 * the messaging layer. The parsing rules follow Baileys' `jid-utils`.
 */
import { Option } from 'effect'

export type Server =
  | 'c.us'
  | 'g.us'
  | 'broadcast'
  | 's.whatsapp.net'
  | 'call'
  | 'lid'
  | 'newsletter'
  | 'bot'
  | 'hosted'
  | 'hosted.lid'

/** A JID split into its parts. Absent `device`/`agent` suffixes are omitted. */
export interface Jid {
  readonly user: string
  readonly server: Server
  readonly device?: number
  readonly agent?: number
  readonly domainType: number
}

/**
 * Same shape as {@link Jid} but the server can be any string. The binary
 * codec needs this so that JIDs on servers this library has no name for
 * still travel as JID pairs.
 */
export interface LooseJid extends Omit<Jid, 'server'> {
  readonly server: string
}

export const S_WHATSAPP_NET = 's.whatsapp.net'
/** The `to` attribute of IQs addressed to the server itself. */
export const SERVER_JID = 's.whatsapp.net'
export const STATUS_BROADCAST = 'status@broadcast'

/** The domain a JID lives in; this is the first byte of an AD_JID on the wire. */
export const DomainType = {
  Whatsapp: 0,
  Lid: 1,
  Hosted: 128,
  HostedLid: 129,
} as const

const SERVERS: ReadonlyArray<Server> = [
  'c.us',
  'g.us',
  'broadcast',
  's.whatsapp.net',
  'call',
  'lid',
  'newsletter',
  'bot',
  'hosted',
  'hosted.lid',
]

export const isServer = (value: string): value is Server =>
  SERVERS.some(server => server === value)

// user, optional `_agent`, optional `:device`, then everything after the
// first `@` is the server. A malformed agent or device suffix, or an empty
// server, is not a JID.
const JID_PATTERN = /^([^@:_]*)(?:_(\d+))?(?::(\d+))?@(.+)$/s

const domainTypeOf = (server: string, agent: number | undefined): number => {
  switch (server) {
    case 'lid':
      return DomainType.Lid
    case 'hosted':
      return DomainType.Hosted
    case 'hosted.lid':
      return DomainType.HostedLid
    default:
      return agent ?? DomainType.Whatsapp
  }
}

const toLooseJid = (match: RegExpExecArray): LooseJid => {
  const [, user = '', rawAgent, rawDevice, server = ''] = match
  const agent = rawAgent === undefined ? undefined : Number(rawAgent)
  const device = rawDevice === undefined ? undefined : Number(rawDevice)
  return {
    user,
    server,
    domainType: domainTypeOf(server, agent),
    ...(device === undefined ? {} : { device }),
    ...(agent === undefined ? {} : { agent }),
  }
}

/**
 * Splits a JID without checking that the server is one this library knows.
 * `None` when there is no `@`, the server is empty or the agent/device suffix
 * is not a number.
 */
export const decodeLoose = (jid: string): Option.Option<LooseJid> => {
  const match = JID_PATTERN.exec(jid)
  return match === null ? Option.none() : Option.some(toLooseJid(match))
}

/**
 * Splits a JID. The `domainType` comes from the server (`lid`, `hosted`,
 * `hosted.lid`) and otherwise from the `_agent` suffix, defaulting to 0.
 */
export const decode = (jid: string): Option.Option<Jid> =>
  Option.flatMap(decodeLoose(jid), ({ server, ...rest }) =>
    isServer(server) ? Option.some({ ...rest, server }) : Option.none(),
  )

const format = (
  user: string,
  server: string,
  device?: number,
  agent?: number,
): string =>
  `${user}${agent ? `_${agent}` : ''}${device ? `:${device}` : ''}@${server}`

/** A zero (or absent) `device` or `agent` is not written. */
export const encode = (
  user: string,
  server: Server,
  device?: number,
  agent?: number,
): string => format(user, server, device, agent)

/** Strips agent and device and maps the legacy `c.us` server to `s.whatsapp.net`. */
export const normalizeUser = (jid: string): string =>
  Option.match(decodeLoose(jid), {
    onNone: () => '',
    onSome: ({ user, server }) =>
      format(user, server === 'c.us' ? S_WHATSAPP_NET : server),
  })

const ACCOUNT_SERVER: Readonly<Record<string, string>> = {
  'c.us': S_WHATSAPP_NET,
  hosted: S_WHATSAPP_NET,
  'hosted.lid': 'lid',
}

/**
 * The account a JID belongs to, the way chats and senders are filed (Baileys'
 * `cleanMessage`): device and agent stripped, and hosted and legacy servers
 * mapped to the regular ones (`@hosted` → `@s.whatsapp.net`, `@hosted.lid` →
 * `@lid`). Groups, broadcasts and the like come back unchanged, and so does a
 * JID that does not parse.
 */
export const accountOf = (jid: string): string =>
  Option.match(decodeLoose(jid), {
    onNone: () => jid,
    onSome: ({ user, server }) =>
      format(user, ACCOUNT_SERVER[server] ?? server),
  })

/** Compares only the user part, so `1@s.whatsapp.net` equals `1:5@lid`. */
export const sameUser = (a: string, b: string): boolean => {
  const left = decodeLoose(a)
  const right = decodeLoose(b)
  return (
    Option.isSome(left) &&
    Option.isSome(right) &&
    left.value.user === right.value.user
  )
}

/**
 * Re-addresses `toJid` to the device of `fromJid` (device 0 when `fromJid`
 * has none). Returns `toJid` unchanged when it is not a JID.
 */
export const transferDevice = (fromJid: string, toJid: string): string => {
  const device = Option.match(decodeLoose(fromJid), {
    onNone: () => 0,
    onSome: jid => jid.device ?? 0,
  })
  return Option.match(decodeLoose(toJid), {
    onNone: () => toJid,
    onSome: ({ user, server }) => format(user, server, device),
  })
}

export const isUser = (jid: string): boolean => jid.endsWith('@s.whatsapp.net')
export const isLid = (jid: string): boolean => jid.endsWith('@lid')
export const isGroup = (jid: string): boolean => jid.endsWith('@g.us')
export const isBroadcast = (jid: string): boolean => jid.endsWith('@broadcast')
export const isStatusBroadcast = (jid: string): boolean =>
  jid === STATUS_BROADCAST
export const isNewsletter = (jid: string): boolean =>
  jid.endsWith('@newsletter')
export const isHostedUser = (jid: string): boolean => jid.endsWith('@hosted')
export const isHostedLid = (jid: string): boolean => jid.endsWith('@hosted.lid')
/** Meta AI lives on the `bot` server. */
export const isMetaAi = (jid: string): boolean => jid.endsWith('@bot')

const BOT_USER = /^1313555\d{4}$|^131655500\d{2}$/

/** The legacy phone-number bots (`1313555xxxx@c.us`, `131655500xx@c.us`). */
export const isBot = (jid: string): boolean =>
  jid.endsWith('@c.us') && BOT_USER.test(jid.slice(0, jid.indexOf('@')))
