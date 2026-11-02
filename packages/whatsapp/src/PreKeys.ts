import { Effect, Option } from 'effect'
import { SecureRandom } from 'effect/crypto'

import type { AuthCreds } from './AuthCreds'
import type { AuthStore, AuthStoreError } from './AuthStore'
import { child } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { Curve } from './Crypto'
import { S_WHATSAPP_NET } from './Jid'
import type { KeyPair } from './Types'
import { encodeBigEndian } from './internal/bytes'

/**
 * One-time pre-keys: the keys other devices consume to start a Signal session
 * with us without a round trip. The server keeps a stock of them; this module
 * asks how many are left, generates fresh ones and builds the upload stanza.
 *
 * Ids are allocated from `creds.nextPreKeyId`; `creds.firstUnuploadedPreKeyId`
 * marks the oldest key the server has not seen, so a failed upload is retried
 * with the same keys instead of burning ids.
 *
 * @module
 */

/** Keys uploaded when the server has none left (a fresh login). */
export const INITIAL_PREKEY_COUNT = 812

/** Keys uploaded when the server's stock is running low. */
export const MIN_PREKEY_COUNT = 5

/** Signal's key-bundle type byte. */
const KEY_BUNDLE_TYPE = Uint8Array.of(0x05)

/** A pre-key and the id the server knows it by. */
export interface PreKey {
  readonly id: number
  readonly keyPair: KeyPair
}

/** `<iq to type=get xmlns=encrypt><count/></iq>`: how many pre-keys are left? */
export const countNode = (): BinaryNode => ({
  tag: 'iq',
  attrs: { to: S_WHATSAPP_NET, type: 'get', xmlns: 'encrypt' },
  content: [{ tag: 'count', attrs: {} }],
})

/** The `value` of the `<count value=N/>` in the server's reply. */
export const parseCount = (result: BinaryNode): Option.Option<number> =>
  Option.flatMap(child(result, 'count'), ({ attrs }) => {
    const value = Number.parseInt(attrs.value ?? '', 10)
    return Number.isNaN(value) ? Option.none() : Option.some(value)
  })

const range = (from: number, count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, index) => from + index)

const generateMissing = Effect.fnUntraced(function* (
  ids: ReadonlyArray<number>,
) {
  const entries: Array<readonly [string, KeyPair]> = []
  for (const id of ids)
    entries.push([String(id), yield* Curve.generateKeyPair()])
  return Object.fromEntries(entries)
})

/**
 * Picks the `count` keys to upload next, creating those that do not exist yet.
 *
 * The keys are the ids `firstUnuploadedPreKeyId ..< firstUnuploadedPreKeyId +
 * count`. Ids already handed out (below `nextPreKeyId`) but never uploaded are
 * read back from the store and reused; new keys are generated and saved under
 * the `pre-key` kind (decimal ids) before this returns, and a stored key that
 * went missing is regenerated. The returned credentials have `nextPreKeyId`
 * and `firstUnuploadedPreKeyId` advanced, so the caller must persist them.
 *
 * `store` is the `AuthStore` service itself (`yield* AuthStore`).
 */
export const generateNext = Effect.fn('PreKeys.generateNext')(function* (
  creds: AuthCreds,
  store: AuthStore['Service'],
  count: number,
): Effect.fn.Return<
  { readonly creds: AuthCreds; readonly preKeys: ReadonlyArray<PreKey> },
  AuthStoreError,
  SecureRandom.SecureRandom
> {
  const ids = range(creds.firstUnuploadedPreKeyId, count)
  const stored = yield* store.getKeys('pre-key', ids.map(String))
  const absent = ids.filter(id => stored[String(id)] === undefined)
  const generated = yield* generateMissing(absent)
  if (absent.length > 0) yield* store.setKeys({ 'pre-key': generated })

  const keyPairs = { ...stored, ...generated }
  const preKeys = ids.flatMap(id => {
    const keyPair = keyPairs[String(id)]
    return keyPair === undefined ? [] : [{ id, keyPair }]
  })
  const end = creds.firstUnuploadedPreKeyId + count
  return {
    creds: {
      ...creds,
      nextPreKeyId: Math.max(creds.nextPreKeyId, end),
      firstUnuploadedPreKeyId: end,
    },
    preKeys,
  }
})

const valueNode = (tag: string, content: Uint8Array): BinaryNode => ({
  tag,
  attrs: {},
  content,
})

const preKeyNode = ({ id, keyPair }: PreKey): BinaryNode => ({
  tag: 'key',
  attrs: {},
  content: [
    valueNode('id', encodeBigEndian(id, 3)),
    valueNode('value', keyPair.publicKey),
  ],
})

const signedPreKeyNode = (signed: AuthCreds['signedPreKey']): BinaryNode => ({
  tag: 'skey',
  attrs: {},
  content: [
    valueNode('id', encodeBigEndian(signed.keyId, 3)),
    valueNode('value', signed.keyPair.publicKey),
    valueNode('signature', signed.signature),
  ],
})

/**
 * The upload stanza: our registration id, identity key, the one-time keys and
 * the current signed pre-key.
 */
export const uploadNode = (
  creds: AuthCreds,
  preKeys: ReadonlyArray<PreKey>,
): BinaryNode => ({
  tag: 'iq',
  attrs: { xmlns: 'encrypt', type: 'set', to: S_WHATSAPP_NET },
  content: [
    valueNode('registration', encodeBigEndian(creds.registrationId, 4)),
    valueNode('type', KEY_BUNDLE_TYPE),
    valueNode('identity', creds.signedIdentityKey.publicKey),
    { tag: 'list', attrs: {}, content: preKeys.map(preKeyNode) },
    signedPreKeyNode(creds.signedPreKey),
  ],
})
