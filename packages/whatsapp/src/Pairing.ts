import { Effect, Option, Result, Schema } from 'effect'
import { Base64 } from 'effect/encoding'

import type { AuthCreds } from './AuthCreds'
import { child, childBytes } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import type { WhatsAppConfigService } from './Config'
import {
  Curve,
  aesCtr,
  concat,
  equals,
  hmacSha256,
  pbkdf2Sha256,
  randomBytes,
} from './Crypto'
import { S_WHATSAPP_NET, encode as encodeJid } from './Jid'
import {
  ADVDeviceIdentity,
  ADVEncryptionType,
  ADVSignedDeviceIdentity,
  ADVSignedDeviceIdentityHMAC,
} from './proto/Adv'

/**
 * Linking this client to a phone, in both flavours WhatsApp offers:
 *
 * - **QR code**: the server hands out `ref`s, {@link qrData} turns each into
 *   the string the phone scans, and {@link configureSuccessfulPairing}
 *   verifies the account identity the phone signs in response.
 * - **Pairing code**: {@link pairingCodeRequest} builds the stanza that makes
 *   the phone show a push notification asking for an 8-character code.
 *
 * Everything here is a pure function over credentials; `Connection` stores the
 * results and sends the stanzas.
 *
 * @module
 */

const utf8 = new TextEncoder()

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * The phone's `<pair-success>` could not be accepted. `MissingNode` names a
 * stanza part that is absent, `InvalidHmac` means the identity was not
 * authenticated with our ADV secret, `InvalidAccountSignature` that the
 * account key did not sign our identity key, and `Decode` that a protobuf
 * inside the stanza is malformed.
 */
export class PairingError extends Schema.TaggedError<PairingError>()(
  'PairingError',
  {
    reason: Schema.Literals([
      'MissingNode',
      'InvalidHmac',
      'InvalidAccountSignature',
      'Decode',
    ]),
    detail: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    return this.detail === undefined
      ? this.reason
      : `${this.reason}: ${this.detail}`
  }
}

const pairingError = (
  reason: PairingError['reason'],
  detail: string,
): PairingError => new PairingError({ reason, detail })

// ---------------------------------------------------------------------------
// QR code
// ---------------------------------------------------------------------------

/** Where the phone's "Link a device" screen reads the QR payload from. */
export const QR_URL_PREFIX = 'https://wa.me/settings/linked_devices#'

/** `CompanionWebClientType` values the phone uses to label the linked device. */
const companionPlatformIds: Readonly<Record<string, number>> = {
  Chrome: 1,
  Edge: 2,
  Firefox: 3,
  IE: 4,
  Opera: 5,
  Safari: 6,
}

const ELECTRON = 7
const UWP = 8
const OTHER_WEB_CLIENT = 9

/**
 * The id the phone shows an icon for: the well-known browsers, `7` for the
 * desktop app (`8` on Windows) and `9` for anything else.
 */
export const companionPlatformId = ([
  os,
  browser,
]: WhatsAppConfigService['browser']): string => {
  if (browser === 'Desktop') return String(os === 'Windows' ? UWP : ELECTRON)
  return String(companionPlatformIds[browser] ?? OTHER_WEB_CLIENT)
}

/**
 * The string to render as a QR code for one `ref`:
 * `https://wa.me/settings/linked_devices#ref,noiseKey,identityKey,advSecret,platformId`
 * with the keys base64-encoded.
 */
export const qrData = (
  ref: string,
  creds: AuthCreds,
  config: WhatsAppConfigService,
): string =>
  QR_URL_PREFIX +
  [
    ref,
    Base64.encode(creds.noiseKey.publicKey),
    Base64.encode(creds.signedIdentityKey.publicKey),
    Base64.encode(creds.advSecretKey),
    companionPlatformId(config.browser),
  ].join(',')

// ---------------------------------------------------------------------------
// Pair success
// ---------------------------------------------------------------------------

/** Signature prefixes of the ADV protocol (`WA_ADV_*_SIG_PREFIX`). */
const ACCOUNT_SIGNATURE_PREFIX = Uint8Array.of(0x06, 0x00)
const DEVICE_SIGNATURE_PREFIX = Uint8Array.of(0x06, 0x01)
const HOSTED_ACCOUNT_SIGNATURE_PREFIX = Uint8Array.of(0x06, 0x05)
const NO_PREFIX = new Uint8Array(0)

const KEY_BUNDLE_TYPE = Uint8Array.of(0x05)

/** The pieces of `<pair-success>` the identity check needs. */
interface PairSuccess {
  readonly id: string
  readonly deviceIdentity: Uint8Array
  readonly jid: string
  readonly lid: string | undefined
  readonly platform: string | undefined
  readonly businessName: string | undefined
}

const missing = (what: string) =>
  Effect.fail(pairingError('MissingNode', `${what} is missing`))

const requireOption = <A>(
  option: Option.Option<A>,
  what: string,
): Effect.Effect<A, PairingError> =>
  Option.match(option, { onNone: () => missing(what), onSome: Effect.succeed })

const requireDefined = <A>(
  value: A | undefined,
  what: string,
): Effect.Effect<A, PairingError> =>
  value === undefined ? missing(what) : Effect.succeed(value)

/** A protobuf field the protocol requires; its absence is a decoding problem. */
const requireField = <A>(
  value: A | undefined,
  what: string,
): Effect.Effect<A, PairingError> =>
  value === undefined
    ? Effect.fail(pairingError('Decode', `${what} is missing`))
    : Effect.succeed(value)

const readPairSuccess = Effect.fnUntraced(function* (
  stanza: BinaryNode,
): Effect.fn.Return<PairSuccess, PairingError> {
  const id = yield* requireDefined(stanza.attrs.id, 'iq id')
  const pairSuccess = yield* requireOption(
    child(stanza, 'pair-success'),
    '<pair-success>',
  )
  const deviceIdentity = yield* requireOption(
    childBytes(pairSuccess, 'device-identity'),
    '<device-identity>',
  )
  const device = yield* requireOption(child(pairSuccess, 'device'), '<device>')
  const jid = yield* requireDefined(device.attrs.jid, '<device jid>')
  return {
    id,
    deviceIdentity,
    jid,
    lid: device.attrs.lid,
    platform: Option.getOrUndefined(child(pairSuccess, 'platform'))?.attrs.name,
    businessName: Option.getOrUndefined(child(pairSuccess, 'biz'))?.attrs.name,
  }
})

const decodeFailure = (what: string) => (cause: { readonly reason: string }) =>
  pairingError('Decode', `${what}: ${cause.reason}`)

const decodeProtobuf = <A>(
  what: string,
  decoded: Result.Result<A, { readonly reason: string }>,
): Effect.Effect<A, PairingError> =>
  Effect.fromResult(Result.mapError(decoded, decodeFailure(what)))

/** The ADV identity the phone vouches for, after both checks passed. */
interface VerifiedIdentity {
  readonly details: Uint8Array
  readonly accountSignatureKey: Uint8Array
  readonly accountSignature: Uint8Array
  readonly keyIndex: number
}

/**
 * Authenticates the `ADVSignedDeviceIdentityHMAC` with our ADV secret, then
 * checks that the account key signed our identity key. Both comparisons use
 * constant-time equality or the XEdDSA verifier.
 */
const verifyIdentity = Effect.fnUntraced(function* (
  deviceIdentity: Uint8Array,
  creds: AuthCreds,
): Effect.fn.Return<VerifiedIdentity, PairingError> {
  const hmacMessage = yield* decodeProtobuf(
    'device-identity',
    ADVSignedDeviceIdentityHMAC.decode(deviceIdentity),
  )
  const signedBytes = yield* requireField(hmacMessage.details, 'HMAC details')
  const hmac = yield* requireField(hmacMessage.hmac, 'HMAC')

  const hmacPrefix =
    hmacMessage.accountType === ADVEncryptionType.HOSTED
      ? HOSTED_ACCOUNT_SIGNATURE_PREFIX
      : NO_PREFIX
  const expected = hmacSha256(
    creds.advSecretKey,
    concat(hmacPrefix, signedBytes),
  )
  if (!equals(hmac, expected)) {
    return yield* pairingError(
      'InvalidHmac',
      'the identity HMAC does not match',
    )
  }

  const account = yield* decodeProtobuf(
    'signed device identity',
    ADVSignedDeviceIdentity.decode(signedBytes),
  )
  const details = yield* requireField(account.details, 'identity details')
  const accountSignatureKey = yield* requireField(
    account.accountSignatureKey,
    'account signature key',
  )
  const accountSignature = yield* requireField(
    account.accountSignature,
    'account signature',
  )
  const identity = yield* decodeProtobuf(
    'device identity',
    ADVDeviceIdentity.decode(details),
  )

  const signaturePrefix =
    identity.deviceType === ADVEncryptionType.HOSTED
      ? HOSTED_ACCOUNT_SIGNATURE_PREFIX
      : ACCOUNT_SIGNATURE_PREFIX
  const signed = concat(
    signaturePrefix,
    details,
    creds.signedIdentityKey.publicKey,
  )
  if (!Curve.verify(accountSignatureKey, signed, accountSignature)) {
    return yield* pairingError(
      'InvalidAccountSignature',
      'the account key did not sign this device',
    )
  }
  return {
    details,
    accountSignatureKey,
    accountSignature,
    keyIndex: identity.keyIndex ?? 0,
  }
})

/** The reply that hands the phone our signature over its identity. */
const pairDeviceSignReply = (
  id: string,
  keyIndex: number,
  account: NonNullable<AuthCreds['account']>,
): BinaryNode => ({
  tag: 'iq',
  attrs: { to: S_WHATSAPP_NET, type: 'result', id },
  content: [
    {
      tag: 'pair-device-sign',
      attrs: {},
      content: [
        {
          tag: 'device-identity',
          attrs: { 'key-index': String(keyIndex) },
          // The phone already knows its own key, so it is left out.
          content: ADVSignedDeviceIdentity.encode({
            details: account.details,
            accountSignature: account.accountSignature,
            deviceSignature: account.deviceSignature,
          }),
        },
      ],
    },
  ],
})

/**
 * Accepts the phone's `<iq><pair-success>` stanza: verifies the identity it
 * sends, signs it with our identity key, and returns the updated credentials
 * (`me`, `account`, the new Signal identity, `registered`) with the
 * `<pair-device-sign>` reply to send back. `me` repeats `creds.me` for
 * callers that only need the new identity.
 *
 * ```
 * hmac       = HMAC-SHA256(advSecretKey, [0x06 0x05 if hosted] || details)
 * account    : accountSignature over 0x06 || (0x05 if hosted else 0x00) || deviceDetails || ourIdentity
 * deviceSig  = sign(ourIdentityPrivate, 0x06 0x01 || deviceDetails || ourIdentity || accountSignatureKey)
 * ```
 *
 * Fails with a {@link PairingError} when a part is missing or a check fails.
 */
export const configureSuccessfulPairing = Effect.fn(
  'Pairing.configureSuccessfulPairing',
)(function* (stanza: BinaryNode, creds: AuthCreds) {
  const pairSuccess = yield* readPairSuccess(stanza)
  const verified = yield* verifyIdentity(pairSuccess.deviceIdentity, creds)

  const deviceSignature = yield* Curve.sign(
    creds.signedIdentityKey.privateKey,
    concat(
      DEVICE_SIGNATURE_PREFIX,
      verified.details,
      creds.signedIdentityKey.publicKey,
      verified.accountSignatureKey,
    ),
  )
  const account = {
    details: verified.details,
    accountSignatureKey: verified.accountSignatureKey,
    accountSignature: verified.accountSignature,
    deviceSignature,
  }
  const { lid, platform, businessName } = pairSuccess
  const identities =
    lid === undefined
      ? creds.signalIdentities
      : [
          ...creds.signalIdentities,
          {
            identifier: { name: lid, deviceId: 0 },
            identifierKey: concat(
              KEY_BUNDLE_TYPE,
              verified.accountSignatureKey,
            ),
          },
        ]

  const me = {
    id: pairSuccess.jid,
    ...(lid === undefined ? {} : { lid }),
    ...(businessName === undefined ? {} : { name: businessName }),
  }
  const updated: AuthCreds = {
    ...creds,
    account,
    me,
    signalIdentities: identities,
    ...(platform === undefined ? {} : { platform }),
    registered: true,
  }
  return {
    creds: updated,
    me,
    reply: pairDeviceSignReply(pairSuccess.id, verified.keyIndex, account),
  }
})

// ---------------------------------------------------------------------------
// Pairing code
// ---------------------------------------------------------------------------

/** Crockford's base32 without `0`, `I`, `O` and `U`, as WhatsApp prints codes. */
const CROCKFORD = '123456789ABCDEFGHJKLMNPQRSTVWXYZ'

/** Encodes bytes in groups of five bits; 5 bytes make exactly 8 characters. */
const toCrockford = (bytes: Uint8Array): string => {
  let value = 0
  let bits = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += CROCKFORD.charAt((value >>> (bits - 5)) & 31)
      bits -= 5
    }
    value &= (1 << bits) - 1
  }
  return bits > 0 ? out + CROCKFORD.charAt((value << (5 - bits)) & 31) : out
}

const PAIRING_CODE_BYTES = 5
const SALT_BYTES = 32
const IV_BYTES = 16

/** `2 << 16` iterations, the cost WhatsApp's own clients use. */
const PAIRING_KDF_ITERATIONS = 2 << 16

/**
 * The key that wraps our ephemeral key for the phone: the pairing code
 * stretched with PBKDF2-HMAC-SHA256. The phone derives the same key from the
 * code the user types in.
 */
export const derivePairingCodeKey = (
  code: string,
  salt: Uint8Array,
): Uint8Array =>
  pbkdf2Sha256(utf8.encode(code), salt, PAIRING_KDF_ITERATIONS, 32)

/**
 * Wraps our ephemeral public key as `salt(32) || iv(16) || AES-CTR(key, iv, pub)`
 * for the `link_code_pairing_wrapped_companion_ephemeral_pub` node.
 */
const wrapEphemeralKey = Effect.fnUntraced(function* (
  code: string,
  ephemeralPublicKey: Uint8Array,
) {
  const salt = yield* randomBytes(SALT_BYTES)
  const iv = yield* randomBytes(IV_BYTES)
  const key = derivePairingCodeKey(code, salt)
  return concat(salt, iv, aesCtr(key, iv, ephemeralPublicKey))
})

/** Unwraps what `wrapEphemeralKey` produced (used by tests and fake phones). */
export const unwrapEphemeralKey = (
  code: string,
  wrapped: Uint8Array,
): Uint8Array => {
  const salt = wrapped.subarray(0, SALT_BYTES)
  const iv = wrapped.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES)
  const body = wrapped.subarray(SALT_BYTES + IV_BYTES)
  return aesCtr(derivePairingCodeKey(code, salt), iv, body)
}

const textNode = (tag: string, content: BinaryNode['content']): BinaryNode => ({
  tag,
  attrs: {},
  content,
})

/**
 * Builds the `companion_hello` stanza that makes the phone behind
 * `phoneNumber` show a "link a new device" prompt, and returns the 8-character
 * code the user must type there. The returned credentials remember the code
 * and the number (`me = { id: <number>@s.whatsapp.net, name: '~' }`); the
 * caller persists them and sends the node, assigning `id` itself unless one is
 * passed in `options`.
 *
 * Non-digit characters of `phoneNumber` (`+`, spaces, dashes) are dropped.
 */
export const pairingCodeRequest = Effect.fn('Pairing.pairingCodeRequest')(
  function* (
    phoneNumber: string,
    creds: AuthCreds,
    config: WhatsAppConfigService,
    options?: { readonly id?: string },
  ) {
    const code = toCrockford(yield* randomBytes(PAIRING_CODE_BYTES))
    const wrapped = yield* wrapEphemeralKey(
      code,
      creds.pairingEphemeralKeyPair.publicKey,
    )
    const me = {
      id: encodeJid(phoneNumber.replace(/\D/g, ''), 's.whatsapp.net'),
      name: '~',
    }
    const [os, browser] = config.browser
    const node: BinaryNode = {
      tag: 'iq',
      attrs: {
        to: S_WHATSAPP_NET,
        type: 'set',
        xmlns: 'md',
        ...(options?.id === undefined ? {} : { id: options.id }),
      },
      content: [
        {
          tag: 'link_code_companion_reg',
          attrs: {
            jid: me.id,
            stage: 'companion_hello',
            should_show_push_notification: 'true',
          },
          content: [
            textNode(
              'link_code_pairing_wrapped_companion_ephemeral_pub',
              wrapped,
            ),
            textNode('companion_server_auth_key_pub', creds.noiseKey.publicKey),
            textNode(
              'companion_platform_id',
              companionPlatformId(config.browser),
            ),
            textNode('companion_platform_display', `${browser} (${os})`),
            textNode('link_code_pairing_nonce', '0'),
          ],
        },
      ],
    }
    return { code, creds: { ...creds, pairingCode: code, me }, node }
  },
)
