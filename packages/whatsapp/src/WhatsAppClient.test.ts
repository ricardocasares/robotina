import {
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Queue,
  Result,
  Stream,
  SubscriptionRef,
} from 'effect'
import { Socket } from 'effect/socket'
import { TestClock } from 'effect/testing'

import { assert, layer } from '@effect/vitest'
import { hexToBytes } from '@noble/hashes/utils.js'

import * as AppState from './AppState'
import { ChatModification } from './AppState'
import { AuthCreds } from './AuthCreds'
import type { MessageKey } from './AuthCreds'
import { AuthStore } from './AuthStore'
import type { LtHashState } from './AuthStore'
import {
  allChildren,
  child,
  childBytes,
  childUInt,
  children,
  node,
} from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { withConfig } from './Config'
import type { WhatsAppConfigService } from './Config'
import { Connection } from './Connection'
import { Curve, aesGcmDecrypt, aesGcmEncrypt, equals, sha256 } from './Crypto'
import { ConnectionState, WhatsAppEvent } from './Events'
import * as History from './HistorySync'
import { S_WHATSAPP_NET } from './Jid'
import { Media, MediaError } from './Media'
import type { MediaInput } from './Media'
import * as MediaCrypto from './MediaCrypto'
import { MessageStore } from './MessageStore'
import type { StoredMessage } from './MessageStore'
import { encodeDeviceIdentity, reactionMessage, textMessage } from './Messages'
import { SignalRepository } from './SignalRepository'
import { SendError, WhatsAppClient } from './WhatsAppClient'
import * as F from './fixtures/historySync'
import { HistorySync } from './proto/HistorySync'
import {
  HistorySyncType,
  MediaRetryNotification,
  MediaRetryResultType,
  Message,
  PeerDataOperationRequestType,
  ProtocolMessageType,
  ServerErrorReceipt,
  WebMessageInfo,
  WebMessageInfoStatus,
  WebMessageInfoStubType,
} from './proto/Message'
import type { HistorySyncNotification } from './proto/Message'
import { make as makeAppState } from './testing/FakeAppState'
import type { FakeAppState, FakeAppStateOptions } from './testing/FakeAppState'
import { make as makeMediaServer } from './testing/FakeMediaServer'
import type { FakeMediaServer } from './testing/FakeMediaServer'
import { bundleFromCreds, make as makePeer, textOf } from './testing/FakePeer'
import type { FakePeer } from './testing/FakePeer'
import { make as makeFakeServer } from './testing/FakeServer'
import type { FakeServer, FakeServerOptions } from './testing/FakeServer'
import { layerTestCrypto } from './testing/TestCrypto'

// ---------------------------------------------------------------------------
// Fixtures and harness
// ---------------------------------------------------------------------------

const ME = '15551230001:7@s.whatsapp.net'
const ME_USER = '15551230001@s.whatsapp.net'
const ME_LID = '99887766@lid'
const PEER = '15551230002@s.whatsapp.net'
const PEER_DEVICE_2 = '15551230002:2@s.whatsapp.net'
const GROUP = '120363000000000001@g.us'

/** 2023-11-14T22:13:20Z, the clock of every test. */
const NOW_MS = 1_700_000_000_000
const NOW_S = NOW_MS / 1000

class Fixtures extends Context.Service<
  Fixtures,
  { readonly fresh: AuthCreds; readonly loggedIn: AuthCreds }
>()('test/WhatsAppClient/Fixtures') {
  /** Key generation is slow-ish, so the credentials are made once. */
  static readonly layer = Layer.effect(
    Fixtures,
    Effect.gen(function* () {
      const fresh = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
      const other = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
      const phone = yield* Curve.generateKeyPair()
      const loggedIn: AuthCreds = {
        ...other,
        me: { id: ME, name: 'Test' },
        // What the phone issued during pairing; the peer never checks it.
        account: {
          details: Uint8Array.from({ length: 12 }, (_, i) => i + 1),
          accountSignatureKey: phone.publicKey,
          accountSignature: new Uint8Array(64).fill(2),
          deviceSignature: new Uint8Array(64).fill(3),
        },
        registered: true,
      }
      return { fresh, loggedIn }
    }),
  )
}

interface Stores {
  readonly auth: AuthStore['Service']
  readonly messages: MessageStore['Service']
}

/** Fresh stores, seeded with `creds` when given. */
const makeStores = Effect.fnUntraced(function* (creds?: AuthCreds) {
  const context = yield* Layer.build(
    Layer.mergeAll(AuthStore.layerMemory, MessageStore.layerMemory),
  )
  const auth = Context.get(context, AuthStore)
  if (creds !== undefined) yield* auth.saveCreds(creds)
  return { auth, messages: Context.get(context, MessageStore) } satisfies Stores
})

type Tag = WhatsAppEvent['_tag']
type EventOf<T extends Tag> = Extract<WhatsAppEvent, { _tag: T }>

const isEvent =
  <T extends Tag>(tag: T) =>
  (event: WhatsAppEvent): event is EventOf<T> =>
    event._tag === tag

const isState =
  <T extends ConnectionState['_tag']>(tag: T) =>
  (state: ConnectionState): state is Extract<ConnectionState, { _tag: T }> =>
    state._tag === tag

interface Harness {
  readonly server: FakeServer
  /** The media CDN the client uploads to and downloads from. */
  readonly cdn: FakeMediaServer
  readonly client: WhatsAppClient['Service']
  readonly stores: Stores
  /** Takes events until one has the tag (and passes `where`). */
  readonly next: <T extends Tag>(
    tag: T,
    where?: (event: EventOf<T>) => boolean,
  ) => Effect.Effect<EventOf<T>>
  /** Takes events until a `ConnectionUpdate` into the given state. */
  readonly nextState: <T extends ConnectionState['_tag']>(
    tag: T,
  ) => Effect.Effect<Extract<ConnectionState, { _tag: T }>>
}

/**
 * The whole stack on top of `server`: `Connection`, `SignalRepository`, `Media`
 * (over a fake media CDN) and the client, sharing `stores`, plus a queue of
 * the client's events.
 */
const startClient = Effect.fnUntraced(function* (
  server: FakeServer,
  stores: Stores,
  config: Partial<WhatsAppConfigService> = {},
) {
  const cdn = yield* makeMediaServer()
  const context = yield* Layer.build(
    WhatsAppClient.layer.pipe(
      Layer.provide(
        Layer.mergeAll(SignalRepository.layer, Media.layer).pipe(
          Layer.provideMerge(
            Connection.layer.pipe(Layer.provide(server.socketLayer)),
          ),
          Layer.provide(cdn.layer),
        ),
      ),
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(AuthStore, stores.auth),
          Layer.succeed(MessageStore, stores.messages),
        ),
      ),
    ),
  ).pipe(withConfig({ noiseRootPublicKey: server.rootPublicKey, ...config }))
  const client = Context.get(context, WhatsAppClient)

  const events = yield* Queue.unbounded<WhatsAppEvent>()
  yield* client.events.pipe(
    Stream.runForEach(event => Queue.offer(events, event)),
    Effect.forkScoped,
  )
  const next = Effect.fnUntraced(function* <T extends Tag>(
    tag: T,
    where: (event: EventOf<T>) => boolean = () => true,
  ) {
    while (true) {
      const event = yield* Queue.take(events)
      if (isEvent(tag)(event) && where(event)) return event
    }
  })
  const nextState = Effect.fnUntraced(function* <
    T extends ConnectionState['_tag'],
  >(tag: T) {
    while (true) {
      const { state } = yield* next('ConnectionUpdate')
      if (isState(tag)(state)) return state
    }
  })
  return { server, cdn, client, stores, next, nextState } satisfies Harness
})

interface Scenario extends Harness {
  readonly peer: FakePeer
}

interface ScenarioOptions {
  readonly server?: FakeServerOptions
  readonly config?: Partial<WhatsAppConfigService>
  /** Log in (the default) or stay in the handshake. */
  readonly login?: boolean
  readonly peerDevices?: ReadonlyArray<number>
  /** Further devices of our account that the server lists. */
  readonly meDevices?: ReadonlyArray<string>
  /** Collects the size of every `MessageStore.upsert` call. */
  readonly upserts?: Array<number>
}

/** A logged-in device with a simulated peer attached to the server. */
const scenario = Effect.fnUntraced(function* (options: ScenarioOptions = {}) {
  yield* TestClock.setTime(NOW_MS)
  const { loggedIn } = yield* Fixtures
  const server = yield* makeFakeServer({ preKeyCount: 100, ...options.server })
  const peer = yield* makePeer({
    jid: PEER,
    ...(options.peerDevices === undefined
      ? {}
      : { devices: options.peerDevices }),
  })
  yield* peer.attach(server, {
    me: { id: ME, lid: ME_LID },
    ...(options.meDevices === undefined
      ? {}
      : { meDevices: options.meDevices }),
  })
  const plain = yield* makeStores(loggedIn)
  const { upserts } = options
  const stores: Stores =
    upserts === undefined
      ? plain
      : {
          ...plain,
          messages: {
            ...plain.messages,
            upsert: messages => {
              upserts.push(messages.length)
              return plain.messages.upsert(messages)
            },
          },
        }
  const harness = yield* startClient(server, stores, options.config)
  if (options.login !== false) {
    yield* server.loginSuccess({ lid: ME_LID })
    yield* harness.nextState('Open')
  }
  return { ...harness, peer } satisfies Scenario
})

// -- stanza helpers -----------------------------------------------------------

const expectNode = (
  server: FakeServer,
  predicate: (stanza: BinaryNode) => boolean,
) => server.expect(predicate, Duration.seconds(10))

const isTag = (tag: string) => (stanza: BinaryNode) => stanza.tag === tag

const withId = (tag: string, id: string) => (stanza: BinaryNode) =>
  stanza.tag === tag && stanza.attrs.id === id

const isIq = (xmlns: string, type?: string) => (stanza: BinaryNode) =>
  stanza.tag === 'iq' &&
  stanza.attrs.xmlns === xmlns &&
  (type === undefined || stanza.attrs.type === type)

const isKeyQuery = (stanza: BinaryNode) =>
  isIq('encrypt', 'get')(stanza) && Option.isSome(child(stanza, 'key'))

const sentMatching = (
  server: FakeServer,
  predicate: (stanza: BinaryNode) => boolean,
) => server.sent.pipe(Effect.map(all => all.filter(predicate)))

/** The `<enc>` types of a message stanza, shared first, then per device. */
const encTypes = (stanza: BinaryNode): ReadonlyArray<string | undefined> => [
  ...children(stanza, 'enc').map(enc => enc.attrs.type),
  ...children(child(stanza, 'participants').pipe(Option.getOrUndefined), 'to')
    .flatMap(to => children(to, 'enc'))
    .map(enc => enc.attrs.type),
]

const participantsOf = (stanza: BinaryNode): ReadonlyArray<string> =>
  children(child(stanza, 'participants').pipe(Option.getOrUndefined), 'to').map(
    to => to.attrs.jid ?? '',
  )

const hasDeviceIdentity = (stanza: BinaryNode): boolean =>
  Option.isSome(child(stanza, 'device-identity'))

const messageOf = (stored: StoredMessage): Message => {
  if (stored.message === undefined) return assert.fail('no stored content')
  return Result.getOrThrow(Message.decode(stored.message))
}

const textOfStored = (stored: StoredMessage) => textOf(messageOf(stored))

/** The client's bundle, as the peer fetches it to start a session. */
const clientBundle = (stores: Stores) =>
  stores.auth.creds.pipe(
    Effect.map(Option.getOrThrow),
    Effect.map(creds => bundleFromCreds(creds)),
    Effect.orDie,
  )

const storedCreds = (stores: Stores) =>
  stores.auth.creds.pipe(Effect.map(Option.getOrThrow), Effect.orDie)

const storedStatus = (stores: Stores, key: MessageKey) =>
  stores.messages.get(key).pipe(
    Effect.map(found => Option.map(found, stored => stored.status)),
    Effect.orDie,
  )

/** The peer writes first: a pkmsg built from the client's bundle. */
const peerSays = Effect.fnUntraced(function* (
  h: Scenario,
  text: string,
  id: string,
) {
  const stanza = yield* h.peer.encryptFor(
    { jid: ME, bundle: yield* clientBundle(h.stores) },
    textMessage(text),
    { id },
  )
  yield* h.server.send(stanza)
  return yield* h.next('MessagesUpsert', e => e.messages[0]?.key.id === id)
})

/** The client writes; the peer's phone receives. */
const clientSays = Effect.fnUntraced(function* (
  h: Scenario,
  text: string,
  jid: string = PEER,
) {
  const stored = yield* h.client.sendText(jid, text)
  const stanza = yield* expectNode(h.server, withId('message', stored.key.id))
  return { stored, stanza }
})

/**
 * Waits until the client has handled everything the server sent before: it
 * handles stanzas in order and acks a receipt of unknown type first thing, and
 * the server reads in order too, so every earlier reply of the client is in
 * `server.sent` once this returns.
 */
const barrier = Effect.fnUntraced(function* (h: Harness, id = 'BARRIER') {
  yield* h.server.send(node('receipt', { from: PEER, id, type: 'inactive' }))
  yield* expectNode(h.server, withId('ack', id))
})

/** A WebSocket that is already closed, so dialing it fails right away. */
const closedWebSocket: Socket.WebSocketLike = {
  readyState: 3,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  close: () => undefined,
  send: () => undefined,
}

const garbage = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 0xff)

const utf8 = new TextEncoder()

/** Unwraps a value the test knows is there. */
const required = <A>(value: A | undefined, what: string): A =>
  value ?? assert.fail(`no ${what}`)

/** zlib, like the phone compresses a `HistorySync` with. */
const deflate = (data: Uint8Array) =>
  Effect.promise(async () => {
    const stream = new Blob([data.slice()])
      .stream()
      .pipeThrough(new CompressionStream('deflate'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  })

/** Every `<enc>` of a message stanza: the shared one, then those per device. */
const encNodes = (stanza: BinaryNode): ReadonlyArray<BinaryNode> => [
  ...children(stanza, 'enc'),
  ...children(
    child(stanza, 'participants').pipe(Option.getOrUndefined),
    'to',
  ).flatMap(to => children(to, 'enc')),
]

/** The `mediatype` of every `<enc>` of a message stanza. */
const mediaTypes = (stanza: BinaryNode): ReadonlyArray<string | undefined> =>
  encNodes(stanza).map(enc => enc.attrs.mediatype)

const isServerError = (stanza: BinaryNode) =>
  stanza.tag === 'receipt' && stanza.attrs.type === 'server-error'

const isNoticeAck = (stanza: BinaryNode) =>
  stanza.tag === 'ack' && stanza.attrs.class === 'notification'

/** What the client sent about message `id`: the ack and receipts, as `tag` or `tag:type`. */
const repliesTo = (server: FakeServer, id: string) =>
  sentMatching(
    server,
    stanza =>
      (stanza.tag === 'ack' || stanza.tag === 'receipt') &&
      stanza.attrs.id === id,
  ).pipe(
    Effect.map(all =>
      all.map(stanza =>
        stanza.tag === 'ack'
          ? 'ack'
          : `receipt:${stanza.attrs.type ?? 'delivery'}`,
      ),
    ),
  )

/** The phone: device 0 of our own account, attached so the client can fetch its keys. */
/**
 * Our phone, at our LID: it keeps its session with us there, so peer
 * messages are encrypted for it on the LID even though they go to ME_USER.
 */
const attachPhone = Effect.fnUntraced(function* (h: Harness) {
  const phone = yield* makePeer({ jid: ME_LID })
  yield* phone.attach(h.server, { me: { id: ME, lid: ME_LID } })
  return phone
})

/** `from` writes `message` to the client as a peer message (`category="peer"`). */
const sendPeerMessage = Effect.fnUntraced(function* (
  h: Scenario,
  from: FakePeer,
  message: Message,
  id: string,
) {
  const stanza = yield* from.encryptFor(
    { jid: ME, bundle: yield* clientBundle(h.stores) },
    message,
    { id, attrs: { category: 'peer' } },
  )
  yield* h.server.send(stanza)
})

/** The peer writes any message to the client; resolves once the client announced it. */
const peerSendsMessage = Effect.fnUntraced(function* (
  h: Scenario,
  message: Message,
  id: string,
) {
  const stanza = yield* h.peer.encryptFor(
    { jid: ME, bundle: yield* clientBundle(h.stores) },
    message,
    { id },
  )
  yield* h.server.send(stanza)
  const upsert = yield* h.next(
    'MessagesUpsert',
    e => e.messages[0]?.key.id === id,
  )
  return required(upsert.messages[0], 'upserted message')
})

/** An image the peer sent, whose encrypted blob the CDN holds at `directPath`. */
const cdnImage = Effect.fnUntraced(function* (
  h: Harness,
  plaintext: Uint8Array,
  directPath: string,
  mediaKey: Uint8Array,
) {
  const blob = MediaCrypto.encryptWithKey(plaintext, mediaKey, 'image')
  yield* h.cdn.put(directPath, blob.data)
  return {
    blob,
    message: {
      imageMessage: {
        url: `https://mmg.whatsapp.net${directPath}`,
        directPath,
        mediaKey,
        mimetype: 'image/jpeg',
        fileSha256: blob.fileSha256,
        fileEncSha256: blob.fileEncSha256,
        fileLength: BigInt(blob.fileLength),
      },
    } satisfies Message,
  }
})

/**
 * The phone's `mediaretry` notification for message `messageId` in `chat`: an
 * answer encrypted under the retry key of `mediaKey`.
 */
const mediaRetryNotification = (options: {
  readonly messageId: string
  readonly chat: string
  readonly mediaKey: Uint8Array
  readonly result: MediaRetryResultType
  readonly directPath?: string
}): BinaryNode => {
  const iv = garbage(12)
  const answer = MediaRetryNotification.encode({
    stanzaId: options.messageId,
    result: options.result,
    ...(options.directPath === undefined
      ? {}
      : { directPath: options.directPath }),
  })
  const ciphertext = aesGcmEncrypt(
    MediaCrypto.retryKey(options.mediaKey),
    iv,
    answer,
    utf8.encode(options.messageId),
  )
  return node(
    'notification',
    {
      from: ME_USER,
      id: options.messageId,
      type: 'mediaretry',
      t: String(NOW_S),
    },
    [
      node('rmr', { jid: options.chat, from_me: 'false' }),
      node('encrypt', {}, [
        node('enc_p', {}, ciphertext),
        node('enc_iv', {}, iv),
      ]),
    ],
  )
}

/** The message id a re-upload request asks about, read as the phone does. */
const reuploadRequestId = (request: BinaryNode, mediaKey: Uint8Array) => {
  const encrypt = Option.getOrThrow(child(request, 'encrypt'))
  const ciphertext = Option.getOrThrow(childBytes(encrypt, 'enc_p'))
  const iv = Option.getOrThrow(childBytes(encrypt, 'enc_iv'))
  const plaintext = Result.getOrThrow(
    aesGcmDecrypt(
      MediaCrypto.retryKey(mediaKey),
      iv,
      ciphertext,
      utf8.encode(request.attrs.id ?? ''),
    ),
  )
  return Result.getOrThrow(ServerErrorReceipt.decode(plaintext)).stanzaId
}

/** A peer message carrying a history sync notification. */
const historyMessage = (notification: HistorySyncNotification): Message => ({
  protocolMessage: {
    type: ProtocolMessageType.HISTORY_SYNC_NOTIFICATION,
    historySyncNotification: notification,
  },
})

/** A notification that carries the (zlib, hex) chunk inline. */
const inlineChunk = (
  zlibHex: string,
  rest: HistorySyncNotification = {},
): Message =>
  historyMessage({
    initialHistBootstrapInlinePayload: hexToBytes(zlibHex),
    ...rest,
  })

/** The chat of the bootstrap fixture and the id of its message. */
const BOB_PN = '5511999998888@s.whatsapp.net'
const BOB_LID = '98765432109876@lid'
const BOOTSTRAP_MESSAGE_ID = '3EB0B033'

// -- app state ----------------------------------------------------------------

/** The account's app-state key, as the fake server and the phone hold it. */
const APP_KEY = { id: Uint8Array.of(0x11, 0x22, 0x33), keyData: garbage(32) }

const isSyncQuery = isIq('w:sync:app:state', 'set')

/** A fake app-state server, behind the harness' server and CDN. */
const attachAppState = Effect.fnUntraced(function* (
  h: Harness,
  options: Partial<FakeAppStateOptions> = {},
) {
  const appState = yield* makeAppState({ key: APP_KEY, cdn: h.cdn, ...options })
  yield* appState.attach(h.server)
  return appState
})

const archiveOf = (jid: string, archived: boolean) =>
  AppState.patchFor(
    jid,
    ChatModification.Archive({ archived, lastMessages: [] }),
    NOW_MS,
  )

/**
 * Gives the (not yet logged in) device the account's key and the given
 * collection states, as a device that synced before would have them.
 */
const seedKeyed = Effect.fnUntraced(function* (
  h: Harness,
  appState: FakeAppState,
  states: Partial<Record<AppState.Collection, LtHashState>> = {},
) {
  yield* h.stores.auth
    .setKeys({
      'app-state-sync-key': { [appState.keyId]: APP_KEY.keyData },
      'app-state-sync-version': states,
    })
    .pipe(Effect.orDie)
  const creds = yield* storedCreds(h.stores)
  yield* h.stores.auth
    .saveCreds({ ...creds, myAppStateKeyId: appState.keyId })
    .pipe(Effect.orDie)
})

/** A logged-in device that already holds the key and has synced empty collections. */
const keyedScenario = Effect.fnUntraced(function* () {
  const h = yield* scenario({ login: false })
  const appState = yield* attachAppState(h)
  yield* seedKeyed(h, appState)
  yield* h.server.loginSuccess({ lid: ME_LID })
  yield* h.nextState('Open')
  // The login sync asks for every collection; wait for it to be answered.
  yield* expectNode(h.server, isSyncQuery)
  return { h, appState }
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'WhatsAppClient',
  it => {
    // -- first run -------------------------------------------------------------

    it.effect('pairs a fresh install, then logs in as the paired device', () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS)
        const stores = yield* makeStores()

        // Registration: a QR code, the phone confirms, the stream restarts.
        const first = yield* makeFakeServer()
        const registering = yield* startClient(first, stores)
        yield* first.pairDevice(['ref-1'])
        const qr = yield* registering.next('QrCode')
        assert.isTrue(
          qr.qr.startsWith('https://wa.me/settings/linked_devices#ref-1,'),
        )
        yield* first.completePairing({ qr: qr.qr, jid: ME, lid: ME_LID })
        const paired = yield* registering.next('PairingSuccess')
        assert.deepStrictEqual(paired.me, { id: ME, lid: ME_LID })
        const restart = yield* registering.nextState('Closed')
        assert.deepStrictEqual(restart, {
          _tag: 'Closed',
          code: 515,
          reason: 'restart required',
        })
        assert.deepStrictEqual(yield* registering.client.closed, {
          code: 515,
          reason: 'restart required',
        })
        assert.deepStrictEqual(
          yield* SubscriptionRef.get(registering.client.state),
          ConnectionState.Closed({ code: 515, reason: 'restart required' }),
        )
        assert.deepStrictEqual(
          Option.getOrThrow(yield* registering.client.me),
          {
            id: ME,
            lid: ME_LID,
          },
        )

        // The events end with the connection and replay what happened.
        const history = yield* Stream.runCollect(registering.client.events)
        const tags = history.map(event => event._tag)
        assert.isTrue(tags.indexOf('QrCode') < tags.indexOf('PairingSuccess'))
        assert.deepStrictEqual(
          history.at(-1),
          WhatsAppEvent.ConnectionUpdate({
            state: ConnectionState.Closed({
              code: 515,
              reason: 'restart required',
            }),
          }),
        )

        // Second run on the same stores: a login, then pre-keys and `active`.
        const second = yield* makeFakeServer()
        const login = yield* startClient(second, stores)
        const payload = yield* second.clientPayload
        assert.strictEqual(payload.passive, true)
        assert.strictEqual(payload.username, 15551230001n)
        yield* second.loginSuccess({ lid: ME_LID })
        const open = yield* login.nextState('Open')
        assert.deepStrictEqual(open.me, { id: ME, lid: ME_LID })
        assert.deepStrictEqual(Option.getOrThrow(yield* login.client.me), {
          id: ME,
          lid: ME_LID,
        })
        yield* expectNode(second, isIq('encrypt', 'set'))
        assert.lengthOf(yield* second.uploadedPreKeys, 812)
        yield* expectNode(second, isIq('passive', 'set'))
      }),
    )

    // -- receiving ---------------------------------------------------------------

    it.effect(
      "files a message from one of the peer's devices under the peer",
      () =>
        Effect.gen(function* () {
          // The peer writes from device 2, as from a linked WhatsApp Web.
          const h = yield* scenario({ peerDevices: [2] })
          const upsert = yield* peerSays(h, 'from my laptop', 'PEER-D1')
          const [stored] = upsert.messages
          if (stored === undefined) return assert.fail('no message')
          assert.deepStrictEqual(stored.key, {
            remoteJid: PEER,
            fromMe: false,
            id: 'PEER-D1',
          })
          assert.strictEqual(textOfStored(stored), 'from my laptop')

          // One chat per person: the store lists it under the peer.
          const chat = yield* h.stores.messages.list(PEER)
          assert.deepStrictEqual(
            chat.map(message => message.key.id),
            ['PEER-D1'],
          )

          // The ack and the receipt still answer the device that wrote.
          const ack = yield* expectNode(h.server, withId('ack', 'PEER-D1'))
          assert.strictEqual(ack.attrs.to, PEER_DEVICE_2)
          const receipt = yield* expectNode(
            h.server,
            withId('receipt', 'PEER-D1'),
          )
          assert.strictEqual(receipt.attrs.to, PEER_DEVICE_2)
        }),
    )

    it.effect(
      'receives a 1:1 text, stores it, acks it and sends a delivery receipt',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const upsert = yield* peerSays(h, 'hello there', 'PEER-1')
          assert.strictEqual(upsert.type, 'notify')
          const [stored] = upsert.messages
          if (stored === undefined) return assert.fail('no message')
          assert.deepStrictEqual(stored.key, {
            remoteJid: PEER,
            fromMe: false,
            id: 'PEER-1',
          })
          assert.strictEqual(textOfStored(stored), 'hello there')
          assert.strictEqual(stored.pushName, 'Peer')
          assert.strictEqual(stored.timestamp, NOW_S)
          assert.strictEqual(stored.status, WebMessageInfoStatus.PENDING)
          assert.isUndefined(stored.stubType)

          // It is in the store, too.
          const inStore = Option.getOrThrow(
            yield* h.stores.messages.get(stored.key),
          )
          assert.strictEqual(textOfStored(inStore), 'hello there')

          // The server saw an ack and a plain delivery receipt.
          const ack = yield* expectNode(h.server, withId('ack', 'PEER-1'))
          assert.deepStrictEqual(ack.attrs, {
            id: 'PEER-1',
            to: PEER,
            class: 'message',
            from: ME,
            type: 'text',
          })
          const receipt = yield* expectNode(
            h.server,
            withId('receipt', 'PEER-1'),
          )
          assert.deepStrictEqual(receipt.attrs, { id: 'PEER-1', to: PEER })

          // Until the client answers, the peer's messages are still pkmsgs.
          const again = yield* h.peer.encryptFor(
            { jid: ME },
            textMessage('and another'),
            { id: 'PEER-2' },
          )
          assert.strictEqual(
            child(again, 'enc').pipe(Option.getOrThrow).attrs.type,
            'pkmsg',
          )
          yield* h.server.send(again)
          const second = yield* h.next(
            'MessagesUpsert',
            e => e.messages[0]?.key.id === 'PEER-2',
          )
          assert.strictEqual(textOfStored(second.messages[0]!), 'and another')
        }),
    )

    it.effect('marks messages delivered while offline as appended', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const stanza = yield* h.peer.encryptFor(
          { jid: ME, bundle: yield* clientBundle(h.stores) },
          textMessage('from the queue'),
          { id: 'OFFLINE-1' },
        )
        yield* h.server.send({
          ...stanza,
          attrs: { ...stanza.attrs, offline: '3' },
        })
        const upsert = yield* h.next('MessagesUpsert')
        assert.strictEqual(upsert.type, 'append')
      }),
    )

    it.effect(
      'stores a CIPHERTEXT stub and asks for a retry when it cannot decrypt',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const creds = yield* storedCreds(h.stores)
          const broken = node(
            'message',
            {
              from: PEER,
              id: 'BAD-1',
              t: String(NOW_S),
              type: 'text',
              notify: 'Peer',
            },
            [node('enc', { v: '2', type: 'pkmsg' }, garbage(60))],
          )
          yield* h.server.send(broken)

          const upsert = yield* h.next('MessagesUpsert')
          const [stub] = upsert.messages
          if (stub === undefined) return assert.fail('no stub')
          assert.strictEqual(stub.stubType, WebMessageInfoStubType.CIPHERTEXT)
          assert.isDefined(stub.stubParameters?.[0])
          assert.include(stub.stubParameters?.[0] ?? '', 'NoDecryptable')
          assert.isUndefined(stub.message)
          const kept = Option.getOrThrow(yield* h.stores.messages.get(stub.key))
          assert.strictEqual(kept.stubType, WebMessageInfoStubType.CIPHERTEXT)

          // First attempt: the registration id, no keys.
          const retry = yield* expectNode(h.server, withId('receipt', 'BAD-1'))
          assert.deepStrictEqual(retry.attrs, {
            id: 'BAD-1',
            type: 'retry',
            to: PEER,
          })
          const detail = child(retry, 'retry').pipe(Option.getOrThrow)
          assert.deepStrictEqual(detail.attrs, {
            count: '1',
            id: 'BAD-1',
            t: String(NOW_S),
            v: '1',
            error: '0',
          })
          assert.strictEqual(
            Option.getOrThrow(childUInt(retry, 'registration', 4)),
            creds.registrationId,
          )
          assert.isTrue(Option.isNone(child(retry, 'keys')))

          // ... and the stanza is nacked.
          const nack = yield* expectNode(h.server, withId('ack', 'BAD-1'))
          assert.deepStrictEqual(nack.attrs, {
            id: 'BAD-1',
            to: PEER,
            class: 'message',
            error: '500',
            from: ME,
            type: 'text',
          })
          // No delivery receipt for what we could not read.
          const sent = yield* sentMatching(h.server, withId('receipt', 'BAD-1'))
          assert.lengthOf(sent, 1)
        }),
    )

    it.effect('adds its keys to the second retry and stops after five', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const creds = yield* storedCreds(h.stores)
        const broken = node(
          'message',
          { from: PEER, id: 'BAD-2', t: String(NOW_S), type: 'text' },
          [node('enc', { v: '2', type: 'msg' }, garbage(60))],
        )
        const redeliver = Effect.fnUntraced(function* () {
          yield* h.server.send(broken)
          return yield* expectNode(h.server, withId('ack', 'BAD-2'))
        })
        yield* redeliver()
        yield* redeliver()

        const [first, secondRetry] = yield* sentMatching(
          h.server,
          stanza => stanza.tag === 'receipt' && stanza.attrs.id === 'BAD-2',
        )
        assert.isTrue(Option.isNone(child(first!, 'keys')))
        const keys = child(secondRetry!, 'keys').pipe(Option.getOrThrow)
        assert.strictEqual(
          child(secondRetry!, 'retry').pipe(Option.getOrThrow).attrs.count,
          '2',
        )
        assert.isTrue(
          equals(
            Option.getOrThrow(
              Option.flatMap(child(keys, 'identity'), identity =>
                identity.content instanceof Uint8Array
                  ? Option.some(identity.content)
                  : Option.none(),
              ),
            ),
            creds.signedIdentityKey.publicKey,
          ),
        )
        assert.isTrue(Option.isSome(child(keys, 'key')))
        assert.isTrue(Option.isSome(child(keys, 'skey')))
        const identity = child(keys, 'device-identity').pipe(Option.getOrThrow)
        assert.isTrue(
          equals(
            identity.content instanceof Uint8Array
              ? identity.content
              : new Uint8Array(0),
            encodeDeviceIdentity(creds.account!),
          ),
        )
        // The one-time key in the receipt was taken from the pool.
        const after = yield* storedCreds(h.stores)
        assert.strictEqual(
          after.firstUnuploadedPreKeyId,
          creds.firstUnuploadedPreKeyId + 1,
        )

        // Attempts three to six: only the first three still ask.
        yield* redeliver()
        yield* redeliver()
        yield* redeliver()
        yield* redeliver()
        const retries = yield* sentMatching(
          h.server,
          stanza => stanza.tag === 'receipt' && stanza.attrs.id === 'BAD-2',
        )
        assert.lengthOf(retries, 5)
        const nacks = yield* sentMatching(
          h.server,
          stanza => stanza.tag === 'ack' && stanza.attrs.id === 'BAD-2',
        )
        assert.lengthOf(nacks, 6)
        assert.isTrue(nacks.every(nack => nack.attrs.error === '500'))
      }),
    )

    it.effect(
      'asks for a retry with keys when the stanza has no <enc> at all',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          yield* h.server.send(
            node('message', {
              from: PEER,
              id: 'EMPTY-1',
              t: String(NOW_S),
              type: 'text',
            }),
          )
          const retry = yield* expectNode(
            h.server,
            withId('receipt', 'EMPTY-1'),
          )
          assert.strictEqual(retry.attrs.type, 'retry')
          assert.isTrue(Option.isSome(child(retry, 'keys')))
          const nack = yield* expectNode(h.server, withId('ack', 'EMPTY-1'))
          assert.strictEqual(nack.attrs.error, '500')
        }),
    )

    it.effect(
      'does not replace a message it already read with a stub when it is delivered twice',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const stanza = yield* h.peer.encryptFor(
            { jid: ME, bundle: yield* clientBundle(h.stores) },
            textMessage('only once'),
            { id: 'DUP-1' },
          )
          yield* h.server.send(stanza)
          yield* h.next('MessagesUpsert')
          yield* h.server.send(stanza)
          // A later message proves the repeat has been handled.
          const marker = yield* h.peer.encryptFor(
            { jid: ME },
            textMessage('marker'),
            { id: 'DUP-2' },
          )
          yield* h.server.send(marker)
          const upsert = yield* h.next('MessagesUpsert')
          assert.strictEqual(upsert.messages[0]?.key.id, 'DUP-2')
          yield* barrier(h)

          const kept = Option.getOrThrow(
            yield* h.stores.messages.get({
              remoteJid: PEER,
              fromMe: false,
              id: 'DUP-1',
            }),
          )
          assert.isUndefined(kept.stubType)
          assert.strictEqual(textOfStored(kept), 'only once')
          // Both deliveries were acked without error, and nobody was asked to retry.
          const acks = yield* sentMatching(h.server, withId('ack', 'DUP-1'))
          assert.lengthOf(acks, 2)
          assert.isTrue(acks.every(ack => ack.attrs.error === undefined))
          assert.lengthOf(
            yield* sentMatching(
              h.server,
              stanza => stanza.attrs.type === 'retry',
            ),
            0,
          )
        }),
    )

    // -- sending -----------------------------------------------------------------

    it.effect(
      'replies in an existing conversation with a msg and no device identity',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const incoming = yield* peerSays(h, 'hello there', 'PEER-1')
          const received = incoming.messages[0]!

          const { stored, stanza } = yield* clientSays(h, 'hi back')
          assert.deepStrictEqual(stored.key.fromMe, true)
          assert.strictEqual(stored.key.remoteJid, PEER)
          assert.match(stored.key.id, /^3EB0[0-9A-F]{18}$/)
          assert.strictEqual(stored.status, WebMessageInfoStatus.PENDING)
          assert.strictEqual(stored.timestamp, NOW_S)

          assert.strictEqual(stanza.attrs.to, PEER)
          assert.strictEqual(stanza.attrs.type, 'text')
          assert.isUndefined(stanza.attrs.phash)
          assert.deepStrictEqual(participantsOf(stanza), [PEER])
          assert.deepStrictEqual(encTypes(stanza), ['msg'])
          assert.isFalse(hasDeviceIdentity(stanza))

          const read = yield* h.peer.decryptIncoming(stanza)
          assert.strictEqual(textOf(read.message), 'hi back')
          assert.deepStrictEqual(read.key, {
            remoteJid: ME_USER,
            fromMe: false,
            id: stored.key.id,
          })

          // The sent message shows up as an append and is stored as PENDING.
          const upsert = yield* h.next(
            'MessagesUpsert',
            e => e.type === 'append',
          )
          assert.deepStrictEqual(upsert.messages, [stored])
          assert.strictEqual(
            yield* storedStatus(h.stores, stored.key).pipe(
              Effect.map(Option.getOrThrow),
            ),
            WebMessageInfoStatus.PENDING,
          )

          // The server's ack moves it to SERVER_ACK.
          yield* h.server.send(
            node('ack', {
              id: stored.key.id,
              class: 'message',
              from: PEER,
              t: String(NOW_S),
            }),
          )
          const update = yield* h.next('MessageStatusUpdate')
          assert.deepStrictEqual(
            update,
            WhatsAppEvent.MessageStatusUpdate({
              key: stored.key,
              status: WebMessageInfoStatus.SERVER_ACK,
            }),
          )
          assert.strictEqual(
            yield* storedStatus(h.stores, stored.key).pipe(
              Effect.map(Option.getOrThrow),
            ),
            WebMessageInfoStatus.SERVER_ACK,
          )

          // Quotes and mentions travel in the context info.
          const quoted = yield* h.client.sendText(PEER, 'noted', {
            quoted: received,
            mentions: [PEER],
          })
          const quotedStanza = yield* expectNode(
            h.server,
            withId('message', quoted.key.id),
          )
          const { message } = yield* h.peer.decryptIncoming(quotedStanza)
          const context = message.extendedTextMessage?.contextInfo
          assert.strictEqual(context?.stanzaId, 'PEER-1')
          assert.strictEqual(context?.participant, PEER)
          assert.strictEqual(
            textOf(context?.quotedMessage ?? {}),
            'hello there',
          )
          assert.deepStrictEqual(context?.mentionedJid, [PEER])
        }),
    )

    it.effect(
      'starts a session with a new peer: pkmsg, device identity, one key query',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const { stored, stanza } = yield* clientSays(h, 'first contact')
          assert.deepStrictEqual(encTypes(stanza), ['pkmsg'])
          assert.isTrue(hasDeviceIdentity(stanza))
          assert.strictEqual(
            textOf((yield* h.peer.decryptIncoming(stanza)).message),
            'first contact',
          )

          const queries = yield* sentMatching(h.server, isKeyQuery)
          assert.lengthOf(queries, 1)
          const users = children(
            child(queries[0]!, 'key').pipe(Option.getOrThrow),
            'user',
          )
          assert.deepStrictEqual(
            users.map(user => user.attrs.jid),
            [PEER],
          )

          // Until the peer answers, messages stay pkmsg without another query.
          const { stanza: second } = yield* clientSays(h, 'still me')
          assert.deepStrictEqual(encTypes(second), ['pkmsg'])
          assert.strictEqual(
            textOf((yield* h.peer.decryptIncoming(second)).message),
            'still me',
          )
          assert.lengthOf(yield* sentMatching(h.server, isKeyQuery), 1)

          // Once the peer answered, it is a msg.
          yield* h.server.send(
            yield* h.peer.encryptFor({ jid: ME }, textMessage('got it'), {
              id: 'PEER-9',
            }),
          )
          yield* h.next(
            'MessagesUpsert',
            e => e.messages[0]?.key.id === 'PEER-9',
          )
          const { stanza: third } = yield* clientSays(h, 'great')
          assert.deepStrictEqual(encTypes(third), ['msg'])
          assert.isFalse(hasDeviceIdentity(third))
          assert.strictEqual(
            textOf((yield* h.peer.decryptIncoming(third)).message),
            'great',
          )
          assert.notStrictEqual(stored.key.id, '')
        }),
    )

    it.effect(
      'encrypts for every device of the peer and skips devices without keys',
      () =>
        Effect.gen(function* () {
          // Our phone is listed next to this device; the peer has no keys for it.
          const h = yield* scenario({
            peerDevices: [0, 2],
            meDevices: [ME_USER],
          })
          const { stanza } = yield* clientSays(h, 'to all devices')
          assert.deepStrictEqual(participantsOf(stanza), [
            PEER,
            '15551230002:2@s.whatsapp.net',
          ])
          const { message } = yield* h.peer.decryptIncoming(stanza)
          assert.strictEqual(textOf(message), 'to all devices')
          const queries = yield* sentMatching(h.server, isKeyQuery)
          const asked = queries.flatMap(query =>
            children(child(query, 'key').pipe(Option.getOrThrow), 'user').map(
              user => user.attrs.jid,
            ),
          )
          assert.sameMembers(asked, [
            PEER,
            '15551230002:2@s.whatsapp.net',
            ME_USER,
          ])
        }),
    )

    it.effect(
      'sets up a session once when two messages go to the same person at the same time',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const both = yield* Effect.all(
            [h.client.sendText(PEER, 'one'), h.client.sendText(PEER, 'two')],
            { concurrency: 2 },
          )
          const stanzas = yield* Effect.forEach(both, stored =>
            expectNode(h.server, withId('message', stored.key.id)),
          )
          assert.lengthOf(yield* sentMatching(h.server, isKeyQuery), 1)
          const texts = yield* Effect.forEach(stanzas, stanza =>
            h.peer.decryptIncoming(stanza),
          )
          assert.deepStrictEqual(
            texts.map(({ message }) => textOf(message)),
            ['one', 'two'],
          )
        }),
    )

    it.effect('caches device lists for five minutes', () =>
      Effect.gen(function* () {
        // No keep-alive pings while the clock jumps.
        const h = yield* scenario({
          config: { keepAliveInterval: Duration.hours(24) },
        })
        yield* clientSays(h, 'one')
        yield* clientSays(h, 'two')
        assert.lengthOf(yield* sentMatching(h.server, isIq('usync', 'get')), 1)

        yield* TestClock.adjust(Duration.minutes(4))
        yield* clientSays(h, 'three')
        assert.lengthOf(yield* sentMatching(h.server, isIq('usync', 'get')), 1)

        yield* TestClock.adjust(Duration.minutes(2))
        yield* clientSays(h, 'four')
        assert.lengthOf(yield* sentMatching(h.server, isIq('usync', 'get')), 2)
      }),
    )

    it.effect('sends with a chosen message id', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const stored = yield* h.client.sendMessage(
          PEER,
          textMessage('custom'),
          {
            messageId: 'CUSTOM-ID',
          },
        )
        assert.strictEqual(stored.key.id, 'CUSTOM-ID')
        const stanza = yield* expectNode(
          h.server,
          withId('message', 'CUSTOM-ID'),
        )
        assert.strictEqual(
          textOf((yield* h.peer.decryptIncoming(stanza)).message),
          'custom',
        )
      }),
    )

    it.effect('fails with NotConnected until the login is done', () =>
      Effect.gen(function* () {
        const h = yield* scenario({ login: false })
        const error = yield* h.client
          .sendText(PEER, 'too early')
          .pipe(Effect.flip)
        assert.instanceOf(error, SendError)
        assert.strictEqual(error.reason, 'NotConnected')
        const read = yield* h.client
          .readMessages([{ remoteJid: PEER, fromMe: false, id: 'X' }])
          .pipe(Effect.flip)
        assert.strictEqual(read.reason, 'NotConnected')
        assert.lengthOf(yield* h.stores.messages.list(PEER), 0)
      }),
    )

    it.effect(
      'fails with NoDevices and forgets the message when nobody can be reached',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          yield* h.server.handle(isIq('usync', 'get'), request =>
            Effect.succeed(
              Option.some(
                node('iq', { type: 'result', id: request.attrs.id }, [
                  node('usync', {}, [
                    node('list', {}, [
                      node('user', { jid: PEER }, [
                        node('devices', {}, [node('device-list', {})]),
                      ]),
                    ]),
                  ]),
                ]),
              ),
            ),
          )
          const error = yield* h.client
            .sendText(PEER, 'anyone?')
            .pipe(Effect.flip)
          assert.strictEqual(error.reason, 'NoDevices')
          assert.lengthOf(yield* h.stores.messages.list(PEER), 0)
        }),
    )

    it.effect('fails with Iq when the server rejects the device query', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        yield* h.server.handle(isIq('usync', 'get'), request =>
          Effect.succeed(
            Option.some(
              node('iq', { type: 'error', id: request.attrs.id }, [
                node('error', { code: '500', text: 'internal-server-error' }),
              ]),
            ),
          ),
        )
        const error = yield* h.client.sendText(PEER, 'oops').pipe(Effect.flip)
        assert.strictEqual(error.reason, 'Iq')
        assert.include(error.message, 'internal-server-error')
        assert.lengthOf(yield* h.stores.messages.list(PEER), 0)
      }),
    )

    it.effect('sends a reaction as a reaction whose failure is hidden', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const target = { remoteJid: PEER, fromMe: false, id: 'PEER-1' }
        const stored = yield* h.client.sendMessage(
          PEER,
          reactionMessage(target, '\u{1F44D}', NOW_MS),
        )
        const stanza = yield* expectNode(
          h.server,
          withId('message', stored.key.id),
        )
        assert.strictEqual(stanza.attrs.type, 'reaction')
        const encs = children(
          child(stanza, 'participants').pipe(Option.getOrThrow),
          'to',
        ).flatMap(to => children(to, 'enc'))
        assert.deepStrictEqual(
          encs.map(enc => enc.attrs['decrypt-fail']),
          ['hide'],
        )
        const { message } = yield* h.peer.decryptIncoming(stanza)
        assert.strictEqual(message.reactionMessage?.text, '\u{1F44D}')
        assert.strictEqual(message.reactionMessage?.key?.id, 'PEER-1')
      }),
    )

    // -- groups ------------------------------------------------------------------

    it.effect('sends a group message with a sender key, once per device', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        h.peer.groups.set(GROUP, [PEER, ME_USER])

        const { stored, stanza } = yield* clientSays(h, 'hello group', GROUP)
        assert.strictEqual(stored.key.remoteJid, GROUP)
        assert.strictEqual(stanza.attrs.to, GROUP)
        assert.strictEqual(stanza.attrs.addressing_mode, 'pn')
        assert.isUndefined(stanza.attrs.phash)
        assert.deepStrictEqual(encTypes(stanza), ['skmsg', 'pkmsg'])
        assert.deepStrictEqual(participantsOf(stanza), [PEER])
        assert.isTrue(hasDeviceIdentity(stanza))
        const first = yield* h.peer.decryptIncoming(stanza)
        assert.strictEqual(textOf(first.message), 'hello group')
        assert.deepStrictEqual(first.key, {
          remoteJid: GROUP,
          fromMe: false,
          id: stored.key.id,
          participant: ME,
        })

        // The peer now holds the key, and we remember that.
        const memory = yield* h.stores.auth.getKeys('sender-key-memory', [
          GROUP,
        ])
        assert.deepStrictEqual(memory[GROUP], { [PEER]: true })

        // So the next message is just the skmsg.
        const { stanza: second } = yield* clientSays(h, 'second', GROUP)
        assert.deepStrictEqual(encTypes(second), ['skmsg'])
        assert.isTrue(Option.isNone(child(second, 'participants')))
        assert.isFalse(hasDeviceIdentity(second))
        assert.strictEqual(
          textOf((yield* h.peer.decryptIncoming(second)).message),
          'second',
        )

        // One metadata query and one device query served both.
        const metadata = yield* sentMatching(h.server, isIq('w:g2', 'get'))
        assert.lengthOf(metadata, 1)
        assert.strictEqual(metadata[0]?.attrs.to, GROUP)
        assert.lengthOf(yield* sentMatching(h.server, isIq('usync', 'get')), 1)

        // Receipts for a group message name the member.
        const key = { ...stored.key }
        yield* h.server.send(h.peer.readReceipt(key))
        const receipt = yield* h.next('MessageReceipt')
        assert.deepStrictEqual(receipt.key, key)
        assert.strictEqual(receipt.participant, PEER)
        assert.strictEqual(receipt.receiptType, 'read')
        const status = yield* h.next('MessageStatusUpdate')
        assert.strictEqual(status.status, WebMessageInfoStatus.READ)
      }),
    )

    it.effect('distributes the sender key again after a rejection', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        h.peer.groups.set(GROUP, [PEER, ME_USER])

        const { stored } = yield* clientSays(h, 'rejected', GROUP)
        yield* h.server.send(
          node('ack', {
            id: stored.key.id,
            class: 'message',
            from: GROUP,
            error: '479',
          }),
        )
        const update = yield* h.next('MessageStatusUpdate')
        assert.strictEqual(update.status, WebMessageInfoStatus.ERROR)
        const memory = yield* h.stores.auth.getKeys('sender-key-memory', [
          GROUP,
        ])
        assert.isUndefined(memory[GROUP])

        const { stanza } = yield* clientSays(h, 'again', GROUP)
        assert.deepStrictEqual(participantsOf(stanza), [PEER])
        assert.deepStrictEqual(encTypes(stanza), ['skmsg', 'pkmsg'])
        assert.strictEqual(
          textOf((yield* h.peer.decryptIncoming(stanza)).message),
          'again',
        )
      }),
    )

    it.effect(
      'keeps the sender key memory when a group message is accepted',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          h.peer.groups.set(GROUP, [PEER, ME_USER])

          const { stored } = yield* clientSays(h, 'accepted', GROUP)
          yield* h.server.send(
            node('ack', { id: stored.key.id, class: 'message', from: GROUP }),
          )
          const update = yield* h.next('MessageStatusUpdate')
          assert.strictEqual(update.status, WebMessageInfoStatus.SERVER_ACK)
          const memory = yield* h.stores.auth.getKeys('sender-key-memory', [
            GROUP,
          ])
          assert.deepStrictEqual(memory[GROUP], { [PEER]: true })

          const { stanza } = yield* clientSays(h, 'next', GROUP)
          assert.deepStrictEqual(encTypes(stanza), ['skmsg'])
        }),
    )

    it.effect(
      'leaves group sender keys alone when a direct message is rejected',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          h.peer.groups.set(GROUP, [PEER, ME_USER])
          yield* clientSays(h, 'to the group', GROUP)

          const { stored } = yield* clientSays(h, 'direct')
          yield* h.server.send(
            node('ack', {
              id: stored.key.id,
              class: 'message',
              from: PEER,
              error: '479',
            }),
          )
          const update = yield* h.next('MessageStatusUpdate')
          assert.strictEqual(update.status, WebMessageInfoStatus.ERROR)
          const memory = yield* h.stores.auth.getKeys('sender-key-memory', [
            GROUP,
          ])
          assert.deepStrictEqual(memory[GROUP], { [PEER]: true })
        }),
    )

    it.effect('reads a group message once the sender key has arrived', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        h.peer.groups.set(GROUP, [PEER, ME_USER])
        // The peer gets to know the client by receiving its first message.
        const { stanza } = yield* clientSays(h, 'hello group', GROUP)
        yield* h.peer.decryptIncoming(stanza)

        const { distribution, message } = yield* h.peer.encryptGroupFor(
          GROUP,
          ME,
          textMessage('hi from the peer'),
        )
        assert.isTrue(Option.isNone(child(message, 'participants')))
        assert.deepStrictEqual(encTypes(message), ['skmsg'])
        assert.strictEqual(message.attrs.participant, PEER)

        // Without the key the message is a stub; with it, text.
        yield* h.server.send(distribution)
        yield* h.server.send(message)
        const upsert = yield* h.next('MessagesUpsert', e => e.type === 'notify')
        const [received] = upsert.messages
        if (received === undefined) return assert.fail('no message')
        assert.deepStrictEqual(received.key, {
          remoteJid: GROUP,
          fromMe: false,
          id: message.attrs.id ?? '',
          participant: PEER,
        })
        assert.strictEqual(textOfStored(received), 'hi from the peer')
        assert.isUndefined(received.stubType)

        // The distribution had no content to show, but was acked and received.
        const ack = yield* expectNode(
          h.server,
          withId('ack', distribution.attrs.id ?? ''),
        )
        assert.isUndefined(ack.attrs.error)
        const receipt = yield* expectNode(
          h.server,
          withId('receipt', message.attrs.id ?? ''),
        )
        assert.deepStrictEqual(receipt.attrs, {
          id: message.attrs.id ?? '',
          to: GROUP,
          participant: PEER,
        })
        const kept = yield* h.stores.messages.list(GROUP)
        assert.lengthOf(
          kept.filter(stored => !stored.key.fromMe),
          1,
        )
      }),
    )

    it.effect("files a group member's device under the member", () =>
      Effect.gen(function* () {
        const h = yield* scenario({ peerDevices: [2] })
        h.peer.groups.set(GROUP, [PEER, ME_USER])
        const { stanza } = yield* clientSays(h, 'hello group', GROUP)
        yield* h.peer.decryptIncoming(stanza)

        const { distribution, message } = yield* h.peer.encryptGroupFor(
          GROUP,
          ME,
          textMessage('from my laptop'),
        )
        assert.strictEqual(message.attrs.participant, PEER_DEVICE_2)
        yield* h.server.send(distribution)
        yield* h.server.send(message)
        const upsert = yield* h.next('MessagesUpsert', e => e.type === 'notify')
        const [received] = upsert.messages
        if (received === undefined) return assert.fail('no message')
        assert.deepStrictEqual(received.key, {
          remoteJid: GROUP,
          fromMe: false,
          id: message.attrs.id ?? '',
          participant: PEER,
        })
        assert.strictEqual(textOfStored(received), 'from my laptop')

        // The receipt still names the device that wrote.
        const receipt = yield* expectNode(
          h.server,
          withId('receipt', message.attrs.id ?? ''),
        )
        assert.strictEqual(receipt.attrs.participant, PEER_DEVICE_2)
      }),
    )

    it.effect('stubs a group message whose sender key never arrived', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        h.peer.groups.set(GROUP, [PEER, ME_USER])
        const { stanza } = yield* clientSays(h, 'hello group', GROUP)
        yield* h.peer.decryptIncoming(stanza)
        const { message } = yield* h.peer.encryptGroupFor(
          GROUP,
          ME,
          textMessage('lost key'),
        )
        yield* h.server.send(message)
        const upsert = yield* h.next('MessagesUpsert', e => e.type === 'notify')
        assert.strictEqual(
          upsert.messages[0]?.stubType,
          WebMessageInfoStubType.CIPHERTEXT,
        )
        const retry = yield* expectNode(
          h.server,
          withId('receipt', message.attrs.id ?? ''),
        )
        assert.deepStrictEqual(
          [retry.attrs.type, retry.attrs.to, retry.attrs.participant],
          ['retry', GROUP, PEER],
        )
      }),
    )

    it.effect('fetches group metadata on demand', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        h.peer.groups.set(GROUP, [PEER, ME_USER])
        const metadata = yield* h.client.groupMetadata(GROUP)
        assert.strictEqual(metadata.id, GROUP)
        assert.strictEqual(metadata.subject, 'Test group')
        assert.deepStrictEqual(
          metadata.participants.map(participant => participant.id),
          [PEER, ME_USER],
        )
      }),
    )

    // -- receipts ----------------------------------------------------------------

    it.effect('sends read receipts, one per chat and author', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        yield* h.client.readMessages([
          { remoteJid: PEER, fromMe: false, id: 'A1' },
          { remoteJid: PEER, fromMe: false, id: 'A2' },
          { remoteJid: GROUP, fromMe: false, id: 'G1', participant: PEER },
          {
            remoteJid: GROUP,
            fromMe: false,
            id: 'G2',
            participant: '15551230003@s.whatsapp.net',
          },
          // Our own messages need no receipt.
          { remoteJid: PEER, fromMe: true, id: 'MINE' },
        ])
        const direct = yield* expectNode(h.server, withId('receipt', 'A1'))
        assert.deepStrictEqual(direct.attrs, {
          id: 'A1',
          to: PEER,
          type: 'read',
          t: String(NOW_S),
        })
        assert.deepStrictEqual(
          children(child(direct, 'list').pipe(Option.getOrThrow), 'item').map(
            item => item.attrs.id,
          ),
          ['A2'],
        )
        const group = yield* expectNode(h.server, withId('receipt', 'G1'))
        assert.deepStrictEqual(group.attrs, {
          id: 'G1',
          to: GROUP,
          participant: PEER,
          type: 'read',
          t: String(NOW_S),
        })
        const other = yield* expectNode(h.server, withId('receipt', 'G2'))
        assert.strictEqual(
          other.attrs.participant,
          '15551230003@s.whatsapp.net',
        )
        yield* barrier(h)
        const receipts = yield* sentMatching(h.server, isTag('receipt'))
        assert.lengthOf(receipts, 3)
      }),
    )

    it.effect('sends any receipt on request', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        yield* h.client.sendReceipt(
          PEER,
          undefined,
          ['P1', 'P2', 'P3'],
          'played',
        )
        const sent = yield* expectNode(h.server, withId('receipt', 'P1'))
        assert.deepStrictEqual(sent.attrs, {
          id: 'P1',
          to: PEER,
          type: 'played',
        })
        const empty = yield* h.client
          .sendReceipt(PEER, undefined, [], 'read')
          .pipe(Effect.flip)
        assert.strictEqual(empty.reason, 'Protocol')
      }),
    )

    it.effect(
      'turns receipts into events and moves the status forward only',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const { stored } = yield* clientSays(h, 'did you see this?')
          yield* h.server.send(
            node('ack', { id: stored.key.id, class: 'message', from: PEER }),
          )
          yield* h.next('MessageStatusUpdate')

          yield* h.server.send(h.peer.deliveryReceipt(stored.key))
          const delivered = yield* h.next('MessageReceipt')
          assert.deepStrictEqual(
            delivered,
            WhatsAppEvent.MessageReceipt({
              key: stored.key,
              receiptType: 'delivery',
              participant: undefined,
              timestamp: 1_700_000_000,
            }),
          )
          assert.strictEqual(
            (yield* h.next('MessageStatusUpdate')).status,
            WebMessageInfoStatus.DELIVERY_ACK,
          )

          yield* h.server.send(
            h.peer.readReceipt(stored.key, { timestamp: 1_700_000_042 }),
          )
          const read = yield* h.next('MessageReceipt')
          assert.strictEqual(read.receiptType, 'read')
          assert.strictEqual(read.timestamp, 1_700_000_042)
          assert.strictEqual(
            (yield* h.next('MessageStatusUpdate')).status,
            WebMessageInfoStatus.READ,
          )
          assert.strictEqual(
            Option.getOrThrow(yield* storedStatus(h.stores, stored.key)),
            WebMessageInfoStatus.READ,
          )
          // Every receipt is acked.
          const acks = yield* sentMatching(
            h.server,
            stanza => stanza.tag === 'ack' && stanza.attrs.class === 'receipt',
          )
          assert.lengthOf(acks, 2)
          assert.deepStrictEqual(acks[0]?.attrs, {
            id: stored.key.id,
            to: PEER,
            class: 'receipt',
          })

          // A delivery receipt that arrives late changes nothing.
          yield* h.server.send(h.peer.deliveryReceipt(stored.key))
          yield* h.next('MessageReceipt')
          yield* h.server.send(
            node('receipt', {
              from: PEER,
              id: stored.key.id,
              type: 'played',
              t: String(NOW_S),
            }),
          )
          yield* h.next('MessageReceipt')
          // The next status update is the played one: the late delivery made none.
          assert.strictEqual(
            (yield* h.next('MessageStatusUpdate')).status,
            WebMessageInfoStatus.PLAYED,
          )
        }),
    )

    it.effect(
      'reads receipts for several messages at once and for our other devices',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const one = yield* clientSays(h, 'one')
          const two = yield* clientSays(h, 'two')
          yield* h.server.send(
            node(
              'receipt',
              {
                from: PEER,
                id: one.stored.key.id,
                type: 'read',
                t: String(NOW_S),
              },
              [node('list', {}, [node('item', { id: two.stored.key.id })])],
            ),
          )
          const ids = [
            (yield* h.next('MessageReceipt')).key.id,
            (yield* h.next('MessageReceipt')).key.id,
          ]
          assert.deepStrictEqual(ids, [one.stored.key.id, two.stored.key.id])

          // Our phone read a message of the peer: the key is the peer's.
          const incoming = yield* peerSays(h, 'from the peer', 'PEER-5')
          yield* h.server.send(
            node('receipt', {
              from: ME_USER,
              recipient: PEER,
              id: 'PEER-5',
              type: 'read-self',
              t: String(NOW_S),
            }),
          )
          const own = yield* h.next('MessageReceipt')
          assert.deepStrictEqual(own.key, {
            remoteJid: PEER,
            fromMe: false,
            id: 'PEER-5',
          })
          assert.strictEqual(
            (yield* h.next('MessageStatusUpdate')).status,
            WebMessageInfoStatus.READ,
          )
          assert.strictEqual(
            Option.getOrThrow(
              yield* storedStatus(h.stores, incoming.messages[0]!.key),
            ),
            WebMessageInfoStatus.READ,
          )
        }),
    )

    it.effect('turns a rejected message into an ERROR status', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const { stored } = yield* clientSays(h, 'blocked')
        yield* h.server.send(
          node('ack', {
            id: stored.key.id,
            class: 'message',
            from: PEER,
            error: '479',
          }),
        )
        const update = yield* h.next('MessageStatusUpdate')
        assert.deepStrictEqual(
          update,
          WhatsAppEvent.MessageStatusUpdate({
            key: stored.key,
            status: WebMessageInfoStatus.ERROR,
          }),
        )
        assert.strictEqual(
          Option.getOrThrow(yield* storedStatus(h.stores, stored.key)),
          WebMessageInfoStatus.ERROR,
        )
      }),
    )

    // -- retries -----------------------------------------------------------------

    it.effect('sends a message again when the peer asks for it', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const { stored, stanza } = yield* clientSays(h, 'say that again')
        yield* h.peer.decryptIncoming(stanza)
        const queriesBefore = yield* sentMatching(h.server, isKeyQuery)

        const registration = h.peer.creds.registrationId
        yield* h.server.send(
          h.peer.retryReceipt(stored.key, registration, { count: 1 }),
        )
        const again = yield* expectNode(
          h.server,
          withId('message', stored.key.id),
        )

        // A bare <enc> for the device that asked, with its retry count.
        assert.strictEqual(again.attrs.to, PEER)
        assert.isTrue(Option.isNone(child(again, 'participants')))
        const enc = child(again, 'enc').pipe(Option.getOrThrow)
        assert.strictEqual(enc.attrs.count, '1')
        assert.strictEqual(enc.attrs.type, 'pkmsg')
        assert.isTrue(hasDeviceIdentity(again))
        // The old session was not trusted: fresh keys were fetched, forced.
        const queries = yield* sentMatching(h.server, isKeyQuery)
        assert.lengthOf(queries, queriesBefore.length + 1)
        assert.strictEqual(
          children(
            child(queries.at(-1)!, 'key').pipe(Option.getOrThrow),
            'user',
          )[0]?.attrs.reason,
          'identity',
        )
        const read = yield* h.peer.decryptIncoming(again)
        assert.strictEqual(textOf(read.message), 'say that again')
        assert.strictEqual(read.key.id, stored.key.id)

        const ack = yield* expectNode(
          h.server,
          stanza => stanza.tag === 'ack' && stanza.attrs.class === 'receipt',
        )
        assert.strictEqual(ack.attrs.id, stored.key.id)
        const events = yield* h.next('MessageReceipt')
        assert.strictEqual(events.receiptType, 'retry')
      }),
    )

    it.effect(
      'uses the keys in a retry receipt instead of asking the server',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const { stored, stanza } = yield* clientSays(h, 'with keys')
          yield* h.peer.decryptIncoming(stanza)
          const queriesBefore = yield* sentMatching(h.server, isKeyQuery)

          yield* h.server.send(
            h.peer.retryReceipt(stored.key, h.peer.creds.registrationId, {
              count: 2,
              keys: yield* h.peer.preKeyBundle,
            }),
          )
          const again = yield* expectNode(
            h.server,
            withId('message', stored.key.id),
          )
          assert.strictEqual(
            child(again, 'enc').pipe(Option.getOrThrow).attrs.count,
            '2',
          )
          assert.lengthOf(
            yield* sentMatching(h.server, isKeyQuery),
            queriesBefore.length,
          )
          const read = yield* h.peer.decryptIncoming(again)
          assert.strictEqual(textOf(read.message), 'with keys')
        }),
    )

    it.effect(
      'resends a group message with the sender key to a member who lacks it',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          h.peer.groups.set(GROUP, [PEER, ME_USER])
          // A stale memory claims the peer holds our sender key, so the
          // message goes out as a bare skmsg the peer cannot read.
          yield* h.stores.auth.setKeys({
            'sender-key-memory': { [GROUP]: { [PEER]: true } },
          })
          const { stored, stanza } = yield* clientSays(h, 'read me', GROUP)
          assert.deepStrictEqual(encTypes(stanza), ['skmsg'])

          yield* h.server.send(
            h.peer.retryReceipt(stored.key, h.peer.creds.registrationId, {
              count: 1,
            }),
          )
          const again = yield* expectNode(
            h.server,
            withId('message', stored.key.id),
          )
          assert.strictEqual(again.attrs.to, GROUP)
          assert.strictEqual(again.attrs.participant, PEER)
          const enc = child(again, 'enc').pipe(Option.getOrThrow)
          assert.strictEqual(enc.attrs.type, 'pkmsg')
          assert.strictEqual(enc.attrs.count, '1')
          assert.strictEqual(
            textOf((yield* h.peer.decryptIncoming(again)).message),
            'read me',
          )

          // The resend carried the sender key: later messages are readable.
          const { stanza: next } = yield* clientSays(h, 'and me', GROUP)
          assert.deepStrictEqual(encTypes(next), ['skmsg'])
          assert.strictEqual(
            textOf((yield* h.peer.decryptIncoming(next)).message),
            'and me',
          )
        }),
    )

    it.effect('gives up quietly after five resends of one message', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const { stored, stanza } = yield* clientSays(h, 'again and again')
        yield* h.peer.decryptIncoming(stanza)
        const registration = h.peer.creds.registrationId

        for (let count = 1; count <= 6; count++) {
          yield* h.server.send(
            h.peer.retryReceipt(stored.key, registration, { count }),
          )
          // The receipt of a later message in the queue shows the retry was handled.
          yield* h.next('MessageReceipt', e => e.receiptType === 'retry')
        }
        yield* barrier(h)

        const resent = yield* sentMatching(
          h.server,
          withId('message', stored.key.id),
        )
        assert.lengthOf(resent, 1 + 5)
      }),
    )

    it.effect('ignores a retry for a message it never sent', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        yield* h.server.send(
          h.peer.retryReceipt(
            { remoteJid: PEER, fromMe: true, id: 'NEVER-SENT' },
            123,
          ),
        )
        yield* h.next('MessageReceipt')
        yield* barrier(h)
        assert.lengthOf(yield* sentMatching(h.server, isTag('message')), 0)
      }),
    )

    it.effect(
      'resends a group message to the member that asked, with our sender key',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          h.peer.groups.set(GROUP, [PEER, ME_USER])
          const { stored, stanza } = yield* clientSays(h, 'group retry', GROUP)
          yield* h.peer.decryptIncoming(stanza)

          yield* h.server.send(
            h.peer.retryReceipt(stored.key, h.peer.creds.registrationId),
          )
          const again = yield* expectNode(
            h.server,
            withId('message', stored.key.id),
          )
          assert.strictEqual(again.attrs.to, GROUP)
          assert.strictEqual(again.attrs.participant, PEER)
          assert.isTrue(Option.isNone(child(again, 'participants')))
          assert.strictEqual(
            child(again, 'enc').pipe(Option.getOrThrow).attrs.count,
            '1',
          )
          const read = yield* h.peer.decryptIncoming(again)
          assert.strictEqual(textOf(read.message), 'group retry')

          // The member holds the key again, and later messages still skip it.
          const { stanza: next } = yield* clientSays(
            h,
            'after the retry',
            GROUP,
          )
          assert.deepStrictEqual(encTypes(next), ['skmsg'])
          assert.strictEqual(
            textOf((yield* h.peer.decryptIncoming(next)).message),
            'after the retry',
          )
        }),
    )

    // -- other stanzas -----------------------------------------------------------

    it.effect('acks notifications and calls and hands everything else on', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const notification = node(
          'notification',
          { from: ME_USER, id: 'N1', type: 'encrypt', t: String(NOW_S) },
          [node('count', { value: '3' })],
        )
        yield* h.server.send(notification)
        const unhandled = yield* h.next('UnhandledNode')
        assert.deepStrictEqual(unhandled.node, notification)
        const ack = yield* expectNode(h.server, withId('ack', 'N1'))
        assert.deepStrictEqual(ack.attrs, {
          id: 'N1',
          to: ME_USER,
          class: 'notification',
          type: 'encrypt',
        })

        const call = node('call', { from: PEER, id: 'C1', t: String(NOW_S) }, [
          node('offer', { 'call-id': 'abc', 'call-creator': PEER }),
        ])
        yield* h.server.send(call)
        assert.deepStrictEqual((yield* h.next('UnhandledNode')).node, call)
        yield* expectNode(h.server, withId('ack', 'C1'))

        // A presence update needs no ack.
        const presence = node('presence', {
          id: 'P0',
          from: PEER,
          type: 'available',
        })
        yield* h.server.send(presence)
        assert.deepStrictEqual((yield* h.next('UnhandledNode')).node, presence)

        // Receipt types that carry no status are passed on, after the ack.
        const inactive = node('receipt', {
          from: PEER,
          id: 'R9',
          type: 'inactive',
        })
        yield* h.server.send(inactive)
        assert.deepStrictEqual((yield* h.next('UnhandledNode')).node, inactive)
        // Acks of other classes are left alone too.
        const other = node('ack', { id: 'A9', class: 'receipt', from: PEER })
        yield* h.server.send(other)
        assert.deepStrictEqual((yield* h.next('UnhandledNode')).node, other)

        // Nothing but the notification and the call got an ack of its own.
        yield* barrier(h)
        const acks = yield* sentMatching(h.server, isTag('ack'))
        assert.deepStrictEqual(acks.map(stanza => stanza.attrs.id).sort(), [
          'BARRIER',
          'C1',
          'N1',
          'R9',
        ])
      }),
    )

    it.effect('keeps handling stanzas after one fails', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        // No id, no sender: nothing sensible can be done with this one.
        yield* h.server.send(
          node('message', { t: '1' }, [
            node('enc', { v: '2', type: 'msg' }, garbage(10)),
          ]),
        )
        const nack = yield* expectNode(h.server, isTag('ack'))
        assert.strictEqual(nack.attrs.error, '500')
        yield* peerSays(h, 'still alive', 'ALIVE-1')
      }),
    )

    it.effect('replays early events to a late subscriber', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const events = yield* h.client.events.pipe(
          Stream.take(3),
          Stream.runCollect,
        )
        assert.lengthOf(events, 3)
        assert.strictEqual(events[0]?._tag, 'ConnectionUpdate')
      }),
    )

    // -- pairing code and logout -------------------------------------------------

    it.effect('requests a pairing code and remembers it', () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS)
        const { fresh } = yield* Fixtures
        const server = yield* makeFakeServer()
        const stores = yield* makeStores(fresh)
        const h = yield* startClient(server, stores)

        const code = yield* h.client.requestPairingCode('+1 (555) 123-4567')
        assert.match(code, /^[1-9A-HJ-NP-TV-Z]{8}$/)

        const request = yield* expectNode(server, isIq('md', 'set'))
        assert.match(request.attrs.id ?? '', /^\d+\.\d+-\d+$/)
        assert.strictEqual(request.attrs.to, 's.whatsapp.net')
        const hello = child(request, 'link_code_companion_reg').pipe(
          Option.getOrThrow,
        )
        assert.deepStrictEqual(hello.attrs, {
          jid: '15551234567@s.whatsapp.net',
          stage: 'companion_hello',
          should_show_push_notification: 'true',
        })
        assert.deepStrictEqual(
          allChildren(hello).map(part => part.tag),
          [
            'link_code_pairing_wrapped_companion_ephemeral_pub',
            'companion_server_auth_key_pub',
            'companion_platform_id',
            'companion_platform_display',
            'link_code_pairing_nonce',
          ],
        )

        const creds = yield* storedCreds(stores)
        assert.strictEqual(creds.pairingCode, code)
        assert.deepStrictEqual(creds.me, {
          id: '15551234567@s.whatsapp.net',
          name: '~',
        })
        assert.isFalse(creds.registered)
        yield* h.next('CredsUpdate')

        const bad = yield* h.client
          .requestPairingCode('call me')
          .pipe(Effect.flip)
        assert.strictEqual(bad.reason, 'Protocol')
      }),
    )

    it.effect('does not request a pairing code for a linked device', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const error = yield* h.client
          .requestPairingCode('15551234567')
          .pipe(Effect.flip)
        assert.strictEqual(error.reason, 'Protocol')
        assert.include(error.message, 'already linked')
        yield* barrier(h)
        assert.lengthOf(yield* sentMatching(h.server, isIq('md')), 0)
      }),
    )

    it.effect('logs out: unlinks the device and closes the connection', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        yield* h.client.logout
        const unlink = yield* expectNode(h.server, isIq('md', 'set'))
        assert.match(unlink.attrs.id ?? '', /^\d+\.\d+-\d+$/)
        const removal = child(unlink, 'remove-companion-device').pipe(
          Option.getOrThrow,
        )
        assert.deepStrictEqual(removal.attrs, {
          jid: ME,
          reason: 'user_initiated',
        })

        assert.deepStrictEqual(yield* h.client.closed, {
          code: 428,
          reason: 'closed by client',
        })
        const closed = yield* SubscriptionRef.get(h.client.state)
        assert.strictEqual(closed._tag, 'Closed')
        const error = yield* h.client.sendText(PEER, 'bye').pipe(Effect.flip)
        assert.strictEqual(error.reason, 'NotConnected')
        // The credentials stay: clearing them is the caller's decision.
        assert.isDefined((yield* storedCreds(h.stores)).me)
      }),
    )

    it.effect(
      'layerWebSocket dials the configured URL and fails with the connection error',
      () =>
        Effect.gen(function* () {
          const { loggedIn } = yield* Fixtures
          const stores = yield* makeStores(loggedIn)
          const urls: Array<string> = []
          const constructor = Layer.succeed(
            Socket.WebSocketConstructor,
            (url: string) => {
              urls.push(url)
              return closedWebSocket
            },
          )
          const error = yield* Layer.build(
            WhatsAppClient.layerWebSocket.pipe(
              Layer.provide(constructor),
              Layer.provide((yield* makeMediaServer()).layer),
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(AuthStore, stores.auth),
                  Layer.succeed(MessageStore, stores.messages),
                ),
              ),
            ),
          ).pipe(withConfig({ url: 'wss://example.test/ws/chat' }), Effect.flip)
          assert.strictEqual(error._tag, 'ConnectionError')
          assert.strictEqual(error.reason, 'Socket')
          assert.deepStrictEqual(urls, ['wss://example.test/ws/chat'])
        }),
    )

    it.effect('has a stream of events that ends when the connection does', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        yield* h.server.close()
        const last = yield* h.client.events.pipe(Stream.runLast)
        const event = Option.getOrThrow(last)
        assert.strictEqual(event._tag, 'ConnectionUpdate')
        assert.isTrue(
          event._tag === 'ConnectionUpdate' && event.state._tag === 'Closed',
        )
      }),
    )

    // -- sending media -----------------------------------------------------------

    it.effect('uploads an image and sends it as media to every device', () =>
      Effect.gen(function* () {
        const h = yield* scenario({ peerDevices: [0, 2] })
        const data = garbage(300)
        const stored = yield* h.client.sendMedia(PEER, {
          kind: 'image',
          data,
          caption: 'look at this',
          mimetype: 'image/png',
          width: 640,
          height: 480,
        })

        // The encrypted blob went to the CDN with the token the protocol asks.
        const uploads = yield* h.cdn.uploads
        assert.lengthOf(uploads, 1)
        const upload = required(uploads[0], 'upload')
        assert.strictEqual(upload.hostname, 'mmg.test')
        assert.strictEqual(upload.path, '/mms/image')
        assert.strictEqual(upload.auth, 'test-auth')
        assert.strictEqual(upload.headers['origin'], 'https://web.whatsapp.com')
        assert.strictEqual(
          upload.headers['content-type'],
          'application/octet-stream',
        )

        // The stanza is a media message, and every enc says what it carries.
        const stanza = yield* expectNode(
          h.server,
          withId('message', stored.key.id),
        )
        assert.strictEqual(stanza.attrs.type, 'media')
        assert.deepStrictEqual(participantsOf(stanza), [PEER, PEER_DEVICE_2])
        assert.deepStrictEqual(mediaTypes(stanza), ['image', 'image'])

        // The peer reads the message that describes the blob...
        const read = yield* h.peer.decryptIncoming(stanza)
        const image = required(read.message.imageMessage, 'imageMessage')
        assert.strictEqual(image.caption, 'look at this')
        assert.strictEqual(image.mimetype, 'image/png')
        assert.strictEqual(image.width, 640)
        assert.strictEqual(image.height, 480)
        assert.strictEqual(image.fileLength, BigInt(data.length))
        assert.strictEqual(image.mediaKeyTimestamp, BigInt(NOW_S))
        assert.strictEqual(image.directPath, upload.directPath)
        assert.strictEqual(image.url, `https://mmg.test${upload.directPath}`)
        const fileSha256 = required(image.fileSha256, 'fileSha256')
        const fileEncSha256 = required(image.fileEncSha256, 'fileEncSha256')
        assert.isTrue(equals(fileSha256, sha256(data)))
        assert.isTrue(equals(fileEncSha256, sha256(upload.body)))
        assert.strictEqual(upload.token, MediaCrypto.uploadToken(fileEncSha256))

        // ...and its key opens what the CDN holds.
        const decrypted = MediaCrypto.decrypt(
          upload.body,
          required(image.mediaKey, 'mediaKey'),
          'image',
          { fileSha256, fileEncSha256, fileLength: image.fileLength },
        )
        assert.isTrue(equals(Result.getOrThrow(decrypted), data))

        // What we stored is what we sent.
        assert.deepStrictEqual(messageOf(stored).imageMessage, image)
        assert.strictEqual(stored.status, WebMessageInfoStatus.PENDING)
        assert.strictEqual(stored.key.remoteJid, PEER)
      }),
    )

    it.effect(
      'names voice notes, GIFs, documents and stickers in the stanza',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const send = Effect.fnUntraced(function* (media: MediaInput) {
            const stored = yield* h.client.sendMedia(PEER, media)
            const stanza = yield* expectNode(
              h.server,
              withId('message', stored.key.id),
            )
            return { stanza, read: yield* h.peer.decryptIncoming(stanza) }
          })

          const voice = yield* send({
            kind: 'audio',
            data: garbage(80),
            ptt: true,
            seconds: 3,
          })
          assert.strictEqual(voice.stanza.attrs.type, 'media')
          assert.deepStrictEqual(mediaTypes(voice.stanza), ['ptt'])
          assert.strictEqual(voice.read.message.audioMessage?.ptt, true)
          assert.strictEqual(voice.read.message.audioMessage?.seconds, 3)
          assert.strictEqual(
            voice.read.message.audioMessage?.mimetype,
            'audio/ogg; codecs=opus',
          )

          const gif = yield* send({
            kind: 'video',
            data: garbage(90),
            gifPlayback: true,
          })
          assert.deepStrictEqual(mediaTypes(gif.stanza), ['gif'])
          assert.strictEqual(gif.read.message.videoMessage?.gifPlayback, true)

          const document = yield* send({ kind: 'document', data: garbage(70) })
          assert.deepStrictEqual(mediaTypes(document.stanza), ['document'])
          assert.strictEqual(
            document.read.message.documentMessage?.fileName,
            'file',
          )
          assert.strictEqual(
            document.read.message.documentMessage?.mimetype,
            'application/pdf',
          )

          const sticker = yield* send({ kind: 'sticker', data: garbage(60) })
          assert.deepStrictEqual(mediaTypes(sticker.stanza), ['sticker'])
          assert.strictEqual(
            sticker.read.message.stickerMessage?.mimetype,
            'image/webp',
          )

          // Each kind went to its own upload path.
          assert.deepStrictEqual(
            (yield* h.cdn.uploads).map(upload => upload.path),
            ['/mms/audio', '/mms/video', '/mms/document', '/mms/image'],
          )
        }),
    )

    it.effect('quotes the message it replies to and keeps the mentions', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const received = required(
          (yield* peerSays(h, 'hello there', 'PEER-1')).messages[0],
          'message',
        )
        const stored = yield* h.client.sendMedia(
          PEER,
          {
            kind: 'image',
            data: garbage(40),
            contextInfo: { mentionedJid: [PEER] },
          },
          { quoted: received },
        )
        const stanza = yield* expectNode(
          h.server,
          withId('message', stored.key.id),
        )
        const read = yield* h.peer.decryptIncoming(stanza)
        const context = read.message.imageMessage?.contextInfo
        assert.strictEqual(context?.stanzaId, 'PEER-1')
        assert.strictEqual(context?.participant, PEER)
        assert.strictEqual(textOf(context?.quotedMessage ?? {}), 'hello there')
        assert.deepStrictEqual(context?.mentionedJid, [PEER])
        assert.deepStrictEqual(
          messageOf(stored).imageMessage?.contextInfo,
          context,
        )
      }),
    )

    it.effect('wraps view-once media like WhatsApp Web does', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const stored = yield* h.client.sendMedia(PEER, {
          kind: 'image',
          data: garbage(50),
          viewOnce: true,
        })
        const wrapped = messageOf(stored).viewOnceMessageV2?.message
        assert.strictEqual(wrapped?.imageMessage?.viewOnce, true)

        const stanza = yield* expectNode(
          h.server,
          withId('message', stored.key.id),
        )
        assert.strictEqual(stanza.attrs.type, 'media')
        assert.deepStrictEqual(mediaTypes(stanza), ['image'])
        const read = yield* h.peer.decryptIncoming(stanza)
        assert.strictEqual(read.message.imageMessage?.viewOnce, true)
      }),
    )

    it.effect('fails with Media and stores nothing when the upload fails', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        yield* h.cdn.failNextUpload('mmg.test')
        const error = yield* h.client
          .sendMedia(PEER, { kind: 'image', data: garbage(30) })
          .pipe(Effect.flip)
        assert.instanceOf(error, SendError)
        assert.strictEqual(error.reason, 'Media')
        assert.instanceOf(error.cause, MediaError)
        assert.strictEqual(
          error.cause instanceof MediaError ? error.cause.reason : undefined,
          'Upload',
        )
        yield* barrier(h)
        assert.lengthOf(yield* sentMatching(h.server, isTag('message')), 0)
        assert.lengthOf(yield* h.stores.messages.list(PEER), 0)

        // The failure leaves the client usable.
        const stored = yield* h.client.sendMedia(PEER, {
          kind: 'image',
          data: garbage(30),
        })
        yield* expectNode(h.server, withId('message', stored.key.id))
      }),
    )

    it.effect('does not upload while the connection is not open', () =>
      Effect.gen(function* () {
        const h = yield* scenario({ login: false })
        const error = yield* h.client
          .sendMedia(PEER, { kind: 'image', data: garbage(30) })
          .pipe(Effect.flip)
        assert.strictEqual(error.reason, 'NotConnected')
        assert.lengthOf(yield* h.cdn.requests, 0)
      }),
    )

    // -- downloading media -------------------------------------------------------

    it.effect('downloads and decrypts the media of a received message', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const plaintext = garbage(500)
        const path = '/v/t62.7118-24/image-1?ccb=11-4&oh=test'
        const { message } = yield* cdnImage(h, plaintext, path, garbage(32))
        const stored = yield* peerSendsMessage(h, message, 'IMG-1')

        const bytes = yield* h.client.downloadMedia(stored)
        assert.isTrue(equals(bytes, plaintext))
        // A bare message works too; there is just no key to ask the phone with.
        assert.isTrue(equals(yield* h.client.downloadMedia(message), plaintext))
        // The CDN was asked on the media host, as a browser would.
        const requests = yield* h.cdn.requests
        assert.lengthOf(requests, 2)
        assert.strictEqual(
          required(requests[0], 'request').url,
          `https://mmg.whatsapp.net${path}`,
        )
        assert.strictEqual(
          required(requests[0], 'request').headers['origin'],
          'https://web.whatsapp.com',
        )
      }),
    )

    it.effect('refuses what is not downloadable media', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const text = yield* peerSendsMessage(h, textMessage('just text'), 'T-1')
        const textError = yield* h.client.downloadMedia(text).pipe(Effect.flip)
        assert.strictEqual(textError.reason, 'Media')
        assert.strictEqual(
          textError.cause instanceof MediaError
            ? textError.cause.reason
            : undefined,
          'NotMedia',
        )

        // Media without a key cannot be decrypted, so there is nothing to fetch.
        const keyless = yield* h.client
          .downloadMedia({ imageMessage: { directPath: '/v/x', url: 'u' } })
          .pipe(Effect.flip)
        assert.strictEqual(keyless.reason, 'Media')

        // A stored message without content, or with garbage for content.
        const { message: _content, ...withoutContent } = text
        const empty = yield* h.client
          .downloadMedia(withoutContent)
          .pipe(Effect.flip)
        assert.strictEqual(empty.reason, 'Protocol')
        const broken = yield* h.client
          .downloadMedia({ ...text, message: Uint8Array.of(7) })
          .pipe(Effect.flip)
        assert.strictEqual(broken.reason, 'Protocol')
        assert.lengthOf(yield* h.cdn.requests, 0)
      }),
    )

    it.effect('fails a download whose blob was tampered with', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const path = '/v/t62.7118-24/image-2?ccb=11-4&oh=test'
        const { blob, message } = yield* cdnImage(
          h,
          garbage(200),
          path,
          garbage(32),
        )
        const damaged = blob.data.slice()
        damaged[3] = (damaged[3] ?? 0) ^ 0xff
        yield* h.cdn.put(path, damaged)
        const error = yield* h.client.downloadMedia(message).pipe(Effect.flip)
        assert.strictEqual(error.reason, 'Media')
        assert.strictEqual(
          error.cause instanceof MediaError ? error.cause.reason : undefined,
          'Crypto',
        )
      }),
    )

    // -- media that expired ------------------------------------------------------

    it.effect('asks the phone to upload expired media again', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const plaintext = garbage(400)
        const mediaKey = garbage(32)
        const oldPath = '/v/t62.7118-24/old-1?ccb=11-4&oh=test'
        const newPath = '/v/t62.7118-24/new-1?ccb=11-4&oh=test'
        const { blob, message } = yield* cdnImage(
          h,
          plaintext,
          oldPath,
          mediaKey,
        )
        const stored = yield* peerSendsMessage(h, message, 'IMG-EXP')
        yield* h.cdn.expire(oldPath)

        const download = yield* h.client
          .downloadMedia(stored)
          .pipe(Effect.forkChild)

        // The request: a server-error receipt to our own user, naming the
        // message, with the id sealed under the media's retry key.
        const request = yield* expectNode(h.server, isServerError)
        assert.deepStrictEqual(request.attrs, {
          id: 'IMG-EXP',
          to: ME_USER,
          type: 'server-error',
        })
        assert.deepStrictEqual(
          child(request, 'rmr').pipe(Option.getOrThrow).attrs,
          {
            jid: PEER,
            from_me: 'false',
          },
        )
        assert.strictEqual(reuploadRequestId(request, mediaKey), 'IMG-EXP')

        // The phone uploads it again and says where.
        yield* h.cdn.put(newPath, blob.data)
        yield* h.server.send(
          mediaRetryNotification({
            messageId: 'IMG-EXP',
            chat: PEER,
            mediaKey,
            result: MediaRetryResultType.SUCCESS,
            directPath: newPath,
          }),
        )
        assert.isTrue(equals(yield* Fiber.join(download), plaintext))

        const reupload = yield* h.next('MediaReupload')
        assert.deepStrictEqual(reupload.key, {
          remoteJid: PEER,
          fromMe: false,
          id: 'IMG-EXP',
        })
        assert.deepStrictEqual(Result.getOrThrow(reupload.result), {
          directPath: newPath,
        })
        // The notification is acknowledged and still handed on.
        const ack = yield* expectNode(h.server, isNoticeAck)
        assert.strictEqual(ack.attrs.id, 'IMG-EXP')
        const unhandled = yield* h.next('UnhandledNode')
        assert.strictEqual(unhandled.node.attrs.type, 'mediaretry')
        // The stored message is left as it was.
        assert.deepStrictEqual(
          yield* h.stores.messages.get(stored.key).pipe(Effect.orDie),
          Option.some(stored),
        )
      }),
    )

    it.effect('does not ask when told not to, or when it has no key', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const path = '/v/t62.7118-24/old-2?ccb=11-4&oh=test'
        const { message } = yield* cdnImage(h, garbage(90), path, garbage(32))
        const stored = yield* peerSendsMessage(h, message, 'IMG-GONE')
        yield* h.cdn.expire(path)

        const refused = yield* h.client
          .downloadMedia(stored, { reupload: false })
          .pipe(Effect.flip)
        assert.strictEqual(refused.reason, 'Media')
        assert.strictEqual(
          refused.cause instanceof MediaError
            ? refused.cause.reason
            : undefined,
          'Expired',
        )
        // A bare message names no key the phone could be asked about.
        const bare = yield* h.client.downloadMedia(message).pipe(Effect.flip)
        assert.strictEqual(bare.reason, 'Media')

        yield* barrier(h)
        assert.lengthOf(yield* sentMatching(h.server, isServerError), 0)
      }),
    )

    it.effect('reports a phone that cannot upload the media again', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const mediaKey = garbage(32)
        const path = '/v/t62.7118-24/old-3?ccb=11-4&oh=test'
        const { message } = yield* cdnImage(h, garbage(90), path, mediaKey)
        const first = yield* peerSendsMessage(h, message, 'IMG-ERR')
        const second = yield* peerSendsMessage(h, message, 'IMG-LOST')
        yield* h.cdn.expire(path)

        // `<error code="2"/>` instead of an encrypted answer.
        const failing = yield* h.client
          .downloadMedia(first)
          .pipe(Effect.forkChild)
        yield* expectNode(h.server, isServerError)
        yield* h.server.send(
          node(
            'notification',
            { from: ME_USER, id: 'IMG-ERR', type: 'mediaretry' },
            [
              node('rmr', { jid: PEER, from_me: 'false' }),
              node('error', { code: '2' }),
            ],
          ),
        )
        const error = yield* Fiber.join(failing).pipe(Effect.flip)
        assert.strictEqual(error.reason, 'Media')
        const reupload = yield* h.next('MediaReupload')
        assert.strictEqual(reupload.key.id, 'IMG-ERR')
        assert.isTrue(Result.isFailure(reupload.result))

        // The phone no longer has it: NOT_FOUND means it is gone for good.
        const lost = yield* h.client
          .requestMediaReupload(second)
          .pipe(Effect.forkChild)
        yield* expectNode(h.server, isServerError)
        yield* h.server.send(
          mediaRetryNotification({
            messageId: 'IMG-LOST',
            chat: PEER,
            mediaKey,
            result: MediaRetryResultType.NOT_FOUND,
          }),
        )
        const gone = yield* Fiber.join(lost).pipe(Effect.flip)
        assert.strictEqual(gone.reason, 'Media')
        assert.strictEqual(
          gone.cause instanceof MediaError ? gone.cause.reason : undefined,
          'Expired',
        )
        const answer = yield* h.next('MediaReupload')
        assert.strictEqual(answer.key.id, 'IMG-LOST')
        assert.strictEqual(
          Result.isFailure(answer.result)
            ? answer.result.failure.reason
            : undefined,
          'Expired',
        )
      }),
    )

    it.effect(
      'gives up when the phone does not answer, then starts afresh',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const mediaKey = garbage(32)
          const path = '/v/t62.7118-24/old-4?ccb=11-4&oh=test'
          const { message } = yield* cdnImage(h, garbage(90), path, mediaKey)
          const stored = yield* peerSendsMessage(h, message, 'IMG-SILENT')
          yield* h.cdn.expire(path)

          const waiting = yield* h.client
            .requestMediaReupload(stored)
            .pipe(Effect.forkChild)
          yield* expectNode(h.server, isServerError)
          yield* TestClock.adjust(Duration.seconds(61))
          const error = yield* Fiber.join(waiting).pipe(Effect.flip)
          assert.strictEqual(error.reason, 'Connection')
          assert.include(error.message, 'no re-upload answer')

          // A late answer is announced and wakes nobody.
          yield* h.server.send(
            mediaRetryNotification({
              messageId: 'IMG-SILENT',
              chat: PEER,
              mediaKey,
              result: MediaRetryResultType.SUCCESS,
              directPath: '/v/late',
            }),
          )
          const late = yield* h.next('MediaReupload')
          assert.deepStrictEqual(Result.getOrThrow(late.result), {
            directPath: '/v/late',
          })

          // The next request is a request of its own.
          const again = yield* h.client
            .requestMediaReupload(stored)
            .pipe(Effect.forkChild)
          const request = yield* expectNode(h.server, isServerError)
          assert.strictEqual(reuploadRequestId(request, mediaKey), 'IMG-SILENT')
          yield* h.server.send(
            mediaRetryNotification({
              messageId: 'IMG-SILENT',
              chat: PEER,
              mediaKey,
              result: MediaRetryResultType.SUCCESS,
              directPath: '/v/second',
            }),
          )
          assert.deepStrictEqual(yield* Fiber.join(again), {
            directPath: '/v/second',
          })
        }),
    )

    it.effect('shares one re-upload request between concurrent callers', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const mediaKey = garbage(32)
        const path = '/v/t62.7118-24/old-5?ccb=11-4&oh=test'
        const { message } = yield* cdnImage(h, garbage(90), path, mediaKey)
        const stored = yield* peerSendsMessage(h, message, 'IMG-TWICE')

        const start = h.client
          .requestMediaReupload(stored)
          .pipe(Effect.forkChild({ startImmediately: true }))
        const first = yield* start
        const second = yield* start
        yield* expectNode(h.server, isServerError)
        yield* barrier(h)
        yield* h.server.send(
          mediaRetryNotification({
            messageId: 'IMG-TWICE',
            chat: PEER,
            mediaKey,
            result: MediaRetryResultType.SUCCESS,
            directPath: '/v/shared',
          }),
        )
        assert.deepStrictEqual(yield* Fiber.join(first), {
          directPath: '/v/shared',
        })
        assert.deepStrictEqual(yield* Fiber.join(second), {
          directPath: '/v/shared',
        })
        yield* barrier(h, 'BARRIER-2')
        assert.lengthOf(yield* sentMatching(h.server, isServerError), 1)
      }),
    )

    it.effect('ignores a media retry it cannot read', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        // Neither `<rmr>` nor anything to decrypt.
        const unreadable = node('notification', {
          from: ME_USER,
          id: 'NOTE-1',
          type: 'mediaretry',
        })
        yield* h.server.send(unreadable)
        // And one for a message we never stored: no key, so no answer.
        yield* h.server.send(
          node(
            'notification',
            { from: ME_USER, id: 'UNKNOWN-1', type: 'mediaretry' },
            [
              node('rmr', { jid: PEER, from_me: 'false' }),
              node('encrypt', {}, [
                node('enc_p', {}, garbage(40)),
                node('enc_iv', {}, garbage(12)),
              ]),
            ],
          ),
        )
        assert.deepStrictEqual(
          (yield* h.next('UnhandledNode')).node,
          unreadable,
        )
        // The second is announced as a failure; nobody waited for it.
        const unknown = yield* h.next('MediaReupload')
        assert.strictEqual(unknown.key.id, 'UNKNOWN-1')
        assert.isTrue(Result.isFailure(unknown.result))
        yield* expectNode(h.server, isNoticeAck)
        yield* expectNode(h.server, isNoticeAck)
      }),
    )

    // -- history sync ------------------------------------------------------------

    it.effect('imports an inline chunk the phone announces', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const phone = yield* attachPhone(h)
        yield* sendPeerMessage(
          h,
          phone,
          inlineChunk(F.bootstrapChunkZlib),
          'HS-1',
        )

        const event = yield* h.next('HistorySync')
        assert.isTrue(event.isLatest)
        assert.isUndefined(event.peerDataRequestSessionId)
        assert.strictEqual(
          event.chunk.syncType,
          HistorySyncType.INITIAL_BOOTSTRAP,
        )
        assert.strictEqual(event.chunk.chunkOrder, 1)
        assert.strictEqual(event.chunk.progress, 12)
        assert.deepStrictEqual(
          event.chunk.messages.map(message => message.key.id),
          [BOOTSTRAP_MESSAGE_ID],
        )

        // The ack and the peer receipt every peer message gets, then the one
        // that tells the phone to send the next chunk.
        const histSync = yield* expectNode(
          h.server,
          stanza =>
            stanza.tag === 'receipt' && stanza.attrs.type === 'hist_sync',
        )
        assert.deepStrictEqual(histSync.attrs, {
          id: 'HS-1',
          to: ME_USER,
          type: 'hist_sync',
        })
        assert.deepStrictEqual(yield* repliesTo(h.server, 'HS-1'), [
          'ack',
          'receipt:peer_msg',
          'receipt:hist_sync',
        ])

        // The chunk's messages are in the store when the event arrives.
        const imported = yield* h.stores.messages
          .get({ remoteJid: BOB_PN, fromMe: false, id: BOOTSTRAP_MESSAGE_ID })
          .pipe(Effect.orDie)
        assert.deepStrictEqual(imported, Option.some(event.chunk.messages[0]))

        // The chunk is noted under the chat it came from (the phone sits at
        // our LID), and the LID it names is remembered both ways.
        const creds = yield* storedCreds(h.stores)
        assert.deepStrictEqual(creds.processedHistoryMessages, [
          {
            key: { remoteJid: ME_LID, fromMe: true, id: 'HS-1' },
            messageTimestamp: NOW_S,
          },
        ])
        assert.deepStrictEqual(
          yield* h.stores.auth
            .getKeys('lid-mapping', ['5511999998888', '98765432109876_reverse'])
            .pipe(Effect.orDie),
          {
            '5511999998888': '98765432109876',
            '98765432109876_reverse': '5511999998888',
          },
        )
      }),
    )

    it.effect(
      'downloads a chunk from the CDN, and only the first is the latest',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const phone = yield* attachPhone(h)
          yield* sendPeerMessage(
            h,
            phone,
            inlineChunk(F.bootstrapChunkZlib),
            'HS-1',
          )
          assert.isTrue((yield* h.next('HistorySync')).isLatest)

          const mediaKey = garbage(32)
          const blob = MediaCrypto.encryptWithKey(
            hexToBytes(F.recentChunkZlib),
            mediaKey,
            'history',
          )
          const directPath = '/v/t62.7118-24/history-2?ccb=11-4&oh=test'
          yield* h.cdn.put(directPath, blob.data)
          yield* sendPeerMessage(
            h,
            phone,
            historyMessage({
              syncType: HistorySyncType.RECENT,
              mediaKey,
              directPath,
              fileSha256: blob.fileSha256,
              fileEncSha256: blob.fileEncSha256,
              fileLength: BigInt(blob.fileLength),
              chunkOrder: 2,
              progress: 37,
            }),
            'HS-2',
          )
          const event = yield* h.next('HistorySync')
          assert.isFalse(event.isLatest)
          assert.strictEqual(event.chunk.syncType, HistorySyncType.RECENT)
          assert.strictEqual(event.chunk.chunkOrder, 2)
          assert.lengthOf(event.chunk.messages, 10)
          const requests = yield* h.cdn.requests
          assert.deepStrictEqual(
            requests.map(request => request.url),
            [`https://mmg.whatsapp.net${directPath}`],
          )

          const creds = yield* storedCreds(h.stores)
          assert.deepStrictEqual(
            creds.processedHistoryMessages.map(entry => entry.key.id),
            ['HS-1', 'HS-2'],
          )

          // Everything the chunk carries beyond messages went to the auth store:
          // LID mappings, and the trusted-contact token of the group.
          const mappings = History.lidMappingEntries(event.chunk.lidMappings)
          assert.isAbove(Object.keys(mappings).length, 0)
          assert.deepStrictEqual(
            yield* h.stores.auth
              .getKeys('lid-mapping', Object.keys(mappings))
              .pipe(Effect.orDie),
            mappings,
          )
          const tokens = History.tcTokenEntries(event.chunk.chats, {})
          assert.lengthOf(Object.keys(tokens), 1)
          assert.deepStrictEqual(
            yield* h.stores.auth
              .getKeys('tctoken', Object.keys(tokens))
              .pipe(Effect.orDie),
            tokens,
          )
        }),
    )

    it.effect('processes chunks one at a time, in the order they arrive', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const phone = yield* attachPhone(h)
        yield* sendPeerMessage(
          h,
          phone,
          inlineChunk(F.statusChunkZlib, {
            syncType: HistorySyncType.INITIAL_STATUS_V3,
          }),
          'HS-A',
        )
        yield* sendPeerMessage(
          h,
          phone,
          inlineChunk(F.pushNameChunkZlib, {
            syncType: HistorySyncType.PUSH_NAME,
          }),
          'HS-B',
        )
        yield* sendPeerMessage(
          h,
          phone,
          inlineChunk(F.bootstrapChunkZlib),
          'HS-C',
        )
        const events = [
          yield* h.next('HistorySync'),
          yield* h.next('HistorySync'),
          yield* h.next('HistorySync'),
        ]
        assert.deepStrictEqual(
          events.map(event => event.chunk.syncType),
          [
            HistorySyncType.INITIAL_STATUS_V3,
            HistorySyncType.PUSH_NAME,
            HistorySyncType.INITIAL_BOOTSTRAP,
          ],
        )
        assert.deepStrictEqual(
          events.map(event => event.isLatest),
          [true, false, false],
        )
        assert.lengthOf(events[0]?.chunk.statusMessages ?? [], 2)
        assert.deepStrictEqual(events[1]?.chunk.contacts[0], {
          id: '5521988887777@s.whatsapp.net',
          notify: 'Alice S.',
        })
        const creds = yield* storedCreds(h.stores)
        assert.deepStrictEqual(
          creds.processedHistoryMessages.map(entry => entry.key.id),
          ['HS-A', 'HS-B', 'HS-C'],
        )
      }),
    )

    it.effect('acknowledges the chunks it does not process', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const phone = yield* attachPhone(h)
        yield* sendPeerMessage(
          h,
          phone,
          historyMessage({ syncType: HistorySyncType.NO_HISTORY }),
          'HS-NONE',
        )
        // FULL history is only wanted when the configuration says so.
        yield* sendPeerMessage(
          h,
          phone,
          inlineChunk(F.recentChunkZlib, { syncType: HistorySyncType.FULL }),
          'HS-FULL',
        )
        yield* sendPeerMessage(
          h,
          phone,
          inlineChunk(F.bootstrapChunkZlib),
          'HS-1',
        )
        const event = yield* h.next('HistorySync')
        assert.strictEqual(
          event.chunk.syncType,
          HistorySyncType.INITIAL_BOOTSTRAP,
        )
        // Skipped chunks did not use up "the first".
        assert.isTrue(event.isLatest)
        yield* expectNode(
          h.server,
          stanza =>
            stanza.tag === 'receipt' &&
            stanza.attrs.type === 'hist_sync' &&
            stanza.attrs.id === 'HS-1',
        )
        const creds = yield* storedCreds(h.stores)
        assert.deepStrictEqual(
          creds.processedHistoryMessages.map(entry => entry.key.id),
          ['HS-1'],
        )
        for (const id of ['HS-NONE', 'HS-FULL']) {
          assert.deepStrictEqual(yield* repliesTo(h.server, id), [
            'ack',
            'receipt:peer_msg',
            'receipt:hist_sync',
          ])
        }
      }),
    )

    it.effect(
      'processes the full history when the configuration asks for it',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario({ config: { syncFullHistory: true } })
          const phone = yield* attachPhone(h)
          yield* sendPeerMessage(
            h,
            phone,
            inlineChunk(F.recentChunkZlib, { syncType: HistorySyncType.FULL }),
            'HS-FULL',
          )
          const event = yield* h.next('HistorySync')
          assert.strictEqual(event.chunk.syncType, HistorySyncType.RECENT)
          assert.lengthOf(event.chunk.messages, 10)
        }),
    )

    it.effect(
      'drops a history notification that does not come from our account',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const phone = yield* attachPhone(h)
          yield* sendPeerMessage(
            h,
            h.peer,
            inlineChunk(F.bootstrapChunkZlib),
            'SPOOF-1',
          )
          yield* sendPeerMessage(
            h,
            phone,
            inlineChunk(F.recentChunkZlib, {
              syncType: HistorySyncType.RECENT,
            }),
            'HS-1',
          )
          // The first chunk anyone hears of is the genuine one, and it is the first.
          const event = yield* h.next('HistorySync')
          assert.strictEqual(event.chunk.syncType, HistorySyncType.RECENT)
          assert.isTrue(event.isLatest)
          const creds = yield* storedCreds(h.stores)
          assert.deepStrictEqual(
            creds.processedHistoryMessages.map(entry => entry.key.id),
            ['HS-1'],
          )
          // The stanza itself is handled like any other: acked and receipted,
          // but the phone is not told to send more.
          assert.deepStrictEqual(yield* repliesTo(h.server, 'SPOOF-1'), [
            'ack',
            'receipt:peer_msg',
          ])
        }),
    )

    it.effect('carries on after a chunk that cannot be downloaded', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const phone = yield* attachPhone(h)
        yield* sendPeerMessage(
          h,
          phone,
          historyMessage({
            syncType: HistorySyncType.RECENT,
            mediaKey: garbage(32),
            directPath: '/v/t62.7118-24/missing?ccb=11-4&oh=test',
          }),
          'HS-BAD',
        )
        yield* sendPeerMessage(
          h,
          phone,
          inlineChunk(F.bootstrapChunkZlib),
          'HS-1',
        )
        // Nothing was announced for the broken chunk: the first event is the next one.
        const event = yield* h.next('HistorySync')
        assert.strictEqual(
          event.chunk.syncType,
          HistorySyncType.INITIAL_BOOTSTRAP,
        )
        // And the client still handles everything else.
        yield* peerSays(h, 'still here', 'AFTER-1')
        assert.deepStrictEqual(yield* repliesTo(h.server, 'HS-BAD'), [
          'ack',
          'receipt:peer_msg',
          'receipt:hist_sync',
        ])
      }),
    )

    it.effect('carries on after a chunk that is not a history sync', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const phone = yield* attachPhone(h)
        yield* sendPeerMessage(
          h,
          phone,
          historyMessage({
            syncType: HistorySyncType.RECENT,
            initialHistBootstrapInlinePayload: garbage(40),
          }),
          'HS-JUNK',
        )
        yield* sendPeerMessage(
          h,
          phone,
          inlineChunk(F.bootstrapChunkZlib),
          'HS-1',
        )
        const event = yield* h.next('HistorySync')
        assert.strictEqual(
          event.chunk.syncType,
          HistorySyncType.INITIAL_BOOTSTRAP,
        )
      }),
    )

    it.effect('stores a big chunk 500 messages at a time', () =>
      Effect.gen(function* () {
        const upserts: Array<number> = []
        const h = yield* scenario({ upserts })
        const phone = yield* attachPhone(h)
        const conversation = {
          id: BOB_PN,
          messages: Array.from({ length: 1200 }, (_, i) => ({
            message: {
              key: { remoteJid: BOB_PN, fromMe: false, id: `BULK-${i}` },
              message: { conversation: `message ${i}` },
              messageTimestamp: BigInt(NOW_S - 5000 + i),
            },
            msgOrderId: BigInt(i),
          })),
        }
        const payload = yield* deflate(
          HistorySync.encode({
            syncType: HistorySyncType.RECENT,
            conversations: [conversation],
            chunkOrder: 3,
          }),
        )
        yield* sendPeerMessage(
          h,
          phone,
          historyMessage({
            syncType: HistorySyncType.RECENT,
            initialHistBootstrapInlinePayload: payload,
          }),
          'HS-BULK',
        )
        const event = yield* h.next('HistorySync')
        assert.lengthOf(event.chunk.messages, 1200)
        // The notification itself was one message; the chunk went in slices.
        assert.deepStrictEqual(
          upserts.filter(size => size > 1),
          [500, 500, 200],
        )
        const last = yield* h.stores.messages
          .get({ remoteJid: BOB_PN, fromMe: false, id: 'BULK-1199' })
          .pipe(Effect.orDie)
        assert.isTrue(Option.isSome(last))
      }),
    )

    it.effect(
      "neither stores nor announces the phone's protocol messages",
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const phone = yield* attachPhone(h)
          yield* sendPeerMessage(
            h,
            phone,
            inlineChunk(F.bootstrapChunkZlib),
            'HS-1',
          )
          yield* sendPeerMessage(
            h,
            phone,
            {
              protocolMessage: {
                type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
                peerDataOperationRequestResponseMessage: {
                  peerDataOperationRequestType:
                    PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
                  stanzaId: 'REQ-1',
                  peerDataOperationResult: [
                    {
                      placeholderMessageResendResponse: {
                        webMessageInfoBytes: WebMessageInfo.encode({
                          key: {
                            remoteJid: PEER,
                            fromMe: false,
                            id: 'RESENT-1',
                          },
                          message: { conversation: 'sent again' },
                          messageTimestamp: BigInt(NOW_S - 60),
                        }),
                      },
                    },
                  ],
                },
              },
            },
            'RESP-1',
          )
          yield* h.server.send(
            yield* h.peer.encryptFor(
              { jid: ME, bundle: yield* clientBundle(h.stores) },
              textMessage('an ordinary message'),
              { id: 'MARK-1' },
            ),
          )

          // Everything announced up to the ordinary message. The messages heard
          // of are the one the phone sent again and the ordinary one; neither
          // protocol message is among them.
          const events = yield* h.client.events.pipe(
            Stream.takeUntil(
              event =>
                event._tag === 'MessagesUpsert' &&
                event.messages.some(m => m.key.id === 'MARK-1'),
            ),
            Stream.runCollect,
          )
          assert.deepStrictEqual(
            events.flatMap(event =>
              event._tag === 'MessagesUpsert'
                ? event.messages.map(m => m.key.id)
                : [],
            ),
            ['RESENT-1', 'MARK-1'],
          )
          // They were acted on all the same.
          const answer = events.find(isEvent('PeerDataResponse'))
          assert.strictEqual(answer?.response.stanzaId, 'REQ-1')
          const [sync] = yield* h.client.events.pipe(
            Stream.filter(isEvent('HistorySync')),
            Stream.take(1),
            Stream.runCollect,
          )
          assert.strictEqual(
            sync?.chunk.syncType,
            HistorySyncType.INITIAL_BOOTSTRAP,
          )

          // Nothing of them is in the store: only the three real messages.
          for (const id of ['HS-1', 'RESP-1']) {
            assert.isTrue(
              Option.isNone(
                yield* h.stores.messages
                  .get({ remoteJid: ME_USER, fromMe: true, id })
                  .pipe(Effect.orDie),
              ),
            )
          }
          assert.lengthOf(yield* h.stores.messages.list(ME_USER), 0)
          assert.deepStrictEqual(
            (yield* h.stores.messages.list(PEER)).map(m => m.key.id).sort(),
            ['MARK-1', 'RESENT-1'],
          )
          // They are still acknowledged, and the phone told to go on.
          yield* expectNode(
            h.server,
            stanza =>
              stanza.tag === 'receipt' &&
              stanza.attrs.type === 'hist_sync' &&
              stanza.attrs.id === 'HS-1',
          )
          assert.deepStrictEqual(yield* repliesTo(h.server, 'HS-1'), [
            'ack',
            'receipt:peer_msg',
            'receipt:hist_sync',
          ])
          yield* barrier(h)
          assert.deepStrictEqual(yield* repliesTo(h.server, 'RESP-1'), [
            'ack',
            'receipt:peer_msg',
          ])
        }),
    )

    it.effect('drops the repeat of a peer message without a stub', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const phone = yield* attachPhone(h)
        const stanza = yield* phone.encryptFor(
          { jid: ME, bundle: yield* clientBundle(h.stores) },
          inlineChunk(F.bootstrapChunkZlib),
          { id: 'HS-1', attrs: { category: 'peer' } },
        )
        yield* h.server.send(stanza)
        yield* h.next('HistorySync')
        yield* h.server.send(stanza)
        // A later message proves the repeat has been handled.
        yield* peerSays(h, 'marker', 'MARK-1')
        yield* barrier(h)

        // No stub was stored, nothing was announced for the repeat (the
        // marker is the first message anyone heard of), and it was not queued
        // a second time.
        assert.lengthOf(yield* h.stores.messages.list(ME_USER), 0)
        assert.deepStrictEqual(
          (yield* h.stores.messages.list(PEER)).map(m => m.key.id),
          ['MARK-1'],
        )
        assert.lengthOf(
          (yield* storedCreds(h.stores)).processedHistoryMessages,
          1,
        )
        // Both deliveries were acked without error and nobody was asked to retry.
        const acks = yield* sentMatching(h.server, withId('ack', 'HS-1'))
        assert.lengthOf(acks, 2)
        assert.isTrue(acks.every(ack => ack.attrs.error === undefined))
        assert.lengthOf(
          yield* sentMatching(
            h.server,
            stanza => stanza.attrs.type === 'retry',
          ),
          0,
        )
        assert.deepStrictEqual(yield* repliesTo(h.server, 'HS-1'), [
          'ack',
          'receipt:peer_msg',
          'receipt:hist_sync',
          'ack',
          'receipt:peer_msg',
        ])
      }),
    )

    // -- requesting history ------------------------------------------------------

    it.effect('asks the phone for older messages with a peer message', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const phone = yield* attachPhone(h)
        const oldest = yield* peerSendsMessage(
          h,
          textMessage('the oldest I have'),
          'OLD-1',
        )

        const id = yield* h.client.requestHistory({
          chatJid: PEER,
          oldestMessage: oldest,
          count: 25,
        })
        const stanza = yield* expectNode(h.server, withId('message', id))
        assert.deepStrictEqual(stanza.attrs, {
          id,
          to: ME_USER,
          type: 'text',
          category: 'peer',
          push_priority: 'high_force',
          privacy_sensitive: '1',
        })
        // One enc for the phone, directly in the stanza; no participants. The
        // first message to the phone starts a session, so it carries our identity.
        assert.deepStrictEqual(encTypes(stanza), ['pkmsg'])
        assert.lengthOf(children(stanza, 'enc'), 1)
        assert.isTrue(Option.isNone(child(stanza, 'participants')))
        assert.isTrue(hasDeviceIdentity(stanza))
        assert.deepStrictEqual(
          child(stanza, 'meta').pipe(Option.getOrThrow).attrs,
          { appdata: 'default' },
        )

        const read = yield* phone.decryptIncoming(stanza)
        assert.strictEqual(read.key.id, id)
        assert.strictEqual(
          read.message.protocolMessage?.type,
          ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_MESSAGE,
        )
        const request =
          read.message.protocolMessage?.peerDataOperationRequestMessage
        assert.strictEqual(
          request?.peerDataOperationRequestType,
          PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND,
        )
        assert.strictEqual(request?.historySyncOnDemandRequest?.chatJid, PEER)
        assert.strictEqual(
          request?.historySyncOnDemandRequest?.oldestMsgId,
          'OLD-1',
        )
        assert.strictEqual(
          request?.historySyncOnDemandRequest?.onDemandMsgCount,
          25,
        )
        assert.strictEqual(
          request?.historySyncOnDemandRequest?.oldestMsgTimestampMs,
          BigInt(NOW_S),
        )

        // The request is for the phone, not a message of the chat with
        // ourselves: nothing keeps it.
        const kept = yield* h.stores.messages
          .get({ remoteJid: ME_USER, fromMe: true, id })
          .pipe(Effect.orDie)
        assert.isTrue(Option.isNone(kept))

        // Once the phone has answered on the session, requests are plain msgs.
        yield* sendPeerMessage(
          h,
          phone,
          {
            protocolMessage: {
              type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
              peerDataOperationRequestResponseMessage: { stanzaId: id },
            },
          },
          'RESP-1',
        )
        yield* h.next('PeerDataResponse')
        const next = yield* h.client.requestHistory({
          chatJid: PEER,
          oldestMessage: oldest,
          count: 10,
        })
        const again = yield* expectNode(h.server, withId('message', next))
        assert.deepStrictEqual(encTypes(again), ['msg'])
        assert.isFalse(hasDeviceIdentity(again))
        assert.notStrictEqual(next, id)
      }),
    )

    it.effect('answers to a history request come back as events', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const phone = yield* attachPhone(h)
        const oldest = yield* peerSendsMessage(
          h,
          textMessage('the oldest I have'),
          'OLD-1',
        )
        const id = yield* h.client.requestHistory({
          chatJid: PEER,
          oldestMessage: oldest,
          count: 25,
        })
        const request = yield* expectNode(h.server, withId('message', id))
        yield* phone.decryptIncoming(request)

        // The phone answers on the session it just got, then sends the chunk.
        yield* sendPeerMessage(
          h,
          phone,
          {
            protocolMessage: {
              type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
              peerDataOperationRequestResponseMessage: {
                peerDataOperationRequestType:
                  PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND,
                stanzaId: id,
              },
            },
          },
          'RESP-1',
        )
        const response = yield* h.next('PeerDataResponse')
        assert.strictEqual(response.response.stanzaId, id)
        assert.deepStrictEqual(response.messages, [])

        yield* sendPeerMessage(
          h,
          phone,
          inlineChunk(F.bootstrapChunkZlib, {
            syncType: HistorySyncType.ON_DEMAND,
            peerDataRequestSessionId: 'SESSION-7',
          }),
          'HS-OD',
        )
        const chunk = yield* h.next('HistorySync')
        assert.strictEqual(chunk.peerDataRequestSessionId, 'SESSION-7')
        // An on-demand chunk is never the first, and does not count as one.
        assert.isFalse(chunk.isLatest)
        yield* expectNode(
          h.server,
          stanza =>
            stanza.tag === 'receipt' &&
            stanza.attrs.type === 'hist_sync' &&
            stanza.attrs.id === 'HS-OD',
        )
        assert.lengthOf(
          (yield* storedCreds(h.stores)).processedHistoryMessages,
          0,
        )
        assert.deepStrictEqual(yield* repliesTo(h.server, 'HS-OD'), [
          'ack',
          'receipt:peer_msg',
          'receipt:hist_sync',
        ])
      }),
    )

    it.effect('refuses to ask for no messages', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const oldest = yield* peerSendsMessage(h, textMessage('x'), 'OLD-1')
        for (const count of [0, -3, 1.5]) {
          const error = yield* h.client
            .requestHistory({ chatJid: PEER, oldestMessage: oldest, count })
            .pipe(Effect.flip)
          assert.strictEqual(error.reason, 'Protocol')
        }
        yield* barrier(h)
        assert.lengthOf(
          yield* sentMatching(
            h.server,
            stanza => stanza.attrs.category === 'peer',
          ),
          0,
        )
      }),
    )

    it.effect('fails to ask for history while the connection is not open', () =>
      Effect.gen(function* () {
        const h = yield* scenario({ login: false })
        const oldest: StoredMessage = {
          key: { remoteJid: PEER, fromMe: false, id: 'OLD-1' },
          timestamp: NOW_S,
          status: WebMessageInfoStatus.READ,
        }
        const error = yield* h.client
          .requestHistory({ chatJid: PEER, oldestMessage: oldest, count: 5 })
          .pipe(Effect.flip)
        assert.strictEqual(error.reason, 'NotConnected')
      }),
    )

    // -- peer data responses -----------------------------------------------------

    it.effect(
      'stores the messages the phone sends again for placeholders',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const phone = yield* attachPhone(h)
          const resent = WebMessageInfo.encode({
            key: { remoteJid: PEER, fromMe: false, id: 'RESENT-1' },
            message: { conversation: 'a message that was lost' },
            messageTimestamp: BigInt(NOW_S - 60),
          })
          yield* sendPeerMessage(
            h,
            phone,
            {
              protocolMessage: {
                type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
                peerDataOperationRequestResponseMessage: {
                  peerDataOperationRequestType:
                    PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
                  stanzaId: 'REQ-1',
                  peerDataOperationResult: [
                    {
                      placeholderMessageResendResponse: {
                        webMessageInfoBytes: resent,
                      },
                    },
                    // One that is not a message, and one that carries none.
                    {
                      placeholderMessageResendResponse: {
                        webMessageInfoBytes: Uint8Array.of(7),
                      },
                    },
                    {},
                  ],
                },
              },
            },
            'RESP-1',
          )

          const upsert = yield* h.next(
            'MessagesUpsert',
            e => e.messages[0]?.key.id === 'RESENT-1',
          )
          assert.strictEqual(upsert.type, 'notify')
          const response = yield* h.next('PeerDataResponse')
          assert.strictEqual(response.response.stanzaId, 'REQ-1')
          assert.deepStrictEqual(response.messages, upsert.messages)
          assert.lengthOf(response.messages, 1)

          const key = { remoteJid: PEER, fromMe: false, id: 'RESENT-1' }
          const kept = yield* h.stores.messages.get(key).pipe(Effect.orDie)
          assert.strictEqual(
            textOfStored(Option.getOrThrow(kept)),
            'a message that was lost',
          )
          yield* expectNode(
            h.server,
            stanza => stanza.tag === 'receipt' && stanza.attrs.id === 'RESP-1',
          )
          assert.deepStrictEqual(yield* repliesTo(h.server, 'RESP-1'), [
            'ack',
            'receipt:peer_msg',
          ])
        }),
    )

    it.effect('ignores a peer data response that is not from our account', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const phone = yield* attachPhone(h)
        const answer = (id: string) =>
          ({
            protocolMessage: {
              type: ProtocolMessageType.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
              peerDataOperationRequestResponseMessage: {
                peerDataOperationRequestType:
                  PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
                stanzaId: id,
                peerDataOperationResult: [
                  {
                    placeholderMessageResendResponse: {
                      webMessageInfoBytes: WebMessageInfo.encode({
                        key: {
                          remoteJid: PEER,
                          fromMe: false,
                          id: `PLANTED-${id}`,
                        },
                        message: { conversation: id },
                      }),
                    },
                  },
                ],
              },
            },
          }) satisfies Message
        yield* sendPeerMessage(h, h.peer, answer('FORGED'), 'RESP-X')
        yield* sendPeerMessage(h, phone, answer('GENUINE'), 'RESP-1')
        const response = yield* h.next('PeerDataResponse')
        assert.strictEqual(response.response.stanzaId, 'GENUINE')
        assert.isTrue(
          Option.isNone(
            yield* h.stores.messages
              .get({ remoteJid: PEER, fromMe: false, id: 'PLANTED-FORGED' })
              .pipe(Effect.orDie),
          ),
        )
        assert.isTrue(
          Option.isSome(
            yield* h.stores.messages
              .get({ remoteJid: PEER, fromMe: false, id: 'PLANTED-GENUINE' })
              .pipe(Effect.orDie),
          ),
        )
      }),
    )

    // -- app state ---------------------------------------------------------------

    it.effect(
      'syncs every collection once the phone shares the app-state key',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario()
          const phone = yield* attachPhone(h)
          const appState = yield* attachAppState(h)
          // What the account already has, written by the phone.
          yield* appState.write(archiveOf(BOB_PN, true))
          yield* appState.write(
            AppState.patchFor(
              BOB_PN,
              ChatModification.Mute({
                muted: true,
                until: Option.some(NOW_MS + 3_600_000),
              }),
              NOW_MS,
            ),
          )
          yield* appState.write({
            collection: 'critical_block',
            index: ['setting_pushName'],
            value: {
              timestamp: BigInt(NOW_MS),
              pushNameSetting: { name: 'Rick' },
            },
            operation: 'set',
            apiVersion: 1,
          })
          yield* appState.write({
            collection: 'critical_unblock_low',
            index: ['contact', BOB_PN],
            value: {
              timestamp: BigInt(NOW_MS),
              contactAction: { fullName: 'Bob Example', lidJid: BOB_LID },
            },
            operation: 'set',
            apiVersion: 2,
          })

          // Nothing to sync with before the key arrives.
          assert.lengthOf(yield* sentMatching(h.server, isSyncQuery), 0)
          yield* sendPeerMessage(h, phone, appState.keyShare, 'KEY-1')

          const pushName = yield* h.next('AppStateSync')
          assert.strictEqual(pushName.collection, 'critical_block')
          assert.strictEqual(pushName.version, 1)
          assert.deepStrictEqual(
            pushName.changes.map(change => change.action),
            [AppState.Action.PushName({ name: 'Rick' })],
          )
          const contact = yield* h.next('AppStateSync')
          assert.strictEqual(contact.collection, 'critical_unblock_low')
          assert.deepStrictEqual(
            contact.changes.map(change => change.action),
            [
              AppState.Action.Contact({
                jid: BOB_PN,
                name: 'Bob Example',
                firstName: undefined,
                username: undefined,
                lid: BOB_LID,
                pn: BOB_PN,
              }),
            ],
          )
          const mute = yield* h.next('AppStateSync')
          assert.strictEqual(mute.collection, 'regular_high')
          assert.deepStrictEqual(
            mute.changes.map(change => change.action),
            [
              AppState.Action.Mute({
                jid: BOB_PN,
                muted: true,
                until: Option.some(NOW_MS + 3_600_000),
              }),
            ],
          )
          const archive = yield* h.next('AppStateSync')
          assert.strictEqual(archive.collection, 'regular_low')
          assert.deepStrictEqual(
            archive.changes.map(change => change.action),
            [AppState.Action.Archive({ jid: BOB_PN, archived: true })],
          )
          assert.deepStrictEqual(archive.changes[0]?.mutation.index, [
            'archive',
            BOB_PN,
          ])

          // The key is kept and is now the one we write with; the push name
          // and the contact's LID are remembered.
          const creds = yield* storedCreds(h.stores)
          assert.strictEqual(creds.myAppStateKeyId, appState.keyId)
          assert.strictEqual(creds.me?.name, 'Rick')
          assert.deepStrictEqual(
            yield* h.stores.auth
              .getKeys('app-state-sync-key', [appState.keyId])
              .pipe(Effect.orDie),
            { [appState.keyId]: APP_KEY.keyData },
          )
          assert.deepStrictEqual(
            yield* h.stores.auth
              .getKeys('lid-mapping', [
                '5511999998888',
                '98765432109876_reverse',
              ])
              .pipe(Effect.orDie),
            {
              '5511999998888': BOB_LID,
              '98765432109876_reverse': BOB_PN,
            },
          )
          // Every collection was asked for from scratch, and the versions
          // stored match the server's.
          const requests = yield* appState.requests
          assert.deepStrictEqual(
            requests[0]?.map(attrs => [attrs.name, attrs.return_snapshot]),
            AppState.COLLECTIONS.map(name => [name, 'true']),
          )
          assert.deepStrictEqual(
            yield* h.stores.auth
              .getKeys('app-state-sync-version', ['regular_low'])
              .pipe(Effect.orDie),
            { regular_low: yield* appState.state('regular_low') },
          )
          // The key share itself is not a message to keep.
          assert.isTrue(
            Option.isNone(
              yield* h.stores.messages
                .get({ remoteJid: ME_USER, fromMe: true, id: 'KEY-1' })
                .pipe(Effect.orDie),
            ),
          )
        }),
    )

    it.effect('catches up on login from the stored version, page by page', () =>
      Effect.gen(function* () {
        const h = yield* scenario({ login: false })
        const appState = yield* attachAppState(h, { pageSize: 1 })
        yield* appState.write(archiveOf(BOB_PN, true))
        yield* seedKeyed(h, appState, {
          regular_low: yield* appState.state('regular_low'),
        })
        // What happened while this device was away.
        yield* appState.write(archiveOf(BOB_PN, false))
        yield* appState.write(
          AppState.patchFor(
            BOB_PN,
            ChatModification.Pin({ pinned: true }),
            NOW_MS,
          ),
        )

        yield* h.server.loginSuccess({ lid: ME_LID })
        yield* h.nextState('Open')
        const first = yield* h.next('AppStateSync')
        assert.strictEqual(first.collection, 'regular_low')
        assert.strictEqual(first.version, 2)
        assert.deepStrictEqual(
          first.changes.map(change => change.action),
          [AppState.Action.Archive({ jid: BOB_PN, archived: false })],
        )
        const second = yield* h.next('AppStateSync')
        assert.strictEqual(second.version, 3)
        assert.deepStrictEqual(
          second.changes.map(change => change.action),
          [AppState.Action.Pin({ jid: BOB_PN, pinned: true })],
        )

        const requests = yield* appState.requests
        assert.deepStrictEqual(
          requests[0]?.find(attrs => attrs.name === 'regular_low'),
          { name: 'regular_low', version: '1', return_snapshot: 'false' },
        )
        assert.deepStrictEqual(requests[1], [
          { name: 'regular_low', version: '2', return_snapshot: 'false' },
        ])
        assert.deepStrictEqual(
          yield* h.stores.auth
            .getKeys('app-state-sync-version', ['regular_low'])
            .pipe(Effect.orDie),
          { regular_low: yield* appState.state('regular_low') },
        )
      }),
    )

    it.effect('resyncs a collection the server says changed', () =>
      Effect.gen(function* () {
        const { h, appState } = yield* keyedScenario()
        yield* appState.write(
          AppState.patchFor(
            BOB_PN,
            ChatModification.Mute({ muted: true, until: Option.none() }),
            NOW_MS,
          ),
        )
        yield* h.server.send(
          node(
            'notification',
            {
              from: S_WHATSAPP_NET,
              id: 'SYNC-1',
              type: 'server_sync',
              t: String(NOW_S),
            },
            [node('collection', { name: 'regular_high', version: '1' })],
          ),
        )
        const event = yield* h.next('AppStateSync')
        assert.strictEqual(event.collection, 'regular_high')
        assert.deepStrictEqual(
          event.changes.map(change => change.action),
          [
            AppState.Action.Mute({
              jid: BOB_PN,
              muted: true,
              until: Option.none(),
            }),
          ],
        )
        yield* expectNode(h.server, isNoticeAck)
      }),
    )

    it.effect('downloads a patch whose mutations are on the CDN', () =>
      Effect.gen(function* () {
        const h = yield* scenario({ login: false })
        const appState = yield* attachAppState(h)
        yield* appState.write(archiveOf(BOB_PN, true))
        yield* seedKeyed(h, appState, {
          regular_low: yield* appState.state('regular_low'),
        })
        yield* appState.write(archiveOf(BOB_PN, false), { external: true })
        yield* h.server.loginSuccess({ lid: ME_LID })
        yield* h.nextState('Open')
        const event = yield* h.next('AppStateSync')
        assert.strictEqual(event.version, 2)
        assert.deepStrictEqual(
          event.changes.map(change => change.action),
          [AppState.Action.Archive({ jid: BOB_PN, archived: false })],
        )
        // Patches, not a snapshot, were asked for; the blob came from the CDN.
        assert.deepStrictEqual(
          (yield* appState.requests)[0]?.find(
            attrs => attrs.name === 'regular_low',
          ),
          { name: 'regular_low', version: '1', return_snapshot: 'false' },
        )
        assert.isAtLeast(
          (yield* h.cdn.requests).filter(request =>
            request.url.includes('/v/app-state/'),
          ).length,
          1,
        )
      }),
    )

    it.effect('publishes a chat change as a patch the server accepts', () =>
      Effect.gen(function* () {
        const { h, appState } = yield* keyedScenario()
        const lastMessages = [
          {
            key: { remoteJid: BOB_PN, fromMe: false, id: 'LAST-1' },
            timestamp: NOW_S,
          },
        ]
        yield* h.client.modifyChat(
          BOB_PN,
          ChatModification.Archive({ archived: true, lastMessages }),
        )
        const event = yield* h.next('AppStateSync')
        assert.strictEqual(event.collection, 'regular_low')
        assert.strictEqual(event.version, 1)
        assert.deepStrictEqual(
          event.changes.map(change => change.action),
          [AppState.Action.Archive({ jid: BOB_PN, archived: true })],
        )
        const published = yield* appState.published
        assert.lengthOf(published, 1)
        assert.strictEqual(published[0]?.name, 'regular_low')
        assert.strictEqual(published[0]?.version, 1)
        assert.deepStrictEqual(published[0]?.mutations[0]?.index, [
          'archive',
          BOB_PN,
        ])
        assert.deepStrictEqual(
          published[0]?.mutations[0]?.value.archiveChatAction?.messageRange
            ?.messages?.[0]?.key,
          { remoteJid: BOB_PN, fromMe: false, id: 'LAST-1' },
        )

        // A second change builds on the first; the server checks the chain.
        yield* h.client.modifyChat(
          BOB_PN,
          ChatModification.Pin({ pinned: true }),
        )
        const pinned = yield* h.next('AppStateSync')
        assert.strictEqual(pinned.version, 2)
        assert.strictEqual(yield* appState.version('regular_low'), 2)
        assert.deepStrictEqual(
          yield* h.stores.auth
            .getKeys('app-state-sync-version', ['regular_low'])
            .pipe(Effect.orDie),
          { regular_low: yield* appState.state('regular_low') },
        )
        // Each change synced its collection first (a one-collection query),
        // then sent the patch on top of the version it found.
        assert.deepStrictEqual(
          (yield* appState.published).map(patch => patch.version),
          [1, 2],
        )
        assert.deepStrictEqual(
          (yield* appState.requests)
            .filter(request => request[0]?.name === 'regular_low')
            .map(request => request[0]?.version),
          ['0', '0', '1', '1'],
        )
      }),
    )

    it.effect('refuses a chat change before the phone shared a key', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const error = yield* h.client
          .modifyChat(BOB_PN, ChatModification.Pin({ pinned: true }))
          .pipe(Effect.flip)
        assert.strictEqual(error.reason, 'Store')
        assert.lengthOf(yield* sentMatching(h.server, isSyncQuery), 0)
      }),
    )

    it.effect(
      'parks a collection whose key it lacks and asks the phone for it',
      () =>
        Effect.gen(function* () {
          const h = yield* scenario({ login: false })
          const appState = yield* attachAppState(h)
          yield* appState.write(archiveOf(BOB_PN, true))
          // This device holds a key, but not the one the account writes with.
          const stale = AppState.keyIdToString(Uint8Array.of(9, 9, 9))
          yield* h.stores.auth
            .setKeys({ 'app-state-sync-key': { [stale]: garbage(32) } })
            .pipe(Effect.orDie)
          const creds = yield* storedCreds(h.stores)
          yield* h.stores.auth
            .saveCreds({ ...creds, myAppStateKeyId: stale })
            .pipe(Effect.orDie)
          yield* h.server.loginSuccess({ lid: ME_LID })
          yield* h.nextState('Open')
          const phone = yield* attachPhone(h)

          // One request for the key, however many collections wait for it.
          const request = yield* expectNode(
            h.server,
            stanza =>
              stanza.tag === 'message' && stanza.attrs.category === 'peer',
          )
          const read = yield* phone.decryptIncoming(request)
          assert.strictEqual(
            read.message.protocolMessage?.type,
            ProtocolMessageType.APP_STATE_SYNC_KEY_REQUEST,
          )
          assert.deepStrictEqual(
            read.message.protocolMessage?.appStateSyncKeyRequest?.keyIds,
            [{ keyId: APP_KEY.id }],
          )
          assert.lengthOf(
            yield* sentMatching(
              h.server,
              stanza =>
                stanza.tag === 'message' && stanza.attrs.category === 'peer',
            ),
            1,
          )

          // The phone answers with the key: the parked collections sync.
          yield* sendPeerMessage(h, phone, appState.keyShare, 'KEY-1')
          const event = yield* h.next('AppStateSync')
          assert.strictEqual(event.collection, 'regular_low')
          assert.deepStrictEqual(
            event.changes.map(change => change.action),
            [AppState.Action.Archive({ jid: BOB_PN, archived: true })],
          )
          assert.strictEqual(
            (yield* storedCreds(h.stores)).myAppStateKeyId,
            appState.keyId,
          )
        }),
    )

    it.effect('ignores a key share that is not from our account', () =>
      Effect.gen(function* () {
        const h = yield* scenario()
        const appState = yield* attachAppState(h)
        yield* sendPeerMessage(h, h.peer, appState.keyShare, 'KEY-X')
        yield* expectNode(h.server, withId('receipt', 'KEY-X'))
        assert.deepStrictEqual(yield* repliesTo(h.server, 'KEY-X'), [
          'ack',
          'receipt:peer_msg',
        ])
        assert.isUndefined((yield* storedCreds(h.stores)).myAppStateKeyId)
        assert.deepStrictEqual(
          yield* h.stores.auth
            .getKeys('app-state-sync-key', [appState.keyId])
            .pipe(Effect.orDie),
          {},
        )
        assert.lengthOf(yield* sentMatching(h.server, isSyncQuery), 0)
      }),
    )

    it.effect('recovers from a diverged state with a snapshot', () =>
      Effect.gen(function* () {
        const h = yield* scenario({ login: false })
        const appState = yield* attachAppState(h)
        yield* appState.write(archiveOf(BOB_PN, true))
        yield* appState.write(archiveOf(BOB_LID, true))
        // The device believes it is at version 1, with a hash that is not.
        yield* seedKeyed(h, appState, {
          regular_low: { version: 1, hash: garbage(128), indexValueMap: {} },
        })
        yield* h.server.loginSuccess({ lid: ME_LID })
        yield* h.nextState('Open')
        const event = yield* h.next('AppStateSync')
        assert.strictEqual(event.collection, 'regular_low')
        assert.strictEqual(event.version, 2)
        assert.deepStrictEqual(
          event.changes.map(change => change.action),
          [
            AppState.Action.Archive({ jid: BOB_PN, archived: true }),
            AppState.Action.Archive({ jid: BOB_LID, archived: true }),
          ],
        )
        const forLow = (yield* appState.requests).map(request =>
          request.find(attrs => attrs.name === 'regular_low'),
        )
        assert.deepStrictEqual(forLow, [
          { name: 'regular_low', version: '1', return_snapshot: 'false' },
          { name: 'regular_low', version: '1', return_snapshot: 'true' },
        ])
        assert.deepStrictEqual(
          yield* h.stores.auth
            .getKeys('app-state-sync-version', ['regular_low'])
            .pipe(Effect.orDie),
          { regular_low: yield* appState.state('regular_low') },
        )
      }),
    )
  },
)
