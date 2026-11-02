/**
 * The Signal protocol on top of the auth store: addresses, persistence,
 * per-address locking and identity trust around the pure transitions of
 * `SignalSession` (1:1 chats) and `SenderKey` (groups).
 *
 * Storage layout, shared with Baileys' `jidToSignalProtocolAddress`:
 *
 * - `session` records live under `${signalUser}.${device}`, where the Signal
 *   user is the JID user, suffixed `_${domainType}` outside the plain WhatsApp
 *   domain (`15551234567`, `987654321_1` for a LID, `..._128` hosted).
 * - `sender-key` records live under `${groupJid}::${signalUser}::${device}`.
 * - `identity-key` holds the 33-byte identity key last seen for an address.
 * - One-time `pre-key`s are stored under their decimal id and deleted once a
 *   session consumed them; the signed pre-key is always `creds.signedPreKey`.
 *
 * @module
 */
import { Context, Effect, Layer, Option, Result } from 'effect'
import { SecureRandom } from 'effect/crypto'

import { AuthStore } from './AuthStore'
import type { AuthStoreError, KeyData } from './AuthStore'
import { equals } from './Crypto'
import * as Jid from './Jid'
import { SenderKeyRecord } from './SenderKey'
import * as SenderKey from './SenderKey'
import { SessionRecord, SignalError, signalError } from './SignalSession'
import * as SignalSession from './SignalSession'
import type { IncomingPreKeyMessage, PreKeyBundle } from './SignalSession'
import type { KeyPair } from './Types'

export { SignalError } from './SignalSession'
export type { PreKeyBundle } from './SignalSession'

// ---------------------------------------------------------------------------
// Addresses

/** A Signal protocol address: one device of one account. */
export interface SignalAddress {
  /** The Signal user: the JID user, suffixed `_${domainType}` outside the WhatsApp domain. */
  readonly name: string
  readonly device: number
  /** `${name}.${device}`, the id of the device's session record and its lock key. */
  readonly key: string
}

/** The only device number that denotes a hosted (Cloud API) device. */
const HOSTED_DEVICE = 99

/** Maps a JID to its Signal address. */
export const signalAddress = (
  jid: string,
): Result.Result<SignalAddress, SignalError> =>
  Result.gen(function* () {
    const decoded = yield* Result.fromOption(Jid.decode(jid), () =>
      signalError('InvalidMessage', `not a JID: ${jid}`),
    )
    const device = decoded.device ?? 0
    if (decoded.user === '') {
      return yield* Result.fail(
        signalError('InvalidMessage', `no user: ${jid}`),
      )
    }
    if (
      device === HOSTED_DEVICE &&
      decoded.server !== 'hosted' &&
      decoded.server !== 'hosted.lid'
    ) {
      return yield* Result.fail(
        signalError('InvalidMessage', `device 99 on a non-hosted JID: ${jid}`),
      )
    }
    const name =
      decoded.domainType === Jid.DomainType.Whatsapp
        ? decoded.user
        : `${decoded.user}_${decoded.domainType}`
    return { name, device, key: `${name}.${device}` }
  })

/** The store id of a group member's sender key: `${groupJid}::${signalUser}::${device}`. */
export const senderKeyName = (
  groupJid: string,
  jid: string,
): Result.Result<string, SignalError> =>
  Result.map(
    signalAddress(jid),
    address => `${groupJid}::${address.name}::${address.device}`,
  )

// ---------------------------------------------------------------------------
// The service

const toSignalError = (error: SignalError | AuthStoreError): SignalError =>
  error._tag === 'SignalError'
    ? error
    : signalError('Store', error.reason, error)

const makeSignalRepository = Effect.gen(function* () {
  const store = yield* AuthStore
  const crypto = yield* SecureRandom.SecureRandom

  /** Every operation maps persistence failures and gets its randomness from `crypto`. */
  const operation = <A, E extends SignalError | AuthStoreError>(
    self: Effect.Effect<A, E, SecureRandom.SecureRandom>,
  ): Effect.Effect<A, SignalError> =>
    self.pipe(
      Effect.mapError(toSignalError),
      Effect.provideService(SecureRandom.SecureRandom, crypto),
    )

  const credentials = store.creds.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(signalError('Store', 'no credentials in the auth store')),
        onSome: creds => Effect.succeed(creds),
      }),
    ),
  )

  // -- sessions ------------------------------------------------------------

  const decodeSession = (
    address: SignalAddress,
    stored: Uint8Array | undefined,
  ): Effect.Effect<Option.Option<SessionRecord>> => {
    if (stored === undefined) return Effect.succeed(Option.none())
    const decoded = SessionRecord.decode(stored)
    return Result.isSuccess(decoded)
      ? Effect.succeed(Option.some(decoded.success))
      : Effect.logWarning(
          `discarding corrupt session record for ${address.key}`,
        ).pipe(Effect.as(Option.none()))
  }

  const loadSession = (
    address: SignalAddress,
  ): Effect.Effect<Option.Option<SessionRecord>, AuthStoreError> =>
    store
      .getKeys('session', [address.key])
      .pipe(Effect.flatMap(found => decodeSession(address, found[address.key])))

  const requireSession = (address: SignalAddress) =>
    loadSession(address).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              signalError('NoSession', `no session for ${address.key}`),
            ),
          onSome: (record: SessionRecord) => Effect.succeed(record),
        }),
      ),
    )

  const sessionWrite = (
    address: SignalAddress,
    record: SessionRecord,
  ): KeyData => ({ session: { [address.key]: SessionRecord.encode(record) } })

  // -- identities ----------------------------------------------------------

  const loadIdentity = (address: SignalAddress) =>
    store
      .getKeys('identity-key', [address.key])
      .pipe(Effect.map(found => found[address.key]))

  /**
   * Trust on first use: an identity is new, unchanged or changed. A changed one
   * replaces the stored key (WhatsApp does not block) and the old sessions are
   * not reused, since they belong to the previous identity.
   */
  const trust = (
    address: SignalAddress,
    known: Uint8Array | undefined,
    seen: Uint8Array,
  ) => {
    const changed = known !== undefined && !equals(known, seen)
    const write: KeyData =
      known !== undefined && !changed
        ? {}
        : { 'identity-key': { [address.key]: seen } }
    return { changed, write }
  }

  const logIdentityChanged = (address: SignalAddress) =>
    Effect.logInfo(
      `identity key of ${address.key} changed; its sessions were reset`,
    )

  // -- 1:1 operations, run while holding the address lock ------------------

  const encryptLocked = Effect.fnUntraced(function* (
    address: SignalAddress,
    plaintext: Uint8Array,
  ) {
    const creds = yield* credentials
    const record = yield* requireSession(address)
    const result = yield* Effect.fromResult(
      SignalSession.encrypt(
        record,
        plaintext,
        creds.signedIdentityKey,
        creds.registrationId,
      ),
    )
    yield* store.setKeys(sessionWrite(address, result.record))
    return { type: result.type, ciphertext: result.ciphertext }
  })

  const decryptWhisperLocked = Effect.fnUntraced(function* (
    address: SignalAddress,
    bytes: Uint8Array,
  ) {
    const creds = yield* credentials
    const record = yield* requireSession(address)
    const result = yield* SignalSession.decryptWhisper(
      record,
      bytes,
      creds.signedIdentityKey,
    )
    yield* store.setKeys(sessionWrite(address, result.record))
    return result.plaintext
  })

  const loadPreKey = (
    id: number | undefined,
  ): Effect.Effect<KeyPair | undefined, AuthStoreError> =>
    id === undefined
      ? Effect.succeed(undefined)
      : store
          .getKeys('pre-key', [String(id)])
          .pipe(Effect.map(found => found[String(id)]))

  const decryptPreKeyLocked = Effect.fnUntraced(function* (
    address: SignalAddress,
    message: IncomingPreKeyMessage,
  ) {
    const creds = yield* credentials
    const identity = trust(
      address,
      yield* loadIdentity(address),
      message.identityKey,
    )
    const record = identity.changed
      ? SessionRecord.empty
      : Option.getOrElse(yield* loadSession(address), () => SessionRecord.empty)
    const result = yield* SignalSession.decryptPreKeyWhisper(
      record,
      message,
      creds.signedIdentityKey,
      creds.signedPreKey.keyPair,
      yield* loadPreKey(message.preKeyId),
    )
    // Everything is written together, and only once the message decrypted.
    yield* store.setKeys({
      ...sessionWrite(address, result.record),
      ...identity.write,
      ...(result.preKeyId === undefined
        ? {}
        : { 'pre-key': { [String(result.preKeyId)]: null } }),
    })
    if (identity.changed) yield* logIdentityChanged(address)
    return result.plaintext
  })

  const injectLocked = Effect.fnUntraced(function* (
    address: SignalAddress,
    bundle: PreKeyBundle,
  ) {
    const creds = yield* credentials
    const identity = trust(
      address,
      yield* loadIdentity(address),
      yield* Effect.fromResult(SignalSession.bundleIdentityKey(bundle)),
    )
    const record = identity.changed
      ? SessionRecord.empty
      : Option.getOrElse(yield* loadSession(address), () => SessionRecord.empty)
    const next = yield* SignalSession.initOutgoing(
      record,
      bundle,
      creds.signedIdentityKey,
    )
    yield* store.setKeys({ ...sessionWrite(address, next), ...identity.write })
    if (identity.changed) yield* logIdentityChanged(address)
  })

  const encryptMessage = Effect.fn('SignalRepository.encryptMessage')(
    function* (jid: string, plaintext: Uint8Array) {
      const address = yield* Effect.fromResult(signalAddress(jid))
      return yield* store.transaction(
        address.key,
        encryptLocked(address, plaintext),
      )
    },
    operation,
  )

  const decryptMessage = Effect.fn('SignalRepository.decryptMessage')(
    function* (jid: string, type: 'pkmsg' | 'msg', ciphertext: Uint8Array) {
      const address = yield* Effect.fromResult(signalAddress(jid))
      if (type === 'msg') {
        return yield* store.transaction(
          address.key,
          decryptWhisperLocked(address, ciphertext),
        )
      }
      const message = yield* Effect.fromResult(
        SignalSession.decodePreKeyWhisper(ciphertext),
      )
      return yield* store.transaction(
        address.key,
        decryptPreKeyLocked(address, message),
      )
    },
    operation,
  )

  const injectE2ESession = Effect.fn('SignalRepository.injectE2ESession')(
    function* (jid: string, bundle: PreKeyBundle) {
      const address = yield* Effect.fromResult(signalAddress(jid))
      yield* store.transaction(address.key, injectLocked(address, bundle))
    },
    operation,
  )

  const hasSession = Effect.fn('SignalRepository.hasSession')(function* (
    jid: string,
  ) {
    const address = yield* Effect.fromResult(signalAddress(jid))
    const record = yield* store.transaction(address.key, loadSession(address))
    return Option.exists(record, SignalSession.hasOpenSession)
  }, operation)

  const deleteSessions = Effect.fn('SignalRepository.deleteSessions')(
    function* (jids: ReadonlyArray<string>) {
      const addresses = yield* Effect.forEach(jids, jid =>
        Effect.fromResult(signalAddress(jid)),
      )
      yield* Effect.forEach(
        addresses,
        address =>
          store.transaction(
            address.key,
            store.setKeys({ session: { [address.key]: null } }),
          ),
        { discard: true },
      )
    },
    operation,
  )

  // -- groups, run while holding the group lock ------------------------------

  const loadSenderKey = (
    name: string,
  ): Effect.Effect<SenderKeyRecord, AuthStoreError> =>
    store.getKeys('sender-key', [name]).pipe(
      Effect.flatMap(found => {
        const stored = found[name]
        if (stored === undefined) return Effect.succeed(SenderKeyRecord.empty)
        const decoded = SenderKeyRecord.decode(stored)
        return Result.isSuccess(decoded)
          ? Effect.succeed(decoded.success)
          : Effect.logWarning(`discarding corrupt sender key ${name}`).pipe(
              Effect.as(SenderKeyRecord.empty),
            )
      }),
    )

  const saveSenderKey = (name: string, record: SenderKeyRecord) =>
    store.setKeys({ 'sender-key': { [name]: SenderKeyRecord.encode(record) } })

  const encryptGroupLocked = Effect.fnUntraced(function* (
    name: string,
    plaintext: Uint8Array,
  ) {
    const distribution = yield* SenderKey.createDistribution(
      yield* loadSenderKey(name),
    )
    // The distribution message is taken first: it carries the chain as it
    // stands before this message advances it.
    const encrypted = yield* SenderKey.encrypt(distribution.record, plaintext)
    yield* saveSenderKey(name, encrypted.record)
    return {
      ciphertext: encrypted.ciphertext,
      senderKeyDistributionMessage: distribution.message,
    }
  })

  const decryptGroupLocked = Effect.fnUntraced(function* (
    name: string,
    ciphertext: Uint8Array,
  ) {
    const record = yield* loadSenderKey(name)
    const result = yield* Effect.fromResult(
      SenderKey.decrypt(record, ciphertext),
    )
    yield* saveSenderKey(name, result.record)
    return result.plaintext
  })

  const processDistributionLocked = Effect.fnUntraced(function* (
    name: string,
    bytes: Uint8Array,
  ) {
    const record = yield* loadSenderKey(name)
    const next = yield* Effect.fromResult(
      SenderKey.processDistribution(record, bytes),
    )
    yield* saveSenderKey(name, next)
  })

  const encryptGroupMessage = Effect.fn('SignalRepository.encryptGroupMessage')(
    function* (groupJid: string, meJid: string, plaintext: Uint8Array) {
      const name = yield* Effect.fromResult(senderKeyName(groupJid, meJid))
      return yield* store.transaction(
        groupJid,
        encryptGroupLocked(name, plaintext),
      )
    },
    operation,
  )

  const decryptGroupMessage = Effect.fn('SignalRepository.decryptGroupMessage')(
    function* (groupJid: string, authorJid: string, ciphertext: Uint8Array) {
      const name = yield* Effect.fromResult(senderKeyName(groupJid, authorJid))
      return yield* store.transaction(
        groupJid,
        decryptGroupLocked(name, ciphertext),
      )
    },
    operation,
  )

  const processSenderKeyDistributionMessage = Effect.fn(
    'SignalRepository.processSenderKeyDistributionMessage',
  )(function* (groupJid: string, authorJid: string, bytes: Uint8Array) {
    const name = yield* Effect.fromResult(senderKeyName(groupJid, authorJid))
    yield* store.transaction(groupJid, processDistributionLocked(name, bytes))
  }, operation)

  return SignalRepository.of({
    encryptMessage,
    decryptMessage,
    encryptGroupMessage,
    decryptGroupMessage,
    processSenderKeyDistributionMessage,
    injectE2ESession,
    hasSession,
    deleteSessions,
  })
})

/**
 * Signal encryption for 1:1 chats (sessions) and groups (sender keys).
 *
 * Every operation runs inside `AuthStore.transaction`, keyed by the device's
 * address for sessions and by the group JID for sender keys, so concurrent
 * calls for one peer never interleave. Persistence failures surface as
 * `SignalError` with reason `Store`.
 *
 * Padding is the caller's: this service encrypts and decrypts exactly the
 * bytes it is given. The messaging layer appends WhatsApp's random padding
 * (`pad = (random byte & 0x0f) + 1` bytes, each equal to `pad`) before
 * encrypting and strips it after decrypting.
 */
export class SignalRepository extends Context.Service<
  SignalRepository,
  {
    /**
     * Encrypts for the device's open session: a `pkmsg` until the device has
     * answered, a `msg` afterwards. `NoSession` without a session.
     */
    encryptMessage(
      jid: string,
      plaintext: Uint8Array,
    ): Effect.Effect<
      { type: 'pkmsg' | 'msg'; ciphertext: Uint8Array },
      SignalError
    >
    /**
     * Decrypts a `pkmsg` (creating the session, consuming the one-time
     * pre-key and trusting or replacing the sender's identity) or a `msg`
     * (any session of the device, the open one first).
     */
    decryptMessage(
      jid: string,
      type: 'pkmsg' | 'msg',
      ciphertext: Uint8Array,
    ): Effect.Effect<Uint8Array, SignalError>
    /**
     * Encrypts a group message with our sender key for the group, creating it
     * on first use. Also returns the `SenderKeyDistributionMessage` for the
     * key as it was before this message, to deliver to members that lack it.
     */
    encryptGroupMessage(
      groupJid: string,
      meJid: string,
      plaintext: Uint8Array,
    ): Effect.Effect<
      { ciphertext: Uint8Array; senderKeyDistributionMessage: Uint8Array },
      SignalError
    >
    decryptGroupMessage(
      groupJid: string,
      authorJid: string,
      ciphertext: Uint8Array,
    ): Effect.Effect<Uint8Array, SignalError>
    processSenderKeyDistributionMessage(
      groupJid: string,
      authorJid: string,
      bytes: Uint8Array,
    ): Effect.Effect<void, SignalError>
    /** Starts a session from a pre-key bundle, replacing the open one. */
    injectE2ESession(
      jid: string,
      bundle: PreKeyBundle,
    ): Effect.Effect<void, SignalError>
    /** Whether the device has an open session. */
    hasSession(jid: string): Effect.Effect<boolean, SignalError>
    deleteSessions(
      jids: ReadonlyArray<string>,
    ): Effect.Effect<void, SignalError>
  }
>()('@robotina/whatsapp/SignalRepository') {
  static readonly layer: Layer.Layer<
    SignalRepository,
    never,
    AuthStore | SecureRandom.SecureRandom
  > = Layer.effect(SignalRepository, makeSignalRepository)
}
