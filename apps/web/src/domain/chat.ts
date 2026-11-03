import { Effect, Match, Option, Order, Schema, String, pipe } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

import { MessageKey, Proto } from '@robotina/whatsapp'
import type { AppState, HistorySync } from '@robotina/whatsapp'

import {
  ChatJid,
  ChatKind,
  decode as decodeJid,
  isStatusBroadcast,
  kindOf,
} from './chatJid'
import {
  ChatMessage,
  DeliveryStatus,
  MessageContent,
  isBubble,
  sameKey,
  withoutThumbnail,
} from './chatMessage'

/**
 * One chat as the list shows it: what the phone knows about it (unread
 * count, archived, pinned, muted) and the newest message as a preview. The
 * phone's history chunks build it, live messages and app-state actions
 * change it, and the `Directory` keeps one per JID.
 */

/** `maybeUntil` in seconds; `None` while muted means forever. */
export const Mute = defineTaggedUnion({
  NotMuted: {},
  Muted: { maybeUntil: Schema.Option(Schema.Int) },
})
export type Mute = typeof Mute.Type

export const isMuted = (mute: Mute, nowSeconds: number): boolean =>
  Mute.match(mute, {
    NotMuted: () => false,
    Muted: ({ maybeUntil }) =>
      Option.match(maybeUntil, {
        onNone: () => true,
        onSome: until => until > nowSeconds,
      }),
  })

export const LastMessage = Schema.Struct({
  key: MessageKey,
  timestamp: Schema.Int,
  isFromMe: Schema.Boolean,
  maybeSender: Schema.Option(ChatJid),
  status: DeliveryStatus,
  content: MessageContent,
})
export type LastMessage = typeof LastMessage.Type

export const Chat = Schema.Struct({
  jid: ChatJid,
  kind: ChatKind,
  maybeName: Schema.Option(Schema.String),
  unreadCount: Schema.Int,
  isArchived: Schema.Boolean,
  maybePinnedAt: Schema.Option(Schema.Int),
  mute: Mute,
  isReadOnly: Schema.Boolean,
  maybeLastMessage: Schema.Option(LastMessage),
  lastActivityAt: Schema.Int,
  /**
   * The phone said it holds no message of the chat older than the ones it
   * sent, so there is nothing to ask it for. Chats stored before the field
   * existed read as not complete.
   */
  isHistoryComplete: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
})
export type Chat = typeof Chat.Type

export const isPinned = (chat: Chat): boolean =>
  Option.isSome(chat.maybePinnedAt)

export const markRead = (chat: Chat): Chat => ({ ...chat, unreadCount: 0 })

const UNPINNED = -1

const descending = (value: number): number => -value

const byPin = Order.mapInput(Order.Number, (chat: Chat) =>
  descending(Option.getOrElse(chat.maybePinnedAt, () => UNPINNED)),
)

const byActivity = Order.mapInput(Order.Number, (chat: Chat) =>
  descending(chat.lastActivityAt),
)

const byJid = Order.mapInput(Order.String, (chat: Chat) => chat.jid)

/** Pinned chats first (the newest pin on top), then by the last activity, newest first. */
export const byRecency: Order.Order<Chat> = Order.combine(
  byPin,
  Order.combine(byActivity, byJid),
)

const nonEmpty = (value: string | undefined): Option.Option<string> =>
  pipe(Option.fromNullishOr(value), Option.filter(String.isNonEmpty))

const firstNonEmpty = (
  ...values: ReadonlyArray<string | undefined>
): Option.Option<string> => Option.firstSomeOf(values.map(nonEmpty))

const wholeNumber = (value: number): number => Math.trunc(value)

const muteFromHistory = (muteEndTime: number | undefined): Mute => {
  const seconds = muteEndTime ?? 0

  if (seconds === 0) {
    return Mute.NotMuted()
  }
  if (seconds < 0) {
    return Mute.Muted({ maybeUntil: Option.none() })
  }
  return Mute.Muted({ maybeUntil: Option.some(wholeNumber(seconds)) })
}

const unreadCountFromHistory = (
  unreadCount: number | undefined,
  markedAsUnread: boolean | undefined,
): number => {
  const counted = Math.max(0, wholeNumber(unreadCount ?? 0))

  return markedAsUnread === true ? Math.max(1, counted) : counted
}

const pinnedAtFromHistory = (
  pinned: number | undefined,
): Option.Option<number> =>
  pipe(
    Option.fromNullishOr(pinned),
    Option.filter(seconds => seconds > 0),
    Option.map(wholeNumber),
  )

/** Whether the phone says it holds nothing older of `chat` than what its chunk carried. */
export const isCompleteOnPhone = (chat: HistorySync.HistoryChat): boolean =>
  chat.endOfHistoryTransferType ===
  Proto.EndOfHistoryTransferType.COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY

/** Marks the chat as one the phone has nothing older of. */
export const completeHistory = (chat: Chat): Chat =>
  chat.isHistoryComplete ? chat : { ...chat, isHistoryComplete: true }

/**
 * A chat from a history chunk. `None` when the id is not a `ChatJid` or the
 * chat is the status broadcast, which is not a chat. A chat the phone marked
 * as unread shows at least one unread message, whatever its count says.
 */
export const fromHistory = (
  chat: HistorySync.HistoryChat,
): Option.Option<Chat> =>
  pipe(
    decodeJid(chat.id),
    Option.filter(jid => !isStatusBroadcast(jid)),
    Option.map((jid): Chat => ({
      jid,
      kind: kindOf(jid),
      maybeName: firstNonEmpty(chat.displayName, chat.name, chat.username),
      unreadCount: unreadCountFromHistory(
        chat.unreadCount,
        chat.markedAsUnread,
      ),
      isArchived: chat.archived ?? false,
      maybePinnedAt: pinnedAtFromHistory(chat.pinned),
      mute: muteFromHistory(chat.muteEndTime),
      isReadOnly: chat.readOnly ?? false,
      maybeLastMessage: Option.none(),
      lastActivityAt: wholeNumber(
        chat.conversationTimestamp ?? chat.lastMessageTimestamp ?? 0,
      ),
      isHistoryComplete: isCompleteOnPhone(chat),
    })),
  )

const lastMessageOf = (message: ChatMessage): LastMessage => ({
  key: message.key,
  timestamp: message.timestamp,
  isFromMe: message.isFromMe,
  maybeSender: message.maybeSender,
  status: message.status,
  content: withoutThumbnail(message.content),
})

const isRevocationOf = (preview: LastMessage, message: ChatMessage): boolean =>
  MessageContent.guards.Deleted(message.content) &&
  sameKey(preview.key, message.key)

const isNewerThan = (preview: LastMessage, message: ChatMessage): boolean =>
  message.timestamp > preview.timestamp ||
  (message.timestamp === preview.timestamp &&
    !sameKey(preview.key, message.key))

const withPreview = (
  chat: Chat,
  message: ChatMessage,
  countsAsUnread: boolean,
): Chat => ({
  ...chat,
  maybeLastMessage: Option.some(lastMessageOf(message)),
  lastActivityAt: Math.max(chat.lastActivityAt, message.timestamp),
  unreadCount: countsAsUnread ? chat.unreadCount + 1 : chat.unreadCount,
})

/**
 * A message of this chat: one newer than the preview replaces it and bumps
 * the activity, and counts as unread when the caller says so; an older one
 * changes nothing. A message with the preview's own timestamp but another
 * key is newer (two messages can arrive within one second). A revocation of
 * the preview replaces it without counting again. A reaction is not a row of
 * the thread, so it changes nothing.
 */
export const applyMessage = (
  chat: Chat,
  message: ChatMessage,
  countsAsUnread: boolean,
): Chat => {
  if (!isBubble(message.content)) {
    return chat
  }

  return Option.match(chat.maybeLastMessage, {
    onNone: () => withPreview(chat, message, countsAsUnread),
    onSome: preview => {
      if (isRevocationOf(preview, message)) {
        return withPreview(chat, message, false)
      }
      if (isNewerThan(preview, message)) {
        return withPreview(chat, message, countsAsUnread)
      }
      return chat
    },
  })
}

/**
 * A chat first seen through its first message, which counts as unread when
 * the caller says so. A reaction leaves the chat without a preview.
 */
export const fromFirstMessage = (
  jid: ChatJid,
  message: ChatMessage,
  countsAsUnread: boolean,
): Chat =>
  applyMessage(
    {
      jid,
      kind: kindOf(jid),
      maybeName: Option.none(),
      unreadCount: 0,
      isArchived: false,
      maybePinnedAt: Option.none(),
      mute: Mute.NotMuted(),
      isReadOnly: false,
      maybeLastMessage: Option.none(),
      lastActivityAt: message.timestamp,
      isHistoryComplete: false,
    },
    message,
    countsAsUnread,
  )

/** A chat first seen through a message: nothing is known beyond the message. */
export const fresh = (jid: ChatJid, message: ChatMessage): Chat =>
  fromFirstMessage(jid, message, false)

/** The preview's delivery status, when the key is the preview's. */
export const applyStatus = (
  chat: Chat,
  key: MessageKey,
  status: DeliveryStatus,
): Chat =>
  Option.match(chat.maybeLastMessage, {
    onNone: () => chat,
    onSome: preview =>
      sameKey(preview.key, key) && preview.status !== status
        ? {
            ...chat,
            maybeLastMessage: Option.some({ ...preview, status }),
          }
        : chat,
  })

const muteFromAction = (muted: boolean, until: Option.Option<number>): Mute =>
  muted
    ? Mute.Muted({
        maybeUntil: pipe(
          until,
          Option.map(milliseconds => Math.floor(milliseconds / 1000)),
          Option.filter(seconds => seconds > 0),
        ),
      })
    : Mute.NotMuted()

/**
 * An app-state action about this chat: archive, pin, mute, mark read, clear
 * (drops the preview) or delete (`None`). Actions about other things leave
 * the chat as it is. A pin carries no time, so the chat's last activity
 * stands in for it, and a chat that is already pinned keeps its pin.
 */
export const applyAction = (
  chat: Chat,
  action: AppState.Action,
): Option.Option<Chat> =>
  Match.value(action).pipe(
    Match.withReturnType<Option.Option<Chat>>(),
    Match.tag('Archive', ({ archived }) =>
      Option.some({ ...chat, isArchived: archived }),
    ),
    Match.tag('Pin', ({ pinned }) =>
      Option.some({
        ...chat,
        maybePinnedAt: pinned
          ? Option.orElse(chat.maybePinnedAt, () =>
              Option.some(chat.lastActivityAt),
            )
          : Option.none(),
      }),
    ),
    Match.tag('Mute', ({ muted, until }) =>
      Option.some({ ...chat, mute: muteFromAction(muted, until) }),
    ),
    Match.tag('MarkRead', ({ read }) =>
      Option.some({
        ...chat,
        unreadCount: read ? 0 : Math.max(1, chat.unreadCount),
      }),
    ),
    Match.tag('ClearChat', () =>
      Option.some({ ...chat, maybeLastMessage: Option.none() }),
    ),
    Match.tag('DeleteChat', () => Option.none()),
    Match.orElse(() => Option.some(chat)),
  )
