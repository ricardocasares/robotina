import { Schema } from 'effect'

/**
 * Raw bytes, persisted as base64 so every schema here round-trips through
 * JSON without a custom reviver.
 */
export const Bytes = Schema.Uint8ArrayFromBase64
export type Bytes = typeof Bytes.Type

/** A Curve25519 key pair. Public keys are 32 bytes (no `0x05` prefix). */
export const KeyPair = Schema.Struct({
  publicKey: Bytes,
  privateKey: Bytes,
})
export type KeyPair = typeof KeyPair.Type

/** A pre-key signed by the identity key, as uploaded to the server. */
export const SignedKeyPair = Schema.Struct({
  keyId: Schema.Int,
  keyPair: KeyPair,
  signature: Bytes,
})
export type SignedKeyPair = typeof SignedKeyPair.Type
