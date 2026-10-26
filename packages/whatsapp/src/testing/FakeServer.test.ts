import { Cause, Effect, Exit, Fiber, Option, Stream } from 'effect'
import { Socket } from 'effect/socket'
import { TestClock } from 'effect/testing'

import { assert, layer } from '@effect/vitest'

import { AuthCreds } from '../AuthCreds'
import * as BinaryCodec from '../BinaryCodec'
import { node } from '../BinaryNode'
import type { BinaryNode } from '../BinaryNode'
import { Curve, equals } from '../Crypto'
import { makeEncoder } from '../FrameCodec'
import { Noise } from '../Noise'
import type { NoiseTransport } from '../Noise'
import { uploadNode } from '../PreKeys'
import { makeFrameSource } from '../internal/frameSource'
import { ClientPayload } from '../proto/ClientPayload'
import { make } from './FakeServer'
import type { FakeServer } from './FakeServer'
import { layerTestCrypto } from './TestCrypto'

/**
 * A bare-bones client: the Noise initiator over the server's socket, with
 * helpers to send and receive binary nodes. `Connection` has its own tests.
 */
interface Client {
  readonly staticPublicKey: Uint8Array
  readonly send: (stanza: BinaryNode) => Effect.Effect<void>
  readonly receive: Effect.Effect<BinaryNode>
  readonly transport: NoiseTransport
  readonly receiveRaw: Effect.Effect<Uint8Array, Socket.SocketError, never>
}

const connectClient = Effect.fnUntraced(function* (
  server: FakeServer,
  options: {
    readonly payload?: ClientPayload
    readonly routingInfo?: Uint8Array
  } = {},
) {
  const socket = yield* Socket.Socket.pipe(Effect.provide(server.socketLayer))
  const pull = yield* Socket.readerBytes(socket)
  const writer = yield* socket.writer
  const keys = yield* Curve.generateKeyPair()
  const noise = yield* Noise.initiator({
    staticKeyPair: keys,
    rootPublicKey: server.rootPublicKey,
  })
  const encoder = makeEncoder({ routingInfo: options.routingInfo })
  const frames = makeFrameSource(pull)

  yield* writer.write(encoder.encode(noise.clientHello))
  const serverHello = yield* frames.next
  const { clientFinish, transport } = yield* noise.processServerHello(
    serverHello,
    ClientPayload.encode(options.payload ?? { passive: true }),
  )
  yield* writer.write(encoder.encode(clientFinish))

  const receive = frames.next.pipe(
    Effect.flatMap(frame => Effect.fromResult(transport.decrypt(frame))),
    Effect.flatMap(BinaryCodec.decode),
    Effect.orDie,
  )
  return {
    staticPublicKey: keys.publicKey,
    transport,
    receive,
    receiveRaw: frames.next,
    send: stanza =>
      writer
        .write(encoder.encode(transport.encrypt(BinaryCodec.encode(stanza))))
        .pipe(Effect.orDie),
  } satisfies Client
})

const ping = node(
  'iq',
  { id: 'p1', to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' },
  [node('ping')],
)

const isTag =
  (tag: string) =>
  (stanza: BinaryNode): boolean =>
    stanza.tag === tag

layer(layerTestCrypto)('FakeServer handshake', it => {
  it.effect('completes the Noise handshake and reports what it saw', () =>
    Effect.gen(function* () {
      const server = yield* make()
      const client = yield* connectClient(server, {
        payload: { passive: true, username: 15551234567n, device: 7 },
      })

      const payload = yield* server.clientPayload
      assert.strictEqual(payload.passive, true)
      assert.strictEqual(payload.username, 15551234567n)
      assert.strictEqual(payload.device, 7)
      const seen = yield* server.clientStaticPublicKey
      assert.isTrue(equals(seen, client.staticPublicKey))
      assert.isTrue(Option.isNone(yield* server.routingInfo))
    }),
  )

  it.effect('reports the routing info of the intro header', () =>
    Effect.gen(function* () {
      const server = yield* make()
      const routingInfo = Uint8Array.of(1, 2, 3, 4, 5)
      yield* connectClient(server, { routingInfo })

      const seen = yield* server.routingInfo
      assert.isTrue(Option.isSome(seen))
      assert.deepStrictEqual(
        Option.map(seen, bytes => Array.from(bytes)),
        Option.some([1, 2, 3, 4, 5]),
      )
    }),
  )

  it.effect('a client that trusts another root rejects the server', () =>
    Effect.gen(function* () {
      const server = yield* make()
      const other = yield* make()
      const socket = yield* Socket.Socket.pipe(
        Effect.provide(server.socketLayer),
      )
      const pull = yield* Socket.readerBytes(socket)
      const writer = yield* socket.writer
      const noise = yield* Noise.initiator({
        staticKeyPair: yield* Curve.generateKeyPair(),
        rootPublicKey: other.rootPublicKey,
      })
      const encoder = makeEncoder()
      const frames = makeFrameSource(pull)
      yield* writer.write(encoder.encode(noise.clientHello))
      const serverHello = yield* frames.next

      const exit = yield* Effect.exit(
        noise.processServerHello(serverHello, new Uint8Array(0)),
      )
      assert.isTrue(Exit.isFailure(exit))
    }),
  )
})

layer(layerTestCrypto)('FakeServer traffic', it => {
  it.effect('answers the routine IQs like the real server', () =>
    Effect.gen(function* () {
      const server = yield* make({ preKeyCount: 9 })
      const client = yield* connectClient(server)

      yield* client.send(ping)
      const pong = yield* client.receive
      assert.strictEqual(pong.tag, 'iq')
      assert.strictEqual(pong.attrs.type, 'result')
      assert.strictEqual(pong.attrs.id, 'p1')
      assert.strictEqual(pong.attrs.from, 's.whatsapp.net')

      yield* client.send(
        node(
          'iq',
          { id: 'c1', to: 's.whatsapp.net', type: 'get', xmlns: 'encrypt' },
          [node('count')],
        ),
      )
      const count = yield* client.receive
      assert.strictEqual(count.attrs.id, 'c1')
      assert.deepStrictEqual(count.content, [node('count', { value: '9' })])
    }),
  )

  it.effect('records pre-key uploads and acknowledges them', () =>
    Effect.gen(function* () {
      const server = yield* make()
      const client = yield* connectClient(server)
      const keys = [
        { id: 1, keyPair: yield* Curve.generateKeyPair() },
        { id: 70_000, keyPair: yield* Curve.generateKeyPair() },
      ]
      const creds = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
      const upload = uploadNode(creds, keys)

      yield* client.send({ ...upload, attrs: { ...upload.attrs, id: 'u1' } })
      const ack = yield* client.receive
      assert.strictEqual(ack.attrs.id, 'u1')

      const uploaded = yield* server.uploadedPreKeys
      assert.deepStrictEqual(
        uploaded.map(key => key.id),
        [1, 70_000],
      )
      assert.isTrue(equals(uploaded[1]!.publicKey, keys[1]!.keyPair.publicKey))
    }),
  )

  it.effect('autoReply: false leaves every stanza unanswered', () =>
    Effect.gen(function* () {
      const server = yield* make({ autoReply: false })
      const client = yield* connectClient(server)

      yield* client.send(ping)
      const arrived = yield* server.expect(isTag('iq'))
      assert.strictEqual(arrived.attrs.id, 'p1')

      // Nothing was sent back: the next thing the client reads is what we send.
      yield* server.send(node('ib'))
      assert.strictEqual((yield* client.receive).tag, 'ib')
    }),
  )

  it.effect('handle() overrides the defaults and consumes the stanza', () =>
    Effect.gen(function* () {
      const server = yield* make()
      const client = yield* connectClient(server)
      yield* server.handle(
        stanza => stanza.attrs.xmlns === 'w:p',
        stanza =>
          Effect.succeed(
            Option.some(node('iq', { id: stanza.attrs.id, type: 'error' })),
          ),
      )

      yield* client.send(ping)
      assert.strictEqual((yield* client.receive).attrs.type, 'error')

      const unhandled = yield* Effect.forkChild(Stream.runHead(server.nodes), {
        startImmediately: true,
      })
      yield* client.send(node('message', { id: 'm1' }))
      const first = yield* Fiber.await(unhandled)
      assert.isTrue(Exit.isSuccess(first))
      if (Exit.isSuccess(first)) {
        assert.strictEqual(Option.getOrUndefined(first.value)?.attrs.id, 'm1')
      }
    }),
  )

  it.effect('expect() hands out matches and keeps the rest for later', () =>
    Effect.gen(function* () {
      const server = yield* make()
      const client = yield* connectClient(server)

      yield* client.send(node('message', { id: 'a' }))
      yield* client.send(node('receipt', { id: 'b' }))
      yield* client.send(node('message', { id: 'c' }))

      const receipt = yield* server.expect(isTag('receipt'))
      assert.strictEqual(receipt.attrs.id, 'b')
      const first = yield* server.expect(isTag('message'))
      const second = yield* server.expect(isTag('message'))
      assert.deepStrictEqual([first.attrs.id, second.attrs.id], ['a', 'c'])

      const all = yield* server.sent
      assert.deepStrictEqual(
        all.map(stanza => stanza.attrs.id),
        ['a', 'b', 'c'],
      )
    }),
  )

  it.effect('expect() waits for a stanza that has not arrived yet', () =>
    Effect.gen(function* () {
      const server = yield* make()
      const client = yield* connectClient(server)

      const waiting = yield* Effect.forkChild(server.expect(isTag('presence')))
      yield* client.send(node('presence', { type: 'available' }))
      const arrived = yield* Fiber.await(waiting)
      assert.isTrue(Exit.isSuccess(arrived))
    }),
  )

  it.effect(
    'expect() with a timeout dies and lists the unclaimed stanzas',
    () =>
      Effect.gen(function* () {
        const server = yield* make()
        const client = yield* connectClient(server)
        yield* client.send(node('message', { id: 'stray' }))
        yield* client.send(node('receipt', { id: 'wanted' }))
        yield* server.expect(isTag('receipt'))

        const timedOut = yield* Effect.forkChild(
          server.expect(isTag('call'), '5 seconds').pipe(Effect.exit),
        )
        yield* TestClock.adjust('5 seconds')
        const exit = yield* Fiber.await(timedOut)
        assert.isTrue(Exit.isSuccess(exit) && Exit.isFailure(exit.value))
        if (Exit.isSuccess(exit) && Exit.isFailure(exit.value)) {
          assert.isTrue(Cause.hasDies(exit.value.cause))
          assert.include(Cause.pretty(exit.value.cause), 'stray')
        }
      }),
  )

  it.effect('close() fails the client with the close code', () =>
    Effect.gen(function* () {
      const server = yield* make()
      const client = yield* connectClient(server)

      yield* server.close(4001)
      const exit = yield* Effect.exit(client.receiveRaw)
      assert.isTrue(Exit.isFailure(exit))
      if (Exit.isFailure(exit)) {
        const error = Cause.findErrorOption(exit.cause)
        assert.isTrue(Option.isSome(error))
        if (Option.isSome(error)) {
          assert.strictEqual(error.value.reason._tag, 'SocketCloseError')
        }
      }
    }),
  )

  it.effect('frames sent before a close are still delivered', () =>
    Effect.gen(function* () {
      const server = yield* make()
      const client = yield* connectClient(server)

      yield* server.streamError(515, 'restart')
      yield* server.failure(401)
      yield* server.close()

      const first = yield* client.receive
      assert.strictEqual(first.tag, 'stream:error')
      assert.strictEqual(first.attrs.code, '515')
      assert.deepStrictEqual(first.content, [node('restart')])
      const second = yield* client.receive
      assert.strictEqual(second.tag, 'failure')
      assert.strictEqual(second.attrs.reason, '401')
    }),
  )
})
