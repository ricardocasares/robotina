/**
 * Group sender keys: the "sender key" half of the Signal protocol that WhatsApp
 * uses for group chats.
 *
 * Every member of a group has one sender key of their own: a symmetric chain
 * plus a signing key pair. The member distributes it once to the other members
 * (a `SenderKeyDistributionMessage` sent over the pairwise sessions), and then
 * encrypts every group message once with it, signed with the signing key.
 *
 * Like `SignalSession`, everything here is a pure transition on a
 * {@link SenderKeyRecord}; `SignalRepository` stores the records. The chain
 * logic deliberately mirrors Baileys' `GroupCipher`, because that is what
 * WhatsApp interoperates with: the first message of a chain uses iteration 0
 * and every later message uses `iteration + 1`, leaving the key of the skipped
 * iteration in `senderMessageKeys`. Receivers skip ahead over the gap.
 *
 * @module
 */
import { Effect, Result, Schema } from 'effect'
import { SecureRandom } from 'effect/crypto'

import {
  Curve,
  aesCbcDecrypt,
  aesCbcEncrypt,
  concat,
  hmacSha256,
  randomBytes,
} from './Crypto'
import {
  MAX_SKIPPED_MESSAGES,
  VERSION_BYTE,
  deriveSecrets,
  prefixKey,
  signalError,
  stripVersion,
} from './SignalSession'
import type { SignalError } from './SignalSession'
import { Bytes } from './Types'
import { SenderKeyDistributionMessage, SenderKeyMessage } from './proto/Signal'

/** States kept per sender; a new distribution pushes the oldest out. */
export const MAX_SENDER_KEY_STATES = 5

const SIGNATURE_LENGTH = 64
const ZEROS = new Uint8Array(32)
const MESSAGE_KEY_SEED = Uint8Array.of(0x01)
const CHAIN_KEY_SEED = Uint8Array.of(0x02)
const VERSION_PREFIX = Uint8Array.of(VERSION_BYTE)

// ---------------------------------------------------------------------------
// Schemas

const MessageKeySeed = Schema.Struct({ iteration: Schema.Int, seed: Bytes })
type MessageKeySeed = typeof MessageKeySeed.Type

/** One sender key: the chain, the signing key and the keys of skipped iterations. */
export const SenderKeyState = Schema.Struct({
  senderKeyId: Schema.Int,
  senderChainKey: Schema.Struct({ iteration: Schema.Int, seed: Bytes }),
  senderSigningKey: Schema.Struct({
    /** 32 bytes, no `0x05` prefix. */
    public: Bytes,
    /** Only the owner of the sender key has it. */
    private: Schema.optionalKey(Bytes),
  }),
  senderMessageKeys: Schema.Array(MessageKeySeed),
})
export type SenderKeyState = typeof SenderKeyState.Type

const SenderKeyRecordSchema = Schema.Struct({
  /** Oldest first; the last state is the one used to encrypt. */
  states: Schema.Array(SenderKeyState),
})
type SenderKeyRecordType = typeof SenderKeyRecordSchema.Type

const emptyRecord: SenderKeyRecordType = { states: [] }

const recordJson = Schema.fromJsonString(SenderKeyRecordSchema)
const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder()

const encodeRecord = (record: SenderKeyRecordType): Uint8Array =>
  utf8Encoder.encode(Schema.encodeSync(recordJson)(record))

const decodeRecord = (
  bytes: Uint8Array,
): Result.Result<SenderKeyRecordType, SignalError> =>
  Result.mapError(
    Schema.decodeResult(recordJson)(utf8Decoder.decode(bytes)),
    error => signalError('Store', 'corrupt sender key record', error),
  )

/**
 * Everything known about one sender's keys in one group. `encode`/`decode`
 * turn it into the UTF-8 JSON bytes stored under the `sender-key` key kind.
 */
export const SenderKeyRecord = Object.assign(SenderKeyRecordSchema, {
  empty: emptyRecord,
  encode: encodeRecord,
  decode: decodeRecord,
})
export type SenderKeyRecord = SenderKeyRecordType

// ---------------------------------------------------------------------------
// Helpers

const fail = (
  reason: SignalError['reason'],
  detail?: string,
): Result.Result<never, SignalError> => Result.fail(signalError(reason, detail))

/** The IV and AES-256 key of one message: `WhisperGroup` derivation of its key seed. */
const messageKeyOf = (seed: Uint8Array) => {
  const [first, second] = deriveSecrets(seed, ZEROS, 'WhisperGroup', 2)
  return {
    iv: first.slice(0, 16),
    cipherKey: concat(first.slice(16, 32), second.slice(0, 16)),
  }
}

interface Advanced {
  readonly state: SenderKeyState
  readonly messageKey: MessageKeySeed
}

/**
 * Moves the chain to `iteration` and returns that iteration's message key,
 * remembering the keys of the iterations it skips. An iteration behind the
 * chain is served from the remembered keys (once); otherwise it is a repeat.
 */
const advance = (
  state: SenderKeyState,
  iteration: number,
): Result.Result<Advanced, SignalError> => {
  const chain = state.senderChainKey
  if (chain.iteration > iteration) {
    const remembered = state.senderMessageKeys.find(
      key => key.iteration === iteration,
    )
    if (remembered === undefined) {
      return fail(
        'DuplicateMessage',
        `old iteration ${iteration} (chain is at ${chain.iteration})`,
      )
    }
    return Result.succeed({
      state: {
        ...state,
        senderMessageKeys: state.senderMessageKeys.filter(
          key => key !== remembered,
        ),
      },
      messageKey: remembered,
    })
  }
  if (iteration - chain.iteration > MAX_SKIPPED_MESSAGES) {
    return fail('InvalidMessage', 'iteration too far in the future')
  }

  const skipped: Array<MessageKeySeed> = []
  let seed = chain.seed
  for (let at = chain.iteration; at < iteration; at++) {
    skipped.push({ iteration: at, seed: hmacSha256(seed, MESSAGE_KEY_SEED) })
    seed = hmacSha256(seed, CHAIN_KEY_SEED)
  }
  return Result.succeed({
    state: {
      ...state,
      senderChainKey: {
        iteration: iteration + 1,
        seed: hmacSha256(seed, CHAIN_KEY_SEED),
      },
      senderMessageKeys: [...state.senderMessageKeys, ...skipped].slice(
        -MAX_SKIPPED_MESSAGES,
      ),
    },
    messageKey: { iteration, seed: hmacSha256(seed, MESSAGE_KEY_SEED) },
  })
}

const replaceState = (
  record: SenderKeyRecord,
  previous: SenderKeyState,
  next: SenderKeyState,
): SenderKeyRecord => ({
  states: record.states.map(state => (state === previous ? next : state)),
})

// ---------------------------------------------------------------------------
// Distribution

const freshState = Effect.fnUntraced(function* () {
  const idBytes = yield* randomBytes(4)
  const seed = yield* randomBytes(32)
  const signing = yield* Curve.generateKeyPair()
  const view = new DataView(idBytes.buffer, idBytes.byteOffset, 4)
  return {
    senderKeyId: view.getUint32(0) & 0x7fffffff,
    senderChainKey: { iteration: 0, seed },
    senderSigningKey: {
      public: signing.publicKey,
      private: signing.privateKey,
    },
    senderMessageKeys: [],
  } satisfies SenderKeyState
})

/** The state used to encrypt, creating the first one for an empty record. */
const currentState = Effect.fnUntraced(function* (
  record: SenderKeyRecord,
): Effect.fn.Return<
  { readonly record: SenderKeyRecord; readonly state: SenderKeyState },
  never,
  SecureRandom.SecureRandom
> {
  const latest = record.states.at(-1)
  if (latest !== undefined) return { record, state: latest }
  const state = yield* freshState()
  return { record: { states: [state] }, state }
})

/**
 * The message that gives other members our sender key:
 * `0x33 || protobuf{id, iteration, chainKey, signingKey = 0x05 || public}`.
 * An empty record first gets a new sender key (random id below 2^31, 32-byte
 * chain seed, fresh signing key pair). The message carries the chain as it is
 * now, so call this before encrypting the message it should accompany.
 */
export const createDistribution = Effect.fn('SenderKey.createDistribution')(
  function* (
    record: SenderKeyRecord,
  ): Effect.fn.Return<
    { readonly record: SenderKeyRecord; readonly message: Uint8Array },
    never,
    SecureRandom.SecureRandom
  > {
    const current = yield* currentState(record)
    return {
      record: current.record,
      message: concat(
        VERSION_PREFIX,
        SenderKeyDistributionMessage.encode({
          id: current.state.senderKeyId,
          iteration: current.state.senderChainKey.iteration,
          chainKey: current.state.senderChainKey.seed,
          signingKey: prefixKey(current.state.senderSigningKey.public),
        }),
      ),
    }
  },
)

/**
 * Stores the sender key another member sent us. A distribution for an id we
 * already know changes nothing (our chain is at least as far along, and a
 * replayed message must not rewind it); a new id becomes the newest state and
 * pushes the oldest out beyond {@link MAX_SENDER_KEY_STATES}.
 */
export const processDistribution = (
  record: SenderKeyRecord,
  bytes: Uint8Array,
): Result.Result<SenderKeyRecord, SignalError> =>
  Result.gen(function* () {
    const rest = yield* stripVersion(bytes, 'SenderKeyDistributionMessage')
    const message = yield* Result.mapError(
      SenderKeyDistributionMessage.decode(rest),
      error =>
        signalError(
          'InvalidMessage',
          `SenderKeyDistributionMessage: ${error.reason}`,
        ),
    )
    const { id, chainKey, signingKey } = message
    if (id === undefined || chainKey === undefined || !signingKey) {
      return yield* fail(
        'InvalidMessage',
        'SenderKeyDistributionMessage is incomplete',
      )
    }
    const signingPublic =
      signingKey.length === 33 && signingKey[0] === 0x05
        ? signingKey.slice(1)
        : signingKey
    if (signingPublic.length !== 32) {
      return yield* fail('InvalidMessage', 'signing key must be 32 or 33 bytes')
    }
    if (record.states.some(state => state.senderKeyId === id)) return record
    const added: SenderKeyState = {
      senderKeyId: id,
      senderChainKey: { iteration: message.iteration ?? 0, seed: chainKey },
      senderSigningKey: { public: signingPublic },
      senderMessageKeys: [],
    }
    return { states: [...record.states, added].slice(-MAX_SENDER_KEY_STATES) }
  })

// ---------------------------------------------------------------------------
// Encryption and decryption

/**
 * Encrypts a group message with our newest sender key and advances its chain.
 * The bytes are `0x33 || protobuf{id, iteration, ciphertext} || signature`,
 * the XEdDSA signature (64 bytes) covering everything before it. Fails with
 * `NoSession` when the record has no sender key of ours; callers create one
 * with {@link createDistribution} first. The caller owns plaintext padding.
 */
export const encrypt = Effect.fn('SenderKey.encrypt')(function* (
  record: SenderKeyRecord,
  plaintext: Uint8Array,
): Effect.fn.Return<
  { readonly record: SenderKeyRecord; readonly ciphertext: Uint8Array },
  SignalError,
  SecureRandom.SecureRandom
> {
  const state = record.states.at(-1)
  const signingKey = state?.senderSigningKey.private
  if (state === undefined || signingKey === undefined) {
    return yield* signalError('NoSession', 'no sender key to encrypt with')
  }
  const iteration = state.senderChainKey.iteration
  const { state: advanced, messageKey } = yield* Effect.fromResult(
    advance(state, iteration === 0 ? 0 : iteration + 1),
  )
  const { iv, cipherKey } = messageKeyOf(messageKey.seed)
  const signed = concat(
    VERSION_PREFIX,
    SenderKeyMessage.encode({
      id: state.senderKeyId,
      iteration: messageKey.iteration,
      ciphertext: aesCbcEncrypt(cipherKey, iv, plaintext),
    }),
  )
  const signature = yield* Curve.sign(signingKey, signed)
  return {
    record: replaceState(record, state, advanced),
    ciphertext: concat(signed, signature),
  }
})

interface ParsedGroupMessage {
  /** Version byte and protobuf: what the signature covers. */
  readonly signed: Uint8Array
  readonly signature: Uint8Array
  readonly id: number
  readonly iteration: number
  readonly ciphertext: Uint8Array
}

const parseGroupMessage = (
  bytes: Uint8Array,
): Result.Result<ParsedGroupMessage, SignalError> =>
  Result.gen(function* () {
    const rest = yield* stripVersion(bytes, 'SenderKeyMessage')
    if (rest.length <= SIGNATURE_LENGTH) {
      return yield* fail('InvalidMessage', 'SenderKeyMessage too short')
    }
    const split = bytes.length - SIGNATURE_LENGTH
    const message = yield* Result.mapError(
      SenderKeyMessage.decode(bytes.subarray(1, split)),
      error =>
        signalError('InvalidMessage', `SenderKeyMessage: ${error.reason}`),
    )
    const { id, iteration, ciphertext } = message
    if (id === undefined || iteration === undefined || !ciphertext) {
      return yield* fail('InvalidMessage', 'SenderKeyMessage is incomplete')
    }
    return {
      signed: bytes.subarray(0, split),
      signature: bytes.subarray(split),
      id,
      iteration,
      ciphertext,
    }
  })

/**
 * Decrypts a group message from the sender whose record this is: finds the
 * state by id (`NoSession` when unknown), verifies the signature
 * (`InvalidSignature`), then takes the message key of its iteration, skipping
 * ahead at most 2000 iterations (`InvalidMessage`) and serving earlier
 * iterations only once (`DuplicateMessage`). A failure never changes the
 * record.
 */
export const decrypt = (
  record: SenderKeyRecord,
  bytes: Uint8Array,
): Result.Result<
  { readonly record: SenderKeyRecord; readonly plaintext: Uint8Array },
  SignalError
> =>
  Result.gen(function* () {
    const message = yield* parseGroupMessage(bytes)
    const state = record.states.find(
      candidate => candidate.senderKeyId === message.id,
    )
    if (state === undefined) {
      return yield* fail('NoSession', `no sender key with id ${message.id}`)
    }
    if (
      !Curve.verify(
        state.senderSigningKey.public,
        message.signed,
        message.signature,
      )
    ) {
      return yield* fail('InvalidSignature', 'sender key message signature')
    }
    const { state: advanced, messageKey } = yield* advance(
      state,
      message.iteration,
    )
    const { iv, cipherKey } = messageKeyOf(messageKey.seed)
    const plaintext = yield* Result.mapError(
      aesCbcDecrypt(cipherKey, iv, message.ciphertext),
      error => signalError('InvalidMessage', error.reason),
    )
    return { record: replaceState(record, state, advanced), plaintext }
  })
