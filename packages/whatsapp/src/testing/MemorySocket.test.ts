import { Cause, Deferred, Effect, Exit, Fiber, Option } from 'effect'
import { Socket } from 'effect/socket'

import { assert, describe, it } from '@effect/vitest'

import { makePair } from './MemorySocket'

const bytes = (...values: ReadonlyArray<number>) => new Uint8Array(values)

const frameToArray = (frame: Uint8Array | string): ReadonlyArray<number> =>
  typeof frame === 'string' ? [] : Array.from(frame)

describe('MemorySocket', () => {
  it.effect('delivers frames from one end to the other, in order', () =>
    Effect.gen(function* () {
      const { client, server } = yield* makePair
      const clientWriter = yield* client.writer
      const serverReader = yield* server.reader

      yield* clientWriter.write(bytes(1, 2))
      yield* clientWriter.write(bytes(3))
      const batch = yield* serverReader.pull

      assert.deepStrictEqual(batch.map(frameToArray), [[1, 2], [3]])
    }).pipe(Effect.scoped),
  )

  it.effect('supports writeAll and traffic in both directions', () =>
    Effect.gen(function* () {
      const { client, server } = yield* makePair
      const clientWriter = yield* client.writer
      const serverWriter = yield* server.writer
      const clientReader = yield* client.reader
      const serverReader = yield* server.reader

      yield* clientWriter.writeAll([bytes(1), bytes(2)])
      yield* serverWriter.write('pong')

      const toServer = yield* serverReader.pull
      const toClient = yield* clientReader.pull
      assert.strictEqual(toServer.length, 2)
      assert.deepStrictEqual(toClient, ['pong'])
    }).pipe(Effect.scoped),
  )

  it.effect('a close event fails a pending pull on the peer', () =>
    Effect.gen(function* () {
      const { client, server } = yield* makePair
      const clientWriter = yield* client.writer
      const serverReader = yield* server.reader

      const pulling = yield* Effect.forkChild(Effect.exit(serverReader.pull))
      yield* clientWriter.write(new Socket.CloseEvent(4000, 'bye'))
      const exit = yield* Fiber.join(pulling)

      assert.isTrue(Exit.isFailure(exit))
      const error = Exit.isFailure(exit)
        ? Cause.findErrorOption(exit.cause)
        : Option.none()
      assert.isTrue(Option.isSome(error))
      if (
        Option.isSome(error) &&
        error.value.reason._tag === 'SocketCloseError'
      ) {
        assert.strictEqual(error.value.reason.code, 4000)
        assert.strictEqual(error.value.reason.closeReason, 'bye')
      } else {
        assert.fail('expected a SocketCloseError reason')
      }
    }).pipe(Effect.scoped),
  )

  it.effect('writes after a close fail with the close error', () =>
    Effect.gen(function* () {
      const pair = yield* makePair
      const writer = yield* pair.client.writer
      yield* pair.close(1001)

      const exit = yield* Effect.exit(writer.write(bytes(1)))
      assert.isTrue(Exit.isFailure(exit))
    }).pipe(Effect.scoped),
  )

  it.effect('releasing a reader scope hangs up on the peer', () =>
    Effect.gen(function* () {
      const { client, server } = yield* makePair
      const serverReader = yield* server.reader
      const released = yield* Deferred.make<void>()

      yield* Effect.gen(function* () {
        yield* client.reader
      }).pipe(
        Effect.scoped,
        Effect.andThen(Deferred.succeed(released, undefined)),
      )

      yield* Deferred.await(released)
      const exit = yield* Effect.exit(serverReader.pull)
      assert.isTrue(Exit.isFailure(exit))
    }).pipe(Effect.scoped),
  )

  it.effect('acquiring a reader after the pair closed fails', () =>
    Effect.gen(function* () {
      const pair = yield* makePair
      yield* pair.close()
      const exit = yield* Effect.exit(pair.client.reader)
      assert.isTrue(Exit.isFailure(exit))
    }).pipe(Effect.scoped),
  )
})
