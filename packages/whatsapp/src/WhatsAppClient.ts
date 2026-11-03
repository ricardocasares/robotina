/**
 * The top-level client: owns the conversation with WhatsApp once a
 * `Connection` is open. It turns the stanzas the connection does not handle
 * itself into messages, receipts and status updates, and turns `sendText`
 * calls into encrypted stanzas.
 *
 * ```
 * Connection.nodes ──▶ handleNode ─┬─ message ─▶ decrypt ─▶ MessageStore ─▶ MessagesUpsert, ack, receipt
 *                                  │             ├─ history sync notification ─▶ queue ─▶ worker ─▶ HistorySync
 *                                  │             └─ peer data response ─────────▶ PeerDataResponse
 *                                  ├─ receipt ─▶ status updates, or a retry resend
 *                                  ├─ ack ─────▶ MessageStatusUpdate (SERVER_ACK / ERROR)
 *                                  ├─ notification (mediaretry) ─▶ MediaReupload, wakes requestMediaReupload
 *                                  └─ other ───▶ UnhandledNode (notification and call are acked first)
 * Connection.events ──────────────────────────▶ events (merged with the above)
 *
 * sendMessage ─▶ devices (usync, cached) ─▶ sessions (key query) ─▶ encrypt ─▶ <message>
 * sendMedia ───▶ Media.upload ─▶ sendMessage       downloadMedia ─▶ Media.download (─▶ re-upload request on 404/410)
 * requestHistory ─▶ encrypt for our phone only ─▶ <message category="peer">
 * ```
 *
 * The protocol pieces are `Messages.ts`; this module is the wiring, the
 * caches and the bookkeeping:
 *
 * - Stanzas are handled one at a time, in arrival order, because Signal
 *   sessions depend on it. A stanza that fails is logged and skipped.
 * - Sends to one recipient are serialised, so two concurrent sends cannot both
 *   set up the same session.
 * - Device lists and group metadata are cached for five minutes.
 * - Which devices already hold our sender key for a group is remembered under
 *   the `sender-key-memory` key kind, so only the first group message to a
 *   device carries `<participants>`.
 * - History sync chunks are processed by one worker fiber, in the order they
 *   arrive, so the stanza loop never waits for a download. A notification is
 *   believed only when our own account sent it (`fromMe`). The phone's
 *   protocol messages (history notifications, peer data responses) are acted
 *   on but never stored or announced.
 * - Media is encrypted and moved by `Media`; this module adds the stanza
 *   (`type="media"`, `mediatype` on every `<enc>`), the quote, and the
 *   request that makes the phone upload expired media again.
 *
 * @module
 */
import {
  Array as Arr,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  HashMap,
  HashSet,
  Layer,
  Option,
  PubSub,
  Queue,
  Ref,
  Result,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef,
} from 'effect'
import type { Scope } from 'effect'
import { SecureRandom } from 'effect/crypto'
import type { HttpClient } from 'effect/http'
import type { Socket } from 'effect/socket'

import {
  AppStateError,
  COLLECTIONS,
  lidMappingEntries as appStateLidMappings,
  blobReference,
  changesOf,
  decodeExternalMutations,
  decodePatches,
  decodeSnapshot,
  decodeSnapshotBlob,
  emptyState,
  encodePatch,
  expandKey,
  keyIdFromString,
  keyIdsOf,
  keyRequest,
  keyShareOf,
  parseSyncReply,
  patchFor,
  patchQuery,
  serverSyncCollections,
  syncQuery,
} from './AppState'
import type {
  Change,
  ChatModification,
  Collection,
  CollectionReply,
  CollectionRequest,
  Keys,
  ResolvedPatch,
} from './AppState'
import type { AuthCreds, MessageKey } from './AuthCreds'
import { AuthStore } from './AuthStore'
import type { AuthStoreError } from './AuthStore'
import type { LtHashState } from './AuthStore'
import { allChildren, child, children, node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { WhatsAppConfig } from './Config'
import type { WhatsAppConfigService } from './Config'
import { Connection } from './Connection'
import type { ConnectionError, Disconnect, IqError } from './Connection'
import { randomBytes } from './Crypto'
import { WhatsAppEvent } from './Events'
import type { ConnectionState, Me } from './Events'
import { metadataQuery, parseMetadata } from './Groups'
import type { GroupMetadata } from './Groups'
import {
  fromNotification,
  lidMappingEntries,
  notificationOf,
  onDemandRequest,
  peerDataResponseOf,
  shouldProcess,
  tcTokenEntries,
} from './HistorySync'
import type { HistoryChunk, HistorySyncError } from './HistorySync'
import * as Jid from './Jid'
import {
  Media,
  MediaError,
  decodeReuploadNotification,
  mediaContent,
  mediaMessage,
  mediaTypeAttr,
  mediaTypeOf,
  reuploadRequest,
} from './Media'
import type { MediaContent, MediaInput } from './Media'
import { MessageStore } from './MessageStore'
import type { MessageStoreError, StoredMessage } from './MessageStore'
import {
  ackStanza,
  decodeMessageStanza,
  decryptStanza,
  encodeDeviceIdentity,
  encryptForDevices,
  encryptForGroup,
  encryptForPeer,
  encryptKeysQuery,
  generateMessageId,
  messageStanza,
  parsePreKeyBundles,
  parseUsyncDevices,
  peerPriority,
  peerStanza,
  quoteContext,
  receiptStanza,
  retryReceipt,
  stanzaTypeOf,
  statusFromReceiptType,
  storedFromWebMessageInfo,
  textMessage,
  toStoredMessage,
  unwrapMessage,
  usyncDevicesQuery,
} from './Messages'
import type {
  DecodedMessageStanza,
  DecryptedStanza,
  MessageError,
  ReceiptOptions,
  ReceiptType,
  RetryKeys,
  TextOptions,
} from './Messages'
import { pairingCodeRequest } from './Pairing'
import { generateNext } from './PreKeys'
import { SignalRepository } from './SignalRepository'
import type { PreKeyBundle, SignalError } from './SignalRepository'
import {
  HistorySyncType,
  Message,
  WebMessageInfo,
  WebMessageInfoStatus,
  WebMessageInfoStubType,
} from './proto/Message'
import type { ContextInfo, HistorySyncNotification } from './proto/Message'

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Why an operation of the client failed. `reason` says which layer:
 *
 * - `NotConnected`: the connection is not open (yet, or any more).
 * - `NoDevices`: the recipient has no device to encrypt for.
 * - `Connection`: the transport failed or a query timed out.
 * - `Signal`: a session or key operation failed, or no device could be
 *   encrypted for.
 * - `Store`: the `AuthStore` or `MessageStore` failed, or the credentials are
 *   not what the operation needs.
 * - `Iq`: the server answered a query with an `<error>`.
 * - `Media`: the media service failed: an upload or download, the CDN, the
 *   phone's answer to a re-upload request, or the message carries no media
 *   (`cause` is the `MediaError`, whose `reason` says which).
 * - `Protocol`: a stanza or reply was malformed, or the input was unusable.
 */
export class SendError extends Schema.TaggedError<SendError>()('SendError', {
  reason: Schema.Literals([
    'NotConnected',
    'NoDevices',
    'Connection',
    'Signal',
    'Store',
    'Iq',
    'Media',
    'Protocol',
  ]),
  detail: Schema.optionalKey(Schema.String),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail === undefined
      ? this.reason
      : `${this.reason}: ${this.detail}`
  }
}

const sendError = (
  reason: SendError['reason'],
  detail?: string,
  cause?: unknown,
): SendError =>
  new SendError({
    reason,
    ...(detail === undefined ? {} : { detail }),
    ...(cause === undefined ? {} : { cause }),
  })

type Failure =
  | SendError
  | ConnectionError
  | IqError
  | SignalError
  | AuthStoreError
  | MessageStoreError
  | MessageError
  | MediaError
  | HistorySyncError
  | AppStateError

/** Folds the errors of the modules below into the client's own. */
const toSendError = (error: Failure): SendError => {
  switch (error._tag) {
    case 'SendError':
      return error
    case 'IqError':
      return sendError('Iq', error.message, error)
    case 'ConnectionError':
      return sendError(
        error.reason === 'Closed' ? 'NotConnected' : 'Connection',
        error.message,
        error,
      )
    case 'SignalError':
      return sendError('Signal', error.message, error)
    case 'AuthStoreError':
    case 'MessageStoreError':
      return sendError('Store', error.reason, error)
    case 'MessageError':
      return sendError(
        error.reason === 'Encrypt' ? 'Signal' : 'Protocol',
        error.message,
        error,
      )
    case 'MediaError':
      return sendError('Media', error.message, error)
    case 'HistorySyncError':
      return sendError(
        error.reason === 'Store' ? 'Store' : 'Protocol',
        error.message,
        error,
      )
    case 'AppStateError':
      return sendError('Protocol', error.message, error)
  }
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export interface SendTextOptions {
  /** The message being replied to; its text is embedded in the quote. */
  readonly quoted?: StoredMessage
  /** JIDs mentioned in the text. */
  readonly mentions?: ReadonlyArray<string>
}

export interface SendMessageOptions {
  /** Use this id instead of generating one. */
  readonly messageId?: string
}

export interface SendMediaOptions extends SendMessageOptions {
  /** The message being replied to; its text, when it has one, is embedded in the quote. */
  readonly quoted?: StoredMessage
}

export interface DownloadMediaOptions {
  /**
   * When the CDN no longer has the media, ask the phone to upload it again
   * and download from the new path (once). Needs a `StoredMessage`: the
   * request names the message by its key. Defaults to true.
   */
  readonly reupload?: boolean
}

export interface RequestHistoryOptions {
  /** The chat to fetch older messages of. */
  readonly chatJid: string
  /** The oldest message the client has of that chat: the phone sends messages from before it. */
  readonly oldestMessage: StoredMessage
  /** How many messages to ask for. */
  readonly count: number
}

export interface WhatsAppClientService {
  /**
   * Connection events (`ConnectionUpdate`, `QrCode`, `PairingSuccess`,
   * `CredsUpdate`) merged with messaging events (`MessagesUpsert`,
   * `MessageStatusUpdate`, `MessageReceipt`, `HistorySync`, `MediaReupload`,
   * `PeerDataResponse`, `UnhandledNode`). A subscriber first receives the last
   * 32 events, so one attached right after the layer was built does not miss
   * the early ones. The stream ends when the connection has closed and
   * everything it delivered was handled.
   */
  readonly events: Stream.Stream<WhatsAppEvent>
  /** The connection's state. */
  readonly state: SubscriptionRef.SubscriptionRef<ConnectionState>
  /** Our identity from the stored credentials; `None` before pairing. */
  readonly me: Effect.Effect<Option.Option<Me>>
  /** Resolves when the connection has ended, with the final code and reason. */
  readonly closed: Effect.Effect<Disconnect>
  /**
   * Sends a text message. The stored message (status `PENDING` until the
   * server acknowledges it) is returned; `MessageStatusUpdate` events follow.
   */
  sendText(
    jid: string,
    text: string,
    options?: SendTextOptions,
  ): Effect.Effect<StoredMessage, SendError>
  /** Sends any message to a chat (a user, LID or group JID). */
  sendMessage(
    jid: string,
    message: Message,
    options?: SendMessageOptions,
  ): Effect.Effect<StoredMessage, SendError>
  /**
   * Uploads `media` (encrypted, to the media CDN) and sends it to a chat as
   * an image, video, audio, document or sticker message. A failed upload
   * fails with `Media` and stores nothing; `viewOnce` media is sent inside a
   * `viewOnceMessageV2`. Returns the stored message, like `sendMessage`.
   */
  sendMedia(
    jid: string,
    media: MediaInput,
    options?: SendMediaOptions,
  ): Effect.Effect<StoredMessage, SendError>
  /**
   * Downloads and decrypts the media of a message, verifying its mac and
   * hashes. Takes a stored message (as delivered by `MessagesUpsert`) or a
   * bare `Message`; one without downloadable media fails with `Media`. When
   * the CDN answers 404 or 410 and `options.reupload` allows it, the phone is
   * asked to upload the media again (`requestMediaReupload`) and the download
   * retried from the new path; a second failure is final.
   */
  downloadMedia(
    message: StoredMessage | Message,
    options?: DownloadMediaOptions,
  ): Effect.Effect<Uint8Array, SendError>
  /**
   * Asks the phone to upload the media of a message again and waits for its
   * answer (`WhatsAppConfig.queryTimeout`), returning the new `directPath`.
   * Fails with `Connection` when no answer comes and with `Media` when the
   * phone cannot provide the media. Concurrent requests for one message share
   * one request. The answer is also announced as `MediaReupload`.
   */
  requestMediaReupload(
    message: StoredMessage,
  ): Effect.Effect<{ readonly directPath: string }, SendError>
  /**
   * Asks the phone for messages older than `oldestMessage` in a chat. Returns
   * the id of the request message; the phone answers with a `PeerDataResponse`
   * and then `HistorySync` chunks that carry a `peerDataRequestSessionId`.
   */
  requestHistory(
    options: RequestHistoryOptions,
  ): Effect.Effect<string, SendError>
  /** Tells senders their messages were read: one `read` receipt per chat and author. */
  readMessages(keys: ReadonlyArray<MessageKey>): Effect.Effect<void, SendError>
  /**
   * Changes a chat on every device of the account: archives, pins, mutes or
   * marks it read, stars or deletes a message in it, clears or deletes it, or
   * saves its contact. The change is published as an app-state patch and,
   * once the server accepted it, announced as an `AppStateSync`. Fails with
   * `Store` before the phone has shared its app-state keys (right after
   * linking) and with `Iq` when the server refuses the patch.
   */
  modifyChat(
    jid: string,
    modification: ChatModification,
  ): Effect.Effect<void, SendError>
  /**
   * Fetches what changed in the given app-state collections (all five by
   * default) and announces it as `AppStateSync` events. The client does this
   * by itself after login, when the phone shares a key and when the server
   * says a collection changed; call it to be sure the state is current. A
   * collection that waits for a key or does not verify is skipped (and
   * logged); only connection and store failures fail the call.
   */
  syncAppState(
    collections?: ReadonlyArray<Collection>,
  ): Effect.Effect<void, SendError>
  /** Sends one receipt for messages of a chat. */
  sendReceipt(
    jid: string,
    participant: string | undefined,
    messageIds: ReadonlyArray<string>,
    type: ReceiptType,
  ): Effect.Effect<void, SendError>
  /**
   * Asks the phone behind `phoneNumber` to link this device and returns the
   * 8-character code the user types there. Only for a device that is not
   * paired yet.
   */
  requestPairingCode(phoneNumber: string): Effect.Effect<string, SendError>
  /**
   * Unlinks this device on the server (best effort) and closes the connection.
   * The stored credentials are left alone; clearing them is up to the caller.
   */
  readonly logout: Effect.Effect<void, SendError>
  /** Fetches a group's metadata, refreshing the cache that sends use. */
  readonly groupMetadata: (
    groupJid: string,
  ) => Effect.Effect<GroupMetadata, SendError>
}

// ---------------------------------------------------------------------------
// Internal state
// ---------------------------------------------------------------------------

/** Marks the end of the event PubSub; see `make`. */
const END: unique symbol = Symbol('@robotina/whatsapp/WhatsAppClient/End')
type End = typeof END

/** Events kept for subscribers that arrive late. */
const EVENT_REPLAY = 32

/** How long device lists and group metadata are trusted. */
const CACHE_TTL_MS = Duration.toMillis(Duration.minutes(5))

/** Retry receipts we send, and resends we make, per message. */
const MAX_RETRIES = 5

/** The `<ack error>` code for a stanza we could not process. */
const UNHANDLED_ERROR = 500

/** What `encryptForDevices` and `encryptForGroup` need. */
type Services = SecureRandom.SecureRandom | SignalRepository

interface Cached<A> {
  readonly value: A
  readonly expiresAt: number
}

type CacheRef<A> = Ref.Ref<HashMap.HashMap<string, Cached<A>>>

type Counters = Ref.Ref<HashMap.HashMap<string, number>>

/** A per-key lock plus the number of sends currently using it. */
interface Gate {
  readonly semaphore: Semaphore.Semaphore
  readonly users: number
}

/** The phone's answer to a request for expired media. */
interface Reupload {
  readonly directPath: string
}

/** Re-upload requests waiting for the phone, by message id. */
type Reuploads = HashMap.HashMap<
  string,
  Deferred.Deferred<Reupload, MediaError>
>

/** A re-upload request: its answer, and whether this caller sent the receipt. */
interface PendingReupload {
  readonly deferred: Deferred.Deferred<Reupload, MediaError>
  readonly owner: boolean
}

/** A history-sync notification waiting for the worker. */
interface HistoryJob {
  readonly notification: HistorySyncNotification
  /** The key of the peer message that carried it. */
  readonly key: MessageKey
  /** When that message was sent, in seconds. */
  readonly timestamp: number
}

/** The app-state bookkeeping of one connection. */
interface AppStateEnv {
  /** One sync or patch at a time: both read and write the stored versions. */
  readonly lock: Semaphore.Semaphore
  /** Sync requests for the worker fiber, oldest first. */
  readonly jobs: Queue.Queue<ReadonlyArray<Collection>>
  /** Collections parked until the phone shares the key they need. */
  readonly blocked: Ref.Ref<HashSet.HashSet<Collection>>
  /** Key ids already asked of the phone, so a blocked collection asks once. */
  readonly requested: Ref.Ref<HashSet.HashSet<string>>
  /** Whether every collection was synced (or asked to be) on this connection. */
  readonly synced: Ref.Ref<boolean>
}

interface Env {
  readonly connection: Connection['Service']
  readonly store: AuthStore['Service']
  readonly messages: MessageStore['Service']
  readonly repository: SignalRepository['Service']
  readonly media: Media['Service']
  readonly config: WhatsAppConfigService
  readonly events: PubSub.PubSub<WhatsAppEvent | End>
  readonly devices: CacheRef<ReadonlyArray<string>>
  readonly groups: CacheRef<GroupMetadata>
  /** Retry receipts we sent per incoming message. */
  readonly retryRequests: Counters
  /** Messages we sent again per message and requesting device. */
  readonly resends: Counters
  readonly locks: Ref.Ref<HashMap.HashMap<string, Gate>>
  /** Re-upload requests waiting for the phone, by message id. */
  readonly reuploads: Ref.Ref<Reuploads>
  /** History-sync notifications for the worker fiber, oldest first. */
  readonly history: Queue.Queue<HistoryJob>
  readonly appState: AppStateEnv
}

/** Who we are, as the stored credentials say. */
interface Session {
  readonly me: Me
  readonly creds: AuthCreds
}

// -- helpers ----------------------------------------------------------------

const publish = (env: Env, event: WhatsAppEvent): Effect.Effect<void> =>
  PubSub.publish(env.events, event).pipe(Effect.asVoid)

const send = (env: Env, stanza: BinaryNode): Effect.Effect<void, SendError> =>
  env.connection.send(stanza).pipe(Effect.mapError(toSendError))

const nowSeconds: Effect.Effect<number> = Clock.currentTimeMillis.pipe(
  Effect.map(millis => Math.floor(millis / 1000)),
)

/** Logs a failed handler and carries on: one bad stanza must not stop the loop. */
const logged =
  (what: string) =>
  <A, E extends Error, R>(
    self: Effect.Effect<A, E, R>,
  ): Effect.Effect<void, never, R> =>
    self.pipe(
      Effect.asVoid,
      Effect.catch(error =>
        Effect.logWarning(`${what} failed: ${error.message}`),
      ),
      Effect.catchDefect(defect =>
        Effect.logWarning(`${what} crashed`, defect),
      ),
    )

const loadCreds = (env: Env): Effect.Effect<AuthCreds, SendError> =>
  env.store.creds.pipe(
    Effect.mapError(toSendError),
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(sendError('Store', 'no credentials in the auth store')),
        onSome: Effect.succeed,
      }),
    ),
  )

/** The credentials of a paired device. */
const loadSession = Effect.fnUntraced(function* (env: Env) {
  const creds = yield* loadCreds(env)
  if (creds.me === undefined) {
    return yield* sendError('Store', 'this device is not paired yet')
  }
  return { me: creds.me, creds } satisfies Session
})

/** Like `loadSession`, but only while the connection is open. */
const openSession = Effect.fnUntraced(function* (env: Env) {
  const state = yield* SubscriptionRef.get(env.connection.state)
  if (state._tag !== 'Open') {
    return yield* sendError('NotConnected', `the connection is ${state._tag}`)
  }
  return yield* loadSession(env)
})

/** The credentials-changing operations hold the same lock as the connection. */
const updateCreds = <A, E extends Failure, R>(
  env: Env,
  change: (
    creds: AuthCreds,
  ) => Effect.Effect<{ readonly value: A; readonly creds: AuthCreds }, E, R>,
) =>
  env.store
    .transaction(
      'creds',
      loadCreds(env).pipe(
        Effect.flatMap(change),
        Effect.tap(({ creds }) =>
          env.store.saveCreds(creds).pipe(Effect.mapError(toSendError)),
        ),
        Effect.map(({ value }) => value),
      ),
    )
    .pipe(
      Effect.mapError(toSendError),
      Effect.tap(() => publish(env, WhatsAppEvent.CredsUpdate())),
    )

const lookup = <A>(
  cache: CacheRef<A>,
  key: string,
  now: number,
): Effect.Effect<Option.Option<A>> =>
  Ref.get(cache).pipe(
    Effect.map(entries =>
      HashMap.get(entries, key).pipe(
        Option.filter(entry => entry.expiresAt > now),
        Option.map(entry => entry.value),
      ),
    ),
  )

const remember = <A>(
  cache: CacheRef<A>,
  key: string,
  value: A,
  now: number,
): Effect.Effect<void> =>
  Ref.update(cache, HashMap.set(key, { value, expiresAt: now + CACHE_TTL_MS }))

/** Drops the entries that expired, so a long-lived client does not collect them. */
const prune = <A>(cache: CacheRef<A>, now: number): Effect.Effect<void> =>
  Ref.update(
    cache,
    HashMap.filter(entry => entry.expiresAt > now),
  )

/** Adds one to the counter under `key` and returns the new value. */
const bump = (counters: Counters, key: string): Effect.Effect<number> =>
  Ref.modify(counters, entries => {
    const next = Option.getOrElse(HashMap.get(entries, key), () => 0) + 1
    return [next, HashMap.set(entries, key, next)] as const
  })

// -- keyed lock -------------------------------------------------------------

const leaseGate = (env: Pick<Env, 'locks'>, key: string) =>
  Ref.modify(env.locks, gates => {
    const gate = Option.getOrElse(HashMap.get(gates, key), () => ({
      semaphore: Semaphore.makeUnsafe(1),
      users: 0,
    }))
    return [
      gate.semaphore,
      HashMap.set(gates, key, { ...gate, users: gate.users + 1 }),
    ] as const
  })

/** Drops one user of the lock, forgetting the lock once nobody uses it. */
const releaseGate = (env: Pick<Env, 'locks'>, key: string) =>
  Ref.update(env.locks, gates =>
    Option.match(HashMap.get(gates, key), {
      onNone: () => gates,
      onSome: gate =>
        gate.users <= 1
          ? HashMap.remove(gates, key)
          : HashMap.set(gates, key, { ...gate, users: gate.users - 1 }),
    }),
  )

/** Sends to one chat are serialised under its user JID. */
const lockKey = (jid: string): string => Jid.normalizeUser(jid) || jid

/** Runs `body` while holding the lock for `key`; the same key runs one at a time. */
const withLock = <A, E, R>(
  env: Pick<Env, 'locks'>,
  key: string,
  body: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    leaseGate(env, key),
    semaphore => semaphore.withPermits(1)(body),
    () => releaseGate(env, key),
  )

// ---------------------------------------------------------------------------
// Devices and sessions
// ---------------------------------------------------------------------------

/** The usync query for `users`, remembering what it learned about each. */
const fetchDevices = Effect.fn('WhatsAppClient.fetchDevices')(function* (
  env: Env,
  me: Me,
  users: ReadonlyArray<string>,
  now: number,
) {
  const sid = yield* env.connection.generateMessageTag
  const reply = yield* env.connection
    .query(usyncDevicesQuery(users, sid))
    .pipe(Effect.mapError(toSendError))
  const devices = yield* Effect.fromResult(
    parseUsyncDevices(reply, me, false),
  ).pipe(Effect.mapError(toSendError))
  // Users without a device are cached as such (our own account lists only
  // this device, which is skipped), unless the reply names users we did not
  // ask about: then it is unclear whom an empty answer belongs to.
  const byUser = Arr.groupBy(devices, Jid.normalizeUser)
  const asked = devices.every(device =>
    users.includes(Jid.normalizeUser(device)),
  )
  yield* prune(env.devices, now)
  yield* Effect.forEach(
    asked
      ? users.map(user => [user, byUser[user] ?? []] as const)
      : Object.entries(byUser),
    ([user, list]) => remember(env.devices, user, list, now),
    { discard: true },
  )
  return devices
})

/**
 * Every device of `users` we must encrypt for, ours excluded: one usync query
 * for the users whose device list is not cached (or older than five minutes).
 */
const resolveDevices = Effect.fn('WhatsAppClient.resolveDevices')(function* (
  env: Env,
  me: Me,
  users: ReadonlyArray<string>,
) {
  const wanted = Arr.dedupe(
    users.map(Jid.normalizeUser).filter(user => user !== ''),
  )
  const now = yield* Clock.currentTimeMillis
  const entries = yield* Effect.forEach(wanted, user =>
    lookup(env.devices, user, now).pipe(Effect.map(found => ({ user, found }))),
  )
  const known = entries.flatMap(({ found }) => Option.toArray(found).flat())
  const missing = entries
    .filter(({ found }) => Option.isNone(found))
    .map(({ user }) => user)
  const fetched =
    missing.length === 0 ? [] : yield* fetchDevices(env, me, missing, now)
  return Arr.dedupe([...known, ...fetched])
})

/**
 * Makes sure a session exists with every device: those without one (all of
 * them with `force`) are fetched in one key query and injected. A bundle that
 * cannot be used is logged and the device left without a session, which
 * `encryptForDevices` then skips.
 */
const assertSessions = Effect.fn('WhatsAppClient.assertSessions')(function* (
  env: Env,
  jids: ReadonlyArray<string>,
  force: boolean = false,
) {
  const unique = Arr.dedupe(jids)
  const lacking = force
    ? unique
    : yield* Effect.filter(unique, jid =>
        env.repository.hasSession(jid).pipe(Effect.map(has => !has)),
      ).pipe(Effect.mapError(toSendError))
  if (lacking.length === 0) return
  const reply = yield* env.connection
    .query(encryptKeysQuery(lacking, { force }))
    .pipe(Effect.mapError(toSendError))
  const bundles = yield* Effect.fromResult(parsePreKeyBundles(reply)).pipe(
    Effect.mapError(toSendError),
  )
  yield* Effect.forEach(
    bundles,
    ({ jid, bundle }) =>
      env.repository
        .injectE2ESession(jid, bundle)
        .pipe(
          Effect.catch(error =>
            Effect.logWarning(
              `cannot start a session with ${jid}: ${error.message}`,
            ),
          ),
        ),
    { discard: true },
  )
})

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

const fetchGroupMetadata = Effect.fn('WhatsAppClient.fetchGroupMetadata')(
  function* (env: Env, groupJid: string) {
    const reply = yield* env.connection
      .query(metadataQuery(groupJid))
      .pipe(Effect.mapError(toSendError))
    const metadata = yield* Effect.fromResult(parseMetadata(reply)).pipe(
      Effect.mapError(toSendError),
    )
    const now = yield* Clock.currentTimeMillis
    yield* prune(env.groups, now)
    yield* remember(env.groups, groupJid, metadata, now)
    return metadata
  },
)

const cachedGroupMetadata = Effect.fnUntraced(function* (
  env: Env,
  groupJid: string,
) {
  const cached = yield* lookup(
    env.groups,
    groupJid,
    yield* Clock.currentTimeMillis,
  )
  return Option.isSome(cached)
    ? cached.value
    : yield* fetchGroupMetadata(env, groupJid)
})

/** The identity our sender key of a group is filed under. */
const senderIdentity = (me: Me, group: GroupMetadata): string =>
  group.addressingMode === 'lid' && me.lid !== undefined ? me.lid : me.id

const senderKeyMemory = (env: Env, groupJid: string) =>
  env.store.getKeys('sender-key-memory', [groupJid]).pipe(
    Effect.map(found => found[groupJid] ?? {}),
    Effect.mapError(toSendError),
  )

/** Notes that `devices` now hold our sender key for the group. */
const rememberRecipients = (
  env: Env,
  groupJid: string,
  memory: Readonly<Record<string, boolean>>,
  devices: ReadonlyArray<string>,
) =>
  devices.length === 0
    ? Effect.void
    : env.store
        .setKeys({
          'sender-key-memory': {
            [groupJid]: {
              ...memory,
              ...Object.fromEntries(devices.map(device => [device, true])),
            },
          },
        })
        .pipe(Effect.mapError(toSendError))

const forgetSenderKeyRecipients = (env: Env, groupJid: string) =>
  env.store
    .setKeys({ 'sender-key-memory': { [groupJid]: null } })
    .pipe(Effect.mapError(toSendError))

const recipientsOf = (
  nodes: ReadonlyArray<BinaryNode>,
): ReadonlyArray<string> =>
  nodes.flatMap(({ attrs }) => (attrs.jid === undefined ? [] : [attrs.jid]))

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/**
 * The attributes of every `<enc>` of a message: reactions are hidden rather
 * than shown as undecryptable when they fail, and media names its
 * `mediatype` (`image`, `video`, `gif`, `audio`, `ptt`, `document`,
 * `sticker`, `ptv`).
 */
const encAttrs = (message: Message): Readonly<Record<string, string>> => ({
  ...(unwrapMessage(message).reactionMessage === undefined
    ? {}
    : { 'decrypt-fail': 'hide' }),
  ...Option.match(mediaTypeAttr(message), {
    onNone: () => ({}),
    onSome: mediatype => ({ mediatype }),
  }),
})

/**
 * The `type` of the `<message>` stanza: `media` when the message carries
 * media, else `reaction` or `text`. (`stanzaTypeOf` cannot say `media`: that
 * needs `Media.ts`, which builds on `Messages.ts`.)
 */
const stanzaType = (message: Message): 'text' | 'media' | 'reaction' =>
  Option.isSome(mediaTypeAttr(message)) ? 'media' : stanzaTypeOf(message)

const deviceIdentityOf = (
  creds: AuthCreds,
): Effect.Effect<Uint8Array, SendError> =>
  creds.account === undefined
    ? Effect.fail(sendError('Protocol', 'no device identity to attach'))
    : Effect.succeed(encodeDeviceIdentity(creds.account))

/** The own identity that matches the chat's addressing. */
const ownJidFor = (jid: string, me: Me): string =>
  Jid.isLid(jid) && me.lid !== undefined ? me.lid : me.id

/** A 1:1 message: one `<enc>` for every device of the recipient and of ours. */
const relayDirect = Effect.fn('WhatsAppClient.relayDirect')(function* (
  env: Env,
  { me, creds }: Session,
  jid: string,
  id: string,
  message: Message,
) {
  const devices = yield* resolveDevices(env, me, [jid, ownJidFor(jid, me)])
  if (devices.length === 0) return yield* sendError('NoDevices', jid)
  yield* assertSessions(env, devices)
  const fanOut = yield* encryptForDevices(devices, me.id, message, {
    destinationJid: jid,
    extraAttrs: encAttrs(message),
    ...(me.lid === undefined ? {} : { meLid: me.lid }),
  }).pipe(Effect.mapError(toSendError))
  const deviceIdentity = fanOut.shouldIncludeDeviceIdentity
    ? yield* deviceIdentityOf(creds)
    : undefined
  // No `phash` here: the gateway rejects 1:1 stanzas carrying one with ack
  // error 479, and Baileys never sends it for direct messages either.
  yield* send(
    env,
    messageStanza({
      id,
      to: jid,
      type: stanzaType(message),
      participants: fanOut.nodes,
      ...(deviceIdentity === undefined ? {} : { deviceIdentity }),
    }),
  )
})

/**
 * A group message: one `skmsg` for everybody, plus our sender key delivered
 * to the devices that do not hold it yet.
 */
const relayGroup = Effect.fn('WhatsAppClient.relayGroup')(function* (
  env: Env,
  { me, creds }: Session,
  groupJid: string,
  id: string,
  message: Message,
) {
  const group = yield* cachedGroupMetadata(env, groupJid)
  const devices = yield* resolveDevices(
    env,
    me,
    group.participants.map(participant => participant.id),
  )
  if (devices.length === 0) return yield* sendError('NoDevices', groupJid)

  const extraAttrs = encAttrs(message)
  const { enc, distribution } = yield* encryptForGroup(
    groupJid,
    senderIdentity(me, group),
    message,
    extraAttrs,
  ).pipe(Effect.mapError(toSendError))
  const memory = yield* senderKeyMemory(env, groupJid)
  const lacking = devices.filter(device => memory[device] !== true)
  yield* assertSessions(env, lacking)
  const fanOut =
    lacking.length === 0
      ? { nodes: [], shouldIncludeDeviceIdentity: false }
      : yield* encryptForDevices(
          lacking,
          me.id,
          {},
          {
            destinationJid: groupJid,
            distribution,
            extraAttrs,
            ...(me.lid === undefined ? {} : { meLid: me.lid }),
          },
        ).pipe(Effect.mapError(toSendError))
  const deviceIdentity = fanOut.shouldIncludeDeviceIdentity
    ? yield* deviceIdentityOf(creds)
    : undefined
  yield* send(
    env,
    messageStanza({
      id,
      to: groupJid,
      type: stanzaType(message),
      enc,
      participants: fanOut.nodes,
      extraAttrs: { addressing_mode: group.addressingMode },
      ...(deviceIdentity === undefined ? {} : { deviceIdentity }),
    }),
  )
  // The message is out; failing to note who has the key only costs a repeat.
  yield* rememberRecipients(
    env,
    groupJid,
    memory,
    recipientsOf(fanOut.nodes),
  ).pipe(logged('remembering sender key recipients'))
})

/**
 * A peer message: encrypted for our own phone only (device 0 of our account)
 * and sent with its single `<enc>` directly under the stanza, the way
 * requests to the primary device travel (`peerStanza`). The stanza goes to
 * the phone's number, but once we have a LID the message is encrypted on the
 * session with the phone under our LID, as whatsmeow does (Baileys files
 * every session of a number under its LID). The phone keeps its sessions
 * with our devices there: a request on the number's session went unanswered,
 * without even a receipt.
 */
const relayPeer = Effect.fn('WhatsAppClient.relayPeer')(function* (
  env: Env,
  { me, creds }: Session,
  id: string,
  message: Message,
) {
  const phone = Jid.normalizeUser(me.id)
  const recipient = me.lid === undefined ? phone : Jid.normalizeUser(me.lid)
  yield* assertSessions(env, [recipient])
  const { enc, isPreKey } = yield* encryptForPeer(recipient, message).pipe(
    Effect.mapError(toSendError),
  )
  const deviceIdentity = isPreKey ? yield* deviceIdentityOf(creds) : undefined
  yield* send(
    env,
    peerStanza({
      id,
      to: phone,
      enc,
      ...peerPriority(message),
      ...(deviceIdentity === undefined ? {} : { deviceIdentity }),
    }),
  )
})

const relay = (
  env: Env,
  session: Session,
  jid: string,
  id: string,
  message: Message,
) =>
  Jid.isGroup(jid)
    ? relayGroup(env, session, jid, id, message)
    : relayDirect(env, session, jid, id, message)

/** What `sendMessage` takes beyond the public options. */
interface InternalSendOptions extends SendMessageOptions {
  /** A peer message for our own phone: `jid` is its user JID, `relayPeer` sends it and the store never sees it. */
  readonly peer?: boolean
}

/**
 * Sends `message` to `jid`. The message is stored (`PENDING`) before it goes
 * out, so an acknowledgement can never arrive for a message the store does not
 * know; if sending fails it is removed again. A peer message is a request to
 * our phone, not part of any chat, so it is neither stored nor announced (as
 * in Baileys): kept, it would sit in the chat with ourselves, where the phone
 * knows no such message.
 */
const sendMessage = Effect.fn('WhatsAppClient.sendMessage')(function* (
  env: Env,
  jid: string,
  message: Message,
  options?: InternalSendOptions,
) {
  const session = yield* openSession(env)
  const id = options?.messageId ?? (yield* generateMessageId(session.me.id))
  const stored: StoredMessage = {
    key: { remoteJid: jid, fromMe: true, id },
    timestamp: yield* nowSeconds,
    status: WebMessageInfoStatus.PENDING,
    message: Message.encode(message),
  }
  if (options?.peer === true) {
    yield* withLock(env, lockKey(jid), relayPeer(env, session, id, message))
    return stored
  }
  yield* env.messages.upsert([stored]).pipe(Effect.mapError(toSendError))
  yield* withLock(
    env,
    lockKey(jid),
    relay(env, session, jid, id, message),
  ).pipe(
    Effect.onError(() => env.messages.delete([stored.key]).pipe(Effect.ignore)),
  )
  yield* publish(
    env,
    WhatsAppEvent.MessagesUpsert({ messages: [stored], type: 'append' }),
  )
  return stored
})

/** A stored message as `quoteContext` takes it: its key and, when it still decodes, its content. */
const quotedOf = (
  stored: StoredMessage,
): NonNullable<TextOptions['quoted']> => ({
  key: stored.key,
  ...Option.match(
    stored.message === undefined
      ? Option.none()
      : Result.getSuccess(Message.decode(stored.message)),
    { onNone: () => ({}), onSome: message => ({ message }) },
  ),
})

/**
 * The `contextInfo` that quotes `quoted` in a message to `jid` from `meJid`;
 * `undefined` without a quote. Text takes it through `textMessage`, which
 * builds it with the same `quoteContext`; media sets it on its sub-message.
 */
const quotedContextOf = (
  quoted: StoredMessage | undefined,
  meJid: string,
  jid: string,
): ContextInfo | undefined =>
  quoted === undefined
    ? undefined
    : quoteContext(quotedOf(quoted), { meJid, chatJid: jid })

const sendText = Effect.fn('WhatsAppClient.sendText')(function* (
  env: Env,
  jid: string,
  text: string,
  options?: SendTextOptions,
) {
  const { me } = yield* openSession(env)
  return yield* sendMessage(
    env,
    jid,
    textMessage(text, {
      meJid: me.id,
      chatJid: jid,
      ...(options?.quoted === undefined
        ? {}
        : { quoted: quotedOf(options.quoted) }),
      ...(options?.mentions === undefined
        ? {}
        : { mentions: options.mentions }),
    }),
  )
})

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

/**
 * Uploads the media, builds its message (with the quote, if any) and sends it.
 * The upload comes first and holds no lock: only the relay is serialised per
 * chat. A view-once message is wrapped in `viewOnceMessageV2`, as WhatsApp Web
 * sends it; `unwrapMessage` sees through that.
 */
const sendMedia = Effect.fn('WhatsAppClient.sendMedia')(function* (
  env: Env,
  jid: string,
  media: MediaInput,
  options?: SendMediaOptions,
) {
  const { me } = yield* openSession(env)
  const uploaded = yield* env.media
    .upload(media.data, mediaTypeOf(media))
    .pipe(Effect.mapError(toSendError))
  const quote = quotedContextOf(options?.quoted, me.id, jid)
  const built = mediaMessage(
    quote === undefined
      ? media
      : { ...media, contextInfo: { ...media.contextInfo, ...quote } },
    uploaded,
  )
  const message: Message =
    media.viewOnce === true ? { viewOnceMessageV2: { message: built } } : built
  return yield* sendMessage(env, jid, message, options)
})

const isStoredMessage = (
  input: StoredMessage | Message,
): input is StoredMessage => 'key' in input && 'status' in input

/** The content of a stored message. */
const contentOf = (stored: StoredMessage): Effect.Effect<Message, SendError> =>
  stored.message === undefined
    ? Effect.fail(sendError('Protocol', 'the stored message has no content'))
    : Effect.fromResult(Message.decode(stored.message)).pipe(
        Effect.mapError(error =>
          sendError(
            'Protocol',
            `cannot decode the stored message: ${error.message}`,
            error,
          ),
        ),
      )

/** The media of a message; fails with `Media` (`NotMedia`) when it has none to download. */
const mediaOf = (message: Message): Effect.Effect<MediaContent, SendError> =>
  Option.match(mediaContent(message), {
    onNone: () =>
      Effect.fail(
        toSendError(
          new MediaError({
            reason: 'NotMedia',
            message: 'the message carries no downloadable media',
          }),
        ),
      ),
    onSome: Effect.succeed,
  })

/**
 * Asks the phone to upload the media of `stored` again and waits for the
 * answer. The first request for a message registers a `Deferred` under its id
 * and sends the receipt; the `mediaretry` notification completes it
 * (`handleMediaRetry`). A request that finds one in flight joins it. Every
 * caller gives up after `queryTimeout`; the one that sent the receipt also
 * forgets the `Deferred`, whatever the outcome.
 */
const requestMediaReupload = Effect.fn('WhatsAppClient.requestMediaReupload')(
  function* (env: Env, stored: StoredMessage) {
    const { me } = yield* openSession(env)
    const { reference } = yield* contentOf(stored).pipe(Effect.flatMap(mediaOf))
    const { id } = stored.key
    const fresh = yield* Deferred.make<Reupload, MediaError>()
    const { deferred, owner } = yield* Ref.modify(
      env.reuploads,
      (requests): readonly [PendingReupload, Reuploads] => {
        const joined = HashMap.get(requests, id)
        return Option.isSome(joined)
          ? [{ deferred: joined.value, owner: false }, requests]
          : [{ deferred: fresh, owner: true }, HashMap.set(requests, id, fresh)]
      },
    )
    const answer = Deferred.await(deferred).pipe(
      Effect.mapError(toSendError),
      Effect.timeoutOption(env.config.queryTimeout),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              sendError('Connection', `no re-upload answer for ${id}`),
            ),
          onSome: Effect.succeed,
        }),
      ),
    )
    if (!owner) return yield* answer
    return yield* randomBytes(12).pipe(
      Effect.flatMap(iv =>
        send(
          env,
          reuploadRequest({
            key: stored.key,
            mediaKey: reference.mediaKey,
            meJid: me.id,
            iv,
          }),
        ),
      ),
      Effect.andThen(answer),
      Effect.ensuring(Ref.update(env.reuploads, HashMap.remove(id))),
    )
  },
)

/**
 * Downloads the media of `input`. A 404 or 410 (`Expired`) of a stored
 * message is answered with a re-upload request and one more download from the
 * path the phone names; anything else, and the second failure, is final.
 */
const downloadMedia = Effect.fn('WhatsAppClient.downloadMedia')(function* (
  env: Env,
  input: StoredMessage | Message,
  options?: DownloadMediaOptions,
) {
  const stored = isStoredMessage(input) ? input : undefined
  const message = isStoredMessage(input) ? yield* contentOf(input) : input
  const { reference, type } = yield* mediaOf(message)
  return yield* env.media
    .download(reference, type)
    .pipe(
      Effect.catch(error =>
        error.reason === 'Expired' &&
        stored !== undefined &&
        options?.reupload !== false
          ? requestMediaReupload(env, stored).pipe(
              Effect.flatMap(({ directPath }) =>
                env.media
                  .download({ ...reference, directPath }, type)
                  .pipe(Effect.mapError(toSendError)),
              ),
            )
          : Effect.fail(toSendError(error)),
      ),
    )
})

// ---------------------------------------------------------------------------
// Receipts we send
// ---------------------------------------------------------------------------

const sendReceipt = Effect.fn('WhatsAppClient.sendReceipt')(function* (
  env: Env,
  jid: string,
  participant: string | undefined,
  messageIds: ReadonlyArray<string>,
  type: ReceiptType,
) {
  const [first, ...rest] = messageIds
  if (first === undefined) {
    return yield* sendError(
      'Protocol',
      'a receipt needs at least one message id',
    )
  }
  yield* openSession(env)
  yield* send(
    env,
    receiptStanza({
      jid,
      messageIds: [first, ...rest],
      type,
      timestamp: yield* nowSeconds,
      ...(participant === undefined ? {} : { participant }),
    }),
  )
})

const readMessages = Effect.fn('WhatsAppClient.readMessages')(function* (
  env: Env,
  keys: ReadonlyArray<MessageKey>,
) {
  // Only what others wrote can be read; one receipt per chat and author.
  const chats = Object.values(
    Arr.groupBy(
      keys.filter(key => !key.fromMe),
      key => `${key.remoteJid}\u0000${key.participant ?? ''}`,
    ),
  )
  yield* Effect.forEach(
    chats,
    ([first, ...rest]) =>
      sendReceipt(
        env,
        first.remoteJid,
        first.participant,
        [first, ...rest].map(key => key.id),
        'read',
      ),
    { discard: true },
  )
})

// ---------------------------------------------------------------------------
// Pairing code and logout
// ---------------------------------------------------------------------------

const requestPairingCode = Effect.fn('WhatsAppClient.requestPairingCode')(
  function* (env: Env, phoneNumber: string) {
    if (phoneNumber.replace(/\D/g, '') === '') {
      return yield* sendError('Protocol', `not a phone number: ${phoneNumber}`)
    }
    const state = yield* SubscriptionRef.get(env.connection.state)
    if (state._tag === 'Closed') {
      return yield* sendError('NotConnected', 'the connection is closed')
    }
    if (state._tag === 'Open') {
      return yield* sendError('Protocol', 'this device is already linked')
    }
    const id = yield* env.connection.generateMessageTag
    const { code, node: request } = yield* updateCreds(env, creds =>
      creds.registered
        ? Effect.fail(sendError('Protocol', 'this device is already linked'))
        : pairingCodeRequest(phoneNumber, creds, env.config, { id }).pipe(
            Effect.map(result => ({
              value: { code: result.code, node: result.node },
              creds: result.creds,
            })),
          ),
    )
    yield* send(env, request)
    return code
  },
)

const removeCompanionDevice = (id: string, jid: string): BinaryNode =>
  node('iq', { to: Jid.S_WHATSAPP_NET, type: 'set', id, xmlns: 'md' }, [
    node('remove-companion-device', { jid, reason: 'user_initiated' }),
  ])

const logout = Effect.fn('WhatsAppClient.logout')(function* (env: Env) {
  const creds = yield* env.store.creds.pipe(
    Effect.orElseSucceed(() => Option.none<AuthCreds>()),
  )
  const jid = creds.pipe(
    Option.flatMapNullishOr(stored => stored.me),
    Option.map(me => me.id),
  )
  if (Option.isSome(jid)) {
    const id = yield* env.connection.generateMessageTag
    // Best effort: the server may already be gone.
    yield* env.connection
      .send(removeCompanionDevice(id, jid.value))
      .pipe(Effect.ignore)
  }
  yield* env.connection.close
})

// ---------------------------------------------------------------------------
// History sync and peer data
// ---------------------------------------------------------------------------

/**
 * Asks the phone for messages older than `oldestMessage` (`onDemandRequest`),
 * as a peer message to the phone. Returns the id of the request message.
 */
const requestHistory = Effect.fn('WhatsAppClient.requestHistory')(function* (
  env: Env,
  options: RequestHistoryOptions,
) {
  if (!Number.isInteger(options.count) || options.count < 1) {
    return yield* sendError(
      'Protocol',
      `cannot ask for ${options.count} messages`,
    )
  }
  const { me } = yield* openSession(env)
  const request = yield* sendMessage(
    env,
    Jid.normalizeUser(me.id),
    onDemandRequest({
      chatJid: options.chatJid,
      oldestMessage: options.oldestMessage.key,
      oldestTimestamp: options.oldestMessage.timestamp,
      count: options.count,
    }),
    { peer: true },
  )
  return request.key.id
})

/**
 * Hands a history-sync notification in `message` to the worker. Anybody can
 * message us, but only our own account may make us import chats: a
 * notification that is not `fromMe` is spoofed and dropped with a warning.
 * Returns whether it was queued, which is when the phone also wants the
 * `hist_sync` receipt.
 */
const queueHistorySync = Effect.fnUntraced(function* (
  env: Env,
  decoded: DecodedMessageStanza,
  stored: StoredMessage,
  message: Message,
) {
  const notification = notificationOf(message)
  if (Option.isNone(notification)) return false
  if (!decoded.key.fromMe) {
    yield* Effect.logWarning(
      `dropping spoofed history sync notification from ${decoded.author}`,
    )
    return false
  }
  return yield* Queue.offer(env.history, {
    notification: notification.value,
    key: stored.key,
    timestamp: decoded.timestamp,
  })
})

/** Messages go to the `MessageStore` this many at a time. */
const HISTORY_BATCH = 500

/**
 * Persists a processed chunk: its messages (and status posts) to the
 * `MessageStore`, in batches; its LID mappings and the trusted-contact tokens
 * newer than the stored ones to the `AuthStore`.
 */
const storeChunk = Effect.fnUntraced(function* (env: Env, chunk: HistoryChunk) {
  yield* Effect.forEach(
    Arr.chunksOf([...chunk.messages, ...chunk.statusMessages], HISTORY_BATCH),
    batch => env.messages.upsert(batch),
    { discard: true },
  ).pipe(Effect.mapError(toSendError))
  const tokenOwners = Arr.dedupe(
    chunk.chats
      .filter(chat => chat.tcToken !== undefined)
      .map(chat => Jid.normalizeUser(chat.id))
      .filter(id => id !== ''),
  )
  const existing =
    tokenOwners.length === 0
      ? {}
      : yield* env.store
          .getKeys('tctoken', tokenOwners)
          .pipe(Effect.mapError(toSendError))
  const lidMappings = lidMappingEntries(chunk.lidMappings)
  const tcTokens = tcTokenEntries(chunk.chats, existing)
  if (
    Object.keys(lidMappings).length === 0 &&
    Object.keys(tcTokens).length === 0
  ) {
    return
  }
  yield* env.store
    .setKeys({
      ...(Object.keys(lidMappings).length === 0
        ? {}
        : { 'lid-mapping': lidMappings }),
      ...(Object.keys(tcTokens).length === 0 ? {} : { tctoken: tcTokens }),
    })
    .pipe(Effect.mapError(toSendError))
})

/**
 * Processes one queued chunk: skip it unless `shouldProcess`; note it in
 * `processedHistoryMessages` (not for on-demand chunks) before downloading,
 * as Baileys does, so a chunk that keeps failing is not the "first" again;
 * download, decode and store it; announce it. `isLatest` is true for the
 * first chunk after linking, and never for an on-demand one.
 */
const processHistory = Effect.fn('WhatsAppClient.processHistory')(function* (
  env: Env,
  job: HistoryJob,
) {
  const { notification, key, timestamp } = job
  if (
    !shouldProcess(notification, {
      syncFullHistory: env.config.syncFullHistory,
    })
  ) {
    return yield* Effect.logDebug(
      `not processing history sync ${key.id}: sync type ${notification.syncType ?? HistorySyncType.INITIAL_BOOTSTRAP}`,
    )
  }
  const isLatest =
    notification.syncType === HistorySyncType.ON_DEMAND
      ? false
      : yield* updateCreds(env, creds =>
          Effect.succeed({
            value: creds.processedHistoryMessages.length === 0,
            creds: {
              ...creds,
              processedHistoryMessages: [
                ...creds.processedHistoryMessages,
                { key, messageTimestamp: timestamp },
              ],
            },
          }),
        )
  const chunk = yield* fromNotification(notification, reference =>
    env.media.download(reference, 'history'),
  ).pipe(Effect.mapError(toSendError))
  yield* storeChunk(env, chunk)
  yield* publish(
    env,
    WhatsAppEvent.HistorySync({
      chunk,
      isLatest,
      peerDataRequestSessionId: notification.peerDataRequestSessionId,
    }),
  )
})

/** A message the phone sent again, decoded; one that does not decode is logged and skipped. */
const resentMessage = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const info = WebMessageInfo.decode(bytes)
  if (Result.isFailure(info)) {
    yield* Effect.logWarning(
      `dropping a resent message that does not decode: ${info.failure.message}`,
    )
    return Option.none<StoredMessage>()
  }
  return storedFromWebMessageInfo(info.success)
})

/**
 * The phone's answer to a peer data request. The messages it sent again for
 * placeholders are stored and announced as a `MessagesUpsert` (`notify`), and
 * the answer itself as `PeerDataResponse`. Like history, an answer that is
 * not `fromMe` is spoofed and dropped.
 */
const receivePeerDataResponse = Effect.fnUntraced(function* (
  env: Env,
  decoded: DecodedMessageStanza,
  message: Message,
) {
  const response = peerDataResponseOf(message)
  if (Option.isNone(response)) return
  if (!decoded.key.fromMe) {
    return yield* Effect.logWarning(
      `dropping spoofed peer data response from ${decoded.author}`,
    )
  }
  const resent = (response.value.peerDataOperationResult ?? []).flatMap(
    result => {
      const bytes = result.placeholderMessageResendResponse?.webMessageInfoBytes
      return bytes === undefined ? [] : [bytes]
    },
  )
  const messages = (yield* Effect.forEach(resent, resentMessage)).flatMap(
    Option.toArray,
  )
  if (messages.length > 0) {
    yield* env.messages.upsert(messages).pipe(Effect.mapError(toSendError))
    yield* publish(
      env,
      WhatsAppEvent.MessagesUpsert({ messages, type: 'notify' }),
    )
  }
  yield* publish(
    env,
    WhatsAppEvent.PeerDataResponse({ response: response.value, messages }),
  )
})

// ---------------------------------------------------------------------------
// Incoming messages
// ---------------------------------------------------------------------------

interface Received {
  /** What to keep and announce, if anything. */
  readonly stored: Option.Option<StoredMessage>
  /** Why part or all of it could not be decrypted. */
  readonly failure: Option.Option<MessageError>
  /** The content that was decrypted, when there is any. */
  readonly message: Option.Option<Message>
}

const stubOf = (error: MessageError) =>
  ({
    type: WebMessageInfoStubType.CIPHERTEXT,
    parameters: [error.message],
  }) as const

/** A redelivery of a message we already decrypted must not replace it with a stub. */
const alreadyStored = (env: Env, decoded: DecodedMessageStanza) =>
  env.messages.get(toStoredMessage(decoded, undefined).key).pipe(
    Effect.map(found => Option.exists(found, m => m.stubType === undefined)),
    Effect.mapError(toSendError),
  )

const classify = Effect.fnUntraced(function* (
  env: Env,
  decoded: DecodedMessageStanza,
  outcome: Result.Result<DecryptedStanza, MessageError>,
): Effect.fn.Return<Received, SendError> {
  if (Result.isFailure(outcome)) {
    const error = outcome.failure
    // A repeat of a message we already took in changes nothing. Peer messages
    // (history sync, peer data) are never kept, nor retried, so their repeat
    // is dropped without a look at the store.
    if (
      error.detail === 'DuplicateMessage' &&
      (decoded.category === 'peer' || (yield* alreadyStored(env, decoded)))
    ) {
      return {
        stored: Option.none(),
        failure: Option.none(),
        message: Option.none(),
      }
    }
    return {
      stored: Option.some(toStoredMessage(decoded, undefined, stubOf(error))),
      failure: Option.some(error),
      message: Option.none(),
    }
  }
  const { message, failures } = outcome.success
  const failure = failures.at(-1)
  if (failure !== undefined) {
    return {
      stored: Option.some(toStoredMessage(decoded, message, stubOf(failure))),
      failure: Option.some(failure),
      message: Option.some(message),
    }
  }
  // Nothing left means the stanza only carried a sender key.
  const empty = Object.keys(message).length === 0
  return {
    stored: empty
      ? Option.none()
      : Option.some(toStoredMessage(decoded, message)),
    failure: Option.none(),
    message: empty ? Option.none() : Option.some(message),
  }
})

const keep = (
  env: Env,
  stored: StoredMessage,
  type: 'notify' | 'append',
): Effect.Effect<void, SendError> =>
  env.messages
    .upsert([stored])
    .pipe(
      Effect.mapError(toSendError),
      Effect.andThen(
        publish(
          env,
          WhatsAppEvent.MessagesUpsert({ messages: [stored], type }),
        ),
      ),
    )

/** The receipt that tells the sender (or our other device) the message arrived. */
const deliveryReceipt = (decoded: DecodedMessageStanza): ReceiptOptions => {
  const { key, author, category } = decoded
  const common = { jid: key.remoteJid, messageIds: [key.id] } as const
  const withParticipant = (participant: string | undefined) =>
    participant === undefined ? {} : { participant }
  if (category === 'peer') {
    return { ...common, type: 'peer_msg', ...withParticipant(key.participant) }
  }
  if (key.fromMe) {
    // We wrote it on another device: tell that device, not the chat.
    const direct = Jid.isUser(key.remoteJid) || Jid.isLid(key.remoteJid)
    return {
      ...common,
      type: 'sender',
      ...withParticipant(direct ? author : key.participant),
    }
  }
  return { ...common, ...withParticipant(key.participant) }
}

/** Our keys, so the sender can start a fresh session; uses up one pre-key. */
const retryKeys = Effect.fn('WhatsAppClient.retryKeys')(function* (env: Env) {
  const { creds, preKey } = yield* updateCreds(env, current =>
    generateNext(current, env.store, 1).pipe(
      Effect.mapError(toSendError),
      Effect.map(next => ({
        value: { creds: next.creds, preKey: next.preKeys[0] },
        creds: next.creds,
      })),
    ),
  )
  if (creds.account === undefined) return Option.none<RetryKeys>()
  const { signedPreKey } = creds
  return Option.some({
    identityKey: creds.signedIdentityKey.publicKey,
    signedPreKey: {
      keyId: signedPreKey.keyId,
      publicKey: signedPreKey.keyPair.publicKey,
      signature: signedPreKey.signature,
    },
    ...(preKey === undefined
      ? {}
      : {
          preKey: { keyId: preKey.id, publicKey: preKey.keyPair.publicKey },
        }),
    deviceIdentity: encodeDeviceIdentity(creds.account),
  } satisfies RetryKeys)
})

/**
 * Asks the sender to encrypt a message again. The second attempt, and a
 * stanza that carried no `<enc>` at all, come with our keys. After
 * `MAX_RETRIES` attempts for one message we stop asking.
 */
const requestRetry = Effect.fn('WhatsAppClient.requestRetry')(function* (
  env: Env,
  stanza: BinaryNode,
  decoded: DecodedMessageStanza,
  { creds }: Session,
) {
  const key = `${decoded.key.id}:${decoded.key.participant ?? ''}`
  const count = yield* bump(env.retryRequests, key)
  if (count > MAX_RETRIES) {
    yield* Ref.update(env.retryRequests, HashMap.remove(key))
    return yield* Effect.logDebug(
      `not asking for ${decoded.key.id} again after ${MAX_RETRIES} attempts`,
    )
  }
  const keys =
    count > 1 || decoded.enc.length === 0
      ? yield* retryKeys(env)
      : Option.none<RetryKeys>()
  yield* send(
    env,
    retryReceipt({
      stanza: {
        id: decoded.key.id,
        from: stanza.attrs.from ?? decoded.key.remoteJid,
        participant: stanza.attrs.participant,
        recipient: stanza.attrs.recipient,
        t: decoded.timestamp,
      },
      count,
      registrationId: creds.registrationId,
      ...(Option.isSome(keys) ? { keys: keys.value } : {}),
    }),
  )
})

const processMessage = Effect.fnUntraced(function* (
  env: Env,
  stanza: BinaryNode,
  session: Session,
  acked: Ref.Ref<boolean>,
) {
  const { me } = session
  const ack = (code?: number) =>
    send(env, ackStanza(stanza, me.id, code)).pipe(
      Effect.andThen(Ref.set(acked, true)),
    )
  const parsed = decodeMessageStanza(stanza, me)
  if (Result.isFailure(parsed)) {
    yield* Effect.logWarning(
      `dropping message ${stanza.attrs.id}: ${parsed.failure.message}`,
    )
    return yield* ack(UNHANDLED_ERROR)
  }
  const decoded = parsed.success
  const outcome = yield* Effect.result(decryptStanza(decoded))
  const { stored, failure, message } = yield* classify(env, decoded, outcome)
  // The phone's protocol messages are for the client alone: acted on below,
  // never stored or announced (a history notification can carry megabytes).
  const internal =
    Option.isNone(failure) &&
    Option.exists(
      message,
      content =>
        Option.isSome(notificationOf(content)) ||
        Option.isSome(peerDataResponseOf(content)) ||
        Option.isSome(keyShareOf(content)),
    )
  if (Option.isSome(stored) && !internal) {
    yield* keep(env, stored.value, stanza.attrs.offline ? 'append' : 'notify')
  }
  // Whatever goes wrong with them, the stanza is acknowledged below.
  const historyQueued =
    Option.isSome(stored) && Option.isSome(message) && Option.isNone(failure)
      ? yield* queueHistorySync(env, decoded, stored.value, message.value)
      : false
  if (Option.isSome(message) && Option.isNone(failure)) {
    yield* receivePeerDataResponse(env, decoded, message.value).pipe(
      logged('peer data response'),
    )
    yield* receiveKeyShare(env, decoded, message.value).pipe(
      logged('app-state key share'),
    )
  }
  if (decoded.type === 'newsletter') return yield* ack()
  if (Option.isSome(failure) && decoded.category !== 'peer') {
    // Nothing to retry when the server said the content is unavailable.
    if (decoded.unavailable !== undefined) return yield* ack()
    yield* requestRetry(env, stanza, decoded, session).pipe(
      logged('retry request'),
    )
    return yield* ack(UNHANDLED_ERROR)
  }
  yield* ack()
  yield* send(env, receiptStanza(deliveryReceipt(decoded)))
  if (historyQueued) {
    // The phone sends the next chunk once it knows this one arrived.
    yield* send(
      env,
      receiptStanza({
        jid: Jid.normalizeUser(me.id),
        messageIds: [decoded.key.id],
        type: 'hist_sync',
      }),
    )
  }
})

/**
 * A `<message>`: decrypt it, keep it, announce it and acknowledge it. A
 * message that cannot be decrypted is kept as a `CIPHERTEXT` stub, retried via
 * a retry receipt and acknowledged with error 500. Whatever goes wrong, the
 * stanza is acknowledged one way or the other.
 */
const handleMessageStanza = Effect.fn('WhatsAppClient.handleMessageStanza')(
  function* (env: Env, stanza: BinaryNode) {
    const session = yield* loadSession(env)
    const acked = yield* Ref.make(false)
    yield* processMessage(env, stanza, session, acked).pipe(
      logged(`message ${stanza.attrs.id}`),
      Effect.andThen(Ref.get(acked)),
      Effect.flatMap(done =>
        done
          ? Effect.void
          : send(env, ackStanza(stanza, session.me.id, UNHANDLED_ERROR)).pipe(
              logged('nack'),
            ),
      ),
    )
  },
)

// ---------------------------------------------------------------------------
// Receipts and acks we receive
// ---------------------------------------------------------------------------

/**
 * Records a delivery status for a message of ours (or one we read elsewhere).
 * A status never goes backwards, except into `ERROR`: a late `delivery`
 * receipt after `read` changes nothing and announces nothing.
 */
const applyStatus = Effect.fn('WhatsAppClient.applyStatus')(function* (
  env: Env,
  key: MessageKey,
  status: number,
) {
  const current = yield* env.messages
    .get(key)
    .pipe(Effect.mapError(toSendError))
  const stale =
    Option.isSome(current) &&
    status !== WebMessageInfoStatus.ERROR &&
    current.value.status >= status
  if (stale) return
  if (Option.isSome(current)) {
    yield* env.messages
      .updateStatus(key, status)
      .pipe(Effect.mapError(toSendError))
  }
  yield* publish(env, WhatsAppEvent.MessageStatusUpdate({ key, status }))
})

/** The bundle a retry receipt carries in `<keys>`, in the shape of a key query result. */
const retryBundle = (
  receipt: BinaryNode,
  device: string,
): Option.Option<PreKeyBundle> =>
  child(receipt, 'keys').pipe(
    Option.flatMap(keys => {
      const user = node('user', { jid: device }, [
        ...children(receipt, 'registration'),
        ...allChildren(keys),
      ])
      const parsed = parsePreKeyBundles(
        node('iq', {}, [node('list', {}, [user])]),
      )
      return Result.isSuccess(parsed)
        ? Option.fromUndefinedOr(parsed.success[0]?.bundle)
        : Option.none()
    }),
  )

/** A fresh session with the device that could not decrypt: its own keys, else new ones from the server. */
const prepareRetrySession = Effect.fn('WhatsAppClient.prepareRetrySession')(
  function* (env: Env, receipt: BinaryNode, device: string) {
    const bundle = retryBundle(receipt, device)
    if (Option.isSome(bundle)) {
      const injected = yield* env.repository
        .injectE2ESession(device, bundle.value)
        .pipe(
          Effect.as(true),
          Effect.catch(error =>
            Effect.logWarning(
              `retry keys of ${device} unusable: ${error.message}`,
            ).pipe(Effect.as(false)),
          ),
        )
      if (injected) return
    }
    yield* assertSessions(env, [device], true)
  },
)

interface Resend {
  readonly receipt: BinaryNode
  /** The chat the message was sent to. */
  readonly remoteJid: string
  readonly id: string
  /** The device that asked. */
  readonly requester: string
  /** The `count` of the receipt's `<retry>`. */
  readonly count: number
}

/**
 * The stanza that sends `message` again to the one device that asked: a bare
 * `<enc>` (no `<participants>`) addressed to the device. In a group the
 * message goes along with our sender key.
 */
const resendStanza = Effect.fn('WhatsAppClient.resendStanza')(function* (
  env: Env,
  { me, creds }: Session,
  { remoteJid, id, requester, count }: Resend,
  message: Message,
) {
  const group = Jid.isGroup(remoteJid)
  const extraAttrs = { ...encAttrs(message), count: String(count) }
  // `encryptForGroup` is how a distribution message is obtained; the `skmsg`
  // it returns is dropped, which costs our sender chain one iteration.
  const distribution = group
    ? yield* cachedGroupMetadata(env, remoteJid).pipe(
        Effect.flatMap(metadata =>
          encryptForGroup(remoteJid, senderIdentity(me, metadata), message),
        ),
        Effect.map(sent => sent.distribution),
        Effect.mapError(toSendError),
      )
    : undefined
  const fanOut = yield* encryptForDevices([requester], me.id, message, {
    destinationJid: remoteJid,
    extraAttrs,
    ...(me.lid === undefined ? {} : { meLid: me.lid }),
    ...(distribution === undefined ? {} : { distribution }),
  }).pipe(Effect.mapError(toSendError))
  const enc = fanOut.nodes.flatMap(entry => children(entry, 'enc'))[0]
  if (enc === undefined) {
    return yield* sendError('Signal', `nothing encrypted for ${requester}`)
  }
  const own = Jid.sameUser(requester, me.id)
  return messageStanza({
    id,
    to: group ? remoteJid : requester,
    type: stanzaType(message),
    enc,
    ...(creds.account === undefined
      ? {}
      : { deviceIdentity: encodeDeviceIdentity(creds.account) }),
    ...(group ? { participant: requester } : {}),
    ...(!group && own ? { extraAttrs: { recipient: remoteJid } } : {}),
  })
})

/**
 * A device asked for a message of ours again: re-encrypt it for that device
 * alone and send it with the original id. Quietly does nothing for a message
 * we no longer have, and after `MAX_RETRIES` resends per message and device.
 */
const resendMessage = Effect.fn('WhatsAppClient.resendMessage')(function* (
  env: Env,
  session: Session,
  request: Resend,
) {
  const { remoteJid, id, requester } = request
  const attempts = yield* bump(env.resends, `${id}:${requester}`)
  if (attempts > MAX_RETRIES) {
    return yield* Effect.logDebug(`not sending ${id} to ${requester} again`)
  }
  const stored = yield* env.messages
    .get({ remoteJid, fromMe: true, id })
    .pipe(Effect.mapError(toSendError))
  const message = stored.pipe(
    Option.flatMapNullishOr(found => found.message),
    Option.flatMap(bytes => Result.getSuccess(Message.decode(bytes))),
  )
  if (Option.isNone(message)) {
    return yield* Effect.logDebug(`retry request for ${id}: message not found`)
  }
  // A resend is a send: it must not race a message going out to the same chat.
  yield* withLock(
    env,
    lockKey(remoteJid),
    prepareRetrySession(env, request.receipt, requester).pipe(
      Effect.andThen(resendStanza(env, session, request, message.value)),
      Effect.flatMap(stanza => send(env, stanza)),
    ),
  )
  if (Jid.isGroup(remoteJid)) {
    const memory = yield* senderKeyMemory(env, remoteJid)
    yield* rememberRecipients(env, remoteJid, memory, [requester])
  }
})

/** What a `<receipt>` says, resolved against who we are. */
interface ReceiptInfo {
  readonly type: string | undefined
  /** The chat the messages are in. */
  readonly remoteJid: string
  /** Whether the messages are ours; otherwise somebody else wrote them. */
  readonly fromMe: boolean
  /** The group member (or device) the receipt is about. */
  readonly participant: string | undefined
  /** The device it came from: who asks for a retry. */
  readonly sender: string
  readonly ids: ReadonlyArray<string>
  /** The `t` attribute, in seconds. */
  readonly timestamp: number | undefined
}

/**
 * Reads the chat, the owner of the messages and the ids out of a receipt
 * (Baileys' `handleReceipt`). A receipt from one of our other devices names
 * the chat in `recipient`; one from a group names the group.
 */
const readReceipt = (
  stanza: BinaryNode,
  me: Me,
): Option.Option<ReceiptInfo> => {
  const { from, id, type, participant, recipient, t } = stanza.attrs
  if (from === undefined || id === undefined) return Option.none()
  const inGroup = Jid.isGroup(from) || Jid.isBroadcast(from)
  const ours = Jid.sameUser(
    participant || from,
    (from.includes('lid') ? me.lid : me.id) ?? '',
  )
  const timestamp = Number(t)
  return Option.some({
    type,
    remoteJid: inGroup
      ? from
      : ours
        ? (recipient ?? from)
        : Jid.normalizeUser(from),
    fromMe: !recipient || ((type === 'retry' || type === 'sender') && ours),
    participant,
    sender: participant || from,
    ids: [
      id,
      ...children(
        child(stanza, 'list').pipe(Option.getOrUndefined),
        'item',
      ).flatMap(item => (item.attrs.id ? [item.attrs.id] : [])),
    ],
    timestamp:
      t === undefined || Number.isNaN(timestamp) ? undefined : timestamp,
  })
}

/**
 * The key of one message a receipt is about. The receipt's participant says
 * who read it; it is part of the key only for messages written by somebody
 * else.
 */
const receiptKey = (info: ReceiptInfo, id: string): MessageKey => ({
  remoteJid: info.remoteJid,
  fromMe: info.fromMe,
  id,
  ...(info.fromMe || info.participant === undefined
    ? {}
    : { participant: info.participant }),
})

const announceReceipt = Effect.fnUntraced(function* (
  env: Env,
  info: ReceiptInfo,
) {
  const timestamp = info.timestamp ?? (yield* nowSeconds)
  yield* Effect.forEach(
    info.ids,
    id =>
      publish(
        env,
        WhatsAppEvent.MessageReceipt({
          key: receiptKey(info, id),
          receiptType: info.type ?? 'delivery',
          participant: info.participant,
          timestamp,
        }),
      ),
    { discard: true },
  )
})

/** The device that sent a retry receipt wants our messages again. */
const resendRequested = Effect.fnUntraced(function* (
  env: Env,
  session: Session,
  receipt: BinaryNode,
  info: ReceiptInfo,
) {
  if (!info.fromMe) {
    return yield* Effect.logDebug(
      `retry request for ${info.ids[0]}, which is not ours`,
    )
  }
  const count =
    Number(
      child(receipt, 'retry').pipe(
        Option.flatMapNullishOr(entry => entry.attrs.count),
        Option.getOrUndefined,
      ),
    ) || 1
  yield* Effect.forEach(
    info.ids,
    id =>
      resendMessage(env, session, {
        receipt,
        remoteJid: info.remoteJid,
        id,
        requester: info.sender,
        count,
      }).pipe(logged(`resending ${id}`)),
    { discard: true },
  )
})

/**
 * A `<receipt>`: acknowledge it, then announce it. `delivery`, `read`,
 * `read-self`, `played` and `sender` receipts also move the stored message's
 * status forward; `retry` receipts resend the message to the device that
 * asked; other types are surfaced as `UnhandledNode`.
 */
const handleReceipt = Effect.fn('WhatsAppClient.handleReceipt')(function* (
  env: Env,
  stanza: BinaryNode,
) {
  yield* send(env, ackStanza(stanza, undefined))
  const session = yield* loadSession(env)
  const info = readReceipt(stanza, session.me)
  const status = statusFromReceiptType(stanza.attrs.type)
  if (
    Option.isNone(info) ||
    (Option.isNone(status) && stanza.attrs.type !== 'retry')
  ) {
    return yield* publish(env, WhatsAppEvent.UnhandledNode({ node: stanza }))
  }
  yield* announceReceipt(env, info.value)
  if (Option.isNone(status)) {
    return yield* resendRequested(env, session, stanza, info.value)
  }
  yield* Effect.forEach(
    info.value.ids,
    id => applyStatus(env, receiptKey(info.value, id), status.value),
    { discard: true },
  )
})

/**
 * An `<ack class=message>` for a message we sent: `SERVER_ACK`, or `ERROR`
 * when the server rejected it (`error` attribute).
 */
const handleAck = Effect.fn('WhatsAppClient.handleAck')(function* (
  env: Env,
  stanza: BinaryNode,
) {
  const { id, error } = stanza.attrs
  const chat = stanza.attrs.from ?? stanza.attrs.to
  if (id === undefined || chat === undefined) {
    return yield* publish(env, WhatsAppEvent.UnhandledNode({ node: stanza }))
  }
  if (error !== undefined) {
    yield* Effect.logWarning(`message ${id} was rejected: error ${error}`)
    // A rejected group stanza reached nobody, so the sender key it carried
    // was not delivered either: forget who holds it so the next send
    // distributes it again.
    if (Jid.isGroup(chat)) {
      yield* forgetSenderKeyRecipients(env, chat).pipe(
        logged('forgetting sender key recipients'),
      )
    }
  }
  yield* applyStatus(
    env,
    {
      remoteJid: Jid.isGroup(chat) ? chat : Jid.normalizeUser(chat) || chat,
      fromMe: true,
      id,
    },
    error === undefined
      ? WebMessageInfoStatus.SERVER_ACK
      : WebMessageInfoStatus.ERROR,
  )
})

// ---------------------------------------------------------------------------
// App state
// ---------------------------------------------------------------------------

/** How often one `syncAppState` call asks again when a collection `has_more_patches`. */
const MAX_SYNC_ROUNDS = 10

/** Attempts per collection before giving up on it in one call: the second one asks for a snapshot. */
const MAX_SYNC_ATTEMPTS = 2

/** Hands collections to the sync worker. */
const requestSync = (
  env: Env,
  collections: ReadonlyArray<Collection>,
): Effect.Effect<void> =>
  Queue.offer(env.appState.jobs, collections).pipe(Effect.asVoid)

/**
 * The login hook: a device that already holds an app-state key catches up on
 * every collection. One that does not (just linked) waits for the key share
 * the phone sends next, which triggers the first sync.
 */
const syncOnOpen = Effect.fnUntraced(function* (env: Env) {
  const creds = yield* loadCreds(env)
  if (creds.myAppStateKeyId === undefined) return
  yield* Ref.set(env.appState.synced, true)
  yield* requestSync(env, COLLECTIONS)
})

/** The expanded app-state keys with these store ids; unknown ids are left out. */
const loadKeys = (
  env: Env,
  ids: ReadonlyArray<string>,
): Effect.Effect<Keys, SendError> =>
  ids.length === 0
    ? Effect.succeed(new Map())
    : env.store.getKeys('app-state-sync-key', ids).pipe(
        Effect.mapError(toSendError),
        Effect.map(
          found =>
            new Map(
              Object.entries(found).map(([id, keyData]) => [
                id,
                expandKey(keyData),
              ]),
            ),
        ),
      )

/** The stored state of a collection, or the empty one. */
const stateOf = (
  env: Env,
  name: Collection,
): Effect.Effect<LtHashState, SendError> =>
  env.store.getKeys('app-state-sync-version', [name]).pipe(
    Effect.mapError(toSendError),
    Effect.map(found => found[name] ?? emptyState()),
  )

const saveState = (
  env: Env,
  name: Collection,
  state: LtHashState,
): Effect.Effect<void, SendError> =>
  env.store
    .setKeys({ 'app-state-sync-version': { [name]: state } })
    .pipe(Effect.mapError(toSendError))

/** Downloads a snapshot or external-mutations blob from the CDN. */
const downloadBlob = (
  env: Env,
  reference: Parameters<typeof blobReference>[0],
): Effect.Effect<Uint8Array, SendError> =>
  env.media
    .download(blobReference(reference), 'app-state')
    .pipe(Effect.mapError(toSendError))

/** Patches with their external mutations downloaded and merged in. */
const resolvePatches = (
  env: Env,
  patches: CollectionReply['patches'],
): Effect.Effect<ReadonlyArray<ResolvedPatch>, SendError> =>
  Effect.forEach(patches, patch => {
    const inline = patch.mutations ?? []
    if (patch.externalMutations === undefined) {
      return Effect.succeed({ patch, mutations: inline })
    }
    return downloadBlob(env, patch.externalMutations).pipe(
      Effect.flatMap(bytes =>
        Effect.fromResult(decodeExternalMutations(bytes)).pipe(
          Effect.mapError(toSendError),
        ),
      ),
      Effect.map(external => ({ patch, mutations: [...inline, ...external] })),
    )
  })

/** Later changes to an index replace earlier ones. */
const mergeChanges = (
  ...batches: ReadonlyArray<ReadonlyArray<Change>>
): ReadonlyArray<Change> => {
  const byIndex = new Map<string, Change>()
  for (const batch of batches) {
    for (const change of batch) {
      byIndex.set(JSON.stringify(change.mutation.index), change)
    }
  }
  return [...byIndex.values()]
}

/**
 * Applies one collection of a sync reply to `state`: the snapshot first
 * (downloaded), then the patches. Only changes from versions after `since`
 * are reported. Fails with `AppStateError` when the data does not verify or
 * needs a key we lack, and with `SendError` when a download or the store
 * failed.
 */
const applyCollection = Effect.fn('WhatsAppClient.applyCollection')(function* (
  env: Env,
  reply: CollectionReply,
  state: LtHashState,
  since: number,
) {
  const { name } = reply
  let current = state
  let changes: ReadonlyArray<Change> = []
  if (Option.isSome(reply.snapshot)) {
    const bytes = yield* downloadBlob(env, reply.snapshot.value)
    const snapshot = yield* Effect.fromResult(decodeSnapshotBlob(bytes))
    const keys = yield* loadKeys(env, keyIdsOf([], snapshot))
    const decoded = yield* Effect.fromResult(
      decodeSnapshot(name, snapshot, keys, { since }),
    )
    if (decoded.skipped > 0) {
      yield* Effect.logWarning(
        `skipped ${decoded.skipped} ${name} snapshot records that did not verify`,
      )
    }
    current = decoded.state
    changes = changesOf(decoded.mutations)
  }
  if (reply.patches.length > 0) {
    const resolved = yield* resolvePatches(env, reply.patches)
    const keys = yield* loadKeys(env, keyIdsOf(resolved))
    const decoded = yield* Effect.fromResult(
      decodePatches(name, resolved, current, keys, { since }),
    )
    if (decoded.skipped > 0) {
      yield* Effect.logWarning(
        `skipped ${decoded.skipped} ${name} records that did not verify`,
      )
    }
    current = decoded.state
    changes = mergeChanges(changes, changesOf(decoded.mutations))
  }
  return { state: current, changes }
})

/**
 * What changes mean to the client itself: LID mappings go to the store, a
 * new push name into the credentials. Then the consumer hears about them.
 */
const announceChanges = Effect.fnUntraced(function* (
  env: Env,
  collection: Collection,
  version: number,
  changes: ReadonlyArray<Change>,
) {
  if (changes.length === 0) return
  const actions = changes.map(change => change.action)
  const mappings = appStateLidMappings(actions)
  if (Object.keys(mappings).length > 0) {
    yield* env.store
      .setKeys({ 'lid-mapping': mappings })
      .pipe(Effect.mapError(toSendError))
  }
  const pushName = Arr.findLast(actions, action => action._tag === 'PushName')
  if (Option.isSome(pushName) && pushName.value._tag === 'PushName') {
    const { name } = pushName.value
    yield* updateCreds(env, creds =>
      Effect.succeed({
        value: undefined,
        creds:
          creds.me === undefined || creds.me.name === name
            ? creds
            : { ...creds, me: { ...creds.me, name } },
      }),
    )
  }
  yield* publish(
    env,
    WhatsAppEvent.AppStateSync({ collection, version, changes }),
  )
})

/** Asks the phone for the keys we lack, each once per connection. */
const requestMissingKeys = Effect.fnUntraced(function* (
  env: Env,
  keyIds: ReadonlyArray<string>,
) {
  const asked = yield* Ref.get(env.appState.requested)
  const fresh = keyIds.filter(id => !HashSet.has(asked, id))
  if (fresh.length === 0) return
  yield* Ref.update(env.appState.requested, current =>
    fresh.reduce((set, id) => HashSet.add(set, id), current),
  )
  const { me } = yield* openSession(env)
  yield* sendMessage(env, Jid.normalizeUser(me.id), keyRequest(fresh), {
    peer: true,
  })
})

/** What `syncAppState` still has to do for one collection. */
interface Pending {
  attempts: number
  /** Ask for a snapshot on the next round, whatever the stored version. */
  forceSnapshot: boolean
}

/**
 * The sync itself, to run under the app-state lock. It asks the server for
 * `collections` from their stored versions (a snapshot for one it never
 * synced), applies the reply, stores the new versions and announces the
 * changes, and asks again while a collection has more patches. A collection
 * whose key the phone has not shared is parked (`blocked`) and the key
 * requested; one whose data does not verify is tried once more from a
 * snapshot, then given up on. Only connection and store failures fail the
 * call.
 */
const resync = Effect.fn('WhatsAppClient.resync')(function* (
  env: Env,
  collections: ReadonlyArray<Collection>,
) {
  yield* openSession(env)
  const pending = new Map<Collection, Pending>(
    collections.map(name => [name, { attempts: 0, forceSnapshot: false }]),
  )
  const initialVersions = new Map<Collection, number>()
  for (let round = 0; pending.size > 0 && round < MAX_SYNC_ROUNDS; round++) {
    const states = new Map<Collection, LtHashState>()
    const requests: Array<CollectionRequest> = []
    for (const [name, info] of pending) {
      const state = yield* stateOf(env, name)
      states.set(name, state)
      if (!initialVersions.has(name)) initialVersions.set(name, state.version)
      requests.push({
        name,
        version: state.version,
        returnSnapshot: info.forceSnapshot || state.version === 0,
      })
    }
    const reply = yield* env.connection
      .query(syncQuery(requests))
      .pipe(Effect.mapError(toSendError))
    const parsed = yield* Effect.fromResult(parseSyncReply(reply)).pipe(
      Effect.mapError(toSendError),
    )
    for (const name of [...pending.keys()]) {
      const collection = parsed.find(found => found.name === name)
      const info = pending.get(name)!
      if (collection === undefined) {
        yield* Effect.logWarning(`the server did not answer for ${name}`)
        pending.delete(name)
        continue
      }
      if (Option.isSome(collection.error)) {
        yield* Effect.logWarning(
          `the server refused ${name}: ${collection.error.value.code} ${collection.error.value.text}`,
        )
        pending.delete(name)
        continue
      }
      const outcome = yield* Effect.result(
        applyCollection(
          env,
          collection,
          states.get(name)!,
          initialVersions.get(name)!,
        ),
      )
      if (Result.isSuccess(outcome)) {
        const { state, changes } = outcome.success
        yield* saveState(env, name, state)
        yield* announceChanges(env, name, state.version, changes)
        yield* Effect.logDebug(`synced ${name} to version ${state.version}`)
        if (collection.hasMorePatches) info.forceSnapshot = false
        else pending.delete(name)
        continue
      }
      const error = outcome.failure
      if (error._tag === 'AppStateError' && error.reason === 'MissingKey') {
        yield* Effect.logInfo(`${name} waits for ${error.message}`)
        yield* Ref.update(env.appState.blocked, HashSet.add(name))
        if (error.keyId !== undefined) {
          yield* requestMissingKeys(env, [error.keyId]).pipe(
            logged('app-state key request'),
          )
        }
        pending.delete(name)
        continue
      }
      info.attempts++
      if (info.attempts >= MAX_SYNC_ATTEMPTS) {
        yield* Effect.logWarning(
          `giving up on ${name} after ${info.attempts} attempts: ${error.message}`,
        )
        pending.delete(name)
        continue
      }
      yield* Effect.logInfo(
        `${name} did not apply (${error.message}); asking for a snapshot`,
      )
      info.forceSnapshot = true
    }
  }
})

/** `resync` under the lock, as the worker and the public method run it. */
const syncAppState = (
  env: Env,
  collections: ReadonlyArray<Collection>,
): Effect.Effect<void, SendError, Services> =>
  env.appState.lock.withPermits(1)(resync(env, collections))

/**
 * The phone shared app-state keys (an `APP_STATE_SYNC_KEY_SHARE` peer
 * message, believed only when `fromMe`). They go to the store, the last one
 * becomes the key this device writes with, and whatever waited for a key is
 * synced: every collection on the first share of a connection, otherwise the
 * blocked ones.
 */
const receiveKeyShare = Effect.fnUntraced(function* (
  env: Env,
  decoded: DecodedMessageStanza,
  message: Message,
) {
  const shared = keyShareOf(message)
  if (Option.isNone(shared)) return
  if (!decoded.key.fromMe) {
    return yield* Effect.logWarning(
      `dropping spoofed app-state key share from ${decoded.author}`,
    )
  }
  const keys = shared.value
  if (keys.length === 0) {
    return yield* Effect.logInfo('the phone shared no app-state keys')
  }
  yield* env.store
    .setKeys({
      'app-state-sync-key': Object.fromEntries(
        keys.map(key => [key.id, key.keyData]),
      ),
    })
    .pipe(Effect.mapError(toSendError))
  const newest = keys[keys.length - 1]!.id
  yield* updateCreds(env, creds =>
    Effect.succeed({
      value: undefined,
      creds:
        creds.myAppStateKeyId === newest
          ? creds
          : { ...creds, myAppStateKeyId: newest },
    }),
  )
  yield* Ref.update(env.appState.requested, current =>
    keys.reduce((set, key) => HashSet.remove(set, key.id), current),
  )
  const synced = yield* Ref.getAndSet(env.appState.synced, true)
  if (!synced) {
    yield* Ref.set(env.appState.blocked, HashSet.empty<Collection>())
    return yield* requestSync(env, COLLECTIONS)
  }
  const blocked = yield* Ref.getAndSet(
    env.appState.blocked,
    HashSet.empty<Collection>(),
  )
  if (HashSet.size(blocked) > 0) {
    yield* requestSync(env, [...blocked])
  }
})

/**
 * Publishes a change to a chat: syncs its collection first, so the patch
 * builds on the server's version, then encodes the record under our own key,
 * sends it and stores the new version. The change is announced like one
 * from another device.
 */
const modifyChat = Effect.fn('WhatsAppClient.modifyChat')(function* (
  env: Env,
  jid: string,
  modification: ChatModification,
) {
  const { creds } = yield* openSession(env)
  const keyId = creds.myAppStateKeyId
  if (keyId === undefined) {
    return yield* sendError(
      'Store',
      'the phone has not shared an app-state key yet',
    )
  }
  const wireId = keyIdFromString(keyId)
  if (Option.isNone(wireId)) {
    return yield* sendError('Store', `app-state key id ${keyId} is not base64`)
  }
  const own = (yield* loadKeys(env, [keyId])).get(keyId)
  if (own === undefined) {
    return yield* sendError(
      'Store',
      `app-state key ${keyId} is not in the store`,
    )
  }
  const now = yield* Clock.currentTimeMillis
  const input = patchFor(Jid.normalizeUser(jid), modification, now)
  yield* env.appState.lock.withPermits(1)(
    Effect.gen(function* () {
      yield* resync(env, [input.collection])
      const state = yield* stateOf(env, input.collection)
      const iv = yield* randomBytes(16)
      const encoded = encodePatch(
        input,
        { id: wireId.value, keys: own },
        state,
        iv,
      )
      yield* env.connection
        .query(patchQuery(input.collection, state.version, encoded.patch))
        .pipe(Effect.mapError(toSendError))
      yield* saveState(env, input.collection, encoded.state)
      yield* announceChanges(
        env,
        input.collection,
        encoded.state.version,
        changesOf([
          {
            operation: input.operation,
            index: input.index,
            value: input.value,
            apiVersion: input.apiVersion,
          },
        ]),
      )
    }),
  )
})

// ---------------------------------------------------------------------------
// Dispatch and construction
// ---------------------------------------------------------------------------

/** The media key of a stored message, `None` when it is unknown or has no media. */
const mediaKeyOf = (
  env: Env,
  key: MessageKey,
): Effect.Effect<Option.Option<Uint8Array>, SendError> =>
  env.messages.get(key).pipe(
    Effect.mapError(toSendError),
    Effect.map(found =>
      found.pipe(
        Option.flatMapNullishOr(stored => stored.message),
        Option.flatMap(bytes => Result.getSuccess(Message.decode(bytes))),
        Option.flatMap(mediaContent),
        Option.map(content => content.reference.mediaKey),
      ),
    ),
  )

/**
 * The phone's answer to a re-upload request (`<notification type=mediaretry>`):
 * the request waiting for it, if any, gets the new `directPath` (or the
 * reason there is none), and `MediaReupload` announces it. A notification
 * that cannot be read at all is logged and ignored.
 */
const handleMediaRetry = Effect.fnUntraced(function* (
  env: Env,
  stanza: BinaryNode,
) {
  // The first pass only names the message, so its media key can be looked up.
  const named = decodeReuploadNotification(stanza, () => Option.none())
  if (Result.isFailure(named)) {
    return yield* Effect.logWarning(
      `ignoring media retry notification ${stanza.attrs.id}: ${named.failure.message}`,
    )
  }
  const { key } = named.success
  const mediaKey = yield* mediaKeyOf(env, key)
  const outcome = decodeReuploadNotification(stanza, () => mediaKey)
  if (Result.isFailure(outcome)) {
    return yield* Effect.logWarning(
      `ignoring media retry notification ${key.id}: ${outcome.failure.message}`,
    )
  }
  const { result } = outcome.success
  const waiting = HashMap.get(yield* Ref.get(env.reuploads), key.id)
  if (Option.isSome(waiting)) {
    yield* Deferred.completeWith(waiting.value, Effect.fromResult(result))
  }
  yield* publish(env, WhatsAppEvent.MediaReupload({ key, result }))
})

/**
 * Notifications and calls are acknowledged and handed to the consumer as they
 * are. A `mediaretry` notification is also acted on, after the ack.
 */
const handleNotice = Effect.fn('WhatsAppClient.handleNotice')(function* (
  env: Env,
  stanza: BinaryNode,
) {
  yield* send(env, ackStanza(stanza, undefined))
  if (stanza.tag === 'notification' && stanza.attrs.type === 'mediaretry') {
    yield* handleMediaRetry(env, stanza).pipe(logged('media retry'))
  }
  if (stanza.tag === 'notification' && stanza.attrs.type === 'server_sync') {
    const collections = serverSyncCollections(stanza)
    if (collections.length > 0) yield* requestSync(env, collections)
  }
  yield* publish(env, WhatsAppEvent.UnhandledNode({ node: stanza }))
})

/** Routes one stanza to the code that owns it. */
const handleNode = (
  env: Env,
  stanza: BinaryNode,
): Effect.Effect<void, SendError, Services> => {
  switch (stanza.tag) {
    case 'message':
      return handleMessageStanza(env, stanza)
    case 'receipt':
      return handleReceipt(env, stanza)
    case 'ack':
      return stanza.attrs.class === 'message'
        ? handleAck(env, stanza)
        : publish(env, WhatsAppEvent.UnhandledNode({ node: stanza }))
    case 'notification':
    case 'call':
      return handleNotice(env, stanza)
    default:
      return publish(env, WhatsAppEvent.UnhandledNode({ node: stanza }))
  }
}

const make = Effect.fn('WhatsAppClient.make')(function* (): Effect.fn.Return<
  WhatsAppClient['Service'],
  never,
  | Connection
  | SignalRepository
  | AuthStore
  | MessageStore
  | Media
  | SecureRandom.SecureRandom
  | Scope.Scope
> {
  const connection = yield* Connection
  const repository = yield* SignalRepository
  const store = yield* AuthStore
  const messages = yield* MessageStore
  const media = yield* Media
  const crypto = yield* SecureRandom.SecureRandom
  const config = yield* WhatsAppConfig
  const scope = yield* Effect.scope

  const events = yield* PubSub.unbounded<WhatsAppEvent | End>({
    replay: EVENT_REPLAY,
  })
  const env: Env = {
    connection,
    store,
    messages,
    repository,
    media,
    config,
    events,
    devices: yield* Ref.make(
      HashMap.empty<string, Cached<ReadonlyArray<string>>>(),
    ),
    groups: yield* Ref.make(HashMap.empty<string, Cached<GroupMetadata>>()),
    retryRequests: yield* Ref.make(HashMap.empty<string, number>()),
    resends: yield* Ref.make(HashMap.empty<string, number>()),
    locks: yield* Ref.make(HashMap.empty<string, Gate>()),
    reuploads: yield* Ref.make<Reuploads>(HashMap.empty()),
    // Shutting the queue down ends the worker, whatever it waits for.
    history: yield* Effect.acquireRelease(
      Queue.unbounded<HistoryJob>(),
      Queue.shutdown,
    ),
    appState: {
      lock: yield* Semaphore.make(1),
      jobs: yield* Effect.acquireRelease(
        Queue.unbounded<ReadonlyArray<Collection>>(),
        Queue.shutdown,
      ),
      blocked: yield* Ref.make(HashSet.empty<Collection>()),
      requested: yield* Ref.make(HashSet.empty<string>()),
      synced: yield* Ref.make(false),
    },
  }
  const services = Context.make(SecureRandom.SecureRandom, crypto).pipe(
    Context.add(SignalRepository, repository),
  )
  const run = <A, E>(self: Effect.Effect<A, E, Services>) =>
    Effect.provideContext(self, services)

  // Subscribing happens here, before the layer is done: stanzas that arrive
  // afterwards must not be missed.
  const nodePull = yield* Stream.toPull(connection.nodes)
  const eventPull = yield* Stream.toPull(connection.events)
  const consumeNodes = Stream.fromPull(Effect.succeed(nodePull)).pipe(
    Stream.runForEach(stanza =>
      run(handleNode(env, stanza)).pipe(logged(`${stanza.tag} stanza`)),
    ),
  )
  const forwardEvents = Stream.fromPull(Effect.succeed(eventPull)).pipe(
    Stream.runForEach(event =>
      publish(env, event).pipe(
        Effect.andThen(
          event._tag === 'ConnectionUpdate' && event.state._tag === 'Open'
            ? syncOnOpen(env).pipe(logged('app-state sync on login'))
            : Effect.void,
        ),
      ),
    ),
  )
  yield* Effect.all([consumeNodes, forwardEvents], {
    concurrency: 'unbounded',
    discard: true,
  }).pipe(Effect.andThen(PubSub.end(events, END)), Effect.forkIn(scope))

  // One chunk at a time and in order; a chunk that fails is logged and the
  // next one is taken.
  yield* Queue.take(env.history).pipe(
    Effect.flatMap(job =>
      processHistory(env, job).pipe(logged(`history sync ${job.key.id}`)),
    ),
    Effect.forever,
    Effect.forkIn(scope),
  )

  // App-state syncs the same way: one at a time, failures logged.
  yield* Queue.take(env.appState.jobs).pipe(
    Effect.flatMap(collections =>
      run(syncAppState(env, collections)).pipe(
        logged(`app-state sync of ${collections.join(', ')}`),
      ),
    ),
    Effect.forever,
    Effect.forkIn(scope),
  )

  return WhatsAppClient.of({
    events: Stream.fromPubSub(events).pipe(
      Stream.takeWhile((event): event is WhatsAppEvent => event !== END),
    ),
    state: connection.state,
    me: store.creds.pipe(
      Effect.map(creds => Option.flatMapNullishOr(creds, stored => stored.me)),
      Effect.orElseSucceed(() => Option.none<Me>()),
    ),
    closed: connection.closed,
    sendText: (jid, text, options) => run(sendText(env, jid, text, options)),
    sendMessage: (jid, message, options) =>
      run(sendMessage(env, jid, message, options)),
    sendMedia: (jid, mediaInput, options) =>
      run(sendMedia(env, jid, mediaInput, options)),
    downloadMedia: (message, options) =>
      run(downloadMedia(env, message, options)),
    requestMediaReupload: message => run(requestMediaReupload(env, message)),
    requestHistory: options => run(requestHistory(env, options)),
    readMessages: keys => run(readMessages(env, keys)),
    modifyChat: (jid, modification) => run(modifyChat(env, jid, modification)),
    syncAppState: collections =>
      run(syncAppState(env, collections ?? COLLECTIONS)),
    sendReceipt: (jid, participant, messageIds, type) =>
      run(sendReceipt(env, jid, participant, messageIds, type)),
    requestPairingCode: phoneNumber =>
      run(requestPairingCode(env, phoneNumber)),
    logout: run(logout(env)),
    groupMetadata: groupJid => run(fetchGroupMetadata(env, groupJid)),
  })
})

export class WhatsAppClient extends Context.Service<
  WhatsAppClient,
  WhatsAppClientService
>()('@robotina/whatsapp/WhatsAppClient') {
  /**
   * The client on top of a `Connection`. Building the layer subscribes to the
   * connection's stanzas and starts handling them, and starts the worker that
   * processes history chunks; the layer's scope owns that work.
   */
  static readonly layer: Layer.Layer<
    WhatsAppClient,
    never,
    | Connection
    | SignalRepository
    | AuthStore
    | MessageStore
    | Media
    | SecureRandom.SecureRandom
  > = Layer.effect(WhatsAppClient, make())

  /**
   * Everything wired for a WebSocket: `layer` with `SignalRepository.layer`,
   * `Media.layer` and `Connection.layerWebSocket`. Building it dials and
   * handshakes, so it can fail with a `ConnectionError`. Media moves over
   * HTTP, so the consumer provides an `HttpClient.HttpClient`:
   * `FetchHttpClient.layer` from `effect/http` in a browser, Node or Bun.
   */
  static readonly layerWebSocket: Layer.Layer<
    WhatsAppClient,
    ConnectionError,
    | Socket.WebSocketConstructor
    | HttpClient.HttpClient
    | AuthStore
    | MessageStore
    | SecureRandom.SecureRandom
  > = WhatsAppClient.layer.pipe(
    Layer.provide(
      Layer.mergeAll(SignalRepository.layer, Media.layer).pipe(
        Layer.provideMerge(Connection.layerWebSocket),
      ),
    ),
  )
}
