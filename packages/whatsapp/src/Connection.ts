import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  HashMap,
  Layer,
  Option,
  PubSub,
  Ref,
  Schema,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from 'effect'
import { SecureRandom } from 'effect/crypto'
import { Base64Url } from 'effect/encoding'
import { Socket } from 'effect/socket'

import { AuthCreds } from './AuthCreds'
import { AuthStore } from './AuthStore'
import type { AuthStoreError } from './AuthStore'
import * as BinaryCodec from './BinaryCodec'
import { allChildren, child, childBytes, children, errorOf } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { WhatsAppConfig } from './Config'
import type { WhatsAppConfigService } from './Config'
import { Curve } from './Crypto'
import { ConnectionState, DisconnectReason, WhatsAppEvent } from './Events'
import { makeEncoder } from './FrameCodec'
import type { FrameEncoder } from './FrameCodec'
import * as Jid from './Jid'
import { loginPayload, registrationPayload } from './Login'
import { Noise } from './Noise'
import type { NoiseError, NoiseTransport } from './Noise'
import { configureSuccessfulPairing, qrData } from './Pairing'
import type { PairingError } from './Pairing'
import {
  INITIAL_PREKEY_COUNT,
  MIN_PREKEY_COUNT,
  countNode,
  generateNext,
  parseCount,
  uploadNode,
} from './PreKeys'
import { makeFrameSource } from './internal/frameSource'
import type { FrameSource } from './internal/frameSource'

/**
 * The live link to WhatsApp's multi-device gateway: dials the socket, runs the
 * Noise handshake, and from then on owns the read loop and the keep-alive.
 *
 * ```
 * socket ──frames──▶ transport.decrypt ──▶ BinaryCodec.decode ──▶ dispatch
 *                                                                  │
 *   query reply (matching attrs.id) ◀──────────────────────────────┤
 *   connection-level stanzas (pairing, success, stream:error, …) ◀─┤ handled here
 *   everything else ───────────────────────────────────────────────┴▶ `nodes`
 * ```
 *
 * The layer is scoped: building it opens the socket and performs the
 * handshake (a failure fails the layer), and releasing its scope ends the
 * connection. A connection never recovers by itself; once `closed` resolves the
 * layer must be rebuilt, which is how the server's `515 restart required`
 * after pairing is handled.
 *
 * @module
 */

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Why the connection could not be used. `reason` says which layer failed:
 *
 * - `Socket`: the transport failed (`cause` is the `SocketError`).
 * - `Noise`: the handshake or a frame was rejected (`cause` is the `NoiseError`).
 * - `Protocol`: the credentials or a stanza were unusable (`detail`).
 * - `Closed`: the connection ended; `code` is the disconnect code (see
 *   `DisconnectReason`) and `detail` the reason text.
 * - `Timeout`: the handshake or a query took too long.
 * - `Store`: the `AuthStore` failed (`cause` is the `AuthStoreError`).
 * - `Decode`: a frame was not a valid binary node. The read loop drops such
 *   frames with a warning today, so nothing raises this yet.
 */
export class ConnectionError extends Schema.TaggedError<ConnectionError>()(
  'ConnectionError',
  {
    reason: Schema.Literals([
      'Socket',
      'Noise',
      'Protocol',
      'Closed',
      'Timeout',
      'Store',
      'Decode',
    ]),
    detail: Schema.optionalKey(Schema.String),
    code: Schema.optionalKey(Schema.Int),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    const detail = this.detail === undefined ? '' : `: ${this.detail}`
    return `${this.reason}${detail}`
  }
}

const isBinaryNode = (value: unknown): value is BinaryNode =>
  typeof value === 'object' &&
  value !== null &&
  'tag' in value &&
  typeof value.tag === 'string' &&
  'attrs' in value

/** The server answered a query with an `<error code= text=/>` child. */
export class IqError extends Schema.TaggedError<IqError>()('IqError', {
  code: Schema.Int,
  text: Schema.String,
  node: Schema.declare(isBinaryNode),
}) {
  override get message(): string {
    return `${this.code}: ${this.text}`
  }
}

interface ErrorDetails {
  readonly detail?: string
  readonly code?: number
  readonly cause?: unknown
}

const connectionError = (
  reason: ConnectionError['reason'],
  details: ErrorDetails = {},
): ConnectionError => new ConnectionError({ reason, ...details })

const fromSocket = (cause: Socket.SocketError): ConnectionError =>
  connectionError('Socket', { detail: cause.message, cause })

const fromNoise = (cause: NoiseError): ConnectionError =>
  connectionError('Noise', { detail: cause.message, cause })

const fromStore = (cause: AuthStoreError): ConnectionError =>
  connectionError('Store', { detail: cause.reason, cause })

const fromPairing = (cause: PairingError): ConnectionError =>
  connectionError('Protocol', { detail: cause.message, cause })

const asConnectionError = (
  error: ConnectionError | AuthStoreError,
): ConnectionError =>
  error instanceof ConnectionError ? error : fromStore(error)

/** Why a connection ended: a {@link DisconnectReason} code and a short text. */
export interface Disconnect {
  readonly code: number
  readonly reason: string
}

const closedError = ({ code, reason }: Disconnect): ConnectionError =>
  connectionError('Closed', { code, detail: reason })

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export interface QueryOptions {
  /** How long to wait for the reply; defaults to `WhatsAppConfig.queryTimeout`. */
  readonly timeout?: Duration.Input | undefined
}

export interface ConnectionService {
  /**
   * The connection state. `Handshaking` lasts until the server accepts the
   * login (`Open`) or starts pairing (`Pairing`); `Closed` is final.
   */
  readonly state: SubscriptionRef.SubscriptionRef<ConnectionState>
  /**
   * Every stanza the connection does not handle itself (messages, receipts,
   * notifications, calls, acks, presence, ...), shared by all subscribers and
   * ending when the connection closes. Subscribers only see stanzas that
   * arrive after they subscribe, so subscribe before relying on traffic.
   */
  readonly nodes: Stream.Stream<BinaryNode>
  /**
   * Connection-level events: `ConnectionUpdate`, `QrCode`, `PairingSuccess`
   * and `CredsUpdate`. A subscriber first receives the last 32 events of this
   * connection, so a late subscriber still sees the transitions it missed.
   */
  readonly events: Stream.Stream<WhatsAppEvent>
  /** Encrypts and sends one stanza. */
  send(node: BinaryNode): Effect.Effect<void, ConnectionError>
  /**
   * Sends a stanza (assigning `attrs.id` when missing) and waits for the
   * stanza with the same id. The reply is consumed: it is not published on
   * `nodes`. An `<error>` child in the reply fails with {@link IqError}.
   */
  query(
    node: BinaryNode,
    options?: QueryOptions,
  ): Effect.Effect<BinaryNode, ConnectionError | IqError>
  /** A fresh message tag, `${u16}.${u16}-${counter}`. */
  readonly generateMessageTag: Effect.Effect<string>
  /** Server clock minus local clock in milliseconds, from `success`/`pair-success`. */
  readonly serverTimeOffsetMs: Effect.Effect<number>
  /** Resolves when the connection has ended, with the final code and reason. */
  readonly closed: Effect.Effect<Disconnect>
  /** Ends the connection (code 428) and waits for the teardown. */
  readonly close: Effect.Effect<void>
}

// ---------------------------------------------------------------------------
// Internal state
// ---------------------------------------------------------------------------

/** Marks the end of a PubSub-backed stream; see {@link streamOf}. */
const END: unique symbol = Symbol('@robotina/whatsapp/Connection/End')
type End = typeof END

/** Events kept for subscribers that arrive late. */
const EVENT_REPLAY = 32

/** QR codes after the first one rotate this fast. */
const QR_ROTATION = Duration.seconds(20)

/** Silence tolerated on top of the keep-alive interval before giving up. */
const KEEP_ALIVE_GRACE_MS = 5_000

type PendingQueries = HashMap.HashMap<
  string,
  Deferred.Deferred<BinaryNode, ConnectionError>
>

/** What exists before the handshake: state, streams and bookkeeping. */
interface Shared {
  readonly config: WhatsAppConfigService
  readonly store: AuthStore['Service']
  /** The layer scope; background fibers live here. */
  readonly scope: Scope.Scope
  readonly state: SubscriptionRef.SubscriptionRef<ConnectionState>
  readonly nodes: PubSub.PubSub<BinaryNode | End>
  readonly events: PubSub.PubSub<WhatsAppEvent | End>
  readonly pending: Ref.Ref<PendingQueries>
  /** Completed by the first `end`; makes ending idempotent. */
  readonly ending: Deferred.Deferred<Disconnect>
  /** Completed once the teardown is done. */
  readonly closed: Deferred.Deferred<Disconnect>
  readonly lastReceivedAt: Ref.Ref<number>
  readonly serverOffset: Ref.Ref<number>
  readonly epoch: Ref.Ref<number>
  readonly tagPrefix: string
  readonly qrFiber: Ref.Ref<Option.Option<Fiber.Fiber<void>>>
}

/** What the handshake produces: the encrypted channel. */
interface Link {
  readonly writer: Socket.Writer
  readonly encoder: FrameEncoder
  readonly transport: NoiseTransport
  /** Encrypting and writing must stay in order, so they share one lock. */
  readonly sendLock: Semaphore.Semaphore
}

interface Core extends Shared, Link {}

/** Handlers never fail; they report problems by ending the connection. */
type Handler = Effect.Effect<void, never, SecureRandom.SecureRandom>

/**
 * A stream over a PubSub that ends after the `END` marker, so subscribers
 * drain everything published before the connection closed.
 */
const streamOf = <A>(pubsub: PubSub.PubSub<A | End>): Stream.Stream<A> =>
  Stream.fromPubSub(pubsub).pipe(
    Stream.takeWhile((item): item is A => item !== END),
  )

// ---------------------------------------------------------------------------
// State, events and credentials
// ---------------------------------------------------------------------------

const publishEvent = (
  shared: Pick<Shared, 'events'>,
  event: WhatsAppEvent,
): Effect.Effect<void> =>
  PubSub.publish(shared.events, event).pipe(Effect.asVoid)

const isEnding = (shared: Pick<Shared, 'ending'>): Effect.Effect<boolean> =>
  Deferred.isDone(shared.ending)

/** Moves to `state` and announces it, unless the connection already ended. */
const setState = (
  shared: Pick<Shared, 'state' | 'events' | 'ending'>,
  state: ConnectionState,
): Effect.Effect<void> =>
  isEnding(shared).pipe(
    Effect.flatMap(ended =>
      ended
        ? Effect.void
        : SubscriptionRef.set(shared.state, state).pipe(
            Effect.andThen(
              publishEvent(shared, WhatsAppEvent.ConnectionUpdate({ state })),
            ),
          ),
    ),
  )

const loadCreds = (
  store: AuthStore['Service'],
): Effect.Effect<AuthCreds, ConnectionError> =>
  store.creds.pipe(
    Effect.mapError(fromStore),
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(
            connectionError('Protocol', { detail: 'no stored credentials' }),
          ),
        onSome: Effect.succeed,
      }),
    ),
  )

/** The stored credentials, or fresh ones saved on the spot. */
const loadOrCreateCreds = Effect.fnUntraced(function* (
  store: AuthStore['Service'],
): Effect.fn.Return<AuthCreds, ConnectionError, SecureRandom.SecureRandom> {
  const stored = yield* store.creds.pipe(Effect.mapError(fromStore))
  if (Option.isSome(stored)) return stored.value
  const fresh = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
  yield* store.saveCreds(fresh).pipe(Effect.mapError(fromStore))
  return fresh
})

/**
 * Reads the credentials, lets `change` compute a result and the new
 * credentials, saves them and announces `CredsUpdate`. The read-modify-write
 * holds the store's `creds` lock, so concurrent updates cannot lose each
 * other's changes.
 */
const modifyCreds = <A, E extends ConnectionError | AuthStoreError, R>(
  shared: Pick<Shared, 'store' | 'events'>,
  change: (
    creds: AuthCreds,
  ) => Effect.Effect<{ readonly value: A; readonly creds: AuthCreds }, E, R>,
): Effect.Effect<A, ConnectionError, R> =>
  shared.store
    .transaction(
      'creds',
      loadCreds(shared.store).pipe(
        Effect.flatMap(change),
        Effect.tap(({ creds }) => shared.store.saveCreds(creds)),
        Effect.map(({ value }) => value),
      ),
    )
    .pipe(
      Effect.mapError(asConnectionError),
      Effect.tap(() => publishEvent(shared, WhatsAppEvent.CredsUpdate())),
    )

const updateCreds = (
  shared: Pick<Shared, 'store' | 'events'>,
  change: (creds: AuthCreds) => AuthCreds,
): Effect.Effect<AuthCreds, ConnectionError> =>
  modifyCreds(shared, creds => {
    const updated = change(creds)
    return Effect.succeed({ value: updated, creds: updated })
  })

// ---------------------------------------------------------------------------
// Ending
// ---------------------------------------------------------------------------

/** Rejects every query still waiting for a reply. */
const failPending = (
  shared: Pick<Shared, 'pending'>,
  disconnect: Disconnect,
): Effect.Effect<void> =>
  Ref.getAndSet(shared.pending, HashMap.empty()).pipe(
    Effect.flatMap(pending =>
      Effect.forEach(
        HashMap.values(pending),
        waiting => Deferred.fail(waiting, closedError(disconnect)),
        { discard: true },
      ),
    ),
  )

const teardown = (core: Core, disconnect: Disconnect): Effect.Effect<void> => {
  const state = ConnectionState.Closed(disconnect)
  return SubscriptionRef.set(core.state, state).pipe(
    Effect.andThen(
      publishEvent(core, WhatsAppEvent.ConnectionUpdate({ state })),
    ),
    Effect.andThen(failPending(core, disconnect)),
    Effect.andThen(PubSub.end(core.nodes, END)),
    Effect.andThen(PubSub.end(core.events, END)),
    Effect.andThen(Deferred.succeed(core.closed, disconnect)),
    Effect.andThen(
      core.writer.write(new Socket.CloseEvent(1000)).pipe(Effect.ignore),
    ),
  )
}

/**
 * Ends the connection, once: the first call records the reason, moves to
 * `Closed`, fails pending queries, ends `nodes`/`events`, resolves `closed`
 * and hangs up the socket. Later calls do nothing. It cannot be interrupted,
 * so a background fiber may end the connection it belongs to.
 */
const end = Effect.fn('Connection.end')(function* (
  core: Core,
  code: number,
  reason: string,
) {
  const disconnect: Disconnect = { code, reason }
  const first = yield* Deferred.succeed(core.ending, disconnect)
  if (first) yield* teardown(core, disconnect)
}, Effect.uninterruptible)

const failIfEnded = (
  shared: Pick<Shared, 'ending'>,
): Effect.Effect<void, ConnectionError> =>
  isEnding(shared).pipe(
    Effect.flatMap(ended =>
      ended
        ? Deferred.await(shared.ending).pipe(
            Effect.flatMap(disconnect => Effect.fail(closedError(disconnect))),
          )
        : Effect.void,
    ),
  )

/** Runs `self` until the connection has ended. */
const untilClosed =
  (shared: Pick<Shared, 'closed'>) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<void | A, E, R> =>
    Effect.raceFirst(self, Deferred.await(shared.closed).pipe(Effect.asVoid))

/** `Closed` code and reason for a failed socket. */
const socketDisconnect = (error: Socket.SocketError): Disconnect => {
  const { reason } = error
  if (reason._tag !== 'SocketCloseError') {
    return { code: DisconnectReason.ConnectionClosed, reason: error.message }
  }
  // 1000 (normal) and 1005 (no status) say nothing about why we were hung up on.
  const informative =
    reason.code >= 1000 && reason.code !== 1000 && reason.code !== 1005
  return {
    code: informative ? reason.code : DisconnectReason.ConnectionClosed,
    reason: reason.closeReason ?? 'socket closed',
  }
}

// ---------------------------------------------------------------------------
// Sending and querying
// ---------------------------------------------------------------------------

const frameFor = (core: Core, node: BinaryNode) =>
  Effect.try({
    try: () =>
      core.encoder.encode(core.transport.encrypt(BinaryCodec.encode(node))),
    catch: cause =>
      connectionError('Protocol', { detail: 'cannot encode stanza', cause }),
  })

const writeNode = (
  core: Core,
  node: BinaryNode,
): Effect.Effect<void, ConnectionError> =>
  core.sendLock.withPermits(1)(
    frameFor(core, node).pipe(
      Effect.flatMap(frame =>
        core.writer.write(frame).pipe(Effect.mapError(fromSocket)),
      ),
    ),
  )

const send = Effect.fn('Connection.send')(function* (
  core: Core,
  node: BinaryNode,
) {
  yield* failIfEnded(core)
  yield* writeNode(core, node)
})

const nextTag = (shared: Pick<Shared, 'epoch' | 'tagPrefix'>) =>
  Ref.getAndUpdate(shared.epoch, epoch => epoch + 1).pipe(
    Effect.map(epoch => `${shared.tagPrefix}${epoch}`),
  )

const withId = (node: BinaryNode, id: string): BinaryNode =>
  node.attrs.id === undefined ? { ...node, attrs: { ...node.attrs, id } } : node

const queryTimeout = (duration: Duration.Input) =>
  connectionError('Timeout', {
    detail: `no reply within ${Duration.toMillis(Duration.fromInputUnsafe(duration))}ms`,
  })

/** The reply, or an {@link IqError} when it carries an `<error>` child. */
const checkReply = (reply: BinaryNode): Effect.Effect<BinaryNode, IqError> =>
  Option.match(errorOf(reply), {
    onNone: () => Effect.succeed(reply),
    onSome: ({ code, text }) =>
      Effect.fail(new IqError({ code, text, node: reply })),
  })

/** Registers `reply` under `id` for as long as `use` runs. */
const whileAwaiting = <A, E, R>(
  core: Pick<Shared, 'pending'>,
  id: string,
  reply: Deferred.Deferred<BinaryNode, ConnectionError>,
  use: Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Ref.update(core.pending, HashMap.set(id, reply)),
    () => use,
    () => Ref.update(core.pending, HashMap.remove(id)),
  )

const query = Effect.fn('Connection.query')(function* (
  core: Core,
  node: BinaryNode,
  options?: QueryOptions,
): Effect.fn.Return<BinaryNode, ConnectionError | IqError> {
  const id = node.attrs.id ?? (yield* nextTag(core))
  const duration = options?.timeout ?? core.config.queryTimeout
  const reply = yield* Deferred.make<BinaryNode, ConnectionError>()

  const answer = yield* whileAwaiting(
    core,
    id,
    reply,
    send(core, withId(node, id)).pipe(
      Effect.andThen(Deferred.await(reply)),
      Effect.timeoutOrElse({
        duration,
        orElse: () => Effect.fail(queryTimeout(duration)),
      }),
    ),
  )
  return yield* checkReply(answer)
})

// ---------------------------------------------------------------------------
// Stanza handlers
// ---------------------------------------------------------------------------

/** Handlers log and carry on: one bad stanza must not stop the read loop. */
const report =
  (what: string) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> =>
    self.pipe(
      Effect.asVoid,
      Effect.catch(error => Effect.logWarning(`${what} failed`, error)),
    )

const firstChildTag = (node: BinaryNode): string | undefined =>
  allChildren(node)[0]?.tag

const textDecoder = new TextDecoder()

const contentText = (node: BinaryNode): string => {
  if (typeof node.content === 'string') return node.content
  if (node.content instanceof Uint8Array)
    return textDecoder.decode(node.content)
  return ''
}

const publishNode = (core: Core, node: BinaryNode): Handler =>
  PubSub.publish(core.nodes, node).pipe(Effect.asVoid)

const updateServerOffset = (
  core: Core,
  node: BinaryNode,
): Effect.Effect<void> => {
  const seconds = Number(node.attrs.t)
  return !Number.isFinite(seconds) || seconds <= 0
    ? Effect.void
    : Clock.currentTimeMillis.pipe(
        Effect.flatMap(now => Ref.set(core.serverOffset, seconds * 1000 - now)),
      )
}

const stopQr = (core: Core): Effect.Effect<void> =>
  Ref.getAndSet(core.qrFiber, Option.none()).pipe(
    Effect.flatMap(
      Option.match({ onNone: () => Effect.void, onSome: Fiber.interrupt }),
    ),
  )

const showQr = (core: Core, ref: string) =>
  loadCreds(core.store).pipe(
    Effect.map(creds => qrData(ref, creds, core.config)),
    Effect.flatMap(qr =>
      setState(core, ConnectionState.Pairing({ qr })).pipe(
        Effect.andThen(publishEvent(core, WhatsAppEvent.QrCode({ qr }))),
      ),
    ),
  )

/** Shows each ref in turn; when they run out the pairing attempt is over. */
const rotateQr = (core: Core, refs: ReadonlyArray<string>): Handler =>
  Effect.forEach(
    refs,
    (ref, index) =>
      showQr(core, ref).pipe(
        Effect.andThen(
          Effect.sleep(index === 0 ? core.config.qrTimeout : QR_ROTATION),
        ),
      ),
    { discard: true },
  ).pipe(
    Effect.andThen(
      end(core, DisconnectReason.TimedOut, 'QR refs attempts ended'),
    ),
    report('QR rotation'),
    untilClosed(core),
    Effect.asVoid,
  )

const startQr = (core: Core, refs: ReadonlyArray<string>) =>
  stopQr(core).pipe(
    Effect.andThen(Effect.forkIn(rotateQr(core, refs), core.scope)),
    Effect.flatMap(fiber => Ref.set(core.qrFiber, Option.some(fiber))),
  )

const handlePairDevice = (core: Core, node: BinaryNode): Handler => {
  const refs = children(
    Option.getOrUndefined(child(node, 'pair-device')),
    'ref',
  )
    .map(contentText)
    .filter(ref => ref !== '')
  const ack: BinaryNode = {
    tag: 'iq',
    attrs: { to: Jid.S_WHATSAPP_NET, type: 'result', id: node.attrs.id ?? '' },
  }
  return send(core, ack).pipe(
    Effect.andThen(startQr(core, refs)),
    report('pair-device'),
  )
}

const handlePairSuccess = (core: Core, node: BinaryNode): Handler =>
  updateServerOffset(core, node).pipe(
    Effect.andThen(stopQr(core)),
    Effect.andThen(
      modifyCreds(core, creds =>
        configureSuccessfulPairing(node, creds).pipe(
          Effect.mapError(fromPairing),
          Effect.map(({ creds: paired, me, reply }) => ({
            value: { me, reply },
            creds: paired,
          })),
        ),
      ),
    ),
    Effect.tap(() =>
      setState(core, ConnectionState.Pairing({ qr: undefined })),
    ),
    Effect.tap(({ me }) =>
      publishEvent(core, WhatsAppEvent.PairingSuccess({ me })),
    ),
    Effect.flatMap(({ reply }) => send(core, reply)),
    Effect.catch(error =>
      end(
        core,
        DisconnectReason.BadSession,
        `pairing failed: ${error.message}`,
      ),
    ),
  )

const getPreKeyCount = (core: Core) =>
  query(core, countNode()).pipe(
    Effect.flatMap(reply =>
      Option.match(parseCount(reply), {
        onNone: () =>
          Effect.fail(
            connectionError('Protocol', { detail: 'no pre-key count' }),
          ),
        onSome: Effect.succeed,
      }),
    ),
  )

const uploadPreKeys = Effect.fn('Connection.uploadPreKeys')(function* (
  core: Core,
  count: number,
) {
  const { creds, preKeys } = yield* modifyCreds(core, current =>
    generateNext(current, core.store, count).pipe(
      Effect.map(next => ({ value: next, creds: next.creds })),
    ),
  )
  yield* query(core, uploadNode(creds, preKeys))
})

/** Tops the server's stock of pre-keys up when it is empty or nearly so. */
const uploadPreKeysIfRequired = Effect.fn('Connection.uploadPreKeysIfRequired')(
  function* (core: Core) {
    const available = yield* getPreKeyCount(core)
    const target = available === 0 ? INITIAL_PREKEY_COUNT : MIN_PREKEY_COUNT
    if (available <= target) yield* uploadPreKeys(core, target)
  },
)

const activeNode = (): BinaryNode => ({
  tag: 'iq',
  attrs: { to: Jid.S_WHATSAPP_NET, xmlns: 'passive', type: 'set' },
  content: [{ tag: 'active', attrs: {} }],
})

/** The follow-up to `success`: pre-keys first, then going active. */
const afterLogin = (core: Core): Handler =>
  uploadPreKeysIfRequired(core).pipe(
    report('pre-key upload'),
    Effect.andThen(query(core, activeNode()).pipe(report('going active'))),
  )

const handleSuccess = (core: Core, node: BinaryNode): Handler =>
  updateServerOffset(core, node).pipe(
    Effect.andThen(stopQr(core)),
    Effect.andThen(
      updateCreds(core, creds =>
        creds.me === undefined || node.attrs.lid === undefined
          ? creds
          : { ...creds, me: { ...creds.me, lid: node.attrs.lid } },
      ),
    ),
    Effect.flatMap(creds =>
      creds.me === undefined
        ? Effect.fail(
            connectionError('Protocol', {
              detail: 'logged in without an identity',
            }),
          )
        : setState(core, ConnectionState.Open({ me: creds.me })),
    ),
    Effect.andThen(Effect.forkIn(afterLogin(core), core.scope)),
    Effect.asVoid,
    Effect.catch(error =>
      end(core, DisconnectReason.BadSession, `login failed: ${error.message}`),
    ),
  )

const handleStreamError = (core: Core, node: BinaryNode): Handler => {
  const reason = firstChildTag(node) ?? 'unknown'
  const fallback =
    reason === 'conflict'
      ? DisconnectReason.ConnectionReplaced
      : DisconnectReason.BadSession
  const code = Number(node.attrs.code) || fallback
  return end(
    core,
    code,
    code === DisconnectReason.RestartRequired ? 'restart required' : reason,
  )
}

const handleFailure = (core: Core, node: BinaryNode): Handler =>
  end(
    core,
    Number(node.attrs.reason) || DisconnectReason.BadSession,
    'connection failure',
  )

const offlineBatchNode = (): BinaryNode => ({
  tag: 'ib',
  attrs: {},
  content: [{ tag: 'offline_batch', attrs: { count: '100' } }],
})

const saveRoutingInfo = (core: Core, node: BinaryNode): Handler =>
  Option.match(
    Option.flatMap(child(node, 'edge_routing'), edge =>
      childBytes(edge, 'routing_info'),
    ),
    {
      onNone: () => Effect.void,
      onSome: routingInfo =>
        updateCreds(core, creds => ({ ...creds, routingInfo })).pipe(
          report('saving routing info'),
        ),
    },
  )

const handleIb = (core: Core, node: BinaryNode): Handler => {
  switch (firstChildTag(node)) {
    case 'downgrade_webclient':
      return end(
        core,
        DisconnectReason.MultideviceMismatch,
        'multi-device beta not joined',
      )
    case 'offline_preview':
      return send(core, offlineBatchNode()).pipe(report('offline batch'))
    case 'edge_routing':
      return saveRoutingInfo(core, node)
    default:
      return publishNode(core, node)
  }
}

const pingReply = (core: Core, node: BinaryNode): Handler =>
  send(core, {
    tag: 'iq',
    attrs: { to: Jid.S_WHATSAPP_NET, type: 'result', id: node.attrs.id ?? '' },
  }).pipe(report('ping reply'))

const handleIq = (core: Core, node: BinaryNode): Handler => {
  const first = firstChildTag(node)
  if (node.attrs.type === 'set' && first === 'pair-device') {
    return handlePairDevice(core, node)
  }
  if (first === 'pair-success') return handlePairSuccess(core, node)
  if (node.attrs.type === 'get' && node.attrs.xmlns === 'urn:xmpp:ping') {
    return pingReply(core, node)
  }
  return publishNode(core, node)
}

/** Routes one decoded stanza to the code that owns it. */
const handleStanza = (core: Core, node: BinaryNode): Handler => {
  switch (node.tag) {
    case 'iq':
      return handleIq(core, node)
    case 'success':
      return handleSuccess(core, node)
    case 'stream:error':
      return handleStreamError(core, node)
    case 'failure':
      return handleFailure(core, node)
    case 'xmlstreamend':
      return end(
        core,
        DisconnectReason.ConnectionClosed,
        'connection terminated by server',
      )
    case 'ib':
      return handleIb(core, node)
    default:
      return publishNode(core, node)
  }
}

// ---------------------------------------------------------------------------
// Read loop and keep-alive
// ---------------------------------------------------------------------------

/** Completes the query waiting for `node`, or hands it to its handler. */
const dispatch = (core: Core, node: BinaryNode): Handler => {
  const id = node.attrs.id
  if (id === undefined) return handleStanza(core, node)
  return Ref.get(core.pending).pipe(
    Effect.flatMap(pending =>
      Option.match(HashMap.get(pending, id), {
        onNone: () => handleStanza(core, node),
        onSome: waiting => Deferred.succeed(waiting, node).pipe(Effect.asVoid),
      }),
    ),
  )
}

const decodeAndDispatch = (core: Core, plaintext: Uint8Array): Handler =>
  BinaryCodec.decode(plaintext).pipe(
    Effect.matchEffect({
      onFailure: error =>
        Effect.logWarning('dropping undecodable stanza', error),
      onSuccess: node => dispatch(core, node),
    }),
  )

const handleFrame = (core: Core, frame: Uint8Array): Handler =>
  Effect.fromResult(core.transport.decrypt(frame)).pipe(
    Effect.matchEffect({
      onFailure: error =>
        end(core, DisconnectReason.BadSession, `noise: ${error.reason}`),
      onSuccess: plaintext =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap(now => Ref.set(core.lastReceivedAt, now)),
          Effect.andThen(decodeAndDispatch(core, plaintext)),
        ),
    }),
  )

/**
 * Handles frames until the socket fails, which ends the connection. Anything
 * unexpected also ends it, because a stalled read loop would look alive.
 */
const runReadLoop = (
  core: Core,
  frames: FrameSource<Socket.SocketError>,
): Handler =>
  frames.next.pipe(
    Effect.flatMap(frame => handleFrame(core, frame)),
    Effect.forever,
    Effect.catch(error => {
      const { code, reason } = socketDisconnect(error)
      return end(core, code, reason)
    }),
    Effect.catchDefect(defect =>
      end(
        core,
        DisconnectReason.BadSession,
        `unexpected error: ${String(defect)}`,
      ),
    ),
  )

const pingNode = (): BinaryNode => ({
  tag: 'iq',
  attrs: { to: Jid.S_WHATSAPP_NET, type: 'get', xmlns: 'w:p' },
  content: [{ tag: 'ping', attrs: {} }],
})

/**
 * One keep-alive tick: give up when nothing has been heard for the interval
 * plus a grace period, otherwise ping. The ping runs on its own fiber so a
 * missing reply cannot delay the next tick.
 */
const keepAliveTick = (core: Core): Handler =>
  Effect.all([Clock.currentTimeMillis, Ref.get(core.lastReceivedAt)]).pipe(
    Effect.flatMap(([now, last]) =>
      now - last >
      Duration.toMillis(core.config.keepAliveInterval) + KEEP_ALIVE_GRACE_MS
        ? end(core, DisconnectReason.ConnectionLost, 'connection lost')
        : query(core, pingNode()).pipe(
            Effect.ignore,
            Effect.forkIn(core.scope),
            Effect.asVoid,
          ),
    ),
  )

const runKeepAlive = (core: Core): Handler =>
  Effect.sleep(core.config.keepAliveInterval).pipe(
    Effect.andThen(keepAliveTick(core)),
    Effect.forever,
    untilClosed(core),
    Effect.asVoid,
  )

// ---------------------------------------------------------------------------
// Handshake
// ---------------------------------------------------------------------------

const randomTagPrefix = Effect.fnUntraced(function* () {
  const bytes = yield* SecureRandom.SecureRandom.use(crypto =>
    crypto.randomBytes(4),
  )
  const high = ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0)
  const low = ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0)
  return `${high}.${low}-`
})

const makeShared = Effect.fnUntraced(function* (
  config: WhatsAppConfigService,
  store: AuthStore['Service'],
  scope: Scope.Scope,
) {
  const now = yield* Clock.currentTimeMillis
  return {
    config,
    store,
    scope,
    state: yield* SubscriptionRef.make<ConnectionState>(
      ConnectionState.Connecting(),
    ),
    nodes: yield* PubSub.unbounded<BinaryNode | End>(),
    events: yield* PubSub.unbounded<WhatsAppEvent | End>({
      replay: EVENT_REPLAY,
    }),
    pending: yield* Ref.make<PendingQueries>(HashMap.empty()),
    ending: yield* Deferred.make<Disconnect>(),
    closed: yield* Deferred.make<Disconnect>(),
    lastReceivedAt: yield* Ref.make(now),
    serverOffset: yield* Ref.make(0),
    epoch: yield* Ref.make(1),
    tagPrefix: yield* randomTagPrefix(),
    qrFiber: yield* Ref.make(Option.none<Fiber.Fiber<void>>()),
  } satisfies Shared
})

/** Registration payload for a new device, login payload for a paired one. */
const clientPayloadFor = (
  creds: AuthCreds,
  config: WhatsAppConfigService,
): Effect.Effect<Uint8Array, ConnectionError> => {
  if (creds.me === undefined) {
    return Effect.succeed(registrationPayload(creds, config))
  }
  const { id } = creds.me
  return Option.isSome(Jid.decode(id))
    ? Effect.succeed(loginPayload({ id }, config))
    : Effect.fail(
        connectionError('Protocol', {
          detail: `stored identity is not a JID: ${id}`,
        }),
      )
}

/**
 * Dials, sends `ClientHello`, authenticates the server and answers with
 * `ClientFinish`. Returns the encrypted channel and the frame source the read
 * loop continues from (the server may already have sent more frames).
 */
const handshake = Effect.fn('Connection.handshake')(function* (
  shared: Shared,
  socket: Socket.Socket,
  creds: AuthCreds,
) {
  const pull = yield* Socket.readerBytes(socket).pipe(
    Effect.mapError(fromSocket),
  )
  yield* setState(shared, ConnectionState.Handshaking())
  const writer = yield* socket.writer
  const frames = makeFrameSource(pull)
  const encoder = makeEncoder({ routingInfo: creds.routingInfo })
  const noise = yield* Noise.initiator({
    staticKeyPair: creds.noiseKey,
    rootPublicKey: shared.config.noiseRootPublicKey,
  })

  yield* writer
    .write(encoder.encode(noise.clientHello))
    .pipe(Effect.mapError(fromSocket))
  const serverHello = yield* frames.next.pipe(Effect.mapError(fromSocket))
  const payload = yield* clientPayloadFor(creds, shared.config)
  const finished = yield* noise
    .processServerHello(serverHello, payload)
    .pipe(Effect.mapError(fromNoise))
  yield* writer
    .write(encoder.encode(finished.clientFinish))
    .pipe(Effect.mapError(fromSocket))

  const sendLock = yield* Semaphore.make(1)
  const link: Link = {
    writer,
    encoder,
    transport: finished.transport,
    sendLock,
  }
  return { frames, link }
})

const make = Effect.fn('Connection.make')(function* (): Effect.fn.Return<
  Connection['Service'],
  ConnectionError,
  Socket.Socket | AuthStore | SecureRandom.SecureRandom | Scope.Scope
> {
  const config = yield* WhatsAppConfig
  const store = yield* AuthStore
  const socket = yield* Socket.Socket
  const scope = yield* Effect.scope
  const creds = yield* loadOrCreateCreds(store)
  const shared = yield* makeShared(config, store, scope)
  yield* publishEvent(
    shared,
    WhatsAppEvent.ConnectionUpdate({ state: ConnectionState.Connecting() }),
  )

  const { frames, link } = yield* handshake(shared, socket, creds).pipe(
    Effect.timeoutOrElse({
      duration: config.connectTimeout,
      orElse: () =>
        Effect.fail(
          connectionError('Timeout', { detail: 'handshake timed out' }),
        ),
    }),
  )
  const core: Core = { ...shared, ...link }
  yield* Clock.currentTimeMillis.pipe(
    Effect.flatMap(now => Ref.set(core.lastReceivedAt, now)),
  )

  // Finalizers run in reverse: the loops stop first, then the socket is
  // closed while it is still open, then the reader scope releases it.
  yield* Effect.addFinalizer(() =>
    end(core, DisconnectReason.ConnectionClosed, 'connection released'),
  )
  yield* Effect.forkIn(runReadLoop(core, frames), scope)
  yield* Effect.forkIn(runKeepAlive(core), scope)

  return Connection.of({
    state: core.state,
    nodes: streamOf(core.nodes),
    events: streamOf(core.events),
    send: node => send(core, node),
    query: (node, options) => query(core, node, options),
    generateMessageTag: nextTag(core),
    serverTimeOffsetMs: Ref.get(core.serverOffset),
    closed: Deferred.await(core.closed),
    close: end(core, DisconnectReason.ConnectionClosed, 'closed by client'),
  })
})

// ---------------------------------------------------------------------------
// WebSocket layer
// ---------------------------------------------------------------------------

/**
 * The gateway URL for a connection. Routing info saved from an earlier
 * `edge_routing` stanza goes into the `ED` query parameter (base64url), which
 * keeps the client on the edge server that knows its session.
 */
export const webSocketUrl = (
  base: string,
  routingInfo?: Uint8Array | undefined,
): string => {
  if (routingInfo === undefined) return base
  const url = new URL(base)
  url.searchParams.set('ED', Base64Url.encode(routingInfo))
  return url.toString()
}

const webSocketLayer = Effect.gen(function* () {
  const config = yield* WhatsAppConfig
  const store = yield* AuthStore
  const stored = yield* store.creds.pipe(Effect.mapError(fromStore))
  const routingInfo = Option.getOrUndefined(
    Option.flatMap(stored, creds => Option.fromUndefinedOr(creds.routingInfo)),
  )
  const url = yield* Effect.try({
    try: () => webSocketUrl(config.url, routingInfo),
    catch: cause =>
      connectionError('Protocol', {
        detail: `invalid url ${config.url}`,
        cause,
      }),
  })
  return Connection.layer.pipe(
    Layer.provide(
      Socket.layerWebSocket(url, { openTimeout: config.connectTimeout }),
    ),
  )
})

export class Connection extends Context.Service<
  Connection,
  ConnectionService
>()('@robotina/whatsapp/Connection') {
  /**
   * Connects over the `Socket` in the environment. Building the layer opens
   * the socket and finishes the Noise handshake; it fails with
   * {@link ConnectionError} when either does not work out.
   */
  static readonly layer: Layer.Layer<
    Connection,
    ConnectionError,
    Socket.Socket | AuthStore | SecureRandom.SecureRandom
  > = Layer.effect(Connection, make())

  /**
   * Connects to `WhatsAppConfig.url` over a WebSocket, adding the stored
   * routing info as the `ED` query parameter.
   */
  static readonly layerWebSocket: Layer.Layer<
    Connection,
    ConnectionError,
    Socket.WebSocketConstructor | AuthStore | SecureRandom.SecureRandom
  > = Layer.unwrap(webSocketLayer)
}
