import { Array, Match, Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

import { Me, MessageKey, Proto } from '@robotina/whatsapp'
import type { WhatsAppEvent } from '@robotina/whatsapp'

import { ChatJid, decode } from '../domain/chatJid'
import {
  ChatMessage,
  DeliveryStatus,
  fromStored,
  statusFromCode,
} from '../domain/chatMessage'
import { toMe } from '../domain/session'

/**
 * The client's events as the app's Schemas: the ones the root acts on
 * (pairing) and the ones the chat page shows (messages, statuses, history
 * chunks). Anything else the projector alone consumes.
 */

export const SessionEvent = defineTaggedUnion({
  ReceivedQrCode: { qr: Schema.String },
  SucceededPairing: { me: Me },
})
export type SessionEvent = typeof SessionEvent.Type

export const toSessionEvent = (
  event: WhatsAppEvent,
): Option.Option<SessionEvent> =>
  Match.value(event).pipe(
    Match.withReturnType<Option.Option<SessionEvent>>(),
    Match.tag('QrCode', ({ qr }) =>
      Option.some(SessionEvent.ReceivedQrCode({ qr })),
    ),
    Match.tag('PairingSuccess', ({ me }) =>
      Option.some(SessionEvent.SucceededPairing({ me: toMe(me) })),
    ),
    Match.orElse(() => Option.none()),
  )

export const ChatEvent = defineTaggedUnion({
  ReceivedMessages: { messages: Schema.Array(ChatMessage) },
  ChangedMessageStatus: { key: MessageKey, status: DeliveryStatus },
  ReceivedHistoryChunk: {
    chatJids: Schema.Array(ChatJid),
    /** The chats the phone holds nothing older of than what it has sent. */
    completeChatJids: Schema.Array(ChatJid),
    isOnDemand: Schema.Boolean,
    maybeProgress: Schema.Option(Schema.Int),
  },
})
export type ChatEvent = typeof ChatEvent.Type

export const toChatEvent = (event: WhatsAppEvent): Option.Option<ChatEvent> =>
  Match.value(event).pipe(
    Match.withReturnType<Option.Option<ChatEvent>>(),
    Match.tag('MessagesUpsert', ({ messages }) =>
      Option.some(
        ChatEvent.ReceivedMessages({
          messages: Array.getSomes(Array.map(messages, fromStored)),
        }),
      ),
    ),
    Match.tag('MessageStatusUpdate', ({ key, status }) =>
      Option.some(
        ChatEvent.ChangedMessageStatus({
          key,
          status: statusFromCode(status),
        }),
      ),
    ),
    Match.tag('HistorySync', ({ chunk, peerDataRequestSessionId }) =>
      Option.some(
        ChatEvent.ReceivedHistoryChunk({
          chatJids: Array.dedupe(
            Array.getSomes(
              Array.map(chunk.messages, message =>
                decode(message.key.remoteJid),
              ),
            ),
          ),
          completeChatJids: Array.getSomes(
            Array.map(
              Array.filter(
                chunk.chats,
                chat =>
                  chat.endOfHistoryTransferType ===
                  Proto.EndOfHistoryTransferType
                    .COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY,
              ),
              chat => decode(chat.id),
            ),
          ),
          isOnDemand: peerDataRequestSessionId !== undefined,
          maybeProgress: Option.map(
            Option.fromNullishOr(chunk.progress),
            Math.round,
          ),
        }),
      ),
    ),
    Match.orElse(() => Option.none()),
  )
