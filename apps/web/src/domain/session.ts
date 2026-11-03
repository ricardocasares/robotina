import { Duration, Match, Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

import { DisconnectReason, Me, isLoggedOutCode } from '@robotina/whatsapp'
import type { ConnectionState } from '@robotina/whatsapp'

/**
 * Whether this browser is linked to an account, what the connection to
 * WhatsApp is doing, and how one state follows another. The root keeps a
 * `SessionState`, the `session` Managed Resource is acquired for the
 * `attempt` it names, and the link page and the chat area read it.
 */

export const Link = defineTaggedUnion({
  Unlinked: {},
  Linked: { me: Me },
})
export type Link = typeof Link.Type

export const isLinked = (link: Link): boolean => link._tag === 'Linked'

/** The client's `ConnectionState` as a Schema, so it can travel in a Message. */
export const ConnectionSnapshot = defineTaggedUnion({
  Connecting: {},
  Handshaking: {},
  Pairing: {},
  Open: { me: Me },
  Closed: { code: Schema.Int, reason: Schema.String },
})
export type ConnectionSnapshot = typeof ConnectionSnapshot.Type

/** The client's `Me` (optional fields that may hold `undefined`) as the Schema value (absent keys). */
export const toMe = (
  me: Readonly<{
    id: string
    lid?: string | undefined
    name?: string | undefined
  }>,
): Me => ({
  id: me.id,
  ...(me.lid === undefined ? {} : { lid: me.lid }),
  ...(me.name === undefined ? {} : { name: me.name }),
})

export const fromConnectionState = (
  state: ConnectionState,
): ConnectionSnapshot =>
  Match.value(state).pipe(
    Match.tagsExhaustive({
      Connecting: (): ConnectionSnapshot => ConnectionSnapshot.Connecting(),
      Handshaking: (): ConnectionSnapshot => ConnectionSnapshot.Handshaking(),
      Pairing: (): ConnectionSnapshot => ConnectionSnapshot.Pairing(),
      Open: ({ me }): ConnectionSnapshot =>
        ConnectionSnapshot.Open({ me: toMe(me) }),
      Closed: ({ code, reason }): ConnectionSnapshot =>
        ConnectionSnapshot.Closed({ code, reason }),
    }),
  )

export const SessionState = defineTaggedUnion({
  Idle: {},
  Connecting: { attempt: Schema.Int },
  Pairing: { attempt: Schema.Int },
  Opening: { attempt: Schema.Int },
  Connected: { attempt: Schema.Int, me: Me },
  Reconnecting: {
    attempt: Schema.Int,
    code: Schema.Int,
    reason: Schema.String,
  },
  Expired: { attempt: Schema.Int },
  Replaced: { attempt: Schema.Int },
  LoggedOut: {},
  Failed: { attempt: Schema.Int, reason: Schema.String },
  Unlinking: { attempt: Schema.Int },
  Forgetting: {},
})
export type SessionState = typeof SessionState.Type

export const RECONNECT_DELAY: Duration.Duration = Duration.seconds(3)

export const attemptOf = (state: SessionState): Option.Option<number> =>
  'attempt' in state ? Option.some(state.attempt) : Option.none()

export const start = (attempt: number): SessionState =>
  SessionState.Connecting({ attempt })

/** The next attempt: `Connecting` with the attempt after the current one, or the first. */
export const next = (state: SessionState): SessionState =>
  start(Option.getOrElse(attemptOf(state), () => 0) + 1)

/** `Some` while a connection is wanted: the Managed Resource's requirements. */
export const maybeRequirements = (
  state: SessionState,
): Option.Option<{ readonly attempt: number }> =>
  SessionState.matchOrElse<Option.Option<{ readonly attempt: number }>>(
    state,
    {
      Connecting: ({ attempt }) => Option.some({ attempt }),
      Pairing: ({ attempt }) => Option.some({ attempt }),
      Opening: ({ attempt }) => Option.some({ attempt }),
      Connected: ({ attempt }) => Option.some({ attempt }),
      Unlinking: ({ attempt }) => Option.some({ attempt }),
    },
    () => Option.none(),
  )

/** Whether the resource holds a client: `Pairing`, `Opening`, `Connected` or `Unlinking`. */
export const isAcquired = (state: SessionState): boolean =>
  SessionState.matchOrElse<boolean>(
    state,
    {
      Pairing: () => true,
      Opening: () => true,
      Connected: () => true,
      Unlinking: () => true,
    },
    () => false,
  )

export const isConnected = (state: SessionState): boolean =>
  state._tag === 'Connected'

/** Whether an unlink the person asked for is under way: `Unlinking` or `Forgetting`. */
export const isUnlinking = (state: SessionState): boolean =>
  SessionState.matchOrElse<boolean>(
    state,
    {
      Unlinking: () => true,
      Forgetting: () => true,
    },
    () => false,
  )

/**
 * Where an unlink starts. A state that holds a client goes to `Unlinking`,
 * which keeps that connection while the client tells WhatsApp to remove this
 * device; any other has no connection to tell WhatsApp over and goes
 * straight to `Forgetting`. An unlink under way is left alone.
 */
export const startUnlink = (state: SessionState): SessionState =>
  SessionState.matchOrElse<SessionState>(
    state,
    {
      Pairing: ({ attempt }) => SessionState.Unlinking({ attempt }),
      Opening: ({ attempt }) => SessionState.Unlinking({ attempt }),
      Connected: ({ attempt }) => SessionState.Unlinking({ attempt }),
      Unlinking: () => state,
      Forgetting: () => state,
    },
    () => SessionState.Forgetting(),
  )

const afterClose = (
  state: SessionState,
  attempt: number,
  code: number,
  reason: string,
): SessionState => {
  if (code === DisconnectReason.RestartRequired) {
    return start(attempt + 1)
  } else if (isLoggedOutCode(code)) {
    return SessionState.LoggedOut()
  } else if (code === DisconnectReason.ConnectionReplaced) {
    return SessionState.Replaced({ attempt })
  } else if (code === DisconnectReason.TimedOut && state._tag === 'Pairing') {
    return SessionState.Expired({ attempt })
  } else {
    return SessionState.Reconnecting({ attempt, code, reason })
  }
}

/** Where a snapshot takes an attempt; `whileHandshaking` is the state for the two snapshots before the server has said anything. */
const applySnapshot = (
  state: SessionState,
  attempt: number,
  snapshot: ConnectionSnapshot,
  whileHandshaking: SessionState,
): SessionState =>
  ConnectionSnapshot.match<SessionState>(snapshot, {
    Connecting: () => whileHandshaking,
    Handshaking: () => whileHandshaking,
    Pairing: () => SessionState.Pairing({ attempt }),
    Open: ({ me }) => SessionState.Connected({ attempt, me }),
    Closed: ({ code, reason }) => afterClose(state, attempt, code, reason),
  })

/**
 * The resource was acquired while `Connecting`: the connection's first
 * snapshot decides where the attempt goes, and a connection that is still
 * handshaking goes to `Opening` when the browser is linked and to `Pairing`
 * otherwise. Any other state ignores the snapshot.
 */
export const applyAcquired = (
  state: SessionState,
  snapshot: ConnectionSnapshot,
  link: Link,
): SessionState =>
  SessionState.matchOrElse<SessionState>(
    state,
    {
      Connecting: ({ attempt }) =>
        applySnapshot(
          state,
          attempt,
          snapshot,
          isLinked(link)
            ? SessionState.Opening({ attempt })
            : SessionState.Pairing({ attempt }),
        ),
    },
    () => state,
  )

/**
 * A later snapshot of an acquired connection. `Open` is `Connected`; a
 * `Closed` decides the follow-up from its code: 515 reconnects at once,
 * a logged-out code is `LoggedOut`, 440 is `Replaced`, 408 while pairing is
 * `Expired`, anything else waits in `Reconnecting`. A state that holds no
 * client ignores the snapshot, which can only be a late one, and so does
 * `Unlinking`, whose connection closes because it was asked to.
 */
export const applyConnection = (
  state: SessionState,
  snapshot: ConnectionSnapshot,
): SessionState =>
  SessionState.matchOrElse<SessionState>(
    state,
    {
      Pairing: ({ attempt }) => applySnapshot(state, attempt, snapshot, state),
      Opening: ({ attempt }) => applySnapshot(state, attempt, snapshot, state),
      Connected: ({ attempt }) =>
        applySnapshot(state, attempt, snapshot, state),
    },
    () => state,
  )

/** Acquiring failed (no socket, a refused handshake): `Failed` for that attempt. */
export const applyAcquireFailure = (
  state: SessionState,
  reason: string,
): SessionState =>
  SessionState.matchOrElse<SessionState>(
    state,
    {
      Connecting: ({ attempt }) => SessionState.Failed({ attempt, reason }),
    },
    () => state,
  )

/** One line for the UI. */
export const describe = (state: SessionState): string =>
  SessionState.match(state, {
    Idle: () => 'Not connected',
    Connecting: () => 'Connecting…',
    Pairing: () => 'Waiting for the phone',
    Opening: () => 'Logging in…',
    Connected: () => 'Connected',
    Reconnecting: () => 'Reconnecting…',
    Expired: () => 'The code expired',
    Replaced: () => 'Open elsewhere',
    LoggedOut: () => 'Logged out',
    Failed: ({ reason }) => `Could not connect: ${reason}`,
    Unlinking: () => 'Unlinking…',
    Forgetting: () => 'Unlinking…',
  })
