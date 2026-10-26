import { Effect, Option } from 'effect'

import { assert, describe, it, layer } from '@effect/vitest'

import type { AuthCreds } from './AuthCreds'
import { AuthStore } from './AuthStore'
import * as BinaryCodec from './BinaryCodec'
import { node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { Curve, equals } from './Crypto'
import {
  INITIAL_PREKEY_COUNT,
  MIN_PREKEY_COUNT,
  countNode,
  generateNext,
  parseCount,
  uploadNode,
} from './PreKeys'
import type { PreKey } from './PreKeys'
import type { KeyPair } from './Types'
import { layerTestCrypto } from './testing/TestCrypto'

const filled = (length: number, value: number): Uint8Array =>
  new Uint8Array(length).fill(value)

const baseCreds: AuthCreds = {
  noiseKey: { publicKey: filled(32, 1), privateKey: filled(32, 2) },
  pairingEphemeralKeyPair: {
    publicKey: filled(32, 3),
    privateKey: filled(32, 4),
  },
  signedIdentityKey: { publicKey: filled(32, 5), privateKey: filled(32, 6) },
  signedPreKey: {
    keyId: 0x000102,
    keyPair: { publicKey: filled(32, 7), privateKey: filled(32, 8) },
    signature: filled(64, 9),
  },
  registrationId: 0x00003039,
  advSecretKey: filled(32, 10),
  nextPreKeyId: 1,
  firstUnuploadedPreKeyId: 1,
  signalIdentities: [],
  registered: false,
  processedHistoryMessages: [],
  accountSyncCounter: 0,
}

const credsAt = (next: number, firstUnuploaded: number): AuthCreds => ({
  ...baseCreds,
  nextPreKeyId: next,
  firstUnuploadedPreKeyId: firstUnuploaded,
})

describe('constants', () => {
  it('match the numbers WhatsApp Web uses', () => {
    assert.strictEqual(INITIAL_PREKEY_COUNT, 812)
    assert.strictEqual(MIN_PREKEY_COUNT, 5)
  })
})

describe('countNode', () => {
  it('asks the server how many pre-keys it has left', () => {
    assert.deepStrictEqual(
      countNode(),
      node('iq', { to: 's.whatsapp.net', type: 'get', xmlns: 'encrypt' }, [
        node('count'),
      ]),
    )
  })
})

describe('parseCount', () => {
  const reply = (...content: ReadonlyArray<BinaryNode>) =>
    node('iq', { type: 'result', id: 'x' }, content)

  it('reads the value of the count child', () => {
    assert.deepStrictEqual(
      parseCount(reply(node('count', { value: '812' }))),
      Option.some(812),
    )
    assert.deepStrictEqual(
      parseCount(reply(node('count', { value: '0' }))),
      Option.some(0),
    )
  })

  it('is none without a usable count', () => {
    assert.isTrue(Option.isNone(parseCount(reply())))
    assert.isTrue(Option.isNone(parseCount(reply(node('count')))))
    assert.isTrue(
      Option.isNone(parseCount(reply(node('count', { value: 'many' })))),
    )
    assert.isTrue(Option.isNone(parseCount(reply(node('digest')))))
  })
})

layer(layerTestCrypto)('generateNext', it => {
  /** Every test gets its own empty store. */
  const withStore = Effect.provide(AuthStore.layerMemory)

  const keysOf = (preKeys: ReadonlyArray<PreKey>) => preKeys.map(key => key.id)

  it.effect('creates the first keys from id 1 and advances both counters', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const { creds, preKeys } = yield* generateNext(credsAt(1, 1), store, 5)

      assert.deepStrictEqual(keysOf(preKeys), [1, 2, 3, 4, 5])
      assert.strictEqual(creds.nextPreKeyId, 6)
      assert.strictEqual(creds.firstUnuploadedPreKeyId, 6)
      // Nothing else about the credentials changes.
      assert.deepStrictEqual(
        { ...creds, nextPreKeyId: 1, firstUnuploadedPreKeyId: 1 },
        credsAt(1, 1),
      )
    }).pipe(withStore),
  )

  it.effect('saves the keys under their decimal ids', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const { preKeys } = yield* generateNext(credsAt(1, 1), store, 3)

      const stored = yield* store.getKeys('pre-key', ['1', '2', '3', '4'])
      assert.deepStrictEqual(Object.keys(stored).sort(), ['1', '2', '3'])
      for (const { id, keyPair } of preKeys) {
        const saved = stored[String(id)]
        assert.isTrue(
          equals(saved?.publicKey ?? new Uint8Array(0), keyPair.publicKey),
        )
        assert.isTrue(
          equals(saved?.privateKey ?? new Uint8Array(0), keyPair.privateKey),
        )
      }
    }).pipe(withStore),
  )

  it.effect(
    'generates real key pairs whose public key matches the private key',
    () =>
      Effect.gen(function* () {
        const store = yield* AuthStore
        const { preKeys } = yield* generateNext(credsAt(100, 100), store, 4)

        assert.strictEqual(
          new Set(preKeys.map(k => hex(k.keyPair.publicKey))).size,
          4,
        )
        for (const { keyPair } of preKeys) {
          assert.strictEqual(keyPair.publicKey.length, 32)
          assert.isTrue(
            equals(
              Curve.publicKeyFromPrivate(keyPair.privateKey),
              keyPair.publicKey,
            ),
          )
        }
      }).pipe(withStore),
  )

  it.effect('continues where the previous batch ended', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const first = yield* generateNext(credsAt(1, 1), store, 5)
      const second = yield* generateNext(first.creds, store, 3)

      assert.deepStrictEqual(keysOf(second.preKeys), [6, 7, 8])
      assert.strictEqual(second.creds.nextPreKeyId, 9)
      assert.strictEqual(second.creds.firstUnuploadedPreKeyId, 9)
    }).pipe(withStore),
  )

  it.effect('reuses keys that were generated but never uploaded', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      // 7, 8 and 9 exist from an upload that failed.
      const earlier: Array<readonly [string, KeyPair]> = []
      for (const id of [7, 8, 9]) {
        earlier.push([String(id), yield* Curve.generateKeyPair()])
      }
      yield* store.setKeys({ 'pre-key': Object.fromEntries(earlier) })

      const { creds, preKeys } = yield* generateNext(credsAt(10, 7), store, 5)

      assert.deepStrictEqual(keysOf(preKeys), [7, 8, 9, 10, 11])
      for (const [index, [, keyPair]] of earlier.entries()) {
        assert.isTrue(
          equals(
            preKeys[index]?.keyPair.publicKey ?? new Uint8Array(0),
            keyPair.publicKey,
          ),
        )
      }
      assert.strictEqual(creds.nextPreKeyId, 12)
      assert.strictEqual(creds.firstUnuploadedPreKeyId, 12)

      const stored = yield* store.getKeys('pre-key', ['10', '11', '12'])
      assert.deepStrictEqual(Object.keys(stored).sort(), ['10', '11'])
    }).pipe(withStore),
  )

  it.effect('uploads only as many as asked when more are waiting', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const waiting: Array<readonly [string, KeyPair]> = []
      for (let id = 10; id < 20; id++) {
        waiting.push([String(id), yield* Curve.generateKeyPair()])
      }
      yield* store.setKeys({ 'pre-key': Object.fromEntries(waiting) })

      const { creds, preKeys } = yield* generateNext(credsAt(20, 10), store, 4)

      assert.deepStrictEqual(keysOf(preKeys), [10, 11, 12, 13])
      // The ten waiting keys were handed out first; ids never go backwards.
      assert.strictEqual(creds.nextPreKeyId, 20)
      assert.strictEqual(creds.firstUnuploadedPreKeyId, 14)
    }).pipe(withStore),
  )

  it.effect('does not hand out keys that were already uploaded', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const uploaded: Array<readonly [string, KeyPair]> = []
      for (const id of [1, 2, 3]) {
        uploaded.push([String(id), yield* Curve.generateKeyPair()])
      }
      yield* store.setKeys({ 'pre-key': Object.fromEntries(uploaded) })

      const { preKeys } = yield* generateNext(credsAt(4, 4), store, 2)

      assert.deepStrictEqual(keysOf(preKeys), [4, 5])
    }).pipe(withStore),
  )

  it.effect('regenerates a waiting key that went missing from the store', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const kept = yield* Curve.generateKeyPair()
      yield* store.setKeys({ 'pre-key': { '1': kept } })

      const { creds, preKeys } = yield* generateNext(credsAt(3, 1), store, 2)

      assert.deepStrictEqual(keysOf(preKeys), [1, 2])
      assert.isTrue(
        equals(
          preKeys[0]?.keyPair.publicKey ?? new Uint8Array(0),
          kept.publicKey,
        ),
      )
      const stored = yield* store.getKeys('pre-key', ['2'])
      assert.isTrue(
        equals(
          stored['2']?.publicKey ?? new Uint8Array(0),
          preKeys[1]?.keyPair.publicKey ?? new Uint8Array(1),
        ),
      )
      assert.strictEqual(creds.nextPreKeyId, 3)
      assert.strictEqual(creds.firstUnuploadedPreKeyId, 3)
    }).pipe(withStore),
  )

  it.effect('does nothing for a count of zero', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const { creds, preKeys } = yield* generateNext(credsAt(5, 5), store, 0)

      assert.deepStrictEqual(preKeys, [])
      assert.deepStrictEqual(creds, credsAt(5, 5))
    }).pipe(withStore),
  )

  it.effect('handles the initial batch of 812', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const { creds, preKeys } = yield* generateNext(
        credsAt(1, 1),
        store,
        INITIAL_PREKEY_COUNT,
      )

      assert.strictEqual(preKeys.length, 812)
      assert.deepStrictEqual([preKeys[0]?.id, preKeys[811]?.id], [1, 812])
      assert.strictEqual(creds.nextPreKeyId, 813)
      assert.strictEqual(creds.firstUnuploadedPreKeyId, 813)
    }).pipe(withStore),
  )
})

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

describe('uploadNode', () => {
  const preKeys: ReadonlyArray<PreKey> = [
    {
      id: 1,
      keyPair: { publicKey: filled(32, 0x11), privateKey: filled(32, 0x21) },
    },
    {
      id: 0x010203,
      keyPair: { publicKey: filled(32, 0x12), privateKey: filled(32, 0x22) },
    },
  ]
  const upload = uploadNode(baseCreds, preKeys)

  it('is a set IQ to the encrypt namespace', () => {
    assert.strictEqual(upload.tag, 'iq')
    assert.deepStrictEqual(upload.attrs, {
      xmlns: 'encrypt',
      type: 'set',
      to: 's.whatsapp.net',
    })
  })

  it('lists registration, type, identity, keys and signed pre-key in order', () => {
    const parts = upload.content as ReadonlyArray<BinaryNode>
    assert.deepStrictEqual(
      parts.map(part => part.tag),
      ['registration', 'type', 'identity', 'list', 'skey'],
    )
  })

  it('writes the registration id as u32 and the key type as 0x05', () => {
    const [registration, type, identity] =
      upload.content as ReadonlyArray<BinaryNode>
    assert.deepStrictEqual(
      registration?.content,
      Uint8Array.of(0, 0, 0x30, 0x39),
    )
    assert.deepStrictEqual(type?.content, Uint8Array.of(5))
    assert.deepStrictEqual(identity?.content, filled(32, 5))
  })

  it('writes each key as an id of three bytes and its public key', () => {
    const list = (upload.content as ReadonlyArray<BinaryNode>)[3]
    assert.deepStrictEqual(list, {
      tag: 'list',
      attrs: {},
      content: [
        node('key', {}, [
          node('id', {}, Uint8Array.of(0, 0, 1)),
          node('value', {}, filled(32, 0x11)),
        ]),
        node('key', {}, [
          node('id', {}, Uint8Array.of(1, 2, 3)),
          node('value', {}, filled(32, 0x12)),
        ]),
      ],
    })
  })

  it('ends with the signed pre-key and its signature', () => {
    const skey = (upload.content as ReadonlyArray<BinaryNode>)[4]
    assert.deepStrictEqual(
      skey,
      node('skey', {}, [
        node('id', {}, Uint8Array.of(0, 1, 2)),
        node('value', {}, filled(32, 7)),
        node('signature', {}, filled(64, 9)),
      ]),
    )
  })

  it('never includes private keys', () => {
    const bytes = BinaryCodec.encode(upload)
    const text = hex(bytes)
    for (const secret of [
      filled(32, 0x21),
      filled(32, 0x22),
      filled(32, 8),
      filled(32, 2),
    ]) {
      assert.notInclude(text, hex(secret))
    }
  })

  it.effect('survives the binary codec', () =>
    Effect.gen(function* () {
      const decoded = yield* BinaryCodec.decode(BinaryCodec.encode(upload))
      assert.deepStrictEqual(decoded, upload)
    }),
  )

  it('lists no keys for an empty batch', () => {
    const empty = uploadNode(baseCreds, [])
    assert.deepStrictEqual((empty.content as ReadonlyArray<BinaryNode>)[3], {
      tag: 'list',
      attrs: {},
      content: [],
    })
  })
})
