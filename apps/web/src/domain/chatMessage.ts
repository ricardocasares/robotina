import { Effect, Match, Option, Result, Schema, String, pipe } from 'effect'
import { Base64 } from 'effect/encoding'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { MessageKey, Messages, Proto } from '@robotina/whatsapp'
import type { StoredMessage } from '@robotina/whatsapp'

import { ChatJid, decode as decodeChatJid } from './chatJid'
import * as MediaSize from './mediaSize'
import * as Waveform from './waveform'

/**
 * A stored message decoded for the UI: who sent it, when, whether it got
 * through, and what it holds. The protobuf bytes stay in the store; the
 * pages only ever see a `ChatMessage`.
 */

export const DeliveryStatus = Schema.Literals([
  'Error',
  'Pending',
  'Sent',
  'Delivered',
  'Read',
  'Played',
])
export type DeliveryStatus = typeof DeliveryStatus.Type

/** A `WebMessageInfo.Status` code; anything unknown reads as `Pending`. */
export const statusFromCode = (status: number): DeliveryStatus =>
  Match.value(status).pipe(
    Match.withReturnType<DeliveryStatus>(),
    Match.when(Proto.WebMessageInfoStatus.ERROR, () => 'Error'),
    Match.when(Proto.WebMessageInfoStatus.PENDING, () => 'Pending'),
    Match.when(Proto.WebMessageInfoStatus.SERVER_ACK, () => 'Sent'),
    Match.when(Proto.WebMessageInfoStatus.DELIVERY_ACK, () => 'Delivered'),
    Match.when(Proto.WebMessageInfoStatus.READ, () => 'Read'),
    Match.when(Proto.WebMessageInfoStatus.PLAYED, () => 'Played'),
    Match.orElse(() => 'Pending'),
  )

/**
 * The chat list persists each chat's last message, content included, so a
 * field added to a variant reads with a default from rows written before it
 * existed.
 */
const withStoredDefault = <S extends Schema.Top>(schema: S, value: S['Type']) =>
  schema.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(value)))

export const MessageContent = defineTaggedUnion({
  Text: { text: Schema.String },
  Image: {
    maybeCaption: Schema.Option(Schema.String),
    maybeSize: withStoredDefault(
      Schema.Option(MediaSize.MediaSize),
      Option.none(),
    ),
    maybeThumbnail: withStoredDefault(
      Schema.Option(Schema.String),
      Option.none(),
    ),
  },
  Video: {
    maybeCaption: Schema.Option(Schema.String),
    isGif: Schema.Boolean,
    isVideoNote: withStoredDefault(Schema.Boolean, false),
    maybeSize: withStoredDefault(
      Schema.Option(MediaSize.MediaSize),
      Option.none(),
    ),
    maybeSeconds: withStoredDefault(Schema.Option(Schema.Int), Option.none()),
    maybeThumbnail: withStoredDefault(
      Schema.Option(Schema.String),
      Option.none(),
    ),
  },
  Audio: {
    isVoiceNote: Schema.Boolean,
    maybeSeconds: Schema.Option(Schema.Int),
    waveform: withStoredDefault(Waveform.Waveform, []),
  },
  Document: { maybeFileName: Schema.Option(Schema.String) },
  Sticker: {},
  Reaction: { emoji: Schema.String, targetKey: MessageKey },
  AlternateVersion: {},
  Deleted: {},
  System: { stubType: Schema.Int, parameters: Schema.Array(Schema.String) },
  Unsupported: { kind: Schema.String },
})
export type MessageContent = typeof MessageContent.Type

export const ChatMessage = Schema.Struct({
  key: MessageKey,
  chatJid: ChatJid,
  timestamp: Schema.Int,
  isFromMe: Schema.Boolean,
  maybeSender: Schema.Option(ChatJid),
  maybePushName: Schema.Option(Schema.String),
  status: DeliveryStatus,
  content: MessageContent,
})
export type ChatMessage = typeof ChatMessage.Type

export const sameKey = (a: MessageKey, b: MessageKey): boolean =>
  a.id === b.id && a.remoteJid === b.remoteJid && a.fromMe === b.fromMe

/** The message's id within its chat: the key's id and the side that sent it. Rows and media are filed under it. */
export const idOf = (key: MessageKey): string =>
  `${key.fromMe ? 'me' : 'them'}-${key.id}`

/** Whether the thread downloads the media of the content to show it: photos, stickers, audio, videos and GIFs. */
export const showsMedia = (content: MessageContent): boolean =>
  MessageContent.matchOrElse<boolean>(
    content,
    {
      Image: () => true,
      Sticker: () => true,
      Audio: () => true,
      Video: () => true,
    },
    () => false,
  )

/** Whether the thread waits for the reader to ask before downloading the media: a video, which can be large. A GIF plays as it arrives. */
export const downloadsOnRequest = (content: MessageContent): boolean =>
  MessageContent.matchOrElse<boolean>(
    content,
    { Video: ({ isGif }) => !isGif },
    () => false,
  )

/** The content as the chat list keeps it: without the inline thumbnail of a photo or a video, which the list never shows. */
export const withoutThumbnail = (content: MessageContent): MessageContent =>
  MessageContent.matchOrElse<MessageContent>(
    content,
    {
      Image: image =>
        modifyFields(image, { maybeThumbnail: () => Option.none() }),
      Video: video =>
        modifyFields(video, { maybeThumbnail: () => Option.none() }),
    },
    () => content,
  )

const PROTOCOL_KIND = 'protocolMessage'

/** Whether the content is shown as a row of the thread: reactions, other versions of a message already shown, and the protocol traffic the app does not interpret are not. */
export const isBubble = (content: MessageContent): boolean =>
  MessageContent.matchOrElse<boolean>(
    content,
    {
      Reaction: () => false,
      AlternateVersion: () => false,
      Unsupported: ({ kind }) => kind !== PROTOCOL_KIND,
    },
    () => true,
  )

const withDetail = (label: string, maybeDetail: Option.Option<string>) =>
  pipe(
    maybeDetail,
    Option.filter(String.isNonEmpty),
    Option.match({
      onNone: () => label,
      onSome: detail => `${label} · ${detail}`,
    }),
  )

const reactionPreview = (emoji: string): string =>
  String.isNonEmpty(emoji) ? `Reacted ${emoji}` : 'Removed a reaction'

/** One line for the chat list and for media rows. */
export const previewText = (content: MessageContent): string =>
  MessageContent.match<string>(content, {
    Text: ({ text }) => text,
    Image: ({ maybeCaption }) => withDetail('Photo', maybeCaption),
    Video: ({ maybeCaption, isGif, isVideoNote }) =>
      isVideoNote
        ? 'Video message'
        : withDetail(isGif ? 'GIF' : 'Video', maybeCaption),
    Audio: ({ isVoiceNote }) => (isVoiceNote ? 'Voice message' : 'Audio'),
    Document: ({ maybeFileName }) => withDetail('Document', maybeFileName),
    Sticker: () => 'Sticker',
    Reaction: ({ emoji }) => reactionPreview(emoji),
    AlternateVersion: () => 'Another version of a photo or video',
    Deleted: () => 'This message was deleted',
    System: () => 'System message',
    Unsupported: () => 'Unsupported message',
  })

// DECODE

type Extractor = (message: Proto.Message) => Option.Option<MessageContent>

/** The small JPEG a sender's phone embeds in a photo or a video, as a data URL the thread shows until the media arrives. */
const thumbnailOf = (bytes: Uint8Array | undefined): Option.Option<string> =>
  pipe(
    Option.fromNullishOr(bytes),
    Option.filter(thumbnail => thumbnail.length > 0),
    Option.map(
      thumbnail => `data:image/jpeg;base64,${Base64.encode(thumbnail)}`,
    ),
  )

const textContent: Extractor = message =>
  pipe(
    Option.fromNullishOr(message.conversation),
    Option.orElse(() =>
      Option.fromNullishOr(message.extendedTextMessage?.text),
    ),
    Option.map(text => MessageContent.Text({ text })),
  )

const imageContent: Extractor = message =>
  pipe(
    Option.fromNullishOr(message.imageMessage),
    Option.map(image =>
      MessageContent.Image({
        maybeCaption: Option.fromNullishOr(image.caption),
        maybeSize: MediaSize.fromDimensions(image.width, image.height),
        maybeThumbnail: thumbnailOf(image.jpegThumbnail),
      }),
    ),
  )

const videoContent: Extractor = message =>
  pipe(
    Option.fromNullishOr(message.videoMessage),
    Option.map(video =>
      MessageContent.Video({
        maybeCaption: Option.fromNullishOr(video.caption),
        isGif: video.gifPlayback ?? false,
        isVideoNote: false,
        maybeSize: MediaSize.fromDimensions(video.width, video.height),
        maybeSeconds: Option.fromNullishOr(video.seconds),
        maybeThumbnail: thumbnailOf(video.jpegThumbnail),
      }),
    ),
  )

const videoNoteContent: Extractor = message =>
  pipe(
    Option.fromNullishOr(message.ptvMessage),
    Option.map(video =>
      MessageContent.Video({
        maybeCaption: Option.none(),
        isGif: false,
        isVideoNote: true,
        maybeSize: MediaSize.fromDimensions(video.width, video.height),
        maybeSeconds: Option.fromNullishOr(video.seconds),
        maybeThumbnail: thumbnailOf(video.jpegThumbnail),
      }),
    ),
  )

const audioContent: Extractor = message =>
  pipe(
    Option.fromNullishOr(message.audioMessage),
    Option.map(audio =>
      MessageContent.Audio({
        isVoiceNote: audio.ptt ?? false,
        maybeSeconds: Option.fromNullishOr(audio.seconds),
        waveform: Waveform.fromBytes(audio.waveform),
      }),
    ),
  )

const documentContent: Extractor = message =>
  pipe(
    Option.fromNullishOr(message.documentMessage),
    Option.map(document =>
      MessageContent.Document({
        maybeFileName: Option.fromNullishOr(document.fileName),
      }),
    ),
  )

const stickerContent: Extractor = message =>
  pipe(
    Option.fromNullishOr(message.stickerMessage),
    Option.map(() => MessageContent.Sticker()),
  )

const participantField = (
  participant: string | undefined,
): Readonly<{ participant?: string }> =>
  participant === undefined ? {} : { participant }

/** The key a reaction points at; what the reaction leaves out is read as the reacting message's own chat and id, from someone else. */
const reactionTargetKey = (
  reaction: Proto.ReactionMessage,
  own: MessageKey,
): MessageKey => {
  const target: Proto.MessageKey = reaction.key ?? {}

  return {
    remoteJid: target.remoteJid ?? own.remoteJid,
    fromMe: target.fromMe ?? false,
    id: target.id ?? own.id,
    ...participantField(target.participant),
  }
}

const reactionContent =
  (own: MessageKey): Extractor =>
  message =>
    pipe(
      Option.fromNullishOr(message.reactionMessage),
      Option.map(reaction =>
        MessageContent.Reaction({
          emoji: reaction.text ?? '',
          targetKey: reactionTargetKey(reaction, own),
        }),
      ),
    )

const protocolContent: Extractor = message =>
  pipe(
    Option.fromNullishOr(message.protocolMessage),
    Option.map(protocol =>
      Match.value(protocol.type).pipe(
        Match.withReturnType<MessageContent>(),
        Match.when(Proto.ProtocolMessageType.REVOKE, () =>
          MessageContent.Deleted(),
        ),
        Match.orElse(() =>
          MessageContent.Unsupported({ kind: 'protocolMessage' }),
        ),
      ),
    ),
  )

const unsupportedContent = (message: Proto.Message): MessageContent =>
  MessageContent.Unsupported({
    kind: pipe(
      Messages.contentType(message),
      Option.getOrElse((): string => 'empty'),
    ),
  })

const contentOfMessage = (
  own: MessageKey,
  message: Proto.Message,
): MessageContent =>
  pipe(
    Option.firstSomeOf([
      textContent(message),
      imageContent(message),
      videoContent(message),
      videoNoteContent(message),
      audioContent(message),
      documentContent(message),
      stickerContent(message),
      reactionContent(own)(message),
      protocolContent(message),
    ]),
    Option.getOrElse(() => unsupportedContent(message)),
  )

/** The associations that make a message another version of its parent: the HD copy of a photo or video, the video of a motion photo. */
const ALTERNATE_VERSION_TYPES: ReadonlyArray<Proto.MessageAssociationType> = [
  Proto.MessageAssociationType.HD_IMAGE_DUAL_UPLOAD,
  Proto.MessageAssociationType.HD_VIDEO_DUAL_UPLOAD,
  Proto.MessageAssociationType.HEVC_VIDEO_DUAL_UPLOAD,
  Proto.MessageAssociationType.MOTION_PHOTO,
]

const isAlternateVersion = (message: Proto.Message): boolean =>
  Option.exists(
    Messages.messageAssociation(message),
    ({ associationType }) =>
      associationType !== undefined &&
      ALTERNATE_VERSION_TYPES.includes(associationType),
  )

const contentOfBytes = (own: MessageKey, bytes: Uint8Array): MessageContent =>
  Result.match(Proto.Message.decode(bytes), {
    onFailure: () => MessageContent.Unsupported({ kind: 'undecodable' }),
    onSuccess: message =>
      isAlternateVersion(message)
        ? MessageContent.AlternateVersion()
        : contentOfMessage(own, Messages.unwrapMessage(message)),
  })

const contentOfStub = (stored: StoredMessage): MessageContent =>
  pipe(
    Option.fromNullishOr(stored.stubType),
    Option.match({
      onNone: () => MessageContent.Unsupported({ kind: 'empty' }),
      onSome: stubType =>
        MessageContent.System({
          stubType,
          parameters: stored.stubParameters ?? [],
        }),
    }),
  )

const contentOf = (stored: StoredMessage): MessageContent =>
  pipe(
    Option.fromNullishOr(stored.message),
    Option.match({
      onNone: () => contentOfStub(stored),
      onSome: bytes => contentOfBytes(stored.key, bytes),
    }),
  )

/** From me: nobody; in a group: the participant (nobody when it is not a `ChatJid`); in a 1:1 chat: the chat itself. */
const senderOf = (
  key: MessageKey,
  chatJid: ChatJid,
): Option.Option<ChatJid> => {
  if (key.fromMe) {
    return Option.none()
  }

  return pipe(
    Option.fromNullishOr(key.participant),
    Option.match({
      onNone: () => Option.some(chatJid),
      onSome: decodeChatJid,
    }),
  )
}

/**
 * Decodes a stored message. `None` when its chat is not a `ChatJid`. The
 * content comes from `Proto.Message.decode` seen through
 * `Messages.unwrapMessage`; bytes that do not decode are `Unsupported`.
 */
export const fromStored = (stored: StoredMessage): Option.Option<ChatMessage> =>
  Option.map(decodeChatJid(stored.key.remoteJid), chatJid => ({
    key: stored.key,
    chatJid,
    timestamp: stored.timestamp,
    isFromMe: stored.key.fromMe,
    maybeSender: senderOf(stored.key, chatJid),
    maybePushName: Option.fromNullishOr(stored.pushName),
    status: statusFromCode(stored.status),
    content: contentOf(stored),
  }))
