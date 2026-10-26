import {
  Context,
  Duration,
  Effect,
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

import { AuthCreds } from './AuthCreds'
import type { MessageKey } from './AuthCreds'
import { AuthStore } from './AuthStore'
import { allChildren, child, childUInt, children, node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { withConfig } from './Config'
import type { WhatsAppConfigService } from './Config'
import { Connection } from './Connection'
import { Curve, equals } from './Crypto'
import { ConnectionState, WhatsAppEvent } from './Events'
import { MessageStore } from './MessageStore'
import type { StoredMessage } from './MessageStore'
import { encodeDeviceIdentity, reactionMessage, textMessage } from './Messages'
import { SignalRepository } from './SignalRepository'
import { SendError, WhatsAppClient } from './WhatsAppClient'
import {
  Message,
  WebMessageInfoStatus,
  WebMessageInfoStubType,
} from './proto/Message'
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
 * The whole stack on top of `server`: `Connection`, `SignalRepository` and the
 * client, sharing `stores`, plus a queue of the client's events.
 */
const startClient = Effect.fnUntraced(function* (
  server: FakeServer,
  stores: Stores,
  config: Partial<WhatsAppConfigService> = {},
) {
  const context = yield* Layer.build(
    WhatsAppClient.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Connection.layer.pipe(Layer.provide(server.socketLayer)),
          SignalRepository.layer,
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
  return { server, client, stores, next, nextState } satisfies Harness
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
  const stores = yield* makeStores(loggedIn)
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
  },
)
