import { Effect } from 'effect'
import { SecureRandom } from 'effect/crypto'

import { Curve } from '../Crypto'
import type { KeyPair } from '../Types'
import { CertChain, NoiseCertificateDetails } from '../proto/Handshake'

/**
 * Certificate chains for a simulated WhatsApp server. The real chain is
 * `root -> intermediate -> leaf`: WhatsApp's long-term root key signs the
 * intermediate certificate, the intermediate key signs the leaf, and the leaf
 * certifies the server's static Noise key. The client under test is configured
 * with the test root's public key (`WhatsAppConfig.noiseRootPublicKey`).
 *
 * @module
 */

export interface CertificateChainOptions {
  /** Signs the intermediate certificate. */
  readonly rootKeyPair: KeyPair
  /** Certified by the root; signs the leaf. */
  readonly intermediateKeyPair: KeyPair
  /** The key the leaf certifies: the server's static Noise public key. */
  readonly serverStaticPublicKey: Uint8Array
  /** The intermediate certificate's serial. Defaults to 1. */
  readonly serial?: number
  /** Leaf validity start, seconds since the epoch. Omitted from the leaf by default. */
  readonly notBefore?: bigint
  /** Leaf validity end, seconds since the epoch. Omitted from the leaf by default. */
  readonly notAfter?: bigint
  /**
   * Knobs for building deliberately invalid chains in negative tests. The
   * defaults describe a valid chain.
   */
  readonly invalid?: {
    /** The intermediate's `issuerSerial`; valid chains use 0, the root's serial. */
    readonly intermediateIssuerSerial?: number
    /** The leaf's `issuerSerial`; valid chains use the intermediate's serial. */
    readonly leafIssuerSerial?: number
    /** The key that signs the leaf; valid chains use the intermediate key. */
    readonly leafSigningKeyPair?: KeyPair
  }
}

const ROOT_SERIAL = 0
const DEFAULT_INTERMEDIATE_SERIAL = 1
const LEAF_SERIAL = 2

/**
 * Builds and signs a certificate chain, returning the encoded `CertChain` a
 * `Noise.responder` presents in its `ServerHello`.
 */
export const makeCertificateChain = Effect.fnUntraced(function* (
  options: CertificateChainOptions,
) {
  const serial = options.serial ?? DEFAULT_INTERMEDIATE_SERIAL
  const invalid = options.invalid ?? {}

  const intermediateDetails = NoiseCertificateDetails.encode({
    serial,
    issuerSerial: invalid.intermediateIssuerSerial ?? ROOT_SERIAL,
    key: options.intermediateKeyPair.publicKey,
  })
  const leafDetails = NoiseCertificateDetails.encode({
    serial: LEAF_SERIAL,
    issuerSerial: invalid.leafIssuerSerial ?? serial,
    key: options.serverStaticPublicKey,
    ...(options.notBefore === undefined
      ? {}
      : { notBefore: options.notBefore }),
    ...(options.notAfter === undefined ? {} : { notAfter: options.notAfter }),
  })

  const intermediateSignature = yield* Curve.sign(
    options.rootKeyPair.privateKey,
    intermediateDetails,
  )
  const leafSignature = yield* Curve.sign(
    (invalid.leafSigningKeyPair ?? options.intermediateKeyPair).privateKey,
    leafDetails,
  )

  return CertChain.encode({
    leaf: { details: leafDetails, signature: leafSignature },
    intermediate: {
      details: intermediateDetails,
      signature: intermediateSignature,
    },
  })
})

/** A throwaway certificate authority: root and intermediate key pairs. */
export interface TestAuthority {
  readonly rootKeyPair: KeyPair
  readonly intermediateKeyPair: KeyPair
  /** An encoded `CertChain` certifying `serverStaticPublicKey`. */
  certificateFor(serverStaticPublicKey: Uint8Array): Effect.Effect<Uint8Array>
}

/**
 * Generates a root and an intermediate key pair. Configure the client with
 * `rootKeyPair.publicKey`, then call `certificateFor` with the simulated
 * server's static key. The `Crypto` service in scope when the authority is
 * made signs every later certificate.
 */
export const makeTestAuthority = Effect.fnUntraced(function* () {
  const crypto = yield* SecureRandom.SecureRandom
  const rootKeyPair = yield* Curve.generateKeyPair()
  const intermediateKeyPair = yield* Curve.generateKeyPair()
  return {
    rootKeyPair,
    intermediateKeyPair,
    certificateFor: serverStaticPublicKey =>
      makeCertificateChain({
        rootKeyPair,
        intermediateKeyPair,
        serverStaticPublicKey,
      }).pipe(Effect.provideService(SecureRandom.SecureRandom, crypto)),
  } satisfies TestAuthority
})
