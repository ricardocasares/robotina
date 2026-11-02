import { Effect, Schema } from 'effect'
import { SecureRandom } from 'effect/crypto'

import { Bytes, KeyPair, SignedKeyPair } from './Types'

/** Identifies one message inside a chat. */
export const MessageKey = Schema.Struct({
  remoteJid: Schema.String,
  fromMe: Schema.Boolean,
  id: Schema.String,
  participant: Schema.optionalKey(Schema.String),
})
export type MessageKey = typeof MessageKey.Type

/** The paired account's own identity. */
export const Me = Schema.Struct({
  id: Schema.String,
  lid: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
})
export type Me = typeof Me.Type

/** The signed device identity the primary phone issued during pairing. */
export const Account = Schema.Struct({
  details: Bytes,
  accountSignatureKey: Bytes,
  accountSignature: Bytes,
  deviceSignature: Bytes,
})
export type Account = typeof Account.Type

/** A remote identity key trusted for a Signal protocol address. */
export const SignalIdentity = Schema.Struct({
  identifier: Schema.Struct({ name: Schema.String, deviceId: Schema.Int }),
  identifierKey: Bytes,
})
export type SignalIdentity = typeof SignalIdentity.Type

const ProcessedHistoryMessage = Schema.Struct({
  key: MessageKey,
  messageTimestamp: Schema.Int,
})

const AuthCredsSchema = Schema.Struct({
  noiseKey: KeyPair,
  pairingEphemeralKeyPair: KeyPair,
  signedIdentityKey: KeyPair,
  signedPreKey: SignedKeyPair,
  registrationId: Schema.Int,
  /** 32 random bytes shared with the phone during pairing. */
  advSecretKey: Bytes,
  nextPreKeyId: Schema.Int,
  firstUnuploadedPreKeyId: Schema.Int,
  me: Schema.optionalKey(Me),
  account: Schema.optionalKey(Account),
  signalIdentities: Schema.Array(SignalIdentity),
  platform: Schema.optionalKey(Schema.String),
  routingInfo: Schema.optionalKey(Bytes),
  pairingCode: Schema.optionalKey(Schema.String),
  registered: Schema.Boolean,
  processedHistoryMessages: Schema.Array(ProcessedHistoryMessage),
  accountSyncCounter: Schema.Int,
  lastAccountSyncTimestamp: Schema.optionalKey(Schema.Int),
  myAppStateKeyId: Schema.optionalKey(Schema.String),
})

/** Signal's "key bundle type" prefix for public keys on the wire. */
const KEY_BUNDLE_TYPE = 0x05

/** Registration ids are 14 bits wide. */
const REGISTRATION_ID_MASK = 0x3fff

/**
 * Generates fresh credentials: new noise, pairing and identity key pairs, a
 * signed pre-key with id 1, a random registration id and ADV secret.
 *
 * The curve operations are parameters so this module does not depend on the
 * crypto primitives; pass `Curve.generateKeyPair()` and `Curve.sign`.
 * Randomness for the secret and the registration id comes from `SecureRandom.SecureRandom`.
 */
const init = Effect.fn('AuthCreds.init')(function* <R>(
  generateKeyPair: Effect.Effect<KeyPair, never, R>,
  sign: (
    privateKey: Uint8Array,
    message: Uint8Array,
  ) => Effect.Effect<Uint8Array, never, R>,
): Effect.fn.Return<
  typeof AuthCredsSchema.Type,
  never,
  R | SecureRandom.SecureRandom
> {
  const crypto = yield* SecureRandom.SecureRandom
  const noiseKey = yield* generateKeyPair
  const pairingEphemeralKeyPair = yield* generateKeyPair
  const signedIdentityKey = yield* generateKeyPair
  const preKey = yield* generateKeyPair

  const message = new Uint8Array(1 + preKey.publicKey.length)
  message[0] = KEY_BUNDLE_TYPE
  message.set(preKey.publicKey, 1)
  const signature = yield* sign(signedIdentityKey.privateKey, message)

  const advSecretKey = yield* crypto.randomBytes(32)
  const randomUint16 = yield* crypto.intBetween(0, 0xffff)

  return {
    noiseKey,
    pairingEphemeralKeyPair,
    signedIdentityKey,
    signedPreKey: { keyId: 1, keyPair: preKey, signature },
    registrationId: randomUint16 & REGISTRATION_ID_MASK,
    advSecretKey,
    nextPreKeyId: 1,
    firstUnuploadedPreKeyId: 1,
    signalIdentities: [],
    registered: false,
    processedHistoryMessages: [],
    accountSyncCounter: 0,
  }
})

/**
 * The persisted credentials of one linked device. Byte fields are `Bytes`, so
 * `Schema.fromJsonString(AuthCreds)` round-trips them as base64.
 *
 * `AuthCreds.init(generateKeyPair, sign)` builds a fresh set.
 */
export const AuthCreds = Object.assign(AuthCredsSchema, { init })
export type AuthCreds = typeof AuthCredsSchema.Type
