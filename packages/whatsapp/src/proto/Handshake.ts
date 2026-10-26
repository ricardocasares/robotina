import * as Protobuf from '../Protobuf'

/**
 * Noise handshake envelope and the server's certificate chain, from
 * `WAProto.proto`. Nested messages are exported flat (`ClientHello`, not
 * `HandshakeMessage.ClientHello`).
 */

export const ClientHello = Protobuf.message('HandshakeMessage.ClientHello', {
  ephemeral: Protobuf.bytes(1),
  static: Protobuf.bytes(2),
  payload: Protobuf.bytes(3),
  useExtended: Protobuf.bool(4),
  extendedCiphertext: Protobuf.bytes(5),
})
export type ClientHello = Protobuf.Type<typeof ClientHello>

export const ServerHello = Protobuf.message('HandshakeMessage.ServerHello', {
  ephemeral: Protobuf.bytes(1),
  static: Protobuf.bytes(2),
  payload: Protobuf.bytes(3),
  extendedStatic: Protobuf.bytes(4),
})
export type ServerHello = Protobuf.Type<typeof ServerHello>

export const ClientFinish = Protobuf.message('HandshakeMessage.ClientFinish', {
  static: Protobuf.bytes(1),
  payload: Protobuf.bytes(2),
  extendedCiphertext: Protobuf.bytes(3),
})
export type ClientFinish = Protobuf.Type<typeof ClientFinish>

export const HandshakeMessage = Protobuf.message('HandshakeMessage', {
  clientHello: Protobuf.message_(2, ClientHello),
  serverHello: Protobuf.message_(3, ServerHello),
  clientFinish: Protobuf.message_(4, ClientFinish),
})
export type HandshakeMessage = Protobuf.Type<typeof HandshakeMessage>

/** `CertChain.NoiseCertificate.Details`, the signed part of a certificate. */
export const NoiseCertificateDetails = Protobuf.message(
  'CertChain.NoiseCertificate.Details',
  {
    serial: Protobuf.uint32(1),
    issuerSerial: Protobuf.uint32(2),
    key: Protobuf.bytes(3),
    notBefore: Protobuf.uint64(4),
    notAfter: Protobuf.uint64(5),
  },
)
export type NoiseCertificateDetails = Protobuf.Type<
  typeof NoiseCertificateDetails
>

/** `CertChain.NoiseCertificate`; `details` holds an encoded `NoiseCertificateDetails`. */
export const NoiseCertificate = Protobuf.message('CertChain.NoiseCertificate', {
  details: Protobuf.bytes(1),
  signature: Protobuf.bytes(2),
})
export type NoiseCertificate = Protobuf.Type<typeof NoiseCertificate>

export const CertChain = Protobuf.message('CertChain', {
  leaf: Protobuf.message_(1, NoiseCertificate),
  intermediate: Protobuf.message_(2, NoiseCertificate),
})
export type CertChain = Protobuf.Type<typeof CertChain>
