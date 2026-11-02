import {
  Clock,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  PubSub,
  Ref,
  Result,
  Scope,
  Semaphore,
  Stream,
} from 'effect'
import { SecureRandom } from 'effect/crypto'
import { Base64 } from 'effect/encoding'
import { Socket } from 'effect/socket'

import * as BinaryCodec from '../BinaryCodec'
import {
  child,
  childBytes,
  children,
  node as makeNode,
  toXml,
} from '../BinaryNode'
import type { BinaryNode } from '../BinaryNode'
import { Curve, concat, hmacSha256 } from '../Crypto'
import { makeEncoder, stripIntroHeader } from '../FrameCodec'
import { S_WHATSAPP_NET } from '../Jid'
import { Noise } from '../Noise'
import type { NoiseTransport } from '../Noise'
import type { KeyPair } from '../Types'
import { decodeBigEndian } from '../internal/bytes'
import { makeFrameSource } from '../internal/frameSource'
import {
  ADVDeviceIdentity,
  ADVSignedDeviceIdentity,
  ADVSignedDeviceIdentityHMAC,
} from '../proto/Adv'
import { ClientPayload } from '../proto/ClientPayload'
import { makePair } from './MemorySocket'
import { makeTestAuthority } from './NoiseCertificate'

/**
 * A scripted WhatsApp gateway on the far end of a `MemorySocket`. It runs the
 * server half of the Noise handshake with a throwaway certificate chain, then
 * decodes everything the client sends and lets a test play WhatsApp: answer
 * queries, hand out QR refs, confirm pairing, accept the login, or hang up.
 *
 * ```ts
 * const server = yield* FakeServer.make()
 * const connection = yield* Connection.layer.pipe(
 *   Layer.provide(server.socketLayer),
 *   Layer.build,
 * )
 * yield* server.loginSuccess({ lid: '123@lid' })
 * ```
 *
 * Point the client at it with `withConfig({ noiseRootPublicKey:
 * server.rootPublicKey })`.
 *
 * Stanzas the client sends are tracked three ways: `sent` keeps all of them,
 * `expect` hands them out one at a time to the test that waits for them, and
 * `nodes` carries the ones no handler answered. With `autoReply` (the default)
 * the server answers pings, pre-key counts and uploads, `media_conn` queries
 * (with `mediaHosts`) and `passive` queries like the real one does; `handle`
 * adds or overrides replies.
 *
 * @module
 */

export interface FakeServerOptions {
  /** What the server answers to `<count/>`. Defaults to 0 (a fresh account). */
  readonly preKeyCount?: number
  /**
   * Answer the routine IQs (ping, pre-key count and upload, `passive`).
   * Defaults to true. Without it the server stays silent unless `handle`
   * says otherwise, which is how tests provoke timeouts.
   */
  readonly autoReply?: boolean
  /**
   * The hosts the `media_conn` reply lists, in order. Defaults to
   * `['mmg.test']`. Pair them with `FakeMediaServer`'s `hosts`.
   */
  readonly mediaHosts?: ReadonlyArray<string>
}

/** A one-time pre-key the client uploaded. */
export interface UploadedPreKey {
  readonly id: number
  readonly publicKey: Uint8Array
}

export interface CompletePairingOptions {
  /** The QR string the client emitted; its ADV secret signs the identity. */
  readonly qr: string
  /** The paired device's JID, for example `15551234567:7@s.whatsapp.net`. */
  readonly jid: string
  readonly lid: string
  /** Defaults to `android`. */
  readonly platform?: string
}

export interface LoginSuccessOptions {
  readonly lid: string
  /** Server time in seconds; defaults to 1,700,000,000 plus the clock's seconds. */
  readonly t?: number
}

export type NodePredicate = (node: BinaryNode) => boolean

export interface FakeServer {
  /** Configure the client with this as `noiseRootPublicKey`. */
  readonly rootPublicKey: Uint8Array
  /** The client's end of the socket, for `Connection.layer`. */
  readonly socketLayer: Layer.Layer<Socket.Socket>
  /** The `ClientPayload` of the handshake; waits until the handshake ran. */
  readonly clientPayload: Effect.Effect<ClientPayload>
  /** The client's static Noise public key; waits until the handshake ran. */
  readonly clientStaticPublicKey: Effect.Effect<Uint8Array>
  /**
   * The edge-routing blob of the intro header, if the client sent one; waits
   * until the client's first bytes arrived. (An addition to the planned API.)
   */
  readonly routingInfo: Effect.Effect<Option.Option<Uint8Array>>
  /** Stanzas from the client that no handler answered. */
  readonly nodes: Stream.Stream<BinaryNode>
  /** Every stanza received so far, in order. */
  readonly sent: Effect.Effect<ReadonlyArray<BinaryNode>>
  /** The one-time pre-keys uploaded so far. */
  readonly uploadedPreKeys: Effect.Effect<ReadonlyArray<UploadedPreKey>>
  /** Sends a stanza to the client; waits for the handshake first. */
  send(node: BinaryNode): Effect.Effect<void>
  /**
   * Waits for the next stanza matching `predicate` and removes it from the
   * waiting list; stanzas that do not match stay for later calls. Handlers
   * do not hide stanzas from `expect`. A `timeout` makes the wait fail with a
   * defect that lists what did arrive.
   */
  expect(
    predicate: NodePredicate,
    timeout?: Duration.Input,
  ): Effect.Effect<BinaryNode>
  /**
   * Registers an auto-responder. For the first handler (newest first) whose
   * `predicate` matches, `reply` runs and a `Some` is sent back; the stanza
   * does not reach `nodes`. Registered handlers win over the defaults.
   */
  handle(
    predicate: NodePredicate,
    reply: (node: BinaryNode) => Effect.Effect<Option.Option<BinaryNode>>,
  ): Effect.Effect<void>
  /** Offers QR refs and waits for the client to acknowledge them. */
  pairDevice(refs: ReadonlyArray<string>): Effect.Effect<void>
  /**
   * Plays the phone: signs the client's identity, sends `<pair-success>`,
   * checks the `<pair-device-sign>` the client answers with, then restarts the
   * stream the way the real server does (`<stream:error code="515"/>`, close).
   * A reply that does not verify is a defect.
   */
  completePairing(options: CompletePairingOptions): Effect.Effect<void>
  /** Accepts a login: `<success t lid/>`. */
  loginSuccess(options: LoginSuccessOptions): Effect.Effect<void>
  /** `<stream:error code=N><child/></stream:error>`. */
  streamError(code: number, child?: string): Effect.Effect<void>
  /** `<failure reason=N/>`. */
  failure(reason: number): Effect.Effect<void>
  /** Hangs up the socket as the server (default close code 1000). */
  close(code?: number): Effect.Effect<void>
  /** The simulated primary device. */
  readonly phone: { readonly accountKeyPair: KeyPair }
}

const utf8 = new TextEncoder()

const QR_PREFIX = 'https://wa.me/settings/linked_devices#'

const DEFAULT_MEDIA_HOSTS: ReadonlyArray<string> = ['mmg.test']

/** A reply rule: stanzas that `matches` are answered with what `reply` yields. */
interface Responder {
  readonly matches: NodePredicate
  readonly reply: (node: BinaryNode) => Effect.Effect<Option.Option<BinaryNode>>
}

const isIq = (node: BinaryNode, xmlns?: string): boolean =>
  node.tag === 'iq' && (xmlns === undefined || node.attrs.xmlns === xmlns)

const hasChild = (node: BinaryNode, tag: string): boolean =>
  Option.isSome(child(node, tag))

const resultFor = (
  request: BinaryNode,
  content?: ReadonlyArray<BinaryNode>,
): BinaryNode =>
  makeNode(
    'iq',
    { from: S_WHATSAPP_NET, type: 'result', id: request.attrs.id },
    content,
  )

const answer = (reply: BinaryNode) => Effect.succeed(Option.some(reply))

/** The `media_conn` reply: an upload token and the CDN hosts to upload to. */
const mediaConnNode = (hosts: ReadonlyArray<string>): BinaryNode =>
  makeNode(
    'media_conn',
    { auth: 'test-auth', ttl: '300', auth_ttl: '21600', max_buckets: '12' },
    hosts.map(hostname =>
      makeNode('host', { hostname, maxContentLengthBytes: '134217728' }),
    ),
  )

/** The replies the real server gives to the client's routine IQs. */
const defaultResponders = (
  preKeyCount: number,
  mediaHosts: ReadonlyArray<string>,
): ReadonlyArray<Responder> => [
  {
    matches: node => isIq(node, 'w:p') && hasChild(node, 'ping'),
    reply: node => answer(resultFor(node)),
  },
  {
    matches: node =>
      isIq(node, 'encrypt') &&
      node.attrs.type === 'get' &&
      hasChild(node, 'count'),
    reply: node =>
      answer(
        resultFor(node, [makeNode('count', { value: String(preKeyCount) })]),
      ),
  },
  {
    matches: node => isIq(node, 'encrypt') && hasChild(node, 'list'),
    reply: node => answer(resultFor(node)),
  },
  {
    matches: node =>
      isIq(node, 'w:m') &&
      node.attrs.type === 'set' &&
      hasChild(node, 'media_conn'),
    reply: node => answer(resultFor(node, [mediaConnNode(mediaHosts)])),
  },
  {
    matches: node => isIq(node, 'passive'),
    reply: node => answer(resultFor(node)),
  },
]

const preKeysIn = (node: BinaryNode): ReadonlyArray<UploadedPreKey> => {
  if (!isIq(node, 'encrypt') || node.attrs.type !== 'set') return []
  return children(Option.getOrUndefined(child(node, 'list')), 'key').flatMap(
    key => {
      const id = childBytes(key, 'id')
      const publicKey = childBytes(key, 'value')
      return Option.isSome(id) && Option.isSome(publicKey)
        ? [{ id: decodeBigEndian(id.value), publicKey: publicKey.value }]
        : []
    },
  )
}

/** Everything the server loop and the scripted flows share. */
interface Server {
  readonly routingInfo: Deferred.Deferred<Option.Option<Uint8Array>>
  readonly clientPayload: Deferred.Deferred<ClientPayload>
  readonly clientStaticPublicKey: Deferred.Deferred<Uint8Array>
  readonly transport: Deferred.Deferred<NoiseTransport>
  readonly received: Ref.Ref<ReadonlyArray<BinaryNode>>
  /** Received stanzas nobody has `expect`ed yet. */
  readonly inbox: Ref.Ref<ReadonlyArray<BinaryNode>>
  /** Wakes `expect` when the inbox grows. */
  readonly arrivals: PubSub.PubSub<void>
  readonly unhandled: PubSub.PubSub<BinaryNode>
  readonly responders: Ref.Ref<ReadonlyArray<Responder>>
  readonly preKeys: Ref.Ref<ReadonlyArray<UploadedPreKey>>
  readonly ids: Ref.Ref<number>
  readonly sendLock: Semaphore.Semaphore
  readonly writer: Socket.Writer
  /** Server frames carry no intro header. */
  readonly encoder: ReturnType<typeof makeEncoder>
}

const makeServer = Effect.fnUntraced(function* (
  writer: Socket.Writer,
  responders: ReadonlyArray<Responder>,
) {
  return {
    routingInfo: yield* Deferred.make<Option.Option<Uint8Array>>(),
    clientPayload: yield* Deferred.make<ClientPayload>(),
    clientStaticPublicKey: yield* Deferred.make<Uint8Array>(),
    transport: yield* Deferred.make<NoiseTransport>(),
    received: yield* Ref.make<ReadonlyArray<BinaryNode>>([]),
    inbox: yield* Ref.make<ReadonlyArray<BinaryNode>>([]),
    arrivals: yield* PubSub.unbounded<void>(),
    unhandled: yield* PubSub.unbounded<BinaryNode>(),
    responders: yield* Ref.make(responders),
    preKeys: yield* Ref.make<ReadonlyArray<UploadedPreKey>>([]),
    ids: yield* Ref.make(1),
    sendLock: yield* Semaphore.make(1),
    writer,
    encoder: makeEncoder({ introHeader: false }),
  } satisfies Server
})

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

const sendNode = (server: Server, node: BinaryNode): Effect.Effect<void> =>
  Deferred.await(server.transport).pipe(
    Effect.flatMap(transport =>
      server.sendLock.withPermits(1)(
        Effect.suspend(() =>
          server.writer.write(
            server.encoder.encode(transport.encrypt(BinaryCodec.encode(node))),
          ),
        ),
      ),
    ),
    // A client that already hung up cannot be talked to; that is not a test failure.
    Effect.ignore,
  )

const nextId = (server: Server): Effect.Effect<string> =>
  Ref.getAndUpdate(server.ids, id => id + 1).pipe(
    Effect.map(id => `fake-server-${id}`),
  )

// ---------------------------------------------------------------------------
// Receiving
// ---------------------------------------------------------------------------

const append =
  (node: BinaryNode) =>
  (nodes: ReadonlyArray<BinaryNode>): ReadonlyArray<BinaryNode> => [
    ...nodes,
    node,
  ]

const record = (server: Server, node: BinaryNode): Effect.Effect<void> => {
  const uploaded = preKeysIn(node)
  return Ref.update(server.received, append(node)).pipe(
    Effect.andThen(
      uploaded.length === 0
        ? Effect.void
        : Ref.update(server.preKeys, keys => [...keys, ...uploaded]),
    ),
    Effect.andThen(Ref.update(server.inbox, append(node))),
    Effect.andThen(PubSub.publish(server.arrivals, undefined)),
    Effect.asVoid,
  )
}

const respond = (server: Server, node: BinaryNode): Effect.Effect<void> =>
  Ref.get(server.responders).pipe(
    Effect.map(responders => responders.find(r => r.matches(node))),
    Effect.flatMap(responder =>
      responder === undefined
        ? PubSub.publish(server.unhandled, node)
        : responder.reply(node).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.void,
                onSome: reply => sendNode(server, reply),
              }),
            ),
          ),
    ),
    Effect.asVoid,
  )

const onStanza = (server: Server, node: BinaryNode): Effect.Effect<void> =>
  record(server, node).pipe(Effect.andThen(respond(server, node)))

/** Removes and returns the first inbox stanza matching `predicate`. */
const takeMatching = (server: Server, predicate: NodePredicate) =>
  Ref.modify(server.inbox, nodes => {
    const index = nodes.findIndex(predicate)
    const found = nodes[index]
    return found === undefined
      ? ([Option.none<BinaryNode>(), nodes] as const)
      : ([Option.some(found), nodes.filter((_, i) => i !== index)] as const)
  })

const waitFor = Effect.fnUntraced(function* (
  server: Server,
  predicate: NodePredicate,
) {
  // Subscribing first means an arrival between the check and the wait is not lost.
  const arrivals = yield* PubSub.subscribe(server.arrivals)
  while (true) {
    const found = yield* takeMatching(server, predicate)
    if (Option.isSome(found)) return found.value
    yield* PubSub.take(arrivals)
  }
}, Effect.scoped)

const describeInbox = (server: Server): Effect.Effect<string> =>
  Ref.get(server.inbox).pipe(
    Effect.map(nodes =>
      nodes.length === 0 ? '(none)' : nodes.map(toXml).join('\n'),
    ),
  )

const expectNode = (
  server: Server,
  predicate: NodePredicate,
  timeout?: Duration.Input,
): Effect.Effect<BinaryNode> => {
  const waiting = waitFor(server, predicate)
  if (timeout === undefined) return waiting
  return waiting.pipe(
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () =>
        describeInbox(server).pipe(
          Effect.flatMap(inbox =>
            Effect.die(
              new Error(
                `FakeServer.expect timed out. Unclaimed stanzas:\n${inbox}`,
              ),
            ),
          ),
        ),
    }),
  )
}

// ---------------------------------------------------------------------------
// Handshake and read loop
// ---------------------------------------------------------------------------

interface HandshakeResult {
  readonly transport: NoiseTransport
  readonly next: Effect.Effect<Uint8Array, Socket.SocketError>
}

const failDefect = (message: string) => Effect.die(new Error(message))

const decodePayload = (bytes: Uint8Array) =>
  Effect.fromResult(ClientPayload.decode(bytes)).pipe(Effect.orDie)

/**
 * Runs the server half of the handshake. The first bytes carry the intro
 * header (and routing info), which `stripIntroHeader` peels off before the
 * frames are decoded.
 */
const handshake = Effect.fnUntraced(function* (
  server: Server,
  pull: Effect.Effect<
    readonly [Uint8Array, ...Array<Uint8Array>],
    Socket.SocketError
  >,
  keys: { readonly staticKeyPair: KeyPair; readonly certificate: Uint8Array },
) {
  const [head, ...tail] = yield* pull
  const { routingInfo, rest } = stripIntroHeader(head)
  yield* Deferred.succeed(
    server.routingInfo,
    Option.fromUndefinedOr(routingInfo),
  )

  const frames = makeFrameSource(pull, [rest, ...tail])
  const responder = yield* Noise.responder({
    staticKeyPair: keys.staticKeyPair,
    certificateChain: keys.certificate,
  })
  const { serverHello, processClientFinish } =
    yield* responder.processClientHello(yield* frames.next)
  yield* server.writer.write(server.encoder.encode(serverHello))

  const finished = yield* processClientFinish(yield* frames.next)
  const payload = yield* decodePayload(finished.clientPayload)
  yield* Deferred.succeed(server.clientPayload, payload)
  yield* Deferred.succeed(
    server.clientStaticPublicKey,
    finished.clientStaticPublicKey,
  )
  yield* Deferred.succeed(server.transport, finished.transport)
  return {
    transport: finished.transport,
    next: frames.next,
  } satisfies HandshakeResult
})

const readLoop = (
  server: Server,
  { transport, next }: HandshakeResult,
): Effect.Effect<never, Socket.SocketError> =>
  next.pipe(
    Effect.flatMap(frame => Effect.fromResult(transport.decrypt(frame))),
    Effect.flatMap(BinaryCodec.decode),
    Effect.flatMap(stanza => onStanza(server, stanza)),
    Effect.orDie,
    Effect.forever,
  )

// ---------------------------------------------------------------------------
// Scripted flows
// ---------------------------------------------------------------------------

const isResultFor =
  (id: string): NodePredicate =>
  node =>
    node.tag === 'iq' && node.attrs.type === 'result' && node.attrs.id === id

const pairDevice = Effect.fn('FakeServer.pairDevice')(function* (
  server: Server,
  refs: ReadonlyArray<string>,
) {
  const id = yield* nextId(server)
  const refNodes = refs.map(ref => makeNode('ref', {}, utf8.encode(ref)))
  yield* sendNode(
    server,
    makeNode('iq', { from: S_WHATSAPP_NET, type: 'set', id }, [
      makeNode('pair-device', {}, refNodes),
    ]),
  )
  yield* expectNode(server, isResultFor(id))
})

/** The base64 ADV secret is the fourth comma-separated part of the QR payload. */
const advSecretOf = (qr: string): Effect.Effect<Uint8Array> => {
  const parts = qr.replace(QR_PREFIX, '').split(',')
  const secret = Base64.decode(parts[3] ?? '')
  return parts.length < 5 || secret._tag === 'Failure'
    ? failDefect(`not a pairing QR: ${qr}`)
    : Effect.succeed(secret.success)
}

const ACCOUNT_SIGNATURE_PREFIX = Uint8Array.of(0x06, 0x00)
const DEVICE_SIGNATURE_PREFIX = Uint8Array.of(0x06, 0x01)

/** The identity the phone signs for the client's identity key. */
const signedIdentity = Effect.fnUntraced(function* (
  accountKeyPair: KeyPair,
  clientIdentity: Uint8Array,
) {
  const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
  const details = ADVDeviceIdentity.encode({
    rawId: 1,
    timestamp: BigInt(seconds),
    keyIndex: 1,
  })
  const accountSignature = yield* Curve.sign(
    accountKeyPair.privateKey,
    concat(ACCOUNT_SIGNATURE_PREFIX, details, clientIdentity),
  )
  const signed = ADVSignedDeviceIdentity.encode({
    details,
    accountSignatureKey: accountKeyPair.publicKey,
    accountSignature,
  })
  return { details, accountSignature, signed }
})

const pairSuccessNode = (
  id: string,
  options: CompletePairingOptions,
  identity: Uint8Array,
): BinaryNode =>
  makeNode('iq', { from: S_WHATSAPP_NET, type: 'set', id }, [
    makeNode('pair-success', {}, [
      makeNode('device-identity', {}, identity),
      makeNode('device', { jid: options.jid, lid: options.lid }),
      makeNode('platform', { name: options.platform ?? 'android' }),
    ]),
  ])

const isPairDeviceSign: NodePredicate = node =>
  node.tag === 'iq' && hasChild(node, 'pair-device-sign')

/** What the phone sent, to compare the client's `<pair-device-sign>` with. */
interface SignedByPhone {
  readonly details: Uint8Array
  readonly accountSignature: Uint8Array
  readonly clientIdentity: Uint8Array
  readonly accountPublicKey: Uint8Array
}

const bytesEqual = (a: Uint8Array | undefined, b: Uint8Array): boolean =>
  a !== undefined &&
  a.length === b.length &&
  a.every((value, index) => value === b[index])

/** The message of the first failed check, if any. */
const firstProblem = (
  checks: ReadonlyArray<readonly [boolean, string]>,
): string | undefined => checks.find(([ok]) => !ok)?.[1]

const problemsWith = (
  keyIndex: string | undefined,
  identity: ADVSignedDeviceIdentity,
  expected: SignedByPhone,
): string | undefined =>
  firstProblem([
    [keyIndex === '1', `key-index is ${keyIndex}, expected 1`],
    [
      identity.accountSignatureKey === undefined,
      'accountSignatureKey must be left out',
    ],
    [
      bytesEqual(identity.details, expected.details),
      'details differ from what the phone sent',
    ],
    [
      bytesEqual(identity.accountSignature, expected.accountSignature),
      'accountSignature differs from what the phone sent',
    ],
    [
      identity.deviceSignature !== undefined &&
        Curve.verify(
          expected.clientIdentity,
          concat(
            DEVICE_SIGNATURE_PREFIX,
            expected.details,
            expected.clientIdentity,
            expected.accountPublicKey,
          ),
          identity.deviceSignature,
        ),
      'deviceSignature does not verify',
    ],
  ])

/** Checks the client's `<pair-device-sign>`; a defect when it does not hold up. */
const verifyDeviceSign = (
  reply: BinaryNode,
  expected: SignedByPhone,
): Effect.Effect<void> => {
  const sign = child(reply, 'pair-device-sign')
  const keyIndex = Option.map(
    Option.flatMap(sign, n => child(n, 'device-identity')),
    n => n.attrs['key-index'],
  )
  const identity = Option.flatMap(
    Option.flatMap(sign, n => childBytes(n, 'device-identity')),
    bytes => Result.getSuccess(ADVSignedDeviceIdentity.decode(bytes)),
  )
  if (Option.isNone(identity)) {
    return failDefect('pair-device-sign carries no device identity')
  }
  const problem = problemsWith(
    Option.getOrUndefined(keyIndex),
    identity.value,
    expected,
  )
  return problem === undefined
    ? Effect.void
    : failDefect(`pair-device-sign rejected: ${problem}`)
}

const streamErrorNode = (code: number, childTag?: string): BinaryNode =>
  makeNode(
    'stream:error',
    { code: String(code) },
    childTag === undefined ? undefined : [makeNode(childTag)],
  )

/**
 * Plays the phone's side of pairing against the registration payload the
 * client sent in the handshake, then restarts the stream like the real
 * server: `<stream:error code="515"/>` and a hang-up.
 */
const completePairing = Effect.fn('FakeServer.completePairing')(function* (
  server: Server,
  accountKeyPair: KeyPair,
  hangUp: Effect.Effect<void>,
  pairing: CompletePairingOptions,
): Effect.fn.Return<void, never, SecureRandom.SecureRandom> {
  const payload = yield* Deferred.await(server.clientPayload)
  const clientIdentity = payload.devicePairingData?.eIdent
  if (clientIdentity === undefined) {
    return yield* failDefect('the client sent no registration payload')
  }
  const identity = yield* signedIdentity(accountKeyPair, clientIdentity)
  const hmac = hmacSha256(yield* advSecretOf(pairing.qr), identity.signed)
  const id = yield* nextId(server)
  yield* sendNode(
    server,
    pairSuccessNode(
      id,
      pairing,
      ADVSignedDeviceIdentityHMAC.encode({ details: identity.signed, hmac }),
    ),
  )
  const reply = yield* expectNode(server, isPairDeviceSign)
  yield* verifyDeviceSign(reply, {
    details: identity.details,
    accountSignature: identity.accountSignature,
    clientIdentity,
    accountPublicKey: accountKeyPair.publicKey,
  })
  yield* sendNode(server, streamErrorNode(515))
  yield* hangUp
})

/** Server time in the test clock's terms unless the test pins it. */
const SERVER_EPOCH_SECONDS = 1_700_000_000

const loginSuccess = (
  server: Server,
  { lid, t }: LoginSuccessOptions,
): Effect.Effect<void> =>
  Clock.currentTimeMillis.pipe(
    Effect.flatMap(now => {
      const seconds = t ?? SERVER_EPOCH_SECONDS + Math.floor(now / 1000)
      return sendNode(server, makeNode('success', { t: String(seconds), lid }))
    }),
  )

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

/**
 * Starts a fake server. It lives as long as the surrounding scope; the client
 * end is available as `socketLayer`.
 */
export const make = Effect.fn('FakeServer.make')(function* (
  options: FakeServerOptions = {},
): Effect.fn.Return<
  FakeServer,
  never,
  Scope.Scope | SecureRandom.SecureRandom
> {
  const crypto = yield* SecureRandom.SecureRandom
  const scope = yield* Effect.scope
  const pair = yield* makePair
  const authority = yield* makeTestAuthority()
  const staticKeyPair = yield* Curve.generateKeyPair()
  const accountKeyPair = yield* Curve.generateKeyPair()
  const certificate = yield* authority.certificateFor(staticKeyPair.publicKey)

  const reader = yield* Socket.readerBytes(pair.server).pipe(Effect.orDie)
  const writer = yield* pair.server.writer
  const responders =
    options.autoReply === false
      ? []
      : defaultResponders(
          options.preKeyCount ?? 0,
          options.mediaHosts ?? DEFAULT_MEDIA_HOSTS,
        )
  const server = yield* makeServer(writer, responders)

  yield* handshake(server, reader, { staticKeyPair, certificate }).pipe(
    Effect.flatMap(done => readLoop(server, done)),
    // The loop ends when the socket does; anything else is a bug worth seeing.
    Effect.catchTag('SocketError', () => Effect.void),
    Effect.orDie,
    Effect.forkIn(scope),
  )

  return {
    rootPublicKey: authority.rootKeyPair.publicKey,
    socketLayer: Layer.succeed(Socket.Socket, pair.client),
    clientPayload: Deferred.await(server.clientPayload),
    clientStaticPublicKey: Deferred.await(server.clientStaticPublicKey),
    routingInfo: Deferred.await(server.routingInfo),
    nodes: Stream.fromPubSub(server.unhandled),
    sent: Ref.get(server.received),
    uploadedPreKeys: Ref.get(server.preKeys),
    send: node => sendNode(server, node),
    expect: (predicate, timeout) => expectNode(server, predicate, timeout),
    handle: (matches, reply) =>
      Ref.update(server.responders, current => [
        { matches, reply },
        ...current,
      ]),
    pairDevice: refs => pairDevice(server, refs),
    completePairing: pairing =>
      completePairing(server, accountKeyPair, pair.close(1000), pairing).pipe(
        Effect.provideService(SecureRandom.SecureRandom, crypto),
      ),
    loginSuccess: success => loginSuccess(server, success),
    streamError: (code, childTag) =>
      sendNode(server, streamErrorNode(code, childTag)),
    failure: reason =>
      sendNode(server, makeNode('failure', { reason: String(reason) })),
    close: code => pair.close(code ?? 1000),
    phone: { accountKeyPair },
  }
})
