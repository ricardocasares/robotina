/**
 * The pairwise Signal protocol (X3DH key agreement plus the Double Ratchet) as
 * WhatsApp speaks it, written as pure state transitions.
 *
 * A {@link SessionRecord} holds every session with one remote device (one open
 * session and up to 40 closed ones). Each transition takes a record and returns
 * a new one; nothing is stored here, so a failed decryption can never leave a
 * half-advanced ratchet behind. The only effects are randomness (`SecureRandom.SecureRandom`,
 * for ephemeral key pairs) and the clock (session timestamps). Persisting the
 * records, locking them and trusting identities is `SignalRepository`'s job.
 *
 * Byte conventions: public keys are held as 32 bytes and gain the `0x05` key
 * type prefix only on the wire; the one exception is `remoteIdentityKey`, which
 * is kept in its 33-byte wire form because the message MAC covers it. Message
 * framing is `0x33 || protobuf` (plus an 8-byte MAC for a `WhisperMessage`).
 *
 * The algorithm follows the public Signal specifications with the wire details
 * of libsignal-javascript; the derivation constants are in `DESIGN.md`.
 *
 * @module
 */
import { Clock, Effect, Result, Schema } from 'effect'
import { SecureRandom } from 'effect/crypto'
import { Base64 } from 'effect/encoding'

import {
  Curve,
  aesCbcDecrypt,
  aesCbcEncrypt,
  concat,
  equals,
  hkdf,
  hmacSha256,
} from './Crypto'
import { Bytes, KeyPair } from './Types'
import { PreKeyWhisperMessage, WhisperMessage } from './proto/Signal'

// ---------------------------------------------------------------------------
// Errors

/**
 * Why a Signal operation failed. `Store` wraps persistence failures (and
 * corrupt records), `Version` is an unsupported message version byte, and
 * `DuplicateMessage` means the message key was already used (or never existed).
 */
export class SignalError extends Schema.TaggedError<SignalError>()(
  'SignalError',
  {
    reason: Schema.Literals([
      'NoSession',
      'InvalidMessage',
      'InvalidMac',
      'DuplicateMessage',
      'UntrustedIdentity',
      'InvalidPreKey',
      'InvalidSignature',
      'Store',
      'Version',
    ]),
    detail: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail === undefined
      ? this.reason
      : `${this.reason}: ${this.detail}`
  }
}

export type SignalErrorReason = SignalError['reason']

/** Builds a {@link SignalError} without spelling out the optional fields. */
export const signalError = (
  reason: SignalErrorReason,
  detail?: string,
  cause?: unknown,
): SignalError =>
  new SignalError({
    reason,
    ...(detail === undefined ? {} : { detail }),
    ...(cause === undefined ? {} : { cause }),
  })

const fail = (
  reason: SignalErrorReason,
  detail?: string,
): Result.Result<never, SignalError> => Result.fail(signalError(reason, detail))

// ---------------------------------------------------------------------------
// Constants

/** `(3 << 4) | 3`: message version 3, written by a version 3 sender. */
export const VERSION_BYTE = 0x33

const CURRENT_VERSION = 3
const KEY_PREFIX = 0x05
const MAC_LENGTH = 8

/** Closed sessions kept per remote device, on top of the open one. */
export const MAX_CLOSED_SESSIONS = 40

/**
 * How far ahead of a chain a message may be, and how many skipped message keys
 * a chain keeps.
 */
export const MAX_SKIPPED_MESSAGES = 2000

/** Receiving chains kept per session (older ones are dropped, as in upstream libsignal). */
const MAX_RECEIVING_CHAINS = 5

const ZEROS = new Uint8Array(32)
const DISCONTINUITY = new Uint8Array(32).fill(0xff)
const MESSAGE_KEY_SEED = Uint8Array.of(0x01)
const CHAIN_KEY_SEED = Uint8Array.of(0x02)
const VERSION_PREFIX = Uint8Array.of(VERSION_BYTE)

// ---------------------------------------------------------------------------
// Schemas

/**
 * One symmetric-key chain. The counter starts at -1 (no message yet); `key` is
 * absent once the chain is closed. A receiving chain keeps the keys of skipped
 * messages in `messageKeys`, indexed by counter.
 */
export const Chain = Schema.Struct({
  chainKey: Schema.Struct({
    counter: Schema.Int,
    key: Schema.optional(Bytes),
  }),
  chainType: Schema.Literals(['sending', 'receiving']),
  messageKeys: Schema.Record(Schema.String, Bytes),
})
export type Chain = typeof Chain.Type

/** One session with a remote device. */
export const SessionState = Schema.Struct({
  /** The remote device's registration id. */
  registrationId: Schema.Int,
  currentRatchet: Schema.Struct({
    rootKey: Bytes,
    /** Our current ratchet key pair (32-byte public key). */
    ephemeralKeyPair: KeyPair,
    lastRemoteEphemeralKey: Bytes,
    /** Counter of the last message sent on our previous sending chain. */
    previousCounter: Schema.Int,
  }),
  indexInfo: Schema.Struct({
    /** The X3DH base key (32 bytes): ours when we initiated, theirs otherwise. */
    baseKey: Bytes,
    baseKeyType: Schema.Literals(['ours', 'theirs']),
    /** The remote identity key in its 33-byte wire form. */
    remoteIdentityKey: Bytes,
    created: Schema.Int,
    used: Schema.Int,
    /** Closing time in milliseconds, or -1 while the session is open. */
    closed: Schema.Int,
  }),
  /** Present until the remote answers; makes our messages `PreKeyWhisperMessage`s. */
  pendingPreKey: Schema.optionalKey(
    Schema.Struct({
      signedKeyId: Schema.Int,
      baseKey: Bytes,
      preKeyId: Schema.optionalKey(Schema.Int),
    }),
  ),
  /** Chains keyed by the base64 of the 32-byte ratchet public key. */
  chains: Schema.Record(Schema.String, Chain),
})
export type SessionState = typeof SessionState.Type

const SessionRecordSchema = Schema.Struct({
  /** Sessions keyed by the base64 of their base key, oldest first. */
  sessions: Schema.Record(Schema.String, SessionState),
})
type SessionRecordType = typeof SessionRecordSchema.Type

const emptySessionRecord: SessionRecordType = { sessions: {} }

const sessionRecordJson = Schema.fromJsonString(SessionRecordSchema)
const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder()

const encodeSessionRecord = (record: SessionRecordType): Uint8Array =>
  utf8Encoder.encode(Schema.encodeSync(sessionRecordJson)(record))

const decodeSessionRecord = (
  bytes: Uint8Array,
): Result.Result<SessionRecordType, SignalError> =>
  Result.mapError(
    Schema.decodeResult(sessionRecordJson)(utf8Decoder.decode(bytes)),
    error => signalError('Store', 'corrupt session record', error),
  )

/**
 * Every session with one remote device. `encode`/`decode` turn it into the
 * UTF-8 JSON bytes stored under the `session` key kind.
 */
export const SessionRecord = Object.assign(SessionRecordSchema, {
  empty: emptySessionRecord,
  encode: encodeSessionRecord,
  decode: decodeSessionRecord,
})
export type SessionRecord = SessionRecordType

/** A remote device's published keys, as returned by the server's key query. */
export const PreKeyBundle = Schema.Struct({
  registrationId: Schema.Int,
  /** 32 bytes, or 33 with the `0x05` prefix. */
  identityKey: Bytes,
  signedPreKey: Schema.Struct({
    keyId: Schema.Int,
    /** 32 bytes, or 33 with the `0x05` prefix. */
    publicKey: Bytes,
    /** XEdDSA signature by the identity key over `0x05 || publicKey`. */
    signature: Bytes,
  }),
  preKey: Schema.optionalKey(
    Schema.Struct({ keyId: Schema.Int, publicKey: Bytes }),
  ),
})
export type PreKeyBundle = typeof PreKeyBundle.Type

// ---------------------------------------------------------------------------
// Keys and key derivation

/** Adds Signal's `0x05` key type byte. */
export const prefixKey = (publicKey: Uint8Array): Uint8Array =>
  concat(Uint8Array.of(KEY_PREFIX), publicKey)

/** A public key as sent on the wire: exactly 33 bytes, `0x05` first. Returns the 32-byte key. */
export const unprefixKey = (
  key: Uint8Array | undefined,
  what: string,
): Result.Result<Uint8Array, SignalError> =>
  key !== undefined && key.length === 33 && key[0] === KEY_PREFIX
    ? Result.succeed(key.slice(1))
    : fail('InvalidMessage', `${what} must be a 33-byte 0x05-prefixed key`)

/** A public key from a bundle: 32 bytes, or the 33-byte prefixed form. Returns 32 bytes. */
const bundleKey = (
  key: Uint8Array,
  what: string,
): Result.Result<Uint8Array, SignalError> =>
  key.length === 32
    ? Result.succeed(key)
    : key.length === 33 && key[0] === KEY_PREFIX
      ? Result.succeed(key.slice(1))
      : fail('InvalidPreKey', `${what} must be 32 or 33 bytes`)

const b64 = (bytes: Uint8Array): string => Base64.encode(bytes)

/**
 * Signal's `deriveSecrets`: HKDF-SHA256 (RFC 5869) expanded to `chunks` 32-byte
 * blocks, `T(i) = HMAC(PRK, T(i-1) || info || i)`, with `PRK = HMAC(salt, ikm)`.
 */
export function deriveSecrets(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string,
  chunks: 1,
): readonly [Uint8Array]
export function deriveSecrets(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string,
  chunks: 2,
): readonly [Uint8Array, Uint8Array]
export function deriveSecrets(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string,
  chunks: 3,
): readonly [Uint8Array, Uint8Array, Uint8Array]
export function deriveSecrets(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string,
  chunks: 1 | 2 | 3,
): ReadonlyArray<Uint8Array> {
  const okm = hkdf(ikm, 32 * chunks, { salt, info })
  return Array.from({ length: chunks }, (_, i) =>
    okm.slice(i * 32, (i + 1) * 32),
  )
}

/** X25519 with the failure mapped to a {@link SignalError}. */
const agree = (
  privateKey: Uint8Array,
  publicKey: Uint8Array,
  reason: SignalErrorReason = 'InvalidMessage',
): Result.Result<Uint8Array, SignalError> =>
  Result.mapError(Curve.trySharedSecret(privateKey, publicKey), error =>
    signalError(reason, error.reason),
  )

/** The cipher key, MAC key and IV that protect one message. */
const messageKeysOf = (messageKey: Uint8Array) => {
  const [cipherKey, macKey, ivSeed] = deriveSecrets(
    messageKey,
    ZEROS,
    'WhisperMessageKeys',
    3,
  )
  return { cipherKey, macKey, iv: ivSeed.slice(0, 16) }
}

// ---------------------------------------------------------------------------
// Chains

const newChain = (chainType: Chain['chainType'], key: Uint8Array): Chain => ({
  chainKey: { counter: -1, key },
  chainType,
  messageKeys: {},
})

const closeChain = (chain: Chain): Chain => ({
  ...chain,
  chainKey: { counter: chain.chainKey.counter },
})

/** Keeps the newest `MAX_SKIPPED_MESSAGES` entries, so a hostile sender cannot grow a record forever. */
const trimMessageKeys = (
  messageKeys: Record<string, Uint8Array>,
): Record<string, Uint8Array> => {
  const counters = Object.keys(messageKeys)
  if (counters.length <= MAX_SKIPPED_MESSAGES) return messageKeys
  const newest = new Set(
    counters
      .map(Number)
      .sort((a, b) => b - a)
      .slice(0, MAX_SKIPPED_MESSAGES),
  )
  return Object.fromEntries(
    Object.entries(messageKeys).filter(([counter]) =>
      newest.has(Number(counter)),
    ),
  )
}

/**
 * Advances a receiving chain so that the key of message `counter` is in
 * `messageKeys` (a chain already past it is returned as is).
 * `messageKey(i) = HMAC(chainKey, 0x01)`, `chainKey(i+1) = HMAC(chainKey, 0x02)`.
 */
const fillMessageKeys = (
  chain: Chain,
  counter: number,
): Result.Result<Chain, SignalError> => {
  if (chain.chainKey.counter >= counter) return Result.succeed(chain)
  if (counter - chain.chainKey.counter > MAX_SKIPPED_MESSAGES) {
    return fail('InvalidMessage', 'message counter too far in the future')
  }
  let key = chain.chainKey.key
  if (key === undefined) return fail('InvalidMessage', 'receiving chain closed')
  const messageKeys: Record<string, Uint8Array> = { ...chain.messageKeys }
  for (let index = chain.chainKey.counter + 1; index <= counter; index++) {
    messageKeys[String(index)] = hmacSha256(key, MESSAGE_KEY_SEED)
    key = hmacSha256(key, CHAIN_KEY_SEED)
  }
  return Result.succeed({
    ...chain,
    chainKey: { counter, key },
    messageKeys: trimMessageKeys(messageKeys),
  })
}

// ---------------------------------------------------------------------------
// Session records

const isOpen = (session: SessionState): boolean =>
  session.indexInfo.closed === -1

const sessionId = (session: SessionState): string =>
  b64(session.indexInfo.baseKey)

/** Whether there is a session a message can be sent on. */
export const hasOpenSession = (record: SessionRecord): boolean =>
  Object.values(record.sessions).some(isOpen)

const openSessionOf = (record: SessionRecord): SessionState | undefined =>
  Object.values(record.sessions).find(isOpen)

const mapSessions = (
  record: SessionRecord,
  f: (session: SessionState) => SessionState,
): SessionRecord => ({
  sessions: Object.fromEntries(
    Object.entries(record.sessions).map(([id, session]) => [id, f(session)]),
  ),
})

const closeOpenSessions = (record: SessionRecord, now: number): SessionRecord =>
  mapSessions(record, session =>
    isOpen(session)
      ? { ...session, indexInfo: { ...session.indexInfo, closed: now } }
      : session,
  )

/** Drops the oldest closed sessions beyond {@link MAX_CLOSED_SESSIONS}. */
const pruneClosedSessions = (record: SessionRecord): SessionRecord => {
  const entries = Object.entries(record.sessions)
  const closed = entries
    .map(([id, session], position) => ({ id, session, position }))
    .filter(({ session }) => !isOpen(session))
  const excess = closed.length - MAX_CLOSED_SESSIONS
  if (excess <= 0) return record
  const dropped = new Set(
    closed
      .sort(
        (a, b) =>
          a.session.indexInfo.closed - b.session.indexInfo.closed ||
          a.position - b.position,
      )
      .slice(0, excess)
      .map(({ id }) => id),
  )
  return {
    sessions: Object.fromEntries(entries.filter(([id]) => !dropped.has(id))),
  }
}

const addSession = (
  record: SessionRecord,
  session: SessionState,
): SessionRecord =>
  pruneClosedSessions({
    sessions: { ...record.sessions, [sessionId(session)]: session },
  })

/** Replaces a session in place (it keeps its position in the record). */
const replaceSession = (
  record: SessionRecord,
  session: SessionState,
): SessionRecord => ({
  sessions: { ...record.sessions, [sessionId(session)]: session },
})

/** The open session first, then the closed ones, most recently used first. */
const sessionsByPreference = (
  record: SessionRecord,
): ReadonlyArray<SessionState> =>
  Object.values(record.sessions)
    .map((session, position) => ({ session, position }))
    .sort(
      (a, b) =>
        Number(isOpen(b.session)) - Number(isOpen(a.session)) ||
        b.session.indexInfo.used - a.session.indexInfo.used ||
        b.position - a.position,
    )
    .map(({ session }) => session)

// ---------------------------------------------------------------------------
// Wire parsing

/** Checks the version byte (`Version` error otherwise) and returns the rest of the message. */
export const stripVersion = (
  bytes: Uint8Array,
  what: string,
): Result.Result<Uint8Array, SignalError> => {
  const first = bytes[0]
  if (first === undefined) return fail('InvalidMessage', `empty ${what}`)
  return first >> 4 === CURRENT_VERSION
    ? Result.succeed(bytes.subarray(1))
    : fail(
        'Version',
        `unsupported ${what} version byte 0x${first.toString(16).padStart(2, '0')}`,
      )
}

const decodeProto = <T>(
  codec: {
    readonly decode: (
      bytes: Uint8Array,
    ) => Result.Result<T, { readonly reason: string }>
  },
  bytes: Uint8Array,
  what: string,
): Result.Result<T, SignalError> =>
  Result.mapError(codec.decode(bytes), error =>
    signalError('InvalidMessage', `${what}: ${error.reason}`),
  )

interface ParsedWhisper {
  /** The protobuf body exactly as received; the MAC covers it. */
  readonly body: Uint8Array
  readonly mac: Uint8Array
  /** The sender's ratchet public key, 32 bytes. */
  readonly remoteKey: Uint8Array
  readonly counter: number
  readonly previousCounter: number
  readonly ciphertext: Uint8Array
}

const parseWhisper = (
  bytes: Uint8Array,
): Result.Result<ParsedWhisper, SignalError> =>
  Result.gen(function* () {
    const rest = yield* stripVersion(bytes, 'WhisperMessage')
    if (rest.length <= MAC_LENGTH) {
      return yield* fail('InvalidMessage', 'WhisperMessage too short')
    }
    const body = rest.subarray(0, rest.length - MAC_LENGTH)
    const mac = rest.subarray(rest.length - MAC_LENGTH)
    const message = yield* decodeProto(WhisperMessage, body, 'WhisperMessage')
    const remoteKey = yield* unprefixKey(message.ephemeralKey, 'ephemeral key')
    if (message.ciphertext === undefined) {
      return yield* fail('InvalidMessage', 'WhisperMessage has no ciphertext')
    }
    return {
      body,
      mac,
      remoteKey,
      counter: message.counter ?? 0,
      previousCounter: message.previousCounter ?? 0,
      ciphertext: message.ciphertext,
    }
  })

/** A decoded and validated `PreKeyWhisperMessage`. */
export interface IncomingPreKeyMessage {
  readonly registrationId: number
  /** The one-time pre-key the sender used, when it used one. */
  readonly preKeyId: number | undefined
  readonly signedPreKeyId: number
  /** The sender's X3DH base key, 32 bytes. */
  readonly baseKey: Uint8Array
  /** The sender's identity key in its 33-byte wire form. */
  readonly identityKey: Uint8Array
  /** The embedded `WhisperMessage`, version byte and MAC included. */
  readonly message: Uint8Array
}

/** Parses the bytes of a `pkmsg` stanza (`0x33 || protobuf`). */
export const decodePreKeyWhisper = (
  bytes: Uint8Array,
): Result.Result<IncomingPreKeyMessage, SignalError> =>
  Result.gen(function* () {
    const rest = yield* stripVersion(bytes, 'PreKeyWhisperMessage')
    const message = yield* decodeProto(
      PreKeyWhisperMessage,
      rest,
      'PreKeyWhisperMessage',
    )
    const baseKey = yield* unprefixKey(message.baseKey, 'base key')
    yield* unprefixKey(message.identityKey, 'identity key')
    if (message.identityKey === undefined || message.message === undefined) {
      return yield* fail('InvalidMessage', 'PreKeyWhisperMessage is incomplete')
    }
    return {
      registrationId: message.registrationId ?? 0,
      preKeyId: message.preKeyId,
      signedPreKeyId: message.signedPreKeyId ?? 0,
      baseKey,
      identityKey: message.identityKey,
      message: message.message,
    }
  })

// ---------------------------------------------------------------------------
// X3DH

/** The shared root key: `HKDF(0xFF*32 || DH1 || DH2 || DH3 [|| DH4])`. */
const rootKeyOf = (
  dh1: Uint8Array,
  dh2: Uint8Array,
  dh3: Uint8Array,
  dh4: Uint8Array | undefined,
): Uint8Array => {
  const secrets = concat(DISCONTINUITY, dh1, dh2, dh3, dh4 ?? new Uint8Array(0))
  // The second chunk is the Signal spec's initial chain key; WhatsApp always
  // derives its first chains from a ratchet step instead.
  const [rootKey] = deriveSecrets(secrets, ZEROS, 'WhisperText', 1)
  return rootKey
}

interface ValidBundle {
  readonly identityKey: Uint8Array
  readonly signedPreKey: Uint8Array
  readonly preKey: Uint8Array | undefined
}

/** Normalises the bundle's keys to 32 bytes and verifies the signed pre-key. */
const checkBundle = (
  bundle: PreKeyBundle,
): Result.Result<ValidBundle, SignalError> =>
  Result.gen(function* () {
    const identityKey = yield* bundleKey(bundle.identityKey, 'identity key')
    const signedPreKey = yield* bundleKey(
      bundle.signedPreKey.publicKey,
      'signed pre-key',
    )
    const preKey =
      bundle.preKey === undefined
        ? undefined
        : yield* bundleKey(bundle.preKey.publicKey, 'pre-key')
    if (
      !Curve.verify(
        identityKey,
        prefixKey(signedPreKey),
        bundle.signedPreKey.signature,
      )
    ) {
      return yield* fail(
        'InvalidSignature',
        'signed pre-key not signed by the identity key',
      )
    }
    return { identityKey, signedPreKey, preKey }
  })

/** The identity key of a bundle in its 33-byte wire form. */
export const bundleIdentityKey = (
  bundle: PreKeyBundle,
): Result.Result<Uint8Array, SignalError> =>
  Result.map(bundleKey(bundle.identityKey, 'identity key'), prefixKey)

interface OutgoingKeys {
  readonly baseKey: KeyPair
  readonly ratchetKey: KeyPair
  readonly now: number
}

const outgoingSession = (
  bundle: PreKeyBundle,
  ourIdentity: KeyPair,
  { baseKey, ratchetKey, now }: OutgoingKeys,
): Result.Result<SessionState, SignalError> =>
  Result.gen(function* () {
    const remote = yield* checkBundle(bundle)
    const bad = (dh: Result.Result<Uint8Array, SignalError>) =>
      Result.mapError(dh, error => signalError('InvalidPreKey', error.detail))
    const dh1 = yield* bad(agree(ourIdentity.privateKey, remote.signedPreKey))
    const dh2 = yield* bad(agree(baseKey.privateKey, remote.identityKey))
    const dh3 = yield* bad(agree(baseKey.privateKey, remote.signedPreKey))
    const dh4 =
      remote.preKey === undefined
        ? undefined
        : yield* bad(agree(baseKey.privateKey, remote.preKey))
    const rootKey = rootKeyOf(dh1, dh2, dh3, dh4)

    // The first sending chain comes straight from a ratchet step against the
    // signed pre-key, with a fresh ratchet key.
    const ratchet = yield* bad(
      agree(ratchetKey.privateKey, remote.signedPreKey),
    )
    const [nextRootKey, chainKey] = deriveSecrets(
      ratchet,
      rootKey,
      'WhisperRatchet',
      2,
    )
    return {
      registrationId: bundle.registrationId,
      currentRatchet: {
        rootKey: nextRootKey,
        ephemeralKeyPair: ratchetKey,
        lastRemoteEphemeralKey: remote.signedPreKey,
        previousCounter: 0,
      },
      indexInfo: {
        baseKey: baseKey.publicKey,
        baseKeyType: 'ours',
        remoteIdentityKey: prefixKey(remote.identityKey),
        created: now,
        used: now,
        closed: -1,
      },
      pendingPreKey: {
        signedKeyId: bundle.signedPreKey.keyId,
        baseKey: baseKey.publicKey,
        ...(bundle.preKey === undefined
          ? {}
          : { preKeyId: bundle.preKey.keyId }),
      },
      chains: {
        [b64(ratchetKey.publicKey)]: newChain('sending', chainKey),
      },
    }
  })

/**
 * X3DH as the initiator: verifies the bundle, derives a session with fresh
 * base and ratchet keys, closes any open session and adds the new one. The
 * session's `pendingPreKey` makes the first messages `PreKeyWhisperMessage`s.
 */
export const initOutgoing = Effect.fn('SignalSession.initOutgoing')(function* (
  record: SessionRecord,
  bundle: PreKeyBundle,
  ourIdentity: KeyPair,
): Effect.fn.Return<SessionRecord, SignalError, SecureRandom.SecureRandom> {
  const baseKey = yield* Curve.generateKeyPair()
  const ratchetKey = yield* Curve.generateKeyPair()
  const now = yield* Clock.currentTimeMillis
  const session = yield* Effect.fromResult(
    outgoingSession(bundle, ourIdentity, { baseKey, ratchetKey, now }),
  )
  return addSession(closeOpenSessions(record, now), session)
})

interface IncomingSession {
  readonly record: SessionRecord
  readonly session: SessionState
  /** The one-time pre-key a newly created session consumed. */
  readonly preKeyId: number | undefined
}

const incomingSession = (
  record: SessionRecord,
  message: IncomingPreKeyMessage,
  ourIdentity: KeyPair,
  ourSignedPreKey: KeyPair,
  ourPreKey: KeyPair | undefined,
  now: number,
): Result.Result<IncomingSession, SignalError> =>
  Result.gen(function* () {
    // A repeated PreKeyWhisperMessage (the sender has not heard back yet)
    // belongs to the session it created.
    const existing = record.sessions[b64(message.baseKey)]
    if (existing !== undefined) {
      if (existing.indexInfo.baseKeyType === 'ours') {
        return yield* fail('InvalidMessage', 'base key collides with ours')
      }
      return { record, session: existing, preKeyId: undefined }
    }
    if (message.preKeyId !== undefined && ourPreKey === undefined) {
      return yield* fail(
        'InvalidPreKey',
        `unknown one-time pre-key ${message.preKeyId}`,
      )
    }
    const theirIdentity = message.identityKey.slice(1)
    // Same four agreements as the initiator, with the first two swapped
    // because each party plays the other's role in them.
    const dh1 = yield* agree(ourSignedPreKey.privateKey, theirIdentity)
    const dh2 = yield* agree(ourIdentity.privateKey, message.baseKey)
    const dh3 = yield* agree(ourSignedPreKey.privateKey, message.baseKey)
    const dh4 =
      ourPreKey === undefined
        ? undefined
        : yield* agree(ourPreKey.privateKey, message.baseKey)
    const session: SessionState = {
      registrationId: message.registrationId,
      currentRatchet: {
        rootKey: rootKeyOf(dh1, dh2, dh3, dh4),
        ephemeralKeyPair: ourSignedPreKey,
        lastRemoteEphemeralKey: message.baseKey,
        previousCounter: 0,
      },
      indexInfo: {
        baseKey: message.baseKey,
        baseKeyType: 'theirs',
        remoteIdentityKey: message.identityKey,
        created: now,
        used: now,
        closed: -1,
      },
      chains: {},
    }
    return {
      record: addSession(closeOpenSessions(record, now), session),
      session,
      preKeyId: message.preKeyId,
    }
  })

/**
 * X3DH as the responder, from a decoded `PreKeyWhisperMessage`: creates the
 * session from our signed pre-key (and `ourPreKey`, the one-time pre-key the
 * message names) and closes the open one. A message whose base key already has
 * a session leaves the record unchanged. `preKeyId` is set when the new
 * session consumed a one-time pre-key, which the caller must then delete.
 */
export const initIncoming = Effect.fn('SignalSession.initIncoming')(function* (
  record: SessionRecord,
  message: IncomingPreKeyMessage,
  ourIdentity: KeyPair,
  ourSignedPreKey: KeyPair,
  ourPreKey?: KeyPair,
): Effect.fn.Return<
  { readonly record: SessionRecord; readonly preKeyId: number | undefined },
  SignalError
> {
  const now = yield* Clock.currentTimeMillis
  const { record: next, preKeyId } = yield* Effect.fromResult(
    incomingSession(
      record,
      message,
      ourIdentity,
      ourSignedPreKey,
      ourPreKey,
      now,
    ),
  )
  return { record: next, preKeyId }
})

// ---------------------------------------------------------------------------
// Encryption

export interface EncryptResult {
  readonly record: SessionRecord
  readonly type: 'pkmsg' | 'msg'
  readonly ciphertext: Uint8Array
}

const wrapPreKeyMessage = (
  session: SessionState,
  whisper: Uint8Array,
  ourIdentity: KeyPair,
  registrationId: number,
): Uint8Array | undefined => {
  const pending = session.pendingPreKey
  if (pending === undefined) return undefined
  return concat(
    VERSION_PREFIX,
    PreKeyWhisperMessage.encode({
      registrationId,
      ...(pending.preKeyId === undefined ? {} : { preKeyId: pending.preKeyId }),
      signedPreKeyId: pending.signedKeyId,
      baseKey: prefixKey(pending.baseKey),
      identityKey: prefixKey(ourIdentity.publicKey),
      message: whisper,
    }),
  )
}

/**
 * Encrypts `plaintext` on the open session. The result is a `pkmsg` while the
 * remote has not answered yet (the bytes are a `PreKeyWhisperMessage`) and a
 * `msg` (`WhisperMessage`) afterwards. Sending never starts a ratchet step,
 * so it needs no randomness.
 *
 * `ourIdentity` is our identity key pair and `registrationId` our own
 * registration id (it travels in the `PreKeyWhisperMessage`). The caller owns
 * WhatsApp's plaintext padding.
 */
export const encrypt = (
  record: SessionRecord,
  plaintext: Uint8Array,
  ourIdentity: KeyPair,
  registrationId: number,
): Result.Result<EncryptResult, SignalError> =>
  Result.gen(function* () {
    const session = openSessionOf(record)
    if (session === undefined) {
      return yield* fail('NoSession', 'no open session')
    }
    const { ephemeralKeyPair, previousCounter } = session.currentRatchet
    const chainId = b64(ephemeralKeyPair.publicKey)
    const chain = session.chains[chainId]
    const chainKey = chain?.chainKey.key
    if (chain === undefined || chain.chainType !== 'sending' || !chainKey) {
      return yield* fail('InvalidMessage', 'session has no sending chain')
    }

    const counter = chain.chainKey.counter + 1
    const keys = messageKeysOf(hmacSha256(chainKey, MESSAGE_KEY_SEED))
    const body = WhisperMessage.encode({
      ephemeralKey: prefixKey(ephemeralKeyPair.publicKey),
      counter,
      previousCounter,
      ciphertext: aesCbcEncrypt(keys.cipherKey, keys.iv, plaintext),
    })
    const mac = hmacSha256(
      keys.macKey,
      concat(
        prefixKey(ourIdentity.publicKey),
        session.indexInfo.remoteIdentityKey,
        VERSION_PREFIX,
        body,
      ),
    ).subarray(0, MAC_LENGTH)
    const whisper = concat(VERSION_PREFIX, body, mac)
    const preKeyMessage = wrapPreKeyMessage(
      session,
      whisper,
      ourIdentity,
      registrationId,
    )

    const advanced: SessionState = {
      ...session,
      chains: {
        ...session.chains,
        [chainId]: {
          ...chain,
          chainKey: { counter, key: hmacSha256(chainKey, CHAIN_KEY_SEED) },
        },
      },
    }
    return {
      record: replaceSession(record, advanced),
      type: preKeyMessage === undefined ? 'msg' : 'pkmsg',
      ciphertext: preKeyMessage ?? whisper,
    } satisfies EncryptResult
  })

// ---------------------------------------------------------------------------
// Decryption

/** Drops receiving chains beyond the newest `MAX_RECEIVING_CHAINS`. */
const pruneReceivingChains = (
  chains: SessionState['chains'],
): SessionState['chains'] => {
  const entries = Object.entries(chains)
  const receiving = entries.filter(
    ([, chain]) => chain.chainType === 'receiving',
  )
  const excess = receiving.length - MAX_RECEIVING_CHAINS
  if (excess <= 0) return chains
  const dropped = new Set(receiving.slice(0, excess).map(([id]) => id))
  return Object.fromEntries(entries.filter(([id]) => !dropped.has(id)))
}

/**
 * The Diffie-Hellman ratchet step for a message under a ratchet key we have not
 * seen: closes the previous receiving chain (keeping the keys of the messages
 * still in flight, up to `previousCounter`), derives the receiving chain for
 * the new key, then a fresh key pair and sending chain of our own.
 */
const stepRatchet = (
  session: SessionState,
  remoteKey: Uint8Array,
  previousCounter: number,
  nextKeyPair: KeyPair,
): Result.Result<SessionState, SignalError> =>
  Result.gen(function* () {
    const ratchet = session.currentRatchet
    const previousId = b64(ratchet.lastRemoteEphemeralKey)
    const previous = session.chains[previousId]
    const closed =
      previous === undefined
        ? {}
        : {
            [previousId]: closeChain(
              yield* fillMessageKeys(previous, previousCounter),
            ),
          }

    const receiving = yield* agree(
      ratchet.ephemeralKeyPair.privateKey,
      remoteKey,
    )
    const [rootKey, receivingKey] = deriveSecrets(
      receiving,
      ratchet.rootKey,
      'WhisperRatchet',
      2,
    )

    const sendingId = b64(ratchet.ephemeralKeyPair.publicKey)
    const lastSending = session.chains[sendingId]
    const { [sendingId]: _spent, ...kept } = session.chains

    const sending = yield* agree(nextKeyPair.privateKey, remoteKey)
    const [nextRootKey, sendingKey] = deriveSecrets(
      sending,
      rootKey,
      'WhisperRatchet',
      2,
    )
    return {
      ...session,
      currentRatchet: {
        rootKey: nextRootKey,
        ephemeralKeyPair: nextKeyPair,
        lastRemoteEphemeralKey: remoteKey,
        previousCounter:
          lastSending === undefined
            ? ratchet.previousCounter
            : Math.max(lastSending.chainKey.counter, 0),
      },
      chains: pruneReceivingChains({
        ...kept,
        ...closed,
        [b64(remoteKey)]: newChain('receiving', receivingKey),
        [b64(nextKeyPair.publicKey)]: newChain('sending', sendingKey),
      }),
    }
  })

/** Steps the ratchet when the message uses a ratchet key the session has no chain for. */
const ratchetFor = Effect.fnUntraced(function* (
  session: SessionState,
  message: ParsedWhisper,
): Effect.fn.Return<SessionState, SignalError, SecureRandom.SecureRandom> {
  if (session.chains[b64(message.remoteKey)] !== undefined) return session
  const nextKeyPair = yield* Curve.generateKeyPair()
  return yield* Effect.fromResult(
    stepRatchet(
      session,
      message.remoteKey,
      message.previousCounter,
      nextKeyPair,
    ),
  )
})

interface Decrypted {
  readonly session: SessionState
  readonly plaintext: Uint8Array
}

/** Checks the MAC and decrypts one message with the key from its chain. */
const openMessage = (
  session: SessionState,
  message: ParsedWhisper,
  messageKey: Uint8Array,
  ourIdentity: KeyPair,
): Result.Result<Uint8Array, SignalError> =>
  Result.gen(function* () {
    const keys = messageKeysOf(messageKey)
    const expected = hmacSha256(
      keys.macKey,
      concat(
        session.indexInfo.remoteIdentityKey,
        prefixKey(ourIdentity.publicKey),
        VERSION_PREFIX,
        message.body,
      ),
    ).subarray(0, MAC_LENGTH)
    if (!equals(expected, message.mac)) {
      return yield* fail('InvalidMac', 'message authentication failed')
    }
    return yield* Result.mapError(
      aesCbcDecrypt(keys.cipherKey, keys.iv, message.ciphertext),
      error => signalError('InvalidMessage', error.reason),
    )
  })

/** Takes the message's key out of its (stepped) chain. */
const takeMessageKey = (
  session: SessionState,
  message: ParsedWhisper,
): Result.Result<
  { readonly chain: Chain; readonly messageKey: Uint8Array },
  SignalError
> =>
  Result.gen(function* () {
    const chain = session.chains[b64(message.remoteKey)]
    if (chain === undefined || chain.chainType !== 'receiving') {
      return yield* fail('InvalidMessage', 'no receiving chain for message')
    }
    const filled = yield* fillMessageKeys(chain, message.counter)
    const { [String(message.counter)]: messageKey, ...remaining } =
      filled.messageKeys
    if (messageKey === undefined) {
      return yield* fail(
        'DuplicateMessage',
        `message key ${message.counter} already used`,
      )
    }
    return { chain: { ...filled, messageKeys: remaining }, messageKey }
  })

/** Decrypts `message` with one session, without touching the others. */
const decryptWithSession = Effect.fnUntraced(function* (
  session: SessionState,
  message: ParsedWhisper,
  ourIdentity: KeyPair,
  now: number,
): Effect.fn.Return<Decrypted, SignalError, SecureRandom.SecureRandom> {
  const stepped = yield* ratchetFor(session, message)
  const { chain, messageKey } = yield* Effect.fromResult(
    takeMessageKey(stepped, message),
  )
  const plaintext = yield* Effect.fromResult(
    openMessage(stepped, message, messageKey, ourIdentity),
  )
  // The remote answered, so the pre-key bundle no longer needs repeating.
  const { pendingPreKey: _answered, ...answered } = stepped
  return {
    plaintext,
    session: {
      ...answered,
      indexInfo: { ...stepped.indexInfo, used: now },
      chains: { ...stepped.chains, [b64(message.remoteKey)]: chain },
    },
  }
})

/**
 * The error to report when no session could decrypt: a duplicate wins (the
 * message was fine, it just arrived twice), otherwise the preferred session's.
 */
const reportedError = (errors: ReadonlyArray<SignalError>): SignalError =>
  errors.find(error => error.reason === 'DuplicateMessage') ??
  errors[0] ??
  signalError('NoSession', 'no session')

/** Tries the sessions in order and stops at the first that decrypts. */
const decryptWithAnySession = Effect.fnUntraced(function* (
  record: SessionRecord,
  message: ParsedWhisper,
  ourIdentity: KeyPair,
  now: number,
): Effect.fn.Return<Decrypted, SignalError, SecureRandom.SecureRandom> {
  const errors: Array<SignalError> = []
  for (const session of sessionsByPreference(record)) {
    const outcome = yield* Effect.result(
      decryptWithSession(session, message, ourIdentity, now),
    )
    if (Result.isSuccess(outcome)) return outcome.success
    errors.push(outcome.failure)
  }
  return yield* reportedError(errors)
})

export interface DecryptResult {
  readonly record: SessionRecord
  readonly plaintext: Uint8Array
}

/**
 * Decrypts a `msg` (`WhisperMessage`). The open session is tried first, then
 * the closed ones, most recently used first, so messages that were in flight
 * when a session was replaced still decrypt. Fails with `NoSession` when the
 * record has no sessions, `Version`, `InvalidMessage`, `InvalidMac` or
 * `DuplicateMessage` otherwise; a failure never changes the record.
 */
export const decryptWhisper = Effect.fn('SignalSession.decryptWhisper')(
  function* (
    record: SessionRecord,
    bytes: Uint8Array,
    ourIdentity: KeyPair,
  ): Effect.fn.Return<DecryptResult, SignalError, SecureRandom.SecureRandom> {
    const message = yield* Effect.fromResult(parseWhisper(bytes))
    const now = yield* Clock.currentTimeMillis
    const { session, plaintext } = yield* decryptWithAnySession(
      record,
      message,
      ourIdentity,
      now,
    )
    return { record: replaceSession(record, session), plaintext }
  },
)

export interface DecryptPreKeyResult extends DecryptResult {
  /** The consumed one-time pre-key, to delete from the store. */
  readonly preKeyId: number | undefined
}

/**
 * Decrypts a `pkmsg`: creates the session from the message (see
 * {@link initIncoming}) unless one for its base key exists, then decrypts the
 * embedded `WhisperMessage` with it. Nothing is created when decryption fails.
 */
export const decryptPreKeyWhisper = Effect.fn(
  'SignalSession.decryptPreKeyWhisper',
)(function* (
  record: SessionRecord,
  message: IncomingPreKeyMessage,
  ourIdentity: KeyPair,
  ourSignedPreKey: KeyPair,
  ourPreKey?: KeyPair,
): Effect.fn.Return<
  DecryptPreKeyResult,
  SignalError,
  SecureRandom.SecureRandom
> {
  const now = yield* Clock.currentTimeMillis
  const incoming = yield* Effect.fromResult(
    incomingSession(
      record,
      message,
      ourIdentity,
      ourSignedPreKey,
      ourPreKey,
      now,
    ),
  )
  const inner = yield* Effect.fromResult(parseWhisper(message.message))
  const { session, plaintext } = yield* decryptWithSession(
    incoming.session,
    inner,
    ourIdentity,
    now,
  )
  return {
    record: replaceSession(incoming.record, session),
    plaintext,
    preKeyId: incoming.preKeyId,
  }
})
