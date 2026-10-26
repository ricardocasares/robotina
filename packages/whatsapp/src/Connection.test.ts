import {
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Scope,
  Stream,
  SubscriptionRef,
} from 'effect'
import { Base64 } from 'effect/encoding'
import { Socket } from 'effect/socket'
import { TestClock } from 'effect/testing'

import { assert, layer } from '@effect/vitest'

import { AuthCreds } from './AuthCreds'
import { AuthStore } from './AuthStore'
import { node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { withConfig } from './Config'
import type { WhatsAppConfigService } from './Config'
import {
  Connection,
  ConnectionError,
  IqError,
  webSocketUrl,
} from './Connection'
import { Curve, equals } from './Crypto'
import { ConnectionState, WhatsAppEvent } from './Events'
import { INITIAL_PREKEY_COUNT, MIN_PREKEY_COUNT } from './PreKeys'
import { make as makeFakeServer } from './testing/FakeServer'
import type { FakeServer, FakeServerOptions } from './testing/FakeServer'
import { makePair } from './testing/MemorySocket'
import { layerTestCrypto } from './testing/TestCrypto'

// ---------------------------------------------------------------------------
// Fixtures and harness
// ---------------------------------------------------------------------------

const ME = '15551234567:7@s.whatsapp.net'

class Fixtures extends Context.Service<
  Fixtures,
  { readonly fresh: AuthCreds; readonly loggedIn: AuthCreds }
>()('test/Connection/Fixtures') {
  /** Key generation is slow-ish, so the credentials are made once. */
  static readonly layer = Layer.effect(
    Fixtures,
    Effect.gen(function* () {
      const fresh = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
      const other = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
      const loggedIn: AuthCreds = {
        ...other,
        me: { id: ME, name: 'Test' },
        registered: true,
      }
      return { fresh, loggedIn }
    }),
  )
}

type Tag = WhatsAppEvent['_tag']

const isEvent =
  <T extends Tag>(tag: T) =>
  (event: WhatsAppEvent): event is Extract<WhatsAppEvent, { _tag: T }> =>
    event._tag === tag

interface Harness {
  readonly server: FakeServer
  readonly connection: Connection['Service']
  readonly store: AuthStore['Service']
  /** Takes events from the connection until one has the given tag. */
  readonly next: <T extends Tag>(
    tag: T,
  ) => Effect.Effect<Extract<WhatsAppEvent, { _tag: T }>>
  /** Takes events until a `ConnectionUpdate` into the given state. */
  readonly nextState: <T extends ConnectionState['_tag']>(
    tag: T,
  ) => Effect.Effect<Extract<ConnectionState, { _tag: T }>>
}

interface HarnessOptions {
  readonly creds?: AuthCreds
  readonly server?: FakeServerOptions
  readonly config?: Partial<WhatsAppConfigService>
  readonly scope?: Scope.Scope
}

const isState =
  <T extends ConnectionState['_tag']>(tag: T) =>
  (state: ConnectionState): state is Extract<ConnectionState, { _tag: T }> =>
    state._tag === tag

/**
 * A server, a store (seeded with `creds`) and a `Connection` that has
 * finished its handshake with it, plus a queue of the connection's events.
 */
const connect = Effect.fnUntraced(function* (options: HarnessOptions = {}) {
  const store = yield* AuthStore
  if (options.creds !== undefined) yield* store.saveCreds(options.creds)
  const server = yield* makeFakeServer(options.server)

  const build = Layer.build(
    Connection.layer.pipe(Layer.provide(server.socketLayer)),
  ).pipe(
    withConfig({ noiseRootPublicKey: server.rootPublicKey, ...options.config }),
  )
  const context =
    options.scope === undefined
      ? yield* build
      : yield* Effect.provideService(build, Scope.Scope, options.scope)
  const connection = Context.get(context, Connection)

  const events = yield* Queue.unbounded<WhatsAppEvent>()
  yield* connection.events.pipe(
    Stream.runForEach(event => Queue.offer(events, event)),
    Effect.forkScoped,
  )

  const next = Effect.fnUntraced(function* <T extends Tag>(tag: T) {
    while (true) {
      const event = yield* Queue.take(events)
      if (isEvent(tag)(event)) return event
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
  return { server, connection, store, next, nextState } satisfies Harness
})

const storedCreds = (store: AuthStore['Service']) =>
  store.creds.pipe(Effect.map(Option.getOrThrow), Effect.orDie)

const isPing = (stanza: BinaryNode): boolean =>
  stanza.tag === 'iq' && stanza.attrs.xmlns === 'w:p'

const isPassive = (stanza: BinaryNode): boolean =>
  stanza.tag === 'iq' && stanza.attrs.xmlns === 'passive'

const isPreKeyCount = (stanza: BinaryNode): boolean =>
  stanza.tag === 'iq' &&
  stanza.attrs.xmlns === 'encrypt' &&
  stanza.attrs.type === 'get'

const withStore = Effect.provide(AuthStore.layerMemory)

const TAG_PATTERN = /^\d+\.\d+-\d+$/

const closedWith = (code: number, reason: string) => ({ code, reason })

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Connection pairing',
  it => {
    it.effect('registers a fresh install and pairs it over QR', () =>
      Effect.gen(function* () {
        const { fresh } = yield* Fixtures
        const h = yield* connect({
          config: { qrTimeout: Duration.seconds(30) },
        })

        // The handshake carried a registration payload for brand-new credentials.
        const payload = yield* h.server.clientPayload
        const creds = yield* storedCreds(h.store)
        assert.strictEqual(payload.passive, false)
        assert.strictEqual(payload.pull, false)
        const pairing = payload.devicePairingData
        assert.isDefined(pairing)
        assert.isTrue(
          equals(
            pairing?.eIdent ?? new Uint8Array(0),
            creds.signedIdentityKey.publicKey,
          ),
        )
        assert.isFalse(
          equals(creds.noiseKey.publicKey, fresh.noiseKey.publicKey),
        )
        assert.isTrue(
          equals(
            yield* h.server.clientStaticPublicKey,
            creds.noiseKey.publicKey,
          ),
        )

        // The server offers refs; the connection shows the first one.
        yield* h.server.pairDevice(['r1', 'r2', 'r3'])
        const first = yield* h.next('QrCode')
        assert.isTrue(
          first.qr.startsWith('https://wa.me/settings/linked_devices#r1,'),
        )
        const pairingState = yield* SubscriptionRef.get(h.connection.state)
        assert.deepStrictEqual(
          pairingState,
          ConnectionState.Pairing({ qr: first.qr }),
        )

        // A QR lives for qrTimeout, then the next ref takes over.
        yield* TestClock.adjust(Duration.seconds(30))
        const second = yield* h.next('QrCode')
        assert.isTrue(
          second.qr.startsWith('https://wa.me/settings/linked_devices#r2,'),
        )

        // The phone confirms; the server checks the client's device signature.
        yield* h.server.completePairing({
          qr: second.qr,
          jid: ME,
          lid: '987654321@lid',
          platform: 'android',
        })
        const success = yield* h.next('PairingSuccess')
        assert.deepStrictEqual(success.me, { id: ME, lid: '987654321@lid' })

        // The server restarts the stream; the connection reports why it ended.
        assert.deepStrictEqual(
          yield* h.connection.closed,
          closedWith(515, 'restart required'),
        )
        assert.deepStrictEqual(
          yield* SubscriptionRef.get(h.connection.state),
          ConnectionState.Closed(closedWith(515, 'restart required')),
        )

        const paired = yield* storedCreds(h.store)
        assert.deepStrictEqual(paired.me, { id: ME, lid: '987654321@lid' })
        assert.strictEqual(paired.platform, 'android')
        assert.isTrue(paired.registered)
        assert.isDefined(paired.account)
        assert.isTrue(
          equals(
            paired.account?.accountSignatureKey ?? new Uint8Array(0),
            h.server.phone.accountKeyPair.publicKey,
          ),
        )
        assert.strictEqual(paired.account?.deviceSignature.length, 64)
        assert.strictEqual(paired.signalIdentities.length, 1)
        const identity = paired.signalIdentities[0]
        assert.deepStrictEqual(identity?.identifier, {
          name: '987654321@lid',
          deviceId: 0,
        })
        assert.strictEqual(identity?.identifierKey.length, 33)
        assert.strictEqual(identity?.identifierKey[0], 0x05)
      }).pipe(withStore),
    )

    it.effect('reconnects as a logged-in device after pairing', () =>
      Effect.gen(function* () {
        const first = yield* connect()
        yield* first.server.pairDevice(['r1'])
        const { qr } = yield* first.next('QrCode')
        yield* first.server.completePairing({
          qr,
          jid: ME,
          lid: '987654321@lid',
        })
        yield* first.connection.closed

        // The server restarted the stream; the same store now holds an identity.
        const second = yield* connect()
        const payload = yield* second.server.clientPayload
        assert.strictEqual(payload.passive, true)
        assert.strictEqual(payload.username, 15551234567n)
        assert.strictEqual(payload.device, 7)
        assert.isUndefined(payload.devicePairingData)

        yield* second.server.loginSuccess({ lid: '987654321@lid' })
        const open = yield* second.nextState('Open')
        assert.deepStrictEqual(open.me, { id: ME, lid: '987654321@lid' })
      }).pipe(withStore),
    )

    it.effect('gives up when the server runs out of refs', () =>
      Effect.gen(function* () {
        const h = yield* connect({
          config: { qrTimeout: Duration.seconds(30) },
        })
        yield* h.server.pairDevice(['only'])
        yield* h.next('QrCode')

        yield* TestClock.adjust(Duration.seconds(30))
        assert.deepStrictEqual(
          yield* h.connection.closed,
          closedWith(408, 'QR refs attempts ended'),
        )
      }).pipe(withStore),
    )

    it.effect('later refs rotate every 20 seconds', () =>
      Effect.gen(function* () {
        const h = yield* connect({
          config: { qrTimeout: Duration.seconds(60) },
        })
        yield* h.server.pairDevice(['a', 'b', 'c'])
        yield* h.next('QrCode')
        yield* TestClock.adjust(Duration.seconds(60))
        const second = yield* h.next('QrCode')
        assert.include(second.qr, '#b,')
        yield* TestClock.adjust(Duration.seconds(20))
        const third = yield* h.next('QrCode')
        assert.include(third.qr, '#c,')
      }).pipe(withStore),
    )

    it.effect(
      'rejects a pair-success the ADV secret does not authenticate',
      () =>
        Effect.gen(function* () {
          const h = yield* connect()
          yield* h.server.pairDevice(['r1'])
          const qr = (yield* h.next('QrCode')).qr
          // The phone signs with an ADV secret that is not ours.
          const parts = qr.split(',')
          parts[3] = Base64.encode(new Uint8Array(32).fill(7))
          const forged = parts.join(',')
          const pairing = yield* Effect.forkChild(
            h.server.completePairing({ qr: forged, jid: ME, lid: '1@lid' }),
          )

          const closed = yield* h.connection.closed
          assert.strictEqual(closed.code, 500)
          assert.include(closed.reason, 'InvalidHmac')
          yield* Fiber.interrupt(pairing)
        }).pipe(withStore),
    )
  },
)

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Connection login',
  it => {
    it.effect('logs in with the stored identity and goes active', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })

        const payload = yield* h.server.clientPayload
        assert.strictEqual(payload.passive, true)
        assert.strictEqual(payload.pull, true)
        assert.strictEqual(payload.username, 15551234567n)
        assert.strictEqual(payload.device, 7)
        assert.strictEqual(payload.lidDbMigrated, false)
        assert.isUndefined(payload.devicePairingData)

        yield* h.server.loginSuccess({ lid: '555@lid' })
        const open = yield* h.nextState('Open')
        assert.deepStrictEqual(open.me, {
          id: ME,
          name: 'Test',
          lid: '555@lid',
        })

        const stored = yield* storedCreds(h.store)
        assert.strictEqual(stored.me?.lid, '555@lid')
        assert.deepStrictEqual(
          yield* SubscriptionRef.get(h.connection.state),
          ConnectionState.Open({ me: open.me }),
        )
      }).pipe(withStore),
    )

    it.effect('reports Connecting and Handshaking before Open', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })

        yield* h.nextState('Connecting')
        yield* h.nextState('Handshaking')
        yield* h.server.loginSuccess({ lid: '1@lid' })
        yield* h.nextState('Open')
      }).pipe(withStore),
    )

    it.effect('uploads the initial 812 pre-keys when the server has none', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        yield* h.server.loginSuccess({ lid: '555@lid' })

        const passive = yield* h.server.expect(isPassive)
        assert.deepStrictEqual(passive.content, [node('active')])
        assert.strictEqual(passive.attrs.type, 'set')

        const countQuery = yield* h.server.expect(isPreKeyCount)
        assert.deepStrictEqual(countQuery.content, [node('count')])

        const uploaded = yield* h.server.uploadedPreKeys
        assert.strictEqual(uploaded.length, INITIAL_PREKEY_COUNT)
        assert.deepStrictEqual([uploaded[0]?.id, uploaded[811]?.id], [1, 812])

        const stored = yield* storedCreds(h.store)
        assert.strictEqual(stored.nextPreKeyId, 813)
        assert.strictEqual(stored.firstUnuploadedPreKeyId, 813)
        const keys = yield* h.store.getKeys('pre-key', ['1', '812', '813'])
        assert.deepStrictEqual(Object.keys(keys).sort(), ['1', '812'])
      }).pipe(withStore),
    )

    it.effect('tops up with 5 pre-keys when the server is running low', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({
          creds: loggedIn,
          server: { preKeyCount: 3 },
        })
        yield* h.server.loginSuccess({ lid: '555@lid' })
        yield* h.server.expect(isPassive)

        const uploaded = yield* h.server.uploadedPreKeys
        assert.strictEqual(uploaded.length, MIN_PREKEY_COUNT)
        assert.strictEqual((yield* storedCreds(h.store)).nextPreKeyId, 6)
      }).pipe(withStore),
    )

    it.effect('leaves the pre-keys alone when the server has plenty', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({
          creds: loggedIn,
          server: { preKeyCount: 40 },
        })
        yield* h.server.loginSuccess({ lid: '555@lid' })
        yield* h.server.expect(isPassive)

        assert.deepStrictEqual(yield* h.server.uploadedPreKeys, [])
        assert.strictEqual((yield* storedCreds(h.store)).nextPreKeyId, 1)
      }).pipe(withStore),
    )

    it.effect('keeps going active when the pre-key count never arrives', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({
          creds: loggedIn,
          server: { autoReply: false },
          config: { queryTimeout: Duration.seconds(10) },
        })
        // Silence on the count query; every other IQ is answered.
        yield* h.server.handle(isPassive, stanza =>
          Effect.succeed(
            Option.some(node('iq', { type: 'result', id: stanza.attrs.id })),
          ),
        )
        yield* h.server.loginSuccess({ lid: '555@lid' })
        yield* h.server.expect(isPreKeyCount)

        yield* TestClock.adjust(Duration.seconds(10))
        yield* h.server.expect(isPassive)
        assert.deepStrictEqual(yield* h.server.uploadedPreKeys, [])
      }).pipe(withStore),
    )

    it.effect('derives the server time offset from success', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        assert.strictEqual(yield* h.connection.serverTimeOffsetMs, 0)

        yield* h.server.loginSuccess({ lid: '1@lid', t: 1_700_000_100 })
        yield* h.nextState('Open')
        // The offset is the server's clock minus ours, here the (frozen) test clock.
        const now = yield* Clock.currentTimeMillis
        assert.strictEqual(
          yield* h.connection.serverTimeOffsetMs,
          1_700_000_100_000 - now,
        )
      }).pipe(withStore),
    )
  },
)

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Connection queries',
  it => {
    const echo = (stanza: BinaryNode) => stanza.attrs.xmlns === 'test:echo'

    it.effect('matches a reply by id and keeps it off the nodes stream', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        yield* h.server.handle(echo, stanza =>
          Effect.succeed(
            Option.some(
              node(
                'iq',
                { type: 'result', id: stanza.attrs.id, from: 's.whatsapp.net' },
                [node('pong', { n: '1' })],
              ),
            ),
          ),
        )
        const seen = yield* Queue.unbounded<BinaryNode>()
        yield* h.connection.nodes.pipe(
          Stream.runForEach(stanza => Queue.offer(seen, stanza)),
          Effect.forkScoped({ startImmediately: true }),
        )

        const reply = yield* h.connection.query(
          node(
            'iq',
            { to: 's.whatsapp.net', type: 'get', xmlns: 'test:echo' },
            [node('ping')],
          ),
        )
        assert.deepStrictEqual(reply.content, [node('pong', { n: '1' })])
        assert.match(reply.attrs.id ?? '', TAG_PATTERN)

        // Only the unrelated stanza is published.
        yield* h.server.send(
          node('message', { id: 'm1', from: 'a@s.whatsapp.net' }),
        )
        const published = yield* Queue.take(seen)
        assert.strictEqual(published.tag, 'message')
      }).pipe(withStore),
    )

    it.effect('keeps an id the caller chose', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        yield* h.server.handle(echo, stanza =>
          Effect.succeed(
            Option.some(node('iq', { type: 'result', id: stanza.attrs.id })),
          ),
        )

        const reply = yield* h.connection.query(
          node('iq', { id: 'mine-1', type: 'get', xmlns: 'test:echo' }),
        )
        assert.strictEqual(reply.attrs.id, 'mine-1')
      }).pipe(withStore),
    )

    it.effect('fails with IqError when the reply carries an <error>', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        yield* h.server.handle(echo, stanza =>
          Effect.succeed(
            Option.some(
              node('iq', { type: 'error', id: stanza.attrs.id }, [
                node('error', { code: '404', text: 'item-not-found' }),
              ]),
            ),
          ),
        )

        const error = yield* Effect.flip(
          h.connection.query(node('iq', { type: 'get', xmlns: 'test:echo' })),
        )
        assert.instanceOf(error, IqError)
        if (error instanceof IqError) {
          assert.strictEqual(error.code, 404)
          assert.strictEqual(error.text, 'item-not-found')
          assert.strictEqual(error.node.tag, 'iq')
        }
      }).pipe(withStore),
    )

    it.effect('times out when nobody answers', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        yield* h.server.handle(echo, () => Effect.succeed(Option.none()))

        const query = yield* Effect.forkChild(
          Effect.flip(
            h.connection.query(
              node('iq', { type: 'get', xmlns: 'test:echo' }),
              {
                timeout: Duration.seconds(5),
              },
            ),
          ),
        )
        yield* h.server.expect(echo)
        yield* TestClock.adjust(Duration.seconds(5))

        const error = yield* Fiber.join(query)
        assert.instanceOf(error, ConnectionError)
        if (error instanceof ConnectionError) {
          assert.strictEqual(error.reason, 'Timeout')
        }
      }).pipe(withStore),
    )

    it.effect('uses WhatsAppConfig.queryTimeout by default', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({
          creds: loggedIn,
          config: { queryTimeout: Duration.seconds(7) },
        })
        yield* h.server.handle(echo, () => Effect.succeed(Option.none()))

        const query = yield* Effect.forkChild(
          Effect.flip(
            h.connection.query(node('iq', { type: 'get', xmlns: 'test:echo' })),
          ),
        )
        yield* h.server.expect(echo)
        yield* TestClock.adjust(Duration.seconds(6))
        assert.isUndefined(query.pollUnsafe())
        yield* TestClock.adjust(Duration.seconds(1))
        const error = yield* Fiber.join(query)
        assert.strictEqual(
          error instanceof ConnectionError && error.reason,
          'Timeout',
        )
      }).pipe(withStore),
    )

    it.effect('generates tags with a per-connection prefix and a counter', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        const a = yield* h.connection.generateMessageTag
        const b = yield* h.connection.generateMessageTag
        assert.match(a, TAG_PATTERN)
        const [prefixA, counterA] = a.split('-')
        const [prefixB, counterB] = b.split('-')
        assert.strictEqual(prefixA, prefixB)
        assert.strictEqual(Number(counterB), Number(counterA) + 1)
      }).pipe(withStore),
    )

    it.effect('answers the server pinging us', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        yield* h.server.send(
          node('iq', {
            from: 's.whatsapp.net',
            type: 'get',
            xmlns: 'urn:xmpp:ping',
            id: 'srv-1',
          }),
        )

        const pong = yield* h.server.expect(
          stanza => stanza.tag === 'iq' && stanza.attrs.id === 'srv-1',
        )
        assert.strictEqual(pong.attrs.type, 'result')
        assert.strictEqual(pong.attrs.to, 's.whatsapp.net')
      }).pipe(withStore),
    )
  },
)

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Connection keep-alive',
  it => {
    it.effect('pings every keepAliveInterval and stays up while answered', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({
          creds: loggedIn,
          config: { keepAliveInterval: Duration.seconds(30) },
        })

        yield* TestClock.adjust(Duration.seconds(30))
        const first = yield* h.server.expect(isPing)
        assert.strictEqual(first.attrs.to, 's.whatsapp.net')
        assert.strictEqual(first.attrs.type, 'get')
        assert.deepStrictEqual(first.content, [node('ping')])
        assert.match(first.attrs.id ?? '', TAG_PATTERN)

        yield* TestClock.adjust(Duration.seconds(30))
        yield* h.server.expect(isPing)
        yield* TestClock.adjust(Duration.seconds(30))
        yield* h.server.expect(isPing)

        const state = yield* SubscriptionRef.get(h.connection.state)
        assert.notStrictEqual(state._tag, 'Closed')
      }).pipe(withStore),
    )

    it.effect('closes with 408 after silence', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({
          creds: loggedIn,
          server: { autoReply: false },
          config: { keepAliveInterval: Duration.seconds(30) },
        })

        yield* TestClock.adjust(Duration.seconds(30))
        yield* h.server.expect(isPing)
        // Nobody answered: 60s of silence is more than 30s + 5s.
        yield* TestClock.adjust(Duration.seconds(30))

        assert.deepStrictEqual(
          yield* h.connection.closed,
          closedWith(408, 'connection lost'),
        )
      }).pipe(withStore),
    )

    it.effect('tolerates silence up to the interval plus 5 seconds', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({
          creds: loggedIn,
          server: { autoReply: false },
          config: { keepAliveInterval: Duration.seconds(30) },
        })

        yield* TestClock.adjust(Duration.seconds(30))
        yield* h.server.expect(isPing)
        // Any traffic counts as a sign of life, not only ping replies.
        yield* h.server.send(node('ib', {}, [node('dirty', { type: 'x' })]))
        yield* TestClock.adjust(Duration.seconds(30))

        const state = yield* SubscriptionRef.get(h.connection.state)
        assert.notStrictEqual(state._tag, 'Closed')
      }).pipe(withStore),
    )
  },
)

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Connection endings',
  it => {
    interface Ending {
      readonly name: string
      readonly trigger: (server: FakeServer) => Effect.Effect<void>
      readonly expected: { readonly code: number; readonly reason: string }
    }
    const endings: ReadonlyArray<Ending> = [
      {
        name: 'a stream error',
        trigger: server => server.streamError(401),
        expected: closedWith(401, 'unknown'),
      },
      {
        name: 'a stream error naming a cause',
        trigger: server => server.streamError(440, 'conflict'),
        expected: closedWith(440, 'conflict'),
      },
      {
        name: 'a stream error without a code',
        trigger: server =>
          server.send(node('stream:error', {}, [node('conflict')])),
        expected: closedWith(440, 'conflict'),
      },
      {
        name: 'a restart request',
        trigger: server => server.streamError(515),
        expected: closedWith(515, 'restart required'),
      },
      {
        name: 'a failure stanza',
        trigger: server => server.failure(403),
        expected: closedWith(403, 'connection failure'),
      },
      {
        name: 'a failure stanza without a reason',
        trigger: server => server.send(node('failure')),
        expected: closedWith(500, 'connection failure'),
      },
      {
        name: 'the end of the stream',
        trigger: server => server.send(node('xmlstreamend')),
        expected: closedWith(428, 'connection terminated by server'),
      },
      {
        name: 'a webclient downgrade',
        trigger: server =>
          server.send(node('ib', {}, [node('downgrade_webclient')])),
        expected: closedWith(411, 'multi-device beta not joined'),
      },
      {
        name: 'the server closing the socket',
        trigger: server => server.close(),
        expected: closedWith(428, 'socket closed'),
      },
      {
        name: 'the server closing the socket with a code',
        trigger: server => server.close(4001),
        expected: closedWith(4001, 'socket closed'),
      },
    ]

    for (const ending of endings) {
      it.effect(`ends with ${ending.expected.code} on ${ending.name}`, () =>
        Effect.gen(function* () {
          const { loggedIn } = yield* Fixtures
          const h = yield* connect({ creds: loggedIn })

          yield* ending.trigger(h.server)

          assert.deepStrictEqual(yield* h.connection.closed, ending.expected)
          assert.deepStrictEqual(
            yield* SubscriptionRef.get(h.connection.state),
            ConnectionState.Closed(ending.expected),
          )
          const last = yield* h.nextState('Closed')
          assert.deepStrictEqual(last, ConnectionState.Closed(ending.expected))
        }).pipe(withStore),
      )
    }

    it.effect('send and query fail after the connection closed', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        yield* h.server.streamError(401)
        yield* h.connection.closed

        const sent = yield* Effect.flip(h.connection.send(node('presence')))
        assert.strictEqual(sent.reason, 'Closed')
        assert.strictEqual(sent.code, 401)
        const queried = yield* Effect.flip(
          h.connection.query(node('iq', { type: 'get', xmlns: 'x' })),
        )
        assert.instanceOf(queried, ConnectionError)
        assert.strictEqual(
          queried instanceof ConnectionError && queried.reason,
          'Closed',
        )
      }).pipe(withStore),
    )

    it.effect(
      'queries waiting for a reply fail when the connection closes',
      () =>
        Effect.gen(function* () {
          const { loggedIn } = yield* Fixtures
          const h = yield* connect({ creds: loggedIn })
          yield* h.server.handle(
            stanza => stanza.attrs.xmlns === 'test:silent',
            () => Effect.succeed(Option.none()),
          )

          const query = yield* Effect.forkChild(
            Effect.flip(
              h.connection.query(
                node('iq', { type: 'get', xmlns: 'test:silent' }),
              ),
            ),
          )
          yield* h.server.expect(stanza => stanza.attrs.xmlns === 'test:silent')
          yield* h.server.close()

          const error = yield* Fiber.join(query)
          assert.instanceOf(error, ConnectionError)
          if (error instanceof ConnectionError) {
            assert.strictEqual(error.reason, 'Closed')
            assert.strictEqual(error.code, 428)
          }
        }).pipe(withStore),
    )

    it.effect(
      'nodes delivers what arrived before the end, then completes',
      () =>
        Effect.gen(function* () {
          const { loggedIn } = yield* Fixtures
          const h = yield* connect({ creds: loggedIn })
          const collected = yield* Effect.forkChild(
            Stream.runCollect(h.connection.nodes),
            { startImmediately: true },
          )

          yield* h.server.send(node('message', { id: 'm1' }))
          yield* h.server.send(node('receipt', { id: 'r1' }))
          yield* h.server.send(node('xmlstreamend'))

          const nodes = yield* Fiber.join(collected)
          assert.deepStrictEqual(
            nodes.map(stanza => stanza.tag),
            ['message', 'receipt'],
          )
          // A subscriber that arrives afterwards sees an already finished stream.
          assert.deepStrictEqual(
            yield* Stream.runCollect(h.connection.nodes),
            [],
          )
        }).pipe(withStore),
    )

    it.effect('events replays history to late subscribers and then ends', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        yield* h.server.failure(401)
        yield* h.connection.closed

        const events = yield* Stream.runCollect(h.connection.events)
        const states = events.flatMap(event =>
          event._tag === 'ConnectionUpdate' ? [event.state._tag] : [],
        )
        assert.deepStrictEqual(states, ['Connecting', 'Handshaking', 'Closed'])
      }).pipe(withStore),
    )

    it.effect('close() ends the connection and is idempotent', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })

        yield* h.connection.close
        yield* h.connection.close
        assert.deepStrictEqual(
          yield* h.connection.closed,
          closedWith(428, 'closed by client'),
        )
        // The first reason wins over the socket error that follows.
        yield* h.server.close()
        assert.deepStrictEqual(
          yield* h.connection.closed,
          closedWith(428, 'closed by client'),
        )
      }).pipe(withStore),
    )

    it.effect('releasing the layer scope ends the connection', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const scope = yield* Scope.make()
        const h = yield* connect({ creds: loggedIn, scope })

        yield* Scope.close(scope, Exit.void)

        assert.deepStrictEqual(
          yield* h.connection.closed,
          closedWith(428, 'connection released'),
        )
      }).pipe(withStore),
    )
  },
)

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Connection routing and housekeeping',
  it => {
    it.effect('sends stored routing info in the intro header', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        yield* connect({
          creds: { ...loggedIn, routingInfo: Uint8Array.of(9, 8, 7) },
        }).pipe(
          Effect.flatMap(h => h.server.routingInfo),
          Effect.map(info =>
            assert.deepStrictEqual(
              Option.map(info, bytes => Array.from(bytes)),
              Option.some([9, 8, 7]),
            ),
          ),
        )
      }).pipe(withStore),
    )

    it.effect('sends no routing header without routing info', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        assert.isTrue(Option.isNone(yield* h.server.routingInfo))
      }).pipe(withStore),
    )

    it.effect('persists routing info from an edge_routing notice', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })

        yield* h.server.send(
          node('ib', {}, [
            node('edge_routing', {}, [
              node('routing_info', {}, Uint8Array.of(1, 2, 3)),
            ]),
          ]),
        )
        yield* h.next('CredsUpdate')

        const stored = yield* storedCreds(h.store)
        assert.deepStrictEqual(Array.from(stored.routingInfo ?? []), [1, 2, 3])
      }).pipe(withStore),
    )

    it.effect('answers offline_preview with an offline batch request', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })

        yield* h.server.send(
          node('ib', {}, [node('offline_preview', { message: '3' })]),
        )
        const batch = yield* h.server.expect(stanza => stanza.tag === 'ib')
        assert.deepStrictEqual(batch.content, [
          node('offline_batch', { count: '100' }),
        ])
      }).pipe(withStore),
    )

    it.effect('publishes other ib stanzas on nodes', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const h = yield* connect({ creds: loggedIn })
        const first = yield* Effect.forkChild(
          Stream.runHead(h.connection.nodes),
          { startImmediately: true },
        )

        yield* h.server.send(
          node('ib', {}, [node('dirty', { type: 'groups' })]),
        )
        const stanza = yield* Fiber.join(first)
        assert.strictEqual(Option.getOrUndefined(stanza)?.tag, 'ib')
      }).pipe(withStore),
    )
  },
)

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Connection handshake failures',
  it => {
    it.effect('fails the layer when the server is not trusted', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const store = yield* AuthStore
        yield* store.saveCreds(loggedIn)
        const server = yield* makeFakeServer()
        const stranger = yield* makeFakeServer()

        const error = yield* Layer.build(
          Connection.layer.pipe(Layer.provide(server.socketLayer)),
        ).pipe(
          withConfig({ noiseRootPublicKey: stranger.rootPublicKey }),
          Effect.flip,
        )
        assert.strictEqual(error.reason, 'Noise')
      }).pipe(withStore),
    )

    it.effect('fails the layer when the server never answers', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const store = yield* AuthStore
        yield* store.saveCreds(loggedIn)
        const pair = yield* makePair

        const build = yield* Effect.forkChild(
          Layer.build(
            Connection.layer.pipe(
              Layer.provide(Layer.succeed(Socket.Socket, pair.client)),
            ),
          ).pipe(
            withConfig({ connectTimeout: Duration.seconds(20) }),
            Effect.flip,
          ),
        )
        yield* TestClock.adjust(Duration.seconds(20))

        const error = yield* Fiber.join(build)
        assert.strictEqual(error.reason, 'Timeout')
      }).pipe(withStore),
    )

    it.effect('fails the layer when the socket cannot be opened', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const store = yield* AuthStore
        yield* store.saveCreds(loggedIn)
        const pair = yield* makePair
        yield* pair.close(1006)

        const error = yield* Layer.build(
          Connection.layer.pipe(
            Layer.provide(Layer.succeed(Socket.Socket, pair.client)),
          ),
        ).pipe(Effect.flip)
        assert.strictEqual(error.reason, 'Socket')
      }).pipe(withStore),
    )

    it.effect('refuses stored credentials whose identity is not a JID', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const store = yield* AuthStore
        yield* store.saveCreds({ ...loggedIn, me: { id: 'not-a-jid' } })
        const server = yield* makeFakeServer()

        const error = yield* Layer.build(
          Connection.layer.pipe(Layer.provide(server.socketLayer)),
        ).pipe(
          withConfig({ noiseRootPublicKey: server.rootPublicKey }),
          Effect.flip,
        )
        assert.strictEqual(error.reason, 'Protocol')
      }).pipe(withStore),
    )
  },
)

// ---------------------------------------------------------------------------
// WebSocket layer
// ---------------------------------------------------------------------------

layer(Fixtures.layer.pipe(Layer.provideMerge(layerTestCrypto)))(
  'Connection.layerWebSocket',
  it => {
    it.effect('adds the stored routing info to the URL as ED', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const store = yield* AuthStore
        yield* store.saveCreds({
          ...loggedIn,
          routingInfo: Uint8Array.of(1, 2, 3),
        })
        const urls: Array<string> = []
        const constructor = Layer.succeed(
          Socket.WebSocketConstructor,
          (url: string) => {
            urls.push(url)
            return closedWebSocket
          },
        )

        const error = yield* Layer.build(
          Connection.layerWebSocket.pipe(Layer.provide(constructor)),
        ).pipe(withConfig({ url: 'wss://example.test/ws/chat' }), Effect.flip)

        assert.deepStrictEqual(urls, ['wss://example.test/ws/chat?ED=AQID'])
        assert.strictEqual(error.reason, 'Socket')
      }).pipe(withStore),
    )

    it.effect('uses the configured URL as is without routing info', () =>
      Effect.gen(function* () {
        const { loggedIn } = yield* Fixtures
        const store = yield* AuthStore
        yield* store.saveCreds(loggedIn)
        const urls: Array<string> = []
        const constructor = Layer.succeed(
          Socket.WebSocketConstructor,
          (url: string) => {
            urls.push(url)
            return closedWebSocket
          },
        )

        yield* Layer.build(
          Connection.layerWebSocket.pipe(Layer.provide(constructor)),
        ).pipe(withConfig({ url: 'wss://example.test/ws/chat' }), Effect.flip)
        assert.deepStrictEqual(urls, ['wss://example.test/ws/chat'])
      }).pipe(withStore),
    )
  },
)

/** A WebSocket that is already closed, so dialing it fails right away. */
const closedWebSocket: Socket.WebSocketLike = {
  readyState: 3,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  close: () => undefined,
  send: () => undefined,
}

layer(layerTestCrypto)('webSocketUrl', it => {
  it.effect('returns the base URL when there is no routing info', () =>
    Effect.sync(() => {
      assert.strictEqual(
        webSocketUrl('wss://web.whatsapp.com/ws/chat'),
        'wss://web.whatsapp.com/ws/chat',
      )
    }),
  )

  it.effect('appends ED as unpadded base64url', () =>
    Effect.sync(() => {
      assert.strictEqual(
        webSocketUrl(
          'wss://web.whatsapp.com/ws/chat',
          Uint8Array.of(0xfb, 0xff, 0xfe, 0x01),
        ),
        'wss://web.whatsapp.com/ws/chat?ED=-__-AQ',
      )
    }),
  )

  it.effect('keeps existing query parameters', () =>
    Effect.sync(() => {
      assert.strictEqual(
        webSocketUrl('wss://example.test/ws?x=1', Uint8Array.of(1, 2, 3)),
        'wss://example.test/ws?x=1&ED=AQID',
      )
    }),
  )

  it.effect('replaces an ED parameter that is already there', () =>
    Effect.sync(() => {
      assert.strictEqual(
        webSocketUrl('wss://example.test/ws?ED=old', Uint8Array.of(1, 2, 3)),
        'wss://example.test/ws?ED=AQID',
      )
    }),
  )
})
