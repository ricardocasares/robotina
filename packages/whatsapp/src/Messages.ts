/**
 * The messaging protocol layer: everything between a decoded stanza and a
 * decrypted `Message`, and between a `Message` and the stanza that carries it,
 * without touching the connection.
 *
 * Almost everything here is a plain synchronous function over values:
 * stanza builders return a `BinaryNode`, parsers return a `Result` or an
 * `Option`. Effects appear only where a function needs randomness
 * (`SecureRandom.SecureRandom`), the clock, or the `SignalRepository` (decrypting and
 * encrypting). Wiring these to `Connection.query`/`send` is the caller's job.
 *
 * Wire facts follow Baileys (`decode-wa-message`, `messages-send`, `signal`,
 * `WAUSync`), written from scratch:
 *
 * - Plaintext is padded before encryption with `n = (random & 0x0f) + 1` bytes
 *   of value `n` (`pad`/`unpad`); `SignalRepository` never pads.
 * - A 1:1 message is one `<enc>` per recipient device under `<participants>`;
 *   a group message is one `skmsg` `<enc>` plus the sender-key distribution
 *   delivered to the devices that lack it (`encryptForDevices`).
 * - Our own other devices receive 1:1 messages wrapped in a
 *   `DeviceSentMessage` naming the real destination.
 *
 * @module
 */
import {
  Array as Arr,
  Clock,
  Effect,
  Option,
  Order,
  Result,
  Schema,
} from 'effect'
import { SecureRandom } from 'effect/crypto'
import { Base64, Hex } from 'effect/encoding'

import type { Account, MessageKey } from './AuthCreds'
import {
  allChildren,
  child,
  childBytes,
  childUInt,
  children,
  errorOf,
  node,
} from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { concat, randomBytes, sha256 } from './Crypto'
import type { Me } from './Events'
import * as Jid from './Jid'
import type { StoredMessage } from './MessageStore'
import { SignalRepository } from './SignalRepository'
import type { PreKeyBundle, SignalError } from './SignalRepository'
import { ADVSignedDeviceIdentity } from './proto/Adv'
import {
  Message,
  MessageAssociationType,
  PeerDataOperationRequestType,
  MessageKey as ProtoMessageKey,
  ProtocolMessageType,
  WebMessageInfo,
  WebMessageInfoStatus,
  WebMessageInfoStubType,
} from './proto/Message'
import type { ContextInfo, MessageAssociation } from './proto/Message'

// ---------------------------------------------------------------------------
// Errors

/**
 * Why a stanza could not be turned into a message, or a message into a stanza.
 *
 * - `InvalidStanza`: a stanza or IQ result is missing something the protocol
 *   requires (`detail` says what).
 * - `Decode` / `Padding`: the plaintext was not a protobuf `Message` / did not
 *   carry valid random padding.
 * - `UnknownEncType`: an `<enc>` with a `type` this client cannot decrypt.
 * - `NoDecryptable`: nothing in the stanza could be decrypted. For a Signal
 *   failure `detail` is the `SignalError` reason (`NoSession`,
 *   `InvalidMessage`, `DuplicateMessage`, ...); with no `<enc>` at all it is
 *   `Message absent from node`. `message` renders as `reason: detail`, which
 *   is what a `CIPHERTEXT` stub keeps in its parameters.
 * - `Encrypt`: no recipient device could be encrypted for.
 */
export class MessageError extends Schema.TaggedError<MessageError>()(
  'MessageError',
  {
    reason: Schema.Literals([
      'InvalidStanza',
      'Decode',
      'Padding',
      'UnknownEncType',
      'NoDecryptable',
      'Encrypt',
    ]),
    detail: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    return this.detail === undefined
      ? this.reason
      : `${this.reason}: ${this.detail}`
  }
}

export type MessageErrorReason = MessageError['reason']

const messageError = (
  reason: MessageErrorReason,
  detail?: string,
): MessageError =>
  new MessageError({ reason, ...(detail === undefined ? {} : { detail }) })

const invalid = (detail: string): Result.Result<never, MessageError> =>
  Result.fail(messageError('InvalidStanza', detail))

const decryptFailed = (error: SignalError): MessageError =>
  messageError('NoDecryptable', error.reason)

const encryptFailed = (error: SignalError): MessageError =>
  messageError('Encrypt', error.reason)

/** `None` becomes an `InvalidStanza` that names the missing piece. */
const required = <A>(
  option: Option.Option<A>,
  what: string,
): Result.Result<A, MessageError> =>
  Result.fromOption(option, () => messageError('InvalidStanza', what))

// ---------------------------------------------------------------------------
// Byte helpers

const utf8 = new TextEncoder()

const u32be = (value: number): Uint8Array => {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value)
  return out
}

const u24be = (value: number): Uint8Array =>
  Uint8Array.of((value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff)

const u64be = (value: number): Uint8Array => {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, BigInt(value))
  return out
}

/** Signal's "key bundle type" byte, prefixed to public keys on the wire. */
const KEY_BUNDLE_TYPE = 0x05

// ---------------------------------------------------------------------------
// Ids and padding

const MESSAGE_ID_PREFIX = '3EB0'

/** The `${user}@c.us` WhatsApp mixes into message ids; empty without a usable JID. */
const idUser = (jid: string | undefined): string =>
  Option.fromUndefinedOr(jid).pipe(
    Option.flatMap(Jid.decodeLoose),
    Option.filter(({ user }) => user !== ''),
    Option.match({
      onNone: () => '',
      onSome: ({ user }) => `${user}@c.us`,
    }),
  )

/**
 * A fresh message id the way whatsmeow and Baileys' `generateMessageIDV2`
 * make one: `3EB0` followed by the first 18 uppercase hex characters of
 * `sha256(u64 BE unix seconds || utf8(user@c.us) || 16 random bytes)`.
 * `meJid` contributes only its user part, and nothing when absent.
 */
export const generateMessageId = Effect.fnUntraced(function* (meJid?: string) {
  const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
  const random = yield* randomBytes(16)
  const digest = sha256(
    concat(u64be(seconds), utf8.encode(idUser(meJid)), random),
  )
  return MESSAGE_ID_PREFIX + Hex.encode(digest).toUpperCase().slice(0, 18)
})

/**
 * Appends WhatsApp's random padding: `n = (random & 0x0f) + 1` bytes, each
 * equal to `n`, so 1 to 16 bytes.
 */
export const pad = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const [random = 0] = yield* randomBytes(1)
  const length = (random & 0x0f) + 1
  return concat(bytes, new Uint8Array(length).fill(length))
})

/**
 * Strips the padding `pad` added. The last byte is the pad length; empty
 * input, a zero pad and a pad longer than the input are `Padding` errors. The
 * pad bytes themselves are not checked, like Baileys' `unpadRandomMax16`.
 */
export const unpad = (
  bytes: Uint8Array,
): Result.Result<Uint8Array, MessageError> => {
  const length = bytes[bytes.length - 1]
  if (length === undefined) {
    return Result.fail(messageError('Padding', 'empty plaintext'))
  }
  if (length === 0 || length > bytes.length) {
    return Result.fail(
      messageError('Padding', `pad of ${length} in ${bytes.length} bytes`),
    )
  }
  return Result.succeed(bytes.subarray(0, bytes.length - length))
}

/** Encodes and pads a message, ready to be encrypted. */
export const encodeMessage = (
  message: Message,
): Effect.Effect<Uint8Array, never, SecureRandom.SecureRandom> =>
  pad(Message.encode(message))

const decodeProto = (bytes: Uint8Array): Result.Result<Message, MessageError> =>
  Result.mapError(Message.decode(bytes), error =>
    messageError('Decode', error.reason),
  )

/** Unpads and decodes the plaintext of a decrypted `<enc>`. */
export const decodeMessage = (
  bytes: Uint8Array,
): Result.Result<Message, MessageError> =>
  Result.flatMap(unpad(bytes), decodeProto)

/**
 * The `phash` of a group fan-out: `2:` and the first 6 base64 characters of
 * the SHA-256 of the sorted device JIDs, concatenated.
 */
export const participantHash = (jids: ReadonlyArray<string>): string => {
  const digest = sha256(utf8.encode(Arr.sort(jids, Order.String).join('')))
  return `2:${Base64.encode(digest).slice(0, 6)}`
}

// ---------------------------------------------------------------------------
// Content

/** A message key as the protobuf `MessageKey`: `participant` only when the key has one. */
export const protoKey = (key: MessageKey): ProtoMessageKey => ({
  remoteJid: key.remoteJid,
  fromMe: key.fromMe,
  id: key.id,
  ...(key.participant === undefined ? {} : { participant: key.participant }),
})

const MAX_UNWRAP_DEPTH = 5

/** The message a wrapper (`deviceSentMessage`, `ephemeralMessage`, ...) carries. */
const wrappedMessage = (message: Message): Message | undefined =>
  message.deviceSentMessage?.message ??
  message.ephemeralMessage?.message ??
  message.viewOnceMessage?.message ??
  message.documentWithCaptionMessage?.message ??
  message.viewOnceMessageV2?.message ??
  message.viewOnceMessageV2Extension?.message ??
  message.editedMessage?.message ??
  message.associatedChildMessage?.message

/**
 * Peels `deviceSentMessage` and the future-proof wrappers (`ephemeralMessage`,
 * `viewOnceMessage`, `viewOnceMessageV2`, `viewOnceMessageV2Extension`,
 * `documentWithCaptionMessage`, `editedMessage`, `associatedChildMessage`)
 * off a message, at most 5 levels deep like Baileys'
 * `normalizeMessageContent`. A message without a wrapper is returned as is.
 */
export const unwrapMessage = (message: Message): Message => {
  let current = message
  for (let depth = 0; depth < MAX_UNWRAP_DEPTH; depth++) {
    const inner = wrappedMessage(current)
    if (inner === undefined) break
    current = inner
  }
  return current
}

const CONTENT_FIELDS = [
  'conversation',
  'extendedTextMessage',
  'protocolMessage',
  'deviceSentMessage',
  'viewOnceMessage',
  'ephemeralMessage',
  'reactionMessage',
  'documentWithCaptionMessage',
  'viewOnceMessageV2',
  'editedMessage',
  'viewOnceMessageV2Extension',
  'associatedChildMessage',
] as const satisfies ReadonlyArray<keyof Message>

type ContentField = (typeof CONTENT_FIELDS)[number]

const isContentField = (key: string): key is ContentField =>
  CONTENT_FIELDS.some(field => field === key)

/**
 * The first set content field of a message (`conversation`,
 * `extendedTextMessage`, ...), skipping `senderKeyDistributionMessage` and
 * `messageContextInfo`. Unwrap first to see through wrappers.
 */
export const contentType = (message: Message): Option.Option<keyof Message> =>
  Option.fromUndefinedOr(
    Object.keys(message)
      .filter(isContentField)
      .find(field => message[field] !== undefined),
  )

/**
 * The association a message declares with another one (an HD copy of a
 * photo, an item of an album, ...): the `messageAssociation` in the context
 * info of the message or of a message its wrappers carry, outermost first.
 */
export const messageAssociation = (
  message: Message,
): Option.Option<MessageAssociation> => {
  let current: Message | undefined = message
  for (
    let depth = 0;
    depth <= MAX_UNWRAP_DEPTH && current !== undefined;
    depth++
  ) {
    const association = current.messageContextInfo?.messageAssociation
    if (association !== undefined) return Option.some(association)
    current = wrappedMessage(current)
  }
  return Option.none()
}

/** The associations that make a message another version of its parent: the HD copy of a photo or video, the video of a motion photo. */
const ALTERNATE_VERSION_TYPES: ReadonlyArray<MessageAssociationType> = [
  MessageAssociationType.HD_IMAGE_DUAL_UPLOAD,
  MessageAssociationType.HD_VIDEO_DUAL_UPLOAD,
  MessageAssociationType.HEVC_VIDEO_DUAL_UPLOAD,
  MessageAssociationType.MOTION_PHOTO,
]

/** Whether a message is another version of its parent, which WhatsApp shows as one message. */
export const isAlternateVersion = (message: Message): boolean =>
  Option.exists(
    messageAssociation(message),
    ({ associationType }) =>
      associationType !== undefined &&
      ALTERNATE_VERSION_TYPES.includes(associationType),
  )

/**
 * The words a person wrote in a message, seen through its wrappers: the text,
 * the caption of a photo or a video, a document's file name and caption.
 * `None` for a message without any, and for another version of a message,
 * whose words are its parent's.
 */
export const textOf = (message: Message): Option.Option<string> => {
  if (isAlternateVersion(message)) return Option.none()
  const inner = unwrapMessage(message)
  const words = [
    inner.conversation,
    inner.extendedTextMessage?.text,
    inner.imageMessage?.caption,
    inner.videoMessage?.caption,
    inner.documentMessage?.fileName,
    inner.documentMessage?.caption,
  ].filter(part => part !== undefined && part !== '')
  return Arr.isArrayNonEmpty(words)
    ? Option.some(words.join(' '))
    : Option.none()
}

/** What a quote keeps of the quoted message: its text, without its own context. */
const quotedContent = (message: Message): Message | undefined => {
  const inner = unwrapMessage(message)
  if (inner.conversation !== undefined) {
    return { conversation: inner.conversation }
  }
  if (inner.extendedTextMessage !== undefined) {
    const { contextInfo: _contextInfo, ...text } = inner.extendedTextMessage
    return { extendedTextMessage: text }
  }
  return undefined
}

export interface TextOptions {
  /** The message being replied to. Its `message`, when known, is embedded in the quote. */
  readonly quoted?: {
    readonly key: MessageKey
    readonly message?: Message
  }
  /** JIDs mentioned in the text. */
  readonly mentions?: ReadonlyArray<string>
  /** Our own JID: the author of a quoted message whose key is `fromMe`. */
  readonly meJid?: string
  /** The chat being written to; a quote from any other chat gets its `remoteJid`. */
  readonly chatJid?: string
}

/**
 * The `contextInfo` that quotes a message: the quoted `stanzaId`, its author
 * (`participant`, the user form of `meJid` for our own messages), the quoted
 * text when `quoted.message` is a text message and, when `chatJid` differs from
 * the quoted message's chat, its `remoteJid`. `textMessage` puts it on the text;
 * a media message takes it as its own `contextInfo`.
 */
export const quoteContext = (
  quoted: NonNullable<TextOptions['quoted']>,
  options: Pick<TextOptions, 'meJid' | 'chatJid'>,
): ContextInfo => {
  const author = quoted.key.fromMe
    ? options.meJid
    : (quoted.key.participant ?? quoted.key.remoteJid)
  const participant =
    author === undefined ? '' : Jid.normalizeUser(author) || author
  const content =
    quoted.message === undefined ? undefined : quotedContent(quoted.message)
  return {
    stanzaId: quoted.key.id,
    ...(participant === '' ? {} : { participant }),
    ...(content === undefined ? {} : { quotedMessage: content }),
    ...(options.chatJid !== undefined &&
    options.chatJid !== quoted.key.remoteJid
      ? { remoteJid: quoted.key.remoteJid }
      : {}),
  }
}

/**
 * A text message. It is always an `extendedTextMessage`; `contextInfo` is
 * present only when there is a quote or a mention.
 */
export const textMessage = (
  text: string,
  options: TextOptions = {},
): Message => {
  const context: ContextInfo = {
    ...(options.quoted === undefined
      ? {}
      : quoteContext(options.quoted, options)),
    ...(options.mentions === undefined || options.mentions.length === 0
      ? {}
      : { mentionedJid: options.mentions }),
  }
  return {
    extendedTextMessage: {
      text,
      ...(Object.keys(context).length === 0 ? {} : { contextInfo: context }),
    },
  }
}

/** A reaction to `key`; an empty `text` removes the reaction. */
export const reactionMessage = (
  key: MessageKey,
  text: string,
  timestampMs: number,
): Message => ({
  reactionMessage: {
    key: protoKey(key),
    text,
    senderTimestampMs: BigInt(Math.trunc(timestampMs)),
  },
})

/**
 * What our other devices receive of a 1:1 message we send: the message wrapped
 * with the chat it was really sent to. The message's `messageContextInfo` is
 * repeated at the top level, as Baileys does.
 */
export const deviceSentMessage = (
  destinationJid: string,
  message: Message,
): Message => ({
  deviceSentMessage: { destinationJid, message },
  ...(message.messageContextInfo === undefined
    ? {}
    : { messageContextInfo: message.messageContextInfo }),
})

/** Delivers a sender key (the Signal `SenderKeyDistributionMessage` bytes) for `groupJid`. */
export const senderKeyDistributionMessage = (
  groupJid: string,
  bytes: Uint8Array,
): Message => ({
  senderKeyDistributionMessage: {
    groupId: groupJid,
    axolotlSenderKeyDistributionMessage: bytes,
  },
})

/**
 * The stanza `type` attribute for a message: `reaction` for reactions, `text`
 * otherwise. Media messages are `media`, which this function does not know:
 * recognising them is `Media.ts`, which builds on this module, so the client
 * decides that one.
 */
export const stanzaTypeOf = (message: Message): 'text' | 'reaction' =>
  unwrapMessage(message).reactionMessage === undefined ? 'text' : 'reaction'

// ---------------------------------------------------------------------------
// Incoming stanzas

export interface AddressingContext {
  /** Whether the sender is addressed by phone number (`pn`) or by LID. */
  readonly addressingMode: 'pn' | 'lid'
  /** The other namespace's JID of the sender (the PN of a LID sender and vice versa). */
  readonly senderAlt?: string
  /** The other namespace's JID of the recipient. */
  readonly recipientAlt?: string
}

const firstPresent = (
  attrs: BinaryNode['attrs'],
  names: ReadonlyArray<string>,
): string | undefined => names.map(name => attrs[name]).find(value => !!value)

/**
 * Reads how a stanza addresses its parties. The mode is the `addressing_mode`
 * attribute, or `lid` when the sender (`participant`, else `from`) is a LID
 * JID. The alternate JIDs come from the `*_pn` attributes of a LID-addressed
 * stanza and the `*_lid` ones of a PN-addressed stanza.
 */
export const addressingContext = (stanza: BinaryNode): AddressingContext => {
  const { attrs } = stanza
  const sender = attrs.participant || attrs.from
  const declared = attrs.addressing_mode
  const addressingMode =
    declared === 'pn' || declared === 'lid'
      ? declared
      : sender?.endsWith('lid')
        ? 'lid'
        : 'pn'
  const lid = addressingMode === 'lid'
  const senderAlt = firstPresent(
    attrs,
    lid
      ? ['participant_pn', 'sender_pn', 'peer_recipient_pn']
      : ['participant_lid', 'sender_lid', 'peer_recipient_lid'],
  )
  const recipientAlt = attrs[lid ? 'recipient_pn' : 'recipient_lid']
  return {
    addressingMode,
    ...(senderAlt ? { senderAlt } : {}),
    ...(recipientAlt ? { recipientAlt } : {}),
  }
}

/** One `<enc>` or `<plaintext>` child of a message stanza. */
export interface EncPart {
  /** `pkmsg`, `msg`, `skmsg`, `plaintext` (a `<plaintext>` child), or whatever the `type` attribute said (`''` when absent). */
  readonly type: string
  readonly content: Uint8Array
  /** The retry count the sender put on a re-sent `<enc>`. */
  readonly count?: number
}

export type DecodedMessageType =
  | 'chat'
  | 'group'
  | 'peer_broadcast'
  | 'other_broadcast'
  | 'direct_peer_status'
  | 'other_status'
  | 'newsletter'

export interface DecodedMessageStanza {
  readonly key: MessageKey & {
    /** The sender's other-namespace JID, for a message in a chat that is not a group. */
    readonly remoteJidAlt?: string
    /** The sender's other-namespace JID, for a message in a group. */
    readonly participantAlt?: string
    readonly addressingMode: 'pn' | 'lid'
  }
  readonly type: DecodedMessageType
  /** Who sent it: the `from` of a chat, the `participant` of a group or broadcast. */
  readonly author: string
  /**
   * Where sender keys live: the author for a chat, the chat JID for groups,
   * broadcasts and statuses (Baileys' `sender`). Only `skmsg` parts use it;
   * `pkmsg`/`msg` parts always belong to a session with the `author` device.
   */
  readonly decryptionJid: string
  /** Seconds since the epoch (`t`). */
  readonly timestamp: number
  readonly pushName?: string
  readonly category?: string
  readonly enc: ReadonlyArray<EncPart>
  /** The `type` of an `<unavailable>` child (`view_once`), which stands in for the missing `<enc>`. */
  readonly unavailable?: string
}

interface Route {
  readonly type: DecodedMessageType
  readonly chatId: string
  readonly author: string
  readonly fromMe: boolean
}

const routeOf = (
  attrs: BinaryNode['attrs'],
  from: string,
  isMine: (jid: string) => boolean,
): Result.Result<Route, MessageError> => {
  const { participant, recipient } = attrs
  if (
    Jid.isUser(from) ||
    Jid.isLid(from) ||
    Jid.isHostedLid(from) ||
    Jid.isHostedUser(from)
  ) {
    if (recipient && !Jid.isMetaAi(recipient)) {
      return isMine(from)
        ? Result.succeed({
            type: 'chat',
            chatId: recipient,
            author: from,
            fromMe: true,
          })
        : invalid('recipient present, but message not from us')
    }
    // Without a recipient a stanza from one of our own devices is a peer
    // self message (history sync, app state): ours, in the chat with itself.
    return Result.succeed({
      type: 'chat',
      chatId: from,
      author: from,
      fromMe: isMine(from),
    })
  }
  if (Jid.isGroup(from)) {
    if (!participant) return invalid('no participant in group message')
    return Result.succeed({
      type: 'group',
      chatId: from,
      author: participant,
      fromMe: isMine(participant),
    })
  }
  if (Jid.isBroadcast(from)) {
    if (!participant) return invalid('no participant in broadcast message')
    const fromMe = isMine(participant)
    const status = Jid.isStatusBroadcast(from)
    const type = status
      ? fromMe
        ? 'direct_peer_status'
        : 'other_status'
      : fromMe
        ? 'peer_broadcast'
        : 'other_broadcast'
    return Result.succeed({ type, chatId: from, author: participant, fromMe })
  }
  if (Jid.isNewsletter(from)) {
    return Result.succeed({
      type: 'newsletter',
      chatId: from,
      author: from,
      fromMe: isMine(from),
    })
  }
  return invalid(`unknown message type: from ${from}`)
}

const encPartOf = (part: BinaryNode): Option.Option<EncPart> => {
  if (part.tag !== 'enc' && part.tag !== 'plaintext') return Option.none()
  if (!(part.content instanceof Uint8Array)) return Option.none()
  const count = Number(part.attrs.count)
  return Option.some({
    type: part.tag === 'plaintext' ? 'plaintext' : (part.attrs.type ?? ''),
    content: part.content,
    ...(part.tag === 'enc' && Number.isInteger(count) ? { count } : {}),
  })
}

const timestampOf = (
  t: string | undefined,
): Result.Result<number, MessageError> =>
  t !== undefined && /^\d+$/.test(t)
    ? Result.succeed(Number(t))
    : invalid(`missing or invalid t attribute: ${t ?? '(none)'}`)

/**
 * Parses an incoming `<message>` stanza without decrypting it, following
 * Baileys' `decodeMessageNode`.
 *
 * - From a user (PN, LID or hosted): with a `recipient` the stanza must come
 *   from one of our own devices and the chat is the recipient; without one the
 *   chat is the sender, and the message is ours when the sender is one of our
 *   devices (a peer self stanza).
 * - From a group: the `participant` is required and is the author.
 * - From a broadcast list or `status@broadcast`: the `participant` is
 *   required; the type says whether it is ours.
 * - From a newsletter: the newsletter is the author.
 *
 * "Ours" means the same user as `me.id` or `me.lid`. The `id`, `from` and a
 * numeric `t` are required. `<enc>` and `<plaintext>` children with byte
 * content become `enc` parts, in document order.
 */
export const decodeMessageStanza = (
  stanza: BinaryNode,
  me: Me,
): Result.Result<DecodedMessageStanza, MessageError> =>
  Result.gen(function* () {
    const { id, from, participant, notify, category } = stanza.attrs
    if (!id) return yield* invalid('missing id attribute')
    if (!from) return yield* invalid('missing from attribute')
    const timestamp = yield* timestampOf(stanza.attrs.t)
    const isMine = (jid: string): boolean =>
      Jid.sameUser(jid, me.id) ||
      (me.lid !== undefined && Jid.sameUser(jid, me.lid))
    const route = yield* routeOf(stanza.attrs, from, isMine)
    const { addressingMode, senderAlt } = addressingContext(stanza)
    const inGroup = Jid.isGroup(route.chatId)
    const unavailable = children(stanza, 'unavailable')[0]?.attrs.type
    return {
      key: {
        remoteJid: route.chatId,
        fromMe: route.fromMe,
        id,
        ...(participant ? { participant } : {}),
        ...(senderAlt && !inGroup ? { remoteJidAlt: senderAlt } : {}),
        ...(senderAlt && inGroup ? { participantAlt: senderAlt } : {}),
        addressingMode,
      },
      type: route.type,
      author: route.author,
      decryptionJid: route.type === 'chat' ? route.author : route.chatId,
      timestamp,
      ...(notify ? { pushName: notify } : {}),
      ...(category ? { category } : {}),
      enc: allChildren(stanza).flatMap(part => Option.toArray(encPartOf(part))),
      ...(unavailable ? { unavailable } : {}),
    }
  })

// ---------------------------------------------------------------------------
// Decrypting

/** A sender key distribution that arrived inside a message and was processed. */
export interface SenderKeyDistribution {
  readonly groupId: string
  /** The Signal `SenderKeyDistributionMessage` bytes. */
  readonly bytes: Uint8Array
}

export interface DecryptedStanza {
  /**
   * The parts merged like `Object.assign`, so a later part overrides an
   * earlier one on the same field. A `deviceSentMessage` is unwrapped (other
   * wrappers are kept, see `unwrapMessage`) and the sender key distribution
   * is removed: it is key material, reported in `senderKeyDistribution`.
   * Empty content means the stanza only carried a distribution.
   */
  readonly message: Message
  /** The distribution that was handed to `SignalRepository`, if any. */
  readonly senderKeyDistribution?: SenderKeyDistribution
  /**
   * Parts that failed while others succeeded, e.g. a `skmsg` we have no
   * sender key for next to a `pkmsg` that carried the distribution. Show a
   * `CIPHERTEXT` stub and ask for a retry when this is not empty.
   */
  readonly failures: ReadonlyArray<MessageError>
}

const decryptBytes = Effect.fnUntraced(function* (
  decoded: DecodedMessageStanza,
  type: string,
  content: Uint8Array,
) {
  const repository = yield* SignalRepository
  switch (type) {
    case 'skmsg':
      return yield* repository
        .decryptGroupMessage(decoded.decryptionJid, decoded.author, content)
        .pipe(Effect.mapError(decryptFailed))
    case 'pkmsg':
    case 'msg':
      return yield* repository
        .decryptMessage(decoded.author, type, content)
        .pipe(Effect.mapError(decryptFailed))
    default:
      return yield* messageError('UnknownEncType', `unknown e2e type "${type}"`)
  }
})

/** Hands a distribution found in `message` to the repository; failures are only logged. */
const processDistribution = Effect.fnUntraced(function* (
  decoded: DecodedMessageStanza,
  message: Message,
) {
  const distribution = message.senderKeyDistributionMessage
  const groupId = distribution?.groupId
  const bytes = distribution?.axolotlSenderKeyDistributionMessage
  if (distribution === undefined) return Option.none<SenderKeyDistribution>()
  if (!groupId || bytes === undefined) {
    yield* Effect.logWarning(
      `ignoring malformed sender key distribution in ${decoded.key.id}`,
    )
    return Option.none<SenderKeyDistribution>()
  }
  const repository = yield* SignalRepository
  return yield* repository
    .processSenderKeyDistributionMessage(groupId, decoded.author, bytes)
    .pipe(
      Effect.as(Option.some<SenderKeyDistribution>({ groupId, bytes })),
      Effect.catch(error =>
        Effect.logWarning(
          `failed to process sender key distribution of ${decoded.key.id}: ${error.message}`,
        ).pipe(Effect.as(Option.none<SenderKeyDistribution>())),
      ),
    )
})

interface DecryptedPart {
  readonly message: Message
  readonly distribution: Option.Option<SenderKeyDistribution>
}

/**
 * One part: decrypt, unpad (a `<plaintext>` is neither encrypted nor padded),
 * decode, unwrap a `deviceSentMessage` and process a sender key distribution.
 * The distribution is processed before the next part is touched, because a
 * `skmsg` can depend on the `pkmsg` that precedes it.
 */
const decryptPart = Effect.fnUntraced(function* (
  decoded: DecodedMessageStanza,
  part: EncPart,
) {
  const plain =
    part.type === 'plaintext'
      ? yield* Effect.fromResult(decodeProto(part.content))
      : yield* decryptBytes(decoded, part.type, part.content).pipe(
          Effect.flatMap(plaintext =>
            Effect.fromResult(decodeMessage(plaintext)),
          ),
        )
  const message = plain.deviceSentMessage?.message ?? plain
  const distribution = yield* processDistribution(decoded, message)
  const { senderKeyDistributionMessage: _distribution, ...content } = message
  return { message: content, distribution } satisfies DecryptedPart
})

/**
 * Decrypts every `<enc>`/`<plaintext>` part of a decoded stanza, in order:
 *
 * - `skmsg` with `decryptGroupMessage(decryptionJid, author, ...)`;
 * - `pkmsg`/`msg` with `decryptMessage(author, ...)`. The session belongs to
 *   the author's device even in a group, where `decryptionJid` is the group;
 * - `plaintext` as is.
 *
 * A part that fails (Signal, padding, protobuf, unknown type) does not stop
 * the others. The effect succeeds when at least one part decrypted and lists
 * the failures. When none did it fails with the last failure, or with
 * `NoDecryptable` (`Message absent from node`) when the stanza had no parts.
 */
export const decryptStanza = Effect.fn('Messages.decryptStanza')(function* (
  decoded: DecodedMessageStanza,
) {
  const outcomes = yield* Effect.forEach(decoded.enc, part =>
    Effect.result(decryptPart(decoded, part)),
  )
  const parts = outcomes
    .filter(Result.isSuccess)
    .map(outcome => outcome.success)
  const failures = outcomes
    .filter(Result.isFailure)
    .map(outcome => outcome.failure)
  yield* Effect.forEach(
    failures,
    error =>
      Effect.logDebug(`failed to decrypt ${decoded.key.id}: ${error.message}`),
    { discard: true },
  )
  if (parts.length === 0) {
    return yield* (
      failures.at(-1) ??
        messageError('NoDecryptable', 'Message absent from node')
    )
  }
  const message = parts.reduce<Message>(
    (merged, part) => ({ ...merged, ...part.message }),
    {},
  )
  const distribution = parts
    .flatMap(part => Option.toArray(part.distribution))
    .at(-1)
  return {
    message,
    ...(distribution === undefined
      ? {}
      : { senderKeyDistribution: distribution }),
    failures,
  } satisfies DecryptedStanza
})

/**
 * The record kept for a decoded stanza. `message` is the encoded protobuf
 * `Message` (absent when nothing decrypted); `stub` marks a placeholder such as
 * `CIPHERTEXT` with its parameters.
 *
 * `status` is `SERVER_ACK` for messages we sent from another device, like
 * Baileys, and `PENDING` for everything else: Baileys leaves incoming
 * messages without a status, which would read back as `ERROR` (0).
 */
export const toStoredMessage = (
  decoded: DecodedMessageStanza,
  message: Message | undefined,
  stub?: { readonly type: number; readonly parameters: ReadonlyArray<string> },
): StoredMessage => {
  // The decoded key names the sending device, which acks, receipts and
  // retries need; the stored message is filed under the account instead, so
  // one person is one chat whichever of their devices wrote.
  const { remoteJid, fromMe, id, participant } = decoded.key
  return {
    key: {
      remoteJid: Jid.accountOf(remoteJid),
      fromMe,
      id,
      ...(participant === undefined
        ? {}
        : { participant: Jid.accountOf(participant) }),
    },
    timestamp: decoded.timestamp,
    status: fromMe
      ? WebMessageInfoStatus.SERVER_ACK
      : WebMessageInfoStatus.PENDING,
    ...(decoded.pushName === undefined ? {} : { pushName: decoded.pushName }),
    ...(message === undefined ? {} : { message: Message.encode(message) }),
    ...(stub === undefined
      ? {}
      : { stubType: stub.type, stubParameters: stub.parameters }),
  }
}

// ---------------------------------------------------------------------------
// Acks and receipts

/**
 * The `<ack>` for a received stanza (Baileys' `buildAckStanza`): `id`, `to`
 * (the stanza's `from`) and `class` (its tag), plus `participant`,
 * `recipient` and `type` when it had them, `error` for a nack, and `from` (our
 * id) on message acks.
 */
export const ackStanza = (
  stanza: BinaryNode,
  meId: string | undefined,
  errorCode?: number,
): BinaryNode => {
  const { id, from, participant, recipient, type } = stanza.attrs
  return node('ack', {
    id,
    to: from,
    class: stanza.tag,
    error: errorCode ? String(errorCode) : undefined,
    participant: participant || undefined,
    recipient: recipient || undefined,
    type: type || undefined,
    from: stanza.tag === 'message' ? meId : undefined,
  })
}

export type ReceiptType =
  | 'read'
  | 'read-self'
  | 'delivery'
  | 'played'
  | 'sender'
  | 'inactive'
  | 'peer_msg'
  | 'hist_sync'
  | 'retry'

export interface ReceiptOptions {
  /** The chat the messages are in. */
  readonly jid: string
  /** The author within a group, or the device a `sender` receipt goes to. */
  readonly participant?: string
  /** The message ids; the first is the receipt's `id`, the rest go in a `<list>`. */
  readonly messageIds: Arr.NonEmptyReadonlyArray<string>
  /** Absent or `delivery` is a plain delivery receipt, which carries no `type`. */
  readonly type?: ReceiptType
  /** Seconds since the epoch; written as `t` on `read` and `read-self` receipts. */
  readonly timestamp?: number
}

/**
 * A `<receipt>` for one or more messages (Baileys' `sendReceipt`). A `sender`
 * receipt for a user or LID chat is addressed to the `participant` and names
 * the chat as `recipient`; everything else goes `to` the chat, with the
 * `participant` when given.
 */
export const receiptStanza = ({
  jid,
  participant,
  messageIds: [first, ...rest],
  type,
  timestamp,
}: ReceiptOptions): BinaryNode => {
  const toSender =
    type === 'sender' &&
    participant !== undefined &&
    (Jid.isUser(jid) || Jid.isLid(jid))
  const reads = type === 'read' || type === 'read-self'
  return node(
    'receipt',
    {
      id: first,
      t: reads && timestamp !== undefined ? String(timestamp) : undefined,
      ...(toSender
        ? { recipient: jid, to: participant }
        : { to: jid, participant }),
      type: type === undefined || type === 'delivery' ? undefined : type,
    },
    rest.length === 0
      ? undefined
      : [
          node(
            'list',
            {},
            rest.map(id => node('item', { id })),
          ),
        ],
  )
}

const preKeyNode = (key: {
  readonly keyId: number
  readonly publicKey: Uint8Array
}): BinaryNode =>
  node('key', {}, [
    node('id', {}, u24be(key.keyId)),
    node('value', {}, key.publicKey),
  ])

const signedPreKeyNode = (key: {
  readonly keyId: number
  readonly publicKey: Uint8Array
  readonly signature: Uint8Array
}): BinaryNode =>
  node('skey', {}, [
    node('id', {}, u24be(key.keyId)),
    node('value', {}, key.publicKey),
    node('signature', {}, key.signature),
  ])

/** The attributes of the stanza a retry receipt answers. */
export interface RetryStanza {
  readonly id: string
  readonly from: string
  readonly participant?: string | undefined
  readonly recipient?: string | undefined
  /** The stanza's `t`. */
  readonly t: string | number
}

/** Our keys, attached to a retry receipt so the sender can start a fresh session. */
export interface RetryKeys {
  /** The identity public key, 32 bytes (no `0x05` prefix). */
  readonly identityKey: Uint8Array
  readonly signedPreKey: {
    readonly keyId: number
    readonly publicKey: Uint8Array
    readonly signature: Uint8Array
  }
  readonly preKey?: {
    readonly keyId: number
    readonly publicKey: Uint8Array
  }
  /** `encodeDeviceIdentity(account)`. */
  readonly deviceIdentity: Uint8Array
}

export interface RetryReceiptOptions {
  readonly stanza: RetryStanza
  /** How many times we have asked for this message, starting at 1. */
  readonly count: number
  readonly registrationId: number
  /** Included from the second attempt on, or when the session must be rebuilt. */
  readonly keys?: RetryKeys
}

/**
 * The retry receipt that asks a sender to re-encrypt a message we could not
 * decrypt (Baileys' `sendRetryRequest`):
 *
 * ```
 * <receipt id to type=retry [recipient] [participant]>
 *   <retry count id t v=1 error=0/>
 *   <registration>u32 BE</registration>
 *   [<keys><type>05</type><identity/>[<key/>]<skey/><device-identity/></keys>]
 * </receipt>
 * ```
 */
export const retryReceipt = ({
  stanza,
  count,
  registrationId,
  keys,
}: RetryReceiptOptions): BinaryNode =>
  node(
    'receipt',
    {
      id: stanza.id,
      type: 'retry',
      to: stanza.from,
      recipient: stanza.recipient || undefined,
      participant: stanza.participant || undefined,
    },
    [
      node('retry', {
        count: String(count),
        id: stanza.id,
        t: String(stanza.t),
        v: '1',
        error: '0',
      }),
      node('registration', {}, u32be(registrationId)),
      ...(keys === undefined
        ? []
        : [
            node('keys', {}, [
              node('type', {}, Uint8Array.of(KEY_BUNDLE_TYPE)),
              node('identity', {}, keys.identityKey),
              ...(keys.preKey === undefined ? [] : [preKeyNode(keys.preKey)]),
              signedPreKeyNode(keys.signedPreKey),
              node('device-identity', {}, keys.deviceIdentity),
            ]),
          ]),
    ],
  )

// ---------------------------------------------------------------------------
// Devices and keys

/**
 * The usync IQ that lists the devices of some users:
 *
 * ```
 * <iq to=s.whatsapp.net type=get xmlns=usync>
 *   <usync sid mode=query context last=true index=0>
 *     <query><devices version=2/></query>
 *     <list><user jid/>...</list>
 *   </usync>
 * </iq>
 * ```
 *
 * The JIDs are reduced to their user (no device) and deduplicated; ones that
 * are not JIDs are left out.
 */
export const usyncDevicesQuery = (
  jids: ReadonlyArray<string>,
  sid: string,
  context: 'message' | 'background' = 'message',
): BinaryNode =>
  node('iq', { to: Jid.SERVER_JID, type: 'get', xmlns: 'usync' }, [
    node('usync', { context, mode: 'query', sid, last: 'true', index: '0' }, [
      node('query', {}, [node('devices', { version: '2' })]),
      node(
        'list',
        {},
        Arr.dedupe(jids.map(Jid.normalizeUser))
          .filter(jid => jid !== '')
          .map(jid => node('user', { jid })),
      ),
    ]),
  ])

/** Rejects an IQ result that is an error or not a `result`. */
const checkResult = (
  result: BinaryNode,
  what: string,
): Result.Result<void, MessageError> => {
  const failure = errorOf(result)
  if (Option.isSome(failure)) {
    return invalid(`${what}: error ${failure.value.code} ${failure.value.text}`)
  }
  const { type } = result.attrs
  return type === undefined || type === 'result'
    ? Result.succeed(undefined)
    : invalid(`${what}: unexpected iq type ${type}`)
}

/** One of our own devices: the user (PN or LID) and its device number. */
interface OwnDevice {
  readonly user: string
  readonly device: number
}

const ownDevices = (me: {
  readonly id: string
  readonly lid?: string | undefined
}): ReadonlyArray<OwnDevice> => {
  const pn = Jid.decodeLoose(me.id)
  const lid = Option.fromUndefinedOr(me.lid).pipe(
    Option.flatMap(Jid.decodeLoose),
  )
  const pnDevice = Option.match(pn, {
    onNone: () => 0,
    onSome: jid => jid.device ?? 0,
  })
  return [
    ...Option.toArray(pn).map(jid => ({ user: jid.user, device: pnDevice })),
    ...Option.toArray(lid).map(jid => ({
      user: jid.user,
      device: jid.device ?? pnDevice,
    })),
  ]
}

/** The server a listed device lives on: hosted devices move to `hosted`/`hosted.lid`. */
const deviceServer = (user: Jid.Jid, hosted: boolean): Jid.Server => {
  if (!hosted) return user.server
  const lid =
    user.domainType === Jid.DomainType.Lid ||
    user.domainType === Jid.DomainType.HostedLid
  return lid ? 'hosted.lid' : 'hosted'
}

const userDeviceJids = (
  user: BinaryNode,
  own: ReadonlyArray<OwnDevice>,
  excludeZeroDevices: boolean,
): Result.Result<ReadonlyArray<string>, MessageError> =>
  Result.gen(function* () {
    const decoded = Option.fromUndefinedOr(user.attrs.jid).pipe(
      Option.flatMap(Jid.decode),
    )
    const devices = child(user, 'devices')
    if (Option.isNone(decoded) || Option.isNone(devices)) return []
    const failure = errorOf(devices.value)
    if (Option.isSome(failure)) {
      return yield* invalid(
        `devices of ${user.attrs.jid}: error ${failure.value.code} ${failure.value.text}`,
      )
    }
    const list = children(
      Option.getOrUndefined(child(devices.value, 'device-list')),
      'device',
    )
    return list.flatMap(({ attrs }) => {
      const device = Number(attrs.id)
      const keyIndex = Number(attrs['key-index'])
      const hosted = attrs.is_hosted === 'true'
      const ours = own.some(
        mine => mine.user === decoded.value.user && mine.device === device,
      )
      const keep =
        Number.isInteger(device) &&
        device >= 0 &&
        (!excludeZeroDevices || device !== 0) &&
        !ours &&
        // A device other than the primary one needs a key index.
        (device === 0 || keyIndex > 0)
      return keep
        ? [
            Jid.encode(
              decoded.value.user,
              deviceServer(decoded.value, hosted),
              device,
            ),
          ]
        : []
    })
  })

/** The `<user>` entries of a usync result, with or without the `<usync>` wrapper. */
const usyncUsers = (result: BinaryNode): ReadonlyArray<BinaryNode> => {
  const container = Option.getOrElse(child(result, 'usync'), () => result)
  return children(Option.getOrUndefined(child(container, 'list')), 'user')
}

/**
 * The device JIDs in a usync devices result, following Baileys'
 * `extractDeviceJids`:
 *
 * - our own device (`me.id`, or the same device of `me.lid`) is skipped, our
 *   other devices are kept;
 * - device 0 is skipped when `excludeZeroDevices`;
 * - a device other than 0 needs a positive `key-index`;
 * - an `is_hosted` device is addressed on `hosted`/`hosted.lid`.
 *
 * Users without a usable `jid` or without a `<devices>` child are ignored; a
 * `<devices>` carrying an `<error>` fails the whole result.
 */
export const parseUsyncDevices = (
  result: BinaryNode,
  me: { readonly id: string; readonly lid?: string | undefined },
  excludeZeroDevices: boolean,
): Result.Result<ReadonlyArray<string>, MessageError> =>
  Result.gen(function* () {
    yield* checkResult(result, 'usync devices')
    const own = ownDevices(me)
    const lists = yield* Result.all(
      usyncUsers(result).map(user =>
        userDeviceJids(user, own, excludeZeroDevices),
      ),
    )
    return Arr.dedupe(lists.flat())
  })

/**
 * The IQ that fetches pre-key bundles for devices without a session. `force`
 * adds `reason=identity`, which asks for fresh keys for a session that must be
 * rebuilt.
 */
export const encryptKeysQuery = (
  jids: ReadonlyArray<string>,
  options: { readonly force?: boolean } = {},
): BinaryNode =>
  node('iq', { to: Jid.SERVER_JID, type: 'get', xmlns: 'encrypt' }, [
    node(
      'key',
      {},
      jids.map(jid =>
        node('user', { jid, reason: options.force ? 'identity' : undefined }),
      ),
    ),
  ])

/** A public key in `PreKeyBundle` form: 33 bytes with the `0x05` prefix. */
const prefixedKey = (
  key: Uint8Array,
  what: string,
): Result.Result<Uint8Array, MessageError> => {
  if (key.length === 32) {
    return Result.succeed(concat(Uint8Array.of(KEY_BUNDLE_TYPE), key))
  }
  return key.length === 33 && key[0] === KEY_BUNDLE_TYPE
    ? Result.succeed(key)
    : invalid(`${what} must be 32 bytes, not ${key.length}`)
}

/** `<key>`/`<skey>`: an `id` (u24) and a `value`, plus a `signature` on signed keys. */
const readKey = (
  key: BinaryNode,
  what: string,
): Result.Result<
  {
    keyId: number
    publicKey: Uint8Array
    signature: Option.Option<Uint8Array>
  },
  MessageError
> =>
  Result.gen(function* () {
    const keyId = yield* required(childUInt(key, 'id', 3), `${what} id`)
    const value = yield* required(childBytes(key, 'value'), `${what} value`)
    return {
      keyId,
      publicKey: yield* prefixedKey(value, what),
      signature: childBytes(key, 'signature'),
    }
  })

const bundleOf = (
  user: BinaryNode,
  jid: string,
): Result.Result<PreKeyBundle, MessageError> =>
  Result.gen(function* () {
    const registrationId = yield* required(
      childUInt(user, 'registration', 4),
      `registration of ${jid}`,
    )
    const identity = yield* required(
      childBytes(user, 'identity'),
      `identity of ${jid}`,
    )
    const signed = yield* readKey(
      yield* required(child(user, 'skey'), `signed pre-key of ${jid}`),
      `signed pre-key of ${jid}`,
    )
    const signature = yield* required(
      signed.signature,
      `signed pre-key signature of ${jid}`,
    )
    const oneTime = yield* Result.all(
      Option.toArray(child(user, 'key')).map(key =>
        readKey(key, `pre-key of ${jid}`),
      ),
    )
    return {
      registrationId,
      identityKey: yield* prefixedKey(identity, `identity of ${jid}`),
      signedPreKey: {
        keyId: signed.keyId,
        publicKey: signed.publicKey,
        signature,
      },
      ...(oneTime[0] === undefined
        ? {}
        : {
            preKey: {
              keyId: oneTime[0].keyId,
              publicKey: oneTime[0].publicKey,
            },
          }),
    }
  })

/**
 * The pre-key bundles in an `encrypt` key query result. Public keys come back
 * in the 33-byte form `SignalRepository.injectE2ESession` takes. A `<user>`
 * that carries an `<error>` (no keys for that device) is left out, so compare
 * against the JIDs asked for; a malformed one fails the result.
 */
export const parsePreKeyBundles = (
  result: BinaryNode,
): Result.Result<
  ReadonlyArray<{ readonly jid: string; readonly bundle: PreKeyBundle }>,
  MessageError
> =>
  Result.gen(function* () {
    yield* checkResult(result, 'encrypt key query')
    const users = children(
      Option.getOrUndefined(child(result, 'list')),
      'user',
    ).filter(user => Option.isNone(errorOf(user)))
    return yield* Result.all(
      users.map(user =>
        Result.gen(function* () {
          const jid = yield* required(
            Option.fromUndefinedOr(user.attrs.jid),
            'user without jid',
          )
          return { jid, bundle: yield* bundleOf(user, jid) }
        }),
      ),
    )
  })

// ---------------------------------------------------------------------------
// Outgoing

/** An `<enc v=2 type=...>` node; `extraAttrs` (e.g. `mediatype`, `decrypt-fail`) are added to it. */
export const encNode = (
  enc: { readonly type: string; readonly ciphertext: Uint8Array },
  extraAttrs: Readonly<Record<string, string>> = {},
): BinaryNode =>
  node('enc', { v: '2', type: enc.type, ...extraAttrs }, enc.ciphertext)

/** `<to jid><enc v=2 type=pkmsg|msg>ciphertext</enc></to>`, one entry of `<participants>`. */
export const participantNode = (
  jid: string,
  enc: { readonly type: string; readonly ciphertext: Uint8Array },
  extraAttrs?: Readonly<Record<string, string>>,
): BinaryNode => node('to', { jid }, [encNode(enc, extraAttrs)])

export interface MessageStanzaOptions {
  readonly id: string
  readonly to: string
  /** Defaults to `text`. */
  readonly type?: 'text' | 'media' | 'reaction' | 'poll' | 'event'
  /** Directs a retry resend to one participant of a group. */
  readonly participant?: string
  /** The `<to>` nodes of `encryptForDevices`. */
  readonly participants?: ReadonlyArray<BinaryNode>
  /** The group `skmsg` `<enc>`, or the single `<enc>` of a retry resend. */
  readonly enc?: BinaryNode
  /** `encodeDeviceIdentity(account)`, required when any recipient got a `pkmsg`. */
  readonly deviceIdentity?: Uint8Array
  /** `participantHash` of the devices that were sent the message. */
  readonly phash?: string
  /** Further attributes (`addressing_mode`, `category`, `edit`, `expiration`, ...). */
  readonly extraAttrs?: Readonly<Record<string, string>>
}

/**
 * The outgoing `<message>`, children in Baileys' order: the group `<enc>`,
 * `<participants>` (only when there are any) and `<device-identity>`.
 */
export const messageStanza = (options: MessageStanzaOptions): BinaryNode => {
  const content = [
    ...(options.enc === undefined ? [] : [options.enc]),
    ...(options.participants === undefined || options.participants.length === 0
      ? []
      : [node('participants', {}, options.participants)]),
    ...(options.deviceIdentity === undefined
      ? []
      : [node('device-identity', {}, options.deviceIdentity)]),
  ]
  return node(
    'message',
    {
      ...options.extraAttrs,
      id: options.id,
      to: options.to,
      type: options.type ?? 'text',
      participant: options.participant,
      phash: options.phash,
    },
    content.length === 0 ? undefined : content,
  )
}

export interface PeerStanzaOptions {
  readonly id: string
  /** Our own phone: `normalizeUser(me.id)`. */
  readonly to: string
  /** The single `<enc>` the phone can decrypt. */
  readonly enc: BinaryNode
  /** `encodeDeviceIdentity(account)`, required when the `<enc>` is a `pkmsg`. */
  readonly deviceIdentity?: Uint8Array
  /** `push_priority`, see `peerPriority`; absent leaves the attribute out. */
  readonly pushPriority?: 'high' | 'high_force'
  /** Adds `privacy_sensitive="1"`, see `peerPriority`. */
  readonly privacySensitive?: boolean
}

/**
 * How urgently the server pushes a peer message to the phone, as whatsmeow
 * sends them: `high` for an app-state key request, `high_force` and
 * `privacy_sensitive` for a history request, nothing for the rest.
 */
export const peerPriority = (
  message: Message,
): Pick<PeerStanzaOptions, 'pushPriority' | 'privacySensitive'> => {
  const protocol = message.protocolMessage
  if (protocol?.type === ProtocolMessageType.APP_STATE_SYNC_KEY_REQUEST) {
    return { pushPriority: 'high' }
  }
  return protocol?.peerDataOperationRequestMessage
    ?.peerDataOperationRequestType ===
    PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND
    ? { pushPriority: 'high_force', privacySensitive: true }
    : {}
}

/**
 * The `<message>` that carries a peer message (app-state and history requests)
 * to our own phone:
 *
 * ```
 * <message id to type="text" category="peer" push_priority? privacy_sensitive?>
 *   <enc v="2" type="pkmsg|msg"/>
 *   <device-identity/>   (only for a pkmsg)
 *   <meta appdata="default"/>
 * </message>
 * ```
 *
 * Unlike a chat message it has no `<participants>`: the `<enc>` sits directly
 * under the stanza, because the message is encrypted for one device, the
 * phone. The children follow Baileys, which attaches `<meta>` as an additional
 * node after the device identity.
 */
export const peerStanza = (options: PeerStanzaOptions): BinaryNode =>
  node(
    'message',
    {
      id: options.id,
      to: options.to,
      type: 'text',
      category: 'peer',
      ...(options.pushPriority === undefined
        ? {}
        : { push_priority: options.pushPriority }),
      ...(options.privacySensitive === true ? { privacy_sensitive: '1' } : {}),
    },
    [
      options.enc,
      ...(options.deviceIdentity === undefined
        ? []
        : [node('device-identity', {}, options.deviceIdentity)]),
      node('meta', { appdata: 'default' }),
    ],
  )

export interface EncryptForDevicesOptions {
  /**
   * The chat the message is for. In a 1:1 fan-out our own devices get the
   * message wrapped in a `DeviceSentMessage` naming it; with `distribution` it
   * is the group the distribution belongs to.
   */
  readonly destinationJid: string
  /**
   * Group fan-out: the Signal `SenderKeyDistributionMessage` bytes from
   * `encryptGroupMessage`. Every device is sent `message` with
   * `senderKeyDistributionMessage(destinationJid, distribution)` added (pass
   * `{}` for a pure key delivery), without the `DeviceSentMessage` wrapping.
   * Hosted devices are skipped: they do not take sender keys.
   */
  readonly distribution?: Uint8Array
  /** Our LID, so devices of our own LID user count as ours too. */
  readonly meLid?: string
  /** Attributes added to every `<enc>`. */
  readonly extraAttrs?: Readonly<Record<string, string>>
}

export interface EncryptedForDevices {
  /** One `<to>` node per device that could be encrypted for. */
  readonly nodes: ReadonlyArray<BinaryNode>
  /** Whether any node is a `pkmsg`, which makes the stanza carry `<device-identity>`. */
  readonly shouldIncludeDeviceIdentity: boolean
}

/** How many devices are encrypted for at once. */
const ENCRYPT_CONCURRENCY = 16

/**
 * Pads and encrypts `message` for each device, in the order given. Sessions
 * must exist already (`injectE2ESession` from `parsePreKeyBundles`).
 *
 * - The sending device itself (`meJid`, `options.meLid`) is skipped.
 * - Our own other devices (same user as `meJid` or `options.meLid`) receive
 *   `deviceSentMessage(destinationJid, message)`; everyone else the plain
 *   message. With `options.distribution` nobody gets a wrapper (see there).
 * - A device that cannot be encrypted for is logged and left out; when that is
 *   every device the effect fails with `Encrypt`.
 */
export const encryptForDevices = Effect.fn('Messages.encryptForDevices')(
  function* (
    devices: ReadonlyArray<string>,
    meJid: string,
    message: Message,
    options: EncryptForDevicesOptions,
  ) {
    const repository = yield* SignalRepository
    const { destinationJid, distribution, meLid } = options
    const isSender = (jid: string): boolean => jid === meJid || jid === meLid
    const isOwn = (jid: string): boolean =>
      Jid.sameUser(jid, meJid) ||
      (meLid !== undefined && Jid.sameUser(jid, meLid))
    const hostedExcluded = (jid: string): boolean =>
      distribution !== undefined &&
      (Jid.isHostedUser(jid) || Jid.isHostedLid(jid))
    const targets = Arr.dedupe(devices).filter(
      jid => !isSender(jid) && !hostedExcluded(jid),
    )

    const payloadFor = (jid: string): Message => {
      if (distribution !== undefined) {
        return {
          ...message,
          ...senderKeyDistributionMessage(destinationJid, distribution),
        }
      }
      return isOwn(jid) ? deviceSentMessage(destinationJid, message) : message
    }

    const encryptOne = (jid: string) =>
      encodeMessage(payloadFor(jid)).pipe(
        Effect.flatMap(bytes => repository.encryptMessage(jid, bytes)),
        Effect.map(enc => Option.some({ jid, enc })),
        Effect.catch(error =>
          Effect.logWarning(
            `failed to encrypt for ${jid}: ${error.message}`,
          ).pipe(Effect.as(Option.none())),
        ),
      )

    const encrypted = (yield* Effect.forEach(targets, encryptOne, {
      concurrency: ENCRYPT_CONCURRENCY,
    })).flatMap(Option.toArray)
    if (targets.length > 0 && encrypted.length === 0) {
      return yield* messageError('Encrypt', 'all encryptions failed')
    }
    return {
      nodes: encrypted.map(({ jid, enc }) =>
        participantNode(jid, enc, options.extraAttrs),
      ),
      shouldIncludeDeviceIdentity: encrypted.some(
        ({ enc }) => enc.type === 'pkmsg',
      ),
    } satisfies EncryptedForDevices
  },
)

/**
 * Pads and encrypts a peer message for our phone (`jid`, its device 0) as it
 * is: a request to the phone is not a copy of something we sent to a chat,
 * so unlike `encryptForDevices` it gets no `DeviceSentMessage` (whatsmeow's
 * `preparePeerMessageNode`). The session must exist already. Returns the
 * `<enc>` for `peerStanza` and whether it is a `pkmsg`, which makes the
 * stanza carry `<device-identity>`.
 */
export const encryptForPeer = Effect.fn('Messages.encryptForPeer')(function* (
  jid: string,
  message: Message,
) {
  const repository = yield* SignalRepository
  const bytes = yield* encodeMessage(message)
  const enc = yield* repository
    .encryptMessage(jid, bytes)
    .pipe(Effect.mapError(encryptFailed))
  return { enc: encNode(enc), isPreKey: enc.type === 'pkmsg' }
})

/**
 * Pads and encrypts `message` with our sender key for the group, creating the
 * key on first use. Returns the `skmsg` `<enc>` for `messageStanza` and the
 * sender key distribution bytes to deliver with `encryptForDevices`.
 */
export const encryptForGroup = Effect.fn('Messages.encryptForGroup')(function* (
  groupJid: string,
  meJid: string,
  message: Message,
  extraAttrs?: Readonly<Record<string, string>>,
) {
  const repository = yield* SignalRepository
  const bytes = yield* encodeMessage(message)
  const { ciphertext, senderKeyDistributionMessage: distribution } =
    yield* repository
      .encryptGroupMessage(groupJid, meJid, bytes)
      .pipe(Effect.mapError(encryptFailed))
  return {
    enc: encNode({ type: 'skmsg', ciphertext }, extraAttrs),
    distribution,
  }
})

/**
 * The `ADVSignedDeviceIdentity` sent in `<device-identity>`, with the
 * `accountSignatureKey` included (unlike the one sent while pairing).
 */
export const encodeDeviceIdentity = (account: Account): Uint8Array =>
  ADVSignedDeviceIdentity.encode({
    details: account.details,
    ...(account.accountSignatureKey.length === 0
      ? {}
      : { accountSignatureKey: account.accountSignatureKey }),
    accountSignature: account.accountSignature,
    deviceSignature: account.deviceSignature,
  })

// ---------------------------------------------------------------------------
// Status and WebMessageInfo

/**
 * The delivery status a receipt `type` means for the message it is about: no
 * type or `delivery` is `DELIVERY_ACK`, `sender` is `SERVER_ACK`, `played` is
 * `PLAYED`, `read` and `read-self` are `READ`. Other types change no status.
 */
export const statusFromReceiptType = (
  type: string | undefined,
): Option.Option<number> => {
  switch (type) {
    case undefined:
    case 'delivery':
      return Option.some(WebMessageInfoStatus.DELIVERY_ACK)
    case 'sender':
      return Option.some(WebMessageInfoStatus.SERVER_ACK)
    case 'played':
      return Option.some(WebMessageInfoStatus.PLAYED)
    case 'read':
    case 'read-self':
      return Option.some(WebMessageInfoStatus.READ)
    default:
      return Option.none()
  }
}

const STATUSES: ReadonlyArray<number> = Object.values(WebMessageInfoStatus)
const STUB_TYPES: ReadonlyArray<number> = Object.values(WebMessageInfoStubType)

const isStatus = (value: number): value is WebMessageInfoStatus =>
  STATUSES.includes(value)

const isStubType = (value: number): value is WebMessageInfoStubType =>
  STUB_TYPES.includes(value)

/**
 * A `StoredMessage` as the protobuf record WhatsApp (and Baileys) use. Stored
 * bytes that no longer decode leave the record without `message`, and status
 * or stub values outside the enums are dropped.
 */
export const webMessageInfoFromStored = (
  stored: StoredMessage,
): WebMessageInfo => {
  const message =
    stored.message === undefined
      ? undefined
      : Result.getOrUndefined(Message.decode(stored.message))
  const { participant } = stored.key
  return {
    key: protoKey(stored.key),
    ...(message === undefined ? {} : { message }),
    messageTimestamp: BigInt(stored.timestamp),
    ...(isStatus(stored.status) ? { status: stored.status } : {}),
    ...(participant === undefined ? {} : { participant }),
    ...(stored.pushName === undefined ? {} : { pushName: stored.pushName }),
    ...(stored.stubType !== undefined && isStubType(stored.stubType)
      ? { messageStubType: stored.stubType }
      : {}),
    ...(stored.stubParameters === undefined
      ? {}
      : { messageStubParameters: stored.stubParameters }),
  }
}

/**
 * The inverse of `webMessageInfoFromStored`. `None` without a `key.remoteJid`
 * and `key.id`. The participant is the key's, else the record's; a missing
 * status is `PENDING`, a missing timestamp 0.
 */
export const storedFromWebMessageInfo = (
  info: WebMessageInfo,
): Option.Option<StoredMessage> => {
  const remoteJid = info.key?.remoteJid
  const id = info.key?.id
  if (remoteJid === undefined || id === undefined) return Option.none()
  const participant = info.key?.participant ?? info.participant
  return Option.some({
    key: {
      remoteJid,
      fromMe: info.key?.fromMe ?? false,
      id,
      ...(participant === undefined ? {} : { participant }),
    },
    timestamp: Number(info.messageTimestamp ?? 0n),
    status: info.status ?? WebMessageInfoStatus.PENDING,
    ...(info.pushName === undefined ? {} : { pushName: info.pushName }),
    ...(info.message === undefined
      ? {}
      : { message: Message.encode(info.message) }),
    ...(info.messageStubType === undefined
      ? {}
      : { stubType: info.messageStubType }),
    ...(info.messageStubParameters === undefined
      ? {}
      : { stubParameters: info.messageStubParameters }),
  })
}
