import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { ConnectionState } from '@robotina/whatsapp'

import {
  ConnectionSnapshot,
  Link,
  SessionState,
  applyAcquireFailure,
  applyAcquired,
  applyConnection,
  attemptOf,
  describe as describeSession,
  fromConnectionState,
  isAcquired,
  isUnlinking,
  maybeRequirements,
  next,
  start,
  startUnlink,
  toMe,
} from './session'

const me = { id: '5491112345678@s.whatsapp.net', name: 'Rick' }

const linked = Link.Linked({ me })

const unlinked = Link.Unlinked()

const closed = (code: number): ConnectionSnapshot =>
  ConnectionSnapshot.Closed({ code, reason: `code ${code}` })

describe('toMe', () => {
  test('drops the optional fields that are undefined', () => {
    expect(toMe({ id: 'a', lid: undefined, name: undefined })).toStrictEqual({
      id: 'a',
    })
    expect(toMe({ id: 'a', lid: 'b', name: 'c' })).toStrictEqual({
      id: 'a',
      lid: 'b',
      name: 'c',
    })
  })
})

describe('fromConnectionState', () => {
  test('mirrors every client state', () => {
    expect(fromConnectionState(ConnectionState.Connecting())).toStrictEqual(
      ConnectionSnapshot.Connecting(),
    )
    expect(fromConnectionState(ConnectionState.Handshaking())).toStrictEqual(
      ConnectionSnapshot.Handshaking(),
    )
    expect(
      fromConnectionState(ConnectionState.Pairing({ qr: 'ref' })),
    ).toStrictEqual(ConnectionSnapshot.Pairing())
    expect(
      fromConnectionState(
        ConnectionState.Open({ me: { id: 'a', lid: undefined } }),
      ),
    ).toStrictEqual(ConnectionSnapshot.Open({ me: { id: 'a' } }))
    expect(
      fromConnectionState(ConnectionState.Closed({ code: 515, reason: 'r' })),
    ).toStrictEqual(ConnectionSnapshot.Closed({ code: 515, reason: 'r' }))
  })
})

describe('attempts', () => {
  test('start and next count attempts from one', () => {
    expect(start(1)).toStrictEqual(SessionState.Connecting({ attempt: 1 }))
    expect(next(SessionState.Idle())).toStrictEqual(
      SessionState.Connecting({ attempt: 1 }),
    )
    expect(next(SessionState.Expired({ attempt: 2 }))).toStrictEqual(
      SessionState.Connecting({ attempt: 3 }),
    )
    expect(next(SessionState.LoggedOut())).toStrictEqual(
      SessionState.Connecting({ attempt: 1 }),
    )
  })

  test('attemptOf reads the attempt of every state that has one', () => {
    expect(attemptOf(SessionState.Idle())).toStrictEqual(Option.none())
    expect(attemptOf(SessionState.LoggedOut())).toStrictEqual(Option.none())
    expect(attemptOf(SessionState.Connected({ attempt: 4, me }))).toStrictEqual(
      Option.some(4),
    )
    expect(
      attemptOf(
        SessionState.Reconnecting({ attempt: 2, code: 408, reason: '' }),
      ),
    ).toStrictEqual(Option.some(2))
  })
})

describe('maybeRequirements and isAcquired', () => {
  test('a connection is wanted while connecting, pairing, opening and connected', () => {
    expect(
      maybeRequirements(SessionState.Connecting({ attempt: 1 })),
    ).toStrictEqual(Option.some({ attempt: 1 }))
    expect(
      maybeRequirements(SessionState.Pairing({ attempt: 1 })),
    ).toStrictEqual(Option.some({ attempt: 1 }))
    expect(
      maybeRequirements(SessionState.Opening({ attempt: 1 })),
    ).toStrictEqual(Option.some({ attempt: 1 }))
    expect(
      maybeRequirements(SessionState.Connected({ attempt: 1, me })),
    ).toStrictEqual(Option.some({ attempt: 1 }))
  })

  test('no connection is wanted otherwise', () => {
    expect(maybeRequirements(SessionState.Idle())).toStrictEqual(Option.none())
    expect(
      maybeRequirements(SessionState.Expired({ attempt: 1 })),
    ).toStrictEqual(Option.none())
    expect(
      maybeRequirements(SessionState.Replaced({ attempt: 1 })),
    ).toStrictEqual(Option.none())
    expect(maybeRequirements(SessionState.LoggedOut())).toStrictEqual(
      Option.none(),
    )
    expect(
      maybeRequirements(SessionState.Failed({ attempt: 1, reason: 'x' })),
    ).toStrictEqual(Option.none())
    expect(
      maybeRequirements(
        SessionState.Reconnecting({ attempt: 1, code: 408, reason: 'x' }),
      ),
    ).toStrictEqual(Option.none())
    expect(maybeRequirements(SessionState.Forgetting())).toStrictEqual(
      Option.none(),
    )
  })

  test('an unlink keeps the connection of its attempt until the logout is done', () => {
    expect(
      maybeRequirements(SessionState.Unlinking({ attempt: 4 })),
    ).toStrictEqual(Option.some({ attempt: 4 }))
  })

  test('only pairing, opening, connected and unlinking hold a client', () => {
    expect(isAcquired(SessionState.Connecting({ attempt: 1 }))).toBe(false)
    expect(isAcquired(SessionState.Pairing({ attempt: 1 }))).toBe(true)
    expect(isAcquired(SessionState.Opening({ attempt: 1 }))).toBe(true)
    expect(isAcquired(SessionState.Connected({ attempt: 1, me }))).toBe(true)
    expect(isAcquired(SessionState.Unlinking({ attempt: 1 }))).toBe(true)
    expect(isAcquired(SessionState.Replaced({ attempt: 1 }))).toBe(false)
    expect(isAcquired(SessionState.Forgetting())).toBe(false)
  })
})

describe('startUnlink', () => {
  test('a state that holds a client unlinks over its connection', () => {
    expect(
      startUnlink(SessionState.Connected({ attempt: 3, me })),
    ).toStrictEqual(SessionState.Unlinking({ attempt: 3 }))
    expect(startUnlink(SessionState.Opening({ attempt: 2 }))).toStrictEqual(
      SessionState.Unlinking({ attempt: 2 }),
    )
    expect(startUnlink(SessionState.Pairing({ attempt: 1 }))).toStrictEqual(
      SessionState.Unlinking({ attempt: 1 }),
    )
  })

  test('a state without a client goes straight to forgetting the account', () => {
    const withoutClient: ReadonlyArray<SessionState> = [
      SessionState.Idle(),
      SessionState.Connecting({ attempt: 1 }),
      SessionState.Reconnecting({ attempt: 2, code: 428, reason: 'closed' }),
      SessionState.Expired({ attempt: 1 }),
      SessionState.Replaced({ attempt: 1 }),
      SessionState.LoggedOut(),
      SessionState.Failed({ attempt: 1, reason: 'no socket' }),
    ]

    for (const state of withoutClient) {
      expect(startUnlink(state)).toStrictEqual(SessionState.Forgetting())
    }
  })

  test('an unlink under way is left alone', () => {
    const unlinking = SessionState.Unlinking({ attempt: 3 })
    const forgetting = SessionState.Forgetting()

    expect(startUnlink(unlinking)).toBe(unlinking)
    expect(startUnlink(forgetting)).toBe(forgetting)
  })

  test('isUnlinking is true for both halves of an unlink and nothing else', () => {
    expect(isUnlinking(SessionState.Unlinking({ attempt: 1 }))).toBe(true)
    expect(isUnlinking(SessionState.Forgetting())).toBe(true)
    expect(isUnlinking(SessionState.LoggedOut())).toBe(false)
    expect(isUnlinking(SessionState.Connected({ attempt: 1, me }))).toBe(false)
  })
})

describe('applyAcquired', () => {
  const connecting = SessionState.Connecting({ attempt: 1 })

  test('a connection still handshaking goes to pairing or opening by the link', () => {
    expect(
      applyAcquired(connecting, ConnectionSnapshot.Handshaking(), unlinked),
    ).toStrictEqual(SessionState.Pairing({ attempt: 1 }))
    expect(
      applyAcquired(connecting, ConnectionSnapshot.Connecting(), linked),
    ).toStrictEqual(SessionState.Opening({ attempt: 1 }))
  })

  test('a pairing connection is pairing and an open one is connected', () => {
    expect(
      applyAcquired(connecting, ConnectionSnapshot.Pairing(), unlinked),
    ).toStrictEqual(SessionState.Pairing({ attempt: 1 }))
    expect(
      applyAcquired(connecting, ConnectionSnapshot.Open({ me }), linked),
    ).toStrictEqual(SessionState.Connected({ attempt: 1, me }))
  })

  test('a connection already closed follows the close rules', () => {
    expect(applyAcquired(connecting, closed(515), linked)).toStrictEqual(
      SessionState.Connecting({ attempt: 2 }),
    )
  })

  test('any other state ignores it', () => {
    const connected = SessionState.Connected({ attempt: 1, me })

    expect(
      applyAcquired(connected, ConnectionSnapshot.Pairing(), unlinked),
    ).toBe(connected)
  })
})

describe('applyConnection', () => {
  const pairing = SessionState.Pairing({ attempt: 1 })
  const opening = SessionState.Opening({ attempt: 2 })
  const connected = SessionState.Connected({ attempt: 2, me })

  test('an open connection is connected', () => {
    expect(
      applyConnection(opening, ConnectionSnapshot.Open({ me })),
    ).toStrictEqual(SessionState.Connected({ attempt: 2, me }))
  })

  test('a restart required reconnects at once with the next attempt', () => {
    expect(applyConnection(pairing, closed(515))).toStrictEqual(
      SessionState.Connecting({ attempt: 2 }),
    )
  })

  test('a logged-out code logs out', () => {
    expect(applyConnection(connected, closed(401))).toStrictEqual(
      SessionState.LoggedOut(),
    )
    expect(applyConnection(opening, closed(403))).toStrictEqual(
      SessionState.LoggedOut(),
    )
    expect(applyConnection(opening, closed(419))).toStrictEqual(
      SessionState.LoggedOut(),
    )
  })

  test('a replaced connection waits for the person', () => {
    expect(applyConnection(connected, closed(440))).toStrictEqual(
      SessionState.Replaced({ attempt: 2 }),
    )
  })

  test('a timeout while pairing means the codes expired', () => {
    expect(applyConnection(pairing, closed(408))).toStrictEqual(
      SessionState.Expired({ attempt: 1 }),
    )
  })

  test('any other close waits before reconnecting', () => {
    expect(applyConnection(connected, closed(408))).toStrictEqual(
      SessionState.Reconnecting({ attempt: 2, code: 408, reason: 'code 408' }),
    )
    expect(applyConnection(connected, closed(428))).toStrictEqual(
      SessionState.Reconnecting({ attempt: 2, code: 428, reason: 'code 428' }),
    )
  })

  test('the handshake snapshots leave an acquired state alone', () => {
    expect(applyConnection(connected, ConnectionSnapshot.Connecting())).toBe(
      connected,
    )
    expect(
      applyConnection(pairing, ConnectionSnapshot.Pairing()),
    ).toStrictEqual(pairing)
  })

  test('an unlink ignores the close it asked for', () => {
    const unlinking = SessionState.Unlinking({ attempt: 3 })

    expect(applyConnection(unlinking, closed(428))).toBe(unlinking)
    expect(applyConnection(unlinking, closed(401))).toBe(unlinking)
    expect(applyConnection(unlinking, ConnectionSnapshot.Open({ me }))).toBe(
      unlinking,
    )
  })

  test('a state without a client ignores a late snapshot', () => {
    const expired = SessionState.Expired({ attempt: 1 })

    expect(applyConnection(expired, closed(515))).toBe(expired)
    expect(
      applyConnection(SessionState.Idle(), ConnectionSnapshot.Open({ me })),
    ).toStrictEqual(SessionState.Idle())
  })
})

describe('applyAcquireFailure', () => {
  test('fails the attempt that was connecting', () => {
    expect(
      applyAcquireFailure(SessionState.Connecting({ attempt: 3 }), 'no socket'),
    ).toStrictEqual(SessionState.Failed({ attempt: 3, reason: 'no socket' }))
  })

  test('leaves any other state alone', () => {
    const connected = SessionState.Connected({ attempt: 3, me })

    expect(applyAcquireFailure(connected, 'late')).toBe(connected)
  })
})

describe('describe', () => {
  test('has a line for every state', () => {
    expect(describeSession(SessionState.Connected({ attempt: 1, me }))).toBe(
      'Connected',
    )
    expect(
      describeSession(SessionState.Failed({ attempt: 1, reason: 'no socket' })),
    ).toBe('Could not connect: no socket')
    expect(describeSession(SessionState.Unlinking({ attempt: 1 }))).toBe(
      'Unlinking…',
    )
    expect(describeSession(SessionState.Forgetting())).toBe('Unlinking…')
  })
})
