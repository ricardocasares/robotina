import * as Protobuf from '../Protobuf'

/**
 * The protobuf bodies of Signal's wire messages. On the wire a `WhisperMessage`
 * is `version byte || this body || 8-byte MAC`, and a `PreKeyWhisperMessage`
 * is `version byte || this body`; the framing belongs to the Signal modules.
 * Keys are the 33-byte `0x05`-prefixed form.
 *
 * `WhisperMessage` and `PreKeyWhisperMessage` follow the public Signal
 * protocol definitions (they are not in `WAProto.proto`);
 * `SenderKeyDistributionMessage` is also in `WAProto.proto`.
 */

export const WhisperMessage = Protobuf.message('WhisperMessage', {
  ephemeralKey: Protobuf.bytes(1),
  counter: Protobuf.uint32(2),
  previousCounter: Protobuf.uint32(3),
  ciphertext: Protobuf.bytes(4),
})
export type WhisperMessage = Protobuf.Type<typeof WhisperMessage>

export const PreKeyWhisperMessage = Protobuf.message('PreKeyWhisperMessage', {
  registrationId: Protobuf.uint32(5),
  preKeyId: Protobuf.uint32(1),
  signedPreKeyId: Protobuf.uint32(6),
  baseKey: Protobuf.bytes(2),
  identityKey: Protobuf.bytes(3),
  message: Protobuf.bytes(4),
})
export type PreKeyWhisperMessage = Protobuf.Type<typeof PreKeyWhisperMessage>

export const SenderKeyDistributionMessage = Protobuf.message(
  'SenderKeyDistributionMessage',
  {
    id: Protobuf.uint32(1),
    iteration: Protobuf.uint32(2),
    chainKey: Protobuf.bytes(3),
    signingKey: Protobuf.bytes(4),
  },
)
export type SenderKeyDistributionMessage = Protobuf.Type<
  typeof SenderKeyDistributionMessage
>

export const SenderKeyMessage = Protobuf.message('SenderKeyMessage', {
  id: Protobuf.uint32(1),
  iteration: Protobuf.uint32(2),
  ciphertext: Protobuf.bytes(3),
})
export type SenderKeyMessage = Protobuf.Type<typeof SenderKeyMessage>
