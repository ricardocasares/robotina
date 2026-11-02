import { Effect, Result, Schema } from 'effect'

import {
  Curve,
  aesGcmDecrypt,
  aesGcmEncrypt,
  concat,
  equals,
  hkdf,
  sha256,
} from './Crypto'
import { NOISE_HEADER } from './FrameCodec'
import type { KeyPair } from './Types'
import {
  CertChain,
  HandshakeMessage,
  NoiseCertificateDetails,
} from './proto/Handshake'
import type { NoiseCertificate, ServerHello } from './proto/Handshake'

/**
 * The `Noise_XX_25519_AESGCM_SHA256` handshake WhatsApp Web runs before any
 * binary node is exchanged, for both ends of the connection:
 *
 * - {@link initiator} is the client. It produces the `ClientHello`, consumes
 *   the `ServerHello` (verifying the server's certificate chain against a root
 *   public key), and produces the `ClientFinish` that carries our static key
 *   and the `ClientPayload`.
 * - {@link responder} is the mirror image. Production never plays the server;
 *   it exists for `testing/FakeServer.ts` and for round-trip tests.
 *
 * Both finish with a {@link NoiseTransport}: two AES-256-GCM keys with
 * independent counters that protect every later frame.
 *
 * WhatsApp's variant differs from textbook Noise XX in two ways. The
 * prologue is the four-byte intro header `WA\x06\x03`, mixed into the hash
 * first, and no empty payload is mixed after the ephemeral keys. The key
 * schedule follows Baileys' `noise-handler.ts` step by step.
 *
 * ```
 * h = ck = "Noise_XX_25519_AESGCM_SHA256\0\0\0\0"      (exactly 32 bytes)
 * mixHash(header); mixHash(e.pub)                         -> ClientHello
 * mixHash(re); mixKey(DH(e, re))
 * rs = decrypt(static); mixKey(DH(e, rs))
 * cert = decrypt(payload)                                 -> ServerHello
 * encS = encrypt(s.pub); mixKey(DH(s, re))
 * encP = encrypt(ClientPayload)                           -> ClientFinish
 * [write, read] = HKDF(empty, salt = ck, 64 bytes)
 * ```
 *
 * Everything here is synchronous protocol code over `Uint8Array`. The only
 * Effects are the ones that need the `SecureRandom.SecureRandom` service (fresh ephemeral
 * keys) or that report a {@link NoiseError}; nothing throws on input from the
 * network.
 *
 * @module
 */

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export const NoiseErrorReason = Schema.Literals([
  /** The server's `HandshakeMessage` has no usable `ServerHello`. */
  'InvalidServerHello',
  /** An AES-GCM tag did not verify, or a key could not be decrypted. */
  'DecryptionFailed',
  /** The certificate chain is malformed or incomplete. */
  'InvalidCertificate',
  /** A certificate signature does not verify under the expected key. */
  'CertificateSignature',
  /** The chain's serial numbers do not link leaf, intermediate and root. */
  'CertificateIssuer',
  /** The leaf certificate certifies a different key than the server's static key. */
  'CertificateKeyMismatch',
  /** The client's `HandshakeMessage` has no usable `ClientHello`. */
  'InvalidClientHello',
  /** The client's `HandshakeMessage` has no usable `ClientFinish`. */
  'InvalidClientFinish',
  /** The bytes are not a protobuf `HandshakeMessage`. */
  'InvalidHandshakeMessage',
])
export type NoiseErrorReason = typeof NoiseErrorReason.Type

/**
 * The handshake or the transport rejected its input. `reason` says which
 * check failed; `detail` is for logs and never carries key material.
 */
export class NoiseError extends Schema.TaggedError<NoiseError>()('NoiseError', {
  reason: NoiseErrorReason,
  detail: Schema.optionalKey(Schema.String),
}) {}

const noiseError = (reason: NoiseErrorReason, detail?: string): NoiseError =>
  new NoiseError(detail === undefined ? { reason } : { reason, detail })

const failWith = (
  reason: NoiseErrorReason,
  detail?: string,
): Result.Result<never, NoiseError> => Result.fail(noiseError(reason, detail))

/** `Result.succeed(undefined)` when `condition` holds, otherwise the failure. */
const ensure = (
  condition: boolean,
  reason: NoiseErrorReason,
  detail: string,
): Result.Result<void, NoiseError> =>
  condition ? Result.succeed(undefined) : failWith(reason, detail)

// ---------------------------------------------------------------------------
// Symmetric state
// ---------------------------------------------------------------------------

const KEY_LENGTH = 32
const IV_LENGTH = 12
const MAX_COUNTER = 0xffff_ffff
const EMPTY = new Uint8Array(0)

/**
 * The protocol name padded with zeros to the hash length. It is exactly 32
 * bytes, so Noise uses it as the initial hash itself instead of hashing it.
 */
const PROTOCOL_NAME = new TextEncoder().encode(
  'Noise_XX_25519_AESGCM_SHA256\0\0\0\0',
)

/**
 * The handshake's running state: transcript hash `h`, chaining key `ck`,
 * cipher key `k` and the nonce counter that goes with `k`.
 *
 * The arrays are replaced, never modified in place, so copying the record is
 * enough to snapshot it. Each processing step works on its own copy, which is
 * why a handshake object can be driven twice without corrupting itself.
 */
interface SymmetricState {
  h: Uint8Array
  ck: Uint8Array
  k: Uint8Array
  counter: number
}

/** 12 bytes: eight zeros, then the counter as a big-endian u32. */
const nonce = (counter: number): Uint8Array => {
  const iv = new Uint8Array(IV_LENGTH)
  new DataView(iv.buffer).setUint32(8, counter)
  return iv
}

const mixHash = (state: SymmetricState, data: Uint8Array): void => {
  state.h = sha256(concat(state.h, data))
}

const mixKey = (state: SymmetricState, inputKeyMaterial: Uint8Array): void => {
  const output = hkdf(inputKeyMaterial, 64, { salt: state.ck, info: '' })
  state.ck = output.slice(0, KEY_LENGTH)
  state.k = output.slice(KEY_LENGTH)
  state.counter = 0
}

const encryptAndHash = (
  state: SymmetricState,
  plaintext: Uint8Array,
): Uint8Array => {
  const ciphertext = aesGcmEncrypt(
    state.k,
    nonce(state.counter++),
    plaintext,
    state.h,
  )
  mixHash(state, ciphertext)
  return ciphertext
}

/** Like Noise's `DecryptAndHash`: a failed tag leaves the state untouched. */
const decryptAndHash = (
  state: SymmetricState,
  ciphertext: Uint8Array,
  what: string,
): Result.Result<Uint8Array, NoiseError> => {
  const plaintext = aesGcmDecrypt(
    state.k,
    nonce(state.counter),
    ciphertext,
    state.h,
  )
  if (Result.isFailure(plaintext)) {
    return failWith('DecryptionFailed', `cannot decrypt ${what}`)
  }
  state.counter++
  mixHash(state, ciphertext)
  return Result.succeed(plaintext.success)
}

/**
 * The state after the intro header and the initiator's ephemeral key were
 * mixed in, which both roles reach before any secret is involved.
 */
const openingState = (initiatorEphemeral: Uint8Array): SymmetricState => {
  const state: SymmetricState = {
    h: PROTOCOL_NAME,
    ck: PROTOCOL_NAME,
    k: EMPTY,
    counter: 0,
  }
  mixHash(state, NOISE_HEADER)
  mixHash(state, initiatorEphemeral)
  return state
}

/** X25519 against a key from the network; any failure becomes a `NoiseError`. */
const agree = (
  privateKey: Uint8Array,
  publicKey: Uint8Array,
  reason: NoiseErrorReason,
): Result.Result<Uint8Array, NoiseError> =>
  Curve.trySharedSecret(privateKey, publicKey).pipe(
    Result.mapError(cause => noiseError(reason, cause.reason)),
  )

/** Public keys on the wire are bare 32-byte Curve25519 keys. */
const ensurePublicKey = (
  key: Uint8Array,
  reason: NoiseErrorReason,
  what: string,
): Result.Result<Uint8Array, NoiseError> =>
  key.length === KEY_LENGTH
    ? Result.succeed(key)
    : failWith(reason, `${what} must be ${KEY_LENGTH} bytes, got ${key.length}`)

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

/**
 * The encrypted channel the handshake ends in. Each direction has its own key
 * and a counter that advances with every frame, so frames must be decrypted in
 * the order they were encrypted.
 */
export interface NoiseTransport {
  /**
   * AES-256-GCM with no associated data. Throws a `RangeError` if the 2^32
   * frame limit of a key is reached, because wrapping the counter would reuse
   * a nonce; a session never gets near that.
   */
  encrypt(plaintext: Uint8Array): Uint8Array
  /**
   * Fails with `DecryptionFailed` on a wrong tag, a truncated frame or a frame
   * out of order. A failed frame does not advance the counter, so garbage
   * injected into the stream cannot desynchronise the two ends.
   */
  decrypt(ciphertext: Uint8Array): Result.Result<Uint8Array, NoiseError>
}

const makeTransport = (
  writeKey: Uint8Array,
  readKey: Uint8Array,
): NoiseTransport => {
  let writeCounter = 0
  let readCounter = 0
  return {
    encrypt: plaintext => {
      if (writeCounter > MAX_COUNTER) {
        throw new RangeError('Noise transport write counter exhausted')
      }
      return aesGcmEncrypt(writeKey, nonce(writeCounter++), plaintext, EMPTY)
    },
    decrypt: ciphertext => {
      if (readCounter > MAX_COUNTER) {
        return failWith('DecryptionFailed', 'read counter exhausted')
      }
      const plaintext = aesGcmDecrypt(
        readKey,
        nonce(readCounter),
        ciphertext,
        EMPTY,
      )
      if (Result.isFailure(plaintext)) {
        return failWith('DecryptionFailed', 'cannot decrypt transport frame')
      }
      readCounter++
      return Result.succeed(plaintext.success)
    },
  }
}

/**
 * Derives the two transport keys from the finished handshake. The initiator
 * writes with the first and reads with the second; the responder is swapped.
 */
const split = (
  state: SymmetricState,
  role: 'initiator' | 'responder',
): NoiseTransport => {
  const output = hkdf(EMPTY, 64, { salt: state.ck, info: '' })
  const first = output.slice(0, KEY_LENGTH)
  const second = output.slice(KEY_LENGTH)
  return role === 'initiator'
    ? makeTransport(first, second)
    : makeTransport(second, first)
}

// ---------------------------------------------------------------------------
// Certificate chain
// ---------------------------------------------------------------------------

/** What a certificate's signature covers, once known to be present. */
interface SignedCertificate {
  readonly details: Uint8Array
  readonly signature: Uint8Array
}

const signedCertificate = (
  certificate: NoiseCertificate | undefined,
  which: 'leaf' | 'intermediate',
): Result.Result<SignedCertificate, NoiseError> =>
  certificate?.details === undefined || certificate.signature === undefined
    ? failWith('InvalidCertificate', `${which} certificate is incomplete`)
    : Result.succeed({
        details: certificate.details,
        signature: certificate.signature,
      })

const decodeDetails = (
  bytes: Uint8Array,
  which: 'leaf' | 'intermediate',
): Result.Result<NoiseCertificateDetails, NoiseError> =>
  NoiseCertificateDetails.decode(bytes).pipe(
    Result.mapError(() =>
      noiseError('InvalidCertificate', `${which} details are malformed`),
    ),
  )

/**
 * Checks the certificate chain the server presented in its `ServerHello`,
 * with the stricter semantics of whatsmeow rather than Baileys:
 *
 * 1. Both certificates carry `details` and a `signature`.
 * 2. The root key signed the intermediate (`CertificateSignature`).
 * 3. The intermediate's `issuerSerial` is 0, the root's serial
 *    (`CertificateIssuer`).
 * 4. The intermediate's key signed the leaf (`CertificateSignature`).
 * 5. The leaf's `issuerSerial` equals the intermediate's `serial`
 *    (`CertificateIssuer`).
 * 6. The leaf certifies exactly the static key the server just proved it holds
 *    (`CertificateKeyMismatch`, compared in constant time).
 *
 * A certificate's `details` are only parsed after its signature verified.
 * Validity windows (`notBefore`/`notAfter`) are not checked: neither
 * implementation WhatsApp ships against does, and the handshake has no clock.
 * Absent serials are 0, as in proto3.
 */
export const verifyCertificateChain = (options: {
  readonly rootPublicKey: Uint8Array
  /** An encoded `CertChain`. */
  readonly certificateChain: Uint8Array
  /** The static key decrypted from the `ServerHello`. */
  readonly serverStaticPublicKey: Uint8Array
}): Result.Result<void, NoiseError> =>
  Result.gen(function* () {
    const chain = yield* CertChain.decode(options.certificateChain).pipe(
      Result.mapError(() =>
        noiseError('InvalidCertificate', 'certificate chain is malformed'),
      ),
    )
    const intermediate = yield* signedCertificate(
      chain.intermediate,
      'intermediate',
    )
    const leaf = yield* signedCertificate(chain.leaf, 'leaf')

    yield* ensure(
      Curve.verify(
        options.rootPublicKey,
        intermediate.details,
        intermediate.signature,
      ),
      'CertificateSignature',
      'intermediate certificate is not signed by the root key',
    )
    const intermediateDetails = yield* decodeDetails(
      intermediate.details,
      'intermediate',
    )
    yield* ensure(
      (intermediateDetails.issuerSerial ?? 0) === 0,
      'CertificateIssuer',
      'intermediate certificate is not issued by the root',
    )
    const intermediateKey = yield* ensurePublicKey(
      intermediateDetails.key ?? EMPTY,
      'InvalidCertificate',
      'intermediate certificate key',
    )

    yield* ensure(
      Curve.verify(intermediateKey, leaf.details, leaf.signature),
      'CertificateSignature',
      'leaf certificate is not signed by the intermediate key',
    )
    const leafDetails = yield* decodeDetails(leaf.details, 'leaf')
    yield* ensure(
      (leafDetails.issuerSerial ?? 0) === (intermediateDetails.serial ?? 0),
      'CertificateIssuer',
      'leaf certificate is not issued by the intermediate',
    )
    yield* ensure(
      equals(leafDetails.key ?? EMPTY, options.serverStaticPublicKey),
      'CertificateKeyMismatch',
      'leaf certificate does not certify the server static key',
    )
  })

// ---------------------------------------------------------------------------
// Initiator
// ---------------------------------------------------------------------------

export interface NoiseInitiatorOptions {
  /** The client's long-term Noise key (`creds.noiseKey`). */
  readonly staticKeyPair: KeyPair
  /** The key that must have signed the intermediate certificate. */
  readonly rootPublicKey: Uint8Array
}

export interface NoiseInitiator {
  /** The fresh ephemeral key pair this handshake runs with. */
  readonly ephemeralKeyPair: KeyPair
  /** The encoded `HandshakeMessage{clientHello:{ephemeral}}` to send first. */
  readonly clientHello: Uint8Array
  /**
   * Consumes the server's encoded `HandshakeMessage`, authenticates the
   * server, and answers with the encoded `ClientFinish` carrying our static
   * key and `clientPayload` (an encoded `ClientPayload`), plus the transport
   * for every later frame.
   */
  processServerHello(
    serverHello: Uint8Array,
    clientPayload: Uint8Array,
  ): Effect.Effect<
    { readonly clientFinish: Uint8Array; readonly transport: NoiseTransport },
    NoiseError
  >
}

interface CompleteServerHello {
  readonly ephemeral: Uint8Array
  readonly static: Uint8Array
  readonly payload: Uint8Array
}

const decodeHandshake = (
  bytes: Uint8Array,
): Result.Result<HandshakeMessage, NoiseError> =>
  HandshakeMessage.decode(bytes).pipe(
    Result.mapError(cause =>
      noiseError('InvalidHandshakeMessage', cause.reason),
    ),
  )

const completeServerHello = (
  hello: ServerHello | undefined,
): Result.Result<CompleteServerHello, NoiseError> =>
  hello?.ephemeral === undefined ||
  hello.static === undefined ||
  hello.payload === undefined
    ? failWith(
        'InvalidServerHello',
        'ServerHello needs ephemeral, static and payload',
      )
    : Result.succeed({
        ephemeral: hello.ephemeral,
        static: hello.static,
        payload: hello.payload,
      })

const finishInitiator = (
  options: NoiseInitiatorOptions & { readonly ephemeralKeyPair: KeyPair },
  opening: SymmetricState,
  serverHelloBytes: Uint8Array,
  clientPayload: Uint8Array,
): Result.Result<
  { readonly clientFinish: Uint8Array; readonly transport: NoiseTransport },
  NoiseError
> =>
  Result.gen(function* () {
    const { ephemeralKeyPair, staticKeyPair, rootPublicKey } = options
    const message = yield* decodeHandshake(serverHelloBytes)
    const hello = yield* completeServerHello(message.serverHello)
    const serverEphemeral = yield* ensurePublicKey(
      hello.ephemeral,
      'InvalidServerHello',
      'server ephemeral key',
    )

    const state = { ...opening }
    mixHash(state, serverEphemeral)
    mixKey(
      state,
      yield* agree(
        ephemeralKeyPair.privateKey,
        serverEphemeral,
        'InvalidServerHello',
      ),
    )
    const serverStatic = yield* decryptAndHash(
      state,
      hello.static,
      'server static key',
    ).pipe(
      Result.flatMap(key =>
        ensurePublicKey(key, 'InvalidServerHello', 'server static key'),
      ),
    )
    mixKey(
      state,
      yield* agree(
        ephemeralKeyPair.privateKey,
        serverStatic,
        'InvalidServerHello',
      ),
    )
    const certificateChain = yield* decryptAndHash(
      state,
      hello.payload,
      'server certificate',
    )
    yield* verifyCertificateChain({
      rootPublicKey,
      certificateChain,
      serverStaticPublicKey: serverStatic,
    })

    const encryptedStatic = encryptAndHash(state, staticKeyPair.publicKey)
    mixKey(
      state,
      yield* agree(
        staticKeyPair.privateKey,
        serverEphemeral,
        'InvalidServerHello',
      ),
    )
    const encryptedPayload = encryptAndHash(state, clientPayload)

    return {
      clientFinish: HandshakeMessage.encode({
        clientFinish: { static: encryptedStatic, payload: encryptedPayload },
      }),
      transport: split(state, 'initiator'),
    }
  })

const makeInitiator = (
  options: NoiseInitiatorOptions,
  ephemeralKeyPair: KeyPair,
): NoiseInitiator => {
  const opening = openingState(ephemeralKeyPair.publicKey)
  const settings = { ...options, ephemeralKeyPair }
  return {
    ephemeralKeyPair,
    clientHello: HandshakeMessage.encode({
      clientHello: { ephemeral: ephemeralKeyPair.publicKey },
    }),
    processServerHello: (serverHello, clientPayload) =>
      Effect.suspend(() =>
        Effect.fromResult(
          finishInitiator(settings, opening, serverHello, clientPayload),
        ),
      ),
  }
}

/**
 * Starts the client side of the handshake with a fresh ephemeral key. The
 * returned object is stateless between calls: `processServerHello` always
 * starts from the state right after the `ClientHello`.
 */
export const initiator = Effect.fn('Noise.initiator')(function* (
  options: NoiseInitiatorOptions,
) {
  const ephemeralKeyPair = yield* Curve.generateKeyPair()
  return makeInitiator(options, ephemeralKeyPair)
})

// ---------------------------------------------------------------------------
// Responder
// ---------------------------------------------------------------------------

export interface NoiseResponderOptions {
  /** The server's static Noise key; the leaf certificate certifies it. */
  readonly staticKeyPair: KeyPair
  /** An encoded `CertChain`, sent encrypted in the `ServerHello`. */
  readonly certificateChain: Uint8Array
}

export interface NoiseResponderFinished {
  /** The client's static key, as it proved possession of it. */
  readonly clientStaticPublicKey: Uint8Array
  /** The decrypted `ClientFinish.payload`, an encoded `ClientPayload`. */
  readonly clientPayload: Uint8Array
  readonly transport: NoiseTransport
}

export interface NoiseResponder {
  /**
   * Consumes the client's encoded `HandshakeMessage{clientHello}` and answers
   * with the encoded `ServerHello`; `processClientFinish` takes the client's
   * next message.
   */
  processClientHello(clientHello: Uint8Array): Effect.Effect<
    {
      readonly serverHello: Uint8Array
      processClientFinish(
        clientFinish: Uint8Array,
      ): Effect.Effect<NoiseResponderFinished, NoiseError>
    },
    NoiseError
  >
}

const finishResponder = (
  ephemeralKeyPair: KeyPair,
  afterServerHello: SymmetricState,
  clientFinishBytes: Uint8Array,
): Result.Result<NoiseResponderFinished, NoiseError> =>
  Result.gen(function* () {
    const message = yield* decodeHandshake(clientFinishBytes)
    const finish = message.clientFinish
    if (finish?.static === undefined || finish.payload === undefined) {
      return yield* failWith(
        'InvalidClientFinish',
        'ClientFinish needs static and payload',
      )
    }

    const state = { ...afterServerHello }
    const clientStatic = yield* decryptAndHash(
      state,
      finish.static,
      'client static key',
    ).pipe(
      Result.flatMap(key =>
        ensurePublicKey(key, 'InvalidClientFinish', 'client static key'),
      ),
    )
    mixKey(
      state,
      yield* agree(
        ephemeralKeyPair.privateKey,
        clientStatic,
        'InvalidClientFinish',
      ),
    )
    const clientPayload = yield* decryptAndHash(
      state,
      finish.payload,
      'client payload',
    )

    return {
      clientStaticPublicKey: clientStatic,
      clientPayload,
      transport: split(state, 'responder'),
    }
  })

const respondToClientHello = (
  options: NoiseResponderOptions,
  ephemeralKeyPair: KeyPair,
  clientHelloBytes: Uint8Array,
): Result.Result<
  {
    readonly serverHello: Uint8Array
    readonly afterServerHello: SymmetricState
  },
  NoiseError
> =>
  Result.gen(function* () {
    const message = yield* decodeHandshake(clientHelloBytes)
    if (message.clientHello?.ephemeral === undefined) {
      return yield* failWith(
        'InvalidClientHello',
        'ClientHello needs ephemeral',
      )
    }
    const clientEphemeral = yield* ensurePublicKey(
      message.clientHello.ephemeral,
      'InvalidClientHello',
      'client ephemeral key',
    )

    // The initiator mixed `e.pub` into the opening state; here that is the
    // client's key, and ours follows as `re` does on the other side.
    const state = openingState(clientEphemeral)
    mixHash(state, ephemeralKeyPair.publicKey)
    mixKey(
      state,
      yield* agree(
        ephemeralKeyPair.privateKey,
        clientEphemeral,
        'InvalidClientHello',
      ),
    )
    const encryptedStatic = encryptAndHash(
      state,
      options.staticKeyPair.publicKey,
    )
    mixKey(
      state,
      yield* agree(
        options.staticKeyPair.privateKey,
        clientEphemeral,
        'InvalidClientHello',
      ),
    )
    const encryptedCertificate = encryptAndHash(state, options.certificateChain)

    return {
      serverHello: HandshakeMessage.encode({
        serverHello: {
          ephemeral: ephemeralKeyPair.publicKey,
          static: encryptedStatic,
          payload: encryptedCertificate,
        },
      }),
      afterServerHello: state,
    }
  })

const makeResponder = (
  options: NoiseResponderOptions,
  ephemeralKeyPair: KeyPair,
): NoiseResponder => ({
  processClientHello: clientHello =>
    Effect.suspend(() =>
      Effect.fromResult(
        respondToClientHello(options, ephemeralKeyPair, clientHello),
      ),
    ).pipe(
      Effect.map(({ serverHello, afterServerHello }) => ({
        serverHello,
        processClientFinish: (clientFinish: Uint8Array) =>
          Effect.suspend(() =>
            Effect.fromResult(
              finishResponder(ephemeralKeyPair, afterServerHello, clientFinish),
            ),
          ),
      })),
    ),
})

/**
 * Starts the server side of one handshake with a fresh ephemeral key. Meant
 * for the simulated server in tests; pair it with
 * `testing/NoiseCertificate.ts` to build the certificate chain.
 */
export const responder = Effect.fn('Noise.responder')(function* (
  options: NoiseResponderOptions,
) {
  const ephemeralKeyPair = yield* Curve.generateKeyPair()
  return makeResponder(options, ephemeralKeyPair)
})

/** `Noise.initiator` and `Noise.responder`, for `import { Noise } from './Noise'`. */
export const Noise = Object.freeze({ initiator, responder })
