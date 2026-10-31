import { Data } from 'effect'
import type { Result } from 'effect'

import type { Change, Collection } from './AppState'
import type { MessageKey } from './AuthCreds'
import type { BinaryNode } from './BinaryNode'
import type { HistoryChunk } from './HistorySync'
import type { MediaError } from './Media'
import type { StoredMessage } from './MessageStore'
import type { PeerDataOperationRequestResponseMessage } from './proto/Message'

/**
 * Why a connection ended. The numeric codes are the ones WhatsApp sends in
 * `<stream:error>`/`<failure>` stanzas and the ones Baileys maps WebSocket
 * failures to, so consumers can switch on them regardless of origin.
 */
export const DisconnectReason = {
  ConnectionClosed: 428,
  ConnectionLost: 408,
  ConnectionReplaced: 440,
  TimedOut: 408,
  LoggedOut: 401,
  Forbidden: 403,
  BadSession: 500,
  RestartRequired: 515,
  MultideviceMismatch: 411,
  UnavailableService: 503,
} as const
export type DisconnectReason =
  (typeof DisconnectReason)[keyof typeof DisconnectReason]

/** Codes after which the stored credentials are no longer valid. */
export const isLoggedOutCode = (code: number): boolean =>
  code === DisconnectReason.LoggedOut ||
  code === DisconnectReason.Forbidden ||
  code === 419

/** The identity WhatsApp assigned to this device after pairing. */
export interface Me {
  readonly id: string
  readonly lid?: string | undefined
  readonly name?: string | undefined
}

export type ConnectionState = Data.TaggedEnum<{
  /** The WebSocket is being opened. */
  Connecting: {}
  /** The Noise handshake is running. */
  Handshaking: {}
  /** Not paired yet; the server is handing out QR refs. */
  Pairing: { readonly qr: string | undefined }
  /** Logged in and receiving stanzas. */
  Open: { readonly me: Me }
  /** The connection ended; `code` is a {@link DisconnectReason} when known. */
  Closed: { readonly code: number; readonly reason: string }
}>
export const ConnectionState = Data.taggedEnum<ConnectionState>()

export type WhatsAppEvent = Data.TaggedEnum<{
  /** Emitted on every connection state transition. */
  ConnectionUpdate: { readonly state: ConnectionState }
  /** A fresh QR code string to render; expires after `WhatsAppConfig.qrTimeout`. */
  QrCode: { readonly qr: string }
  /** The phone accepted the pairing; the server will restart the stream next. */
  PairingSuccess: { readonly me: Me }
  /** Credentials changed and were persisted to the `AuthStore`. */
  CredsUpdate: {}
  /** New messages: `notify` for live traffic, `append` for history or offline catch-up. */
  MessagesUpsert: {
    readonly messages: ReadonlyArray<StoredMessage>
    readonly type: 'notify' | 'append'
  }
  /** Delivery status of a message we sent changed (`WebMessageInfo.Status`). */
  MessageStatusUpdate: { readonly key: MessageKey; readonly status: number }
  /** A receipt stanza for a message (`delivery`, `read`, `played`, `retry`, ...). */
  MessageReceipt: {
    readonly key: MessageKey
    readonly receiptType: string
    readonly participant: string | undefined
    readonly timestamp: number
  }
  /**
   * One processed chunk of history from the phone. Its messages are already in
   * the `MessageStore` (and the LID mappings and trusted-contact tokens in the
   * `AuthStore`); the chats, contacts and past participants are for the
   * consumer to keep. `isLatest` is true for the first chunk after linking
   * (no history had been processed before) and never for an on-demand chunk.
   * `peerDataRequestSessionId` ties an on-demand chunk to the
   * `requestHistory` call that asked for it.
   */
  HistorySync: {
    readonly chunk: HistoryChunk
    readonly isLatest: boolean
    readonly peerDataRequestSessionId: string | undefined
  }
  /**
   * The phone answered a request to upload expired media again: the new
   * `directPath`, or why it could not. `key` names the message.
   */
  MediaReupload: {
    readonly key: MessageKey
    readonly result: Result.Result<{ readonly directPath: string }, MediaError>
  }
  /**
   * The phone answered a peer data request. `messages` are the messages it
   * sent again for placeholders (already stored and announced as a
   * `MessagesUpsert`); empty for other answers.
   */
  PeerDataResponse: {
    readonly response: PeerDataOperationRequestResponseMessage
    readonly messages: ReadonlyArray<StoredMessage>
  }
  /**
   * One app-state collection caught up with the account: the changes since
   * the version the device had (every record of a collection the device had
   * never synced), each with what it means. Changes this device made with
   * `modifyChat` are announced the same way once the server accepted them.
   * The LID mappings they carry are already in the `AuthStore`, and a new
   * push name in the credentials.
   */
  AppStateSync: {
    readonly collection: Collection
    readonly version: number
    readonly changes: ReadonlyArray<Change>
  }
  /** A stanza nothing in the client interprets yet. */
  UnhandledNode: { readonly node: BinaryNode }
}>
export const WhatsAppEvent = Data.taggedEnum<WhatsAppEvent>()
