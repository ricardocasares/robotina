import { Effect, Queue, Ref, Scope } from 'effect'
import { Socket } from 'effect/socket'

/**
 * Two connected in-memory `Socket`s. Whatever is written to one end is pulled
 * from the other, with the same semantics as Effect's WebSocket adapter:
 * batches coalesce frames that were written before the next pull, a close from
 * either side fails both readers with a `SocketError` wrapping a
 * `SocketCloseError`, and writes after a close fail the same way.
 */
export interface MemorySocketPair {
  readonly client: Socket.Socket
  readonly server: Socket.Socket
  /** Closes both ends as if the peer had closed the connection. */
  readonly close: (code?: number, reason?: string) => Effect.Effect<void>
}

type Frame = Uint8Array | string

interface End {
  readonly incoming: Queue.Queue<Frame, Socket.SocketError>
}

const closeError = (code: number, closeReason?: string) =>
  new Socket.SocketError({
    reason: new Socket.SocketCloseError({ code, closeReason }),
  })

const makeEnd = (
  local: End,
  remote: End,
  closed: Ref.Ref<Socket.SocketError | undefined>,
  closeAll: (code?: number, reason?: string) => Effect.Effect<void>,
): Socket.Socket => {
  const failIfClosed = Ref.get(closed).pipe(
    Effect.flatMap(error =>
      error === undefined ? Effect.void : Effect.fail(error),
    ),
  )

  const reader: Socket.Socket['reader'] = Effect.gen(function* () {
    yield* failIfClosed
    // Releasing the reader scope hangs up, like closing a WebSocket does.
    yield* Effect.addFinalizer(() => closeAll(1000))
    return {
      pull: Queue.takeAll(local.incoming),
      upgrade: Socket.SocketUpgradeError.unsupported,
    }
  })

  const write = (chunk: Frame | Socket.CloseEvent) =>
    Socket.isCloseEvent(chunk)
      ? closeAll(chunk.code, chunk.reason)
      : failIfClosed.pipe(
          Effect.andThen(Queue.offer(remote.incoming, chunk)),
          Effect.asVoid,
        )

  const writeAll = (chunks: ReadonlyArray<Frame>) =>
    failIfClosed.pipe(
      Effect.andThen(Queue.offerAll(remote.incoming, chunks)),
      Effect.asVoid,
    )

  const writer: Socket.Socket['writer'] = Effect.succeed({ write, writeAll })

  return Socket.make({ reader, writer })
}

/**
 * Creates a connected socket pair. Both ends are released when the scope
 * closes.
 */
export const makePair: Effect.Effect<MemorySocketPair, never, Scope.Scope> =
  Effect.gen(function* () {
    const clientEnd: End = {
      incoming: yield* Queue.unbounded<Frame, Socket.SocketError>(),
    }
    const serverEnd: End = {
      incoming: yield* Queue.unbounded<Frame, Socket.SocketError>(),
    }
    const closed = yield* Ref.make<Socket.SocketError | undefined>(undefined)

    const close = (code = 1000, reason?: string) =>
      Ref.get(closed).pipe(
        Effect.flatMap(current => {
          if (current !== undefined) return Effect.void
          const error = closeError(code, reason)
          return Ref.set(closed, error).pipe(
            Effect.andThen(Queue.fail(clientEnd.incoming, error)),
            Effect.andThen(Queue.fail(serverEnd.incoming, error)),
            Effect.asVoid,
          )
        }),
      )

    yield* Effect.addFinalizer(() => close(1000))

    return {
      client: makeEnd(clientEnd, serverEnd, closed, close),
      server: makeEnd(serverEnd, clientEnd, closed, close),
      close,
    }
  })
