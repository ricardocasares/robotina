import { Context, Deferred, Effect, Fiber, Layer, Option, Ref } from 'effect'
import { SqlClient } from 'effect/sql'

import { PgliteClient } from '@effect/sql-pglite'
import { assert, layer } from '@effect/vitest'
import type { Vitest } from '@effect/vitest'

import { AuthCreds } from './AuthCreds'
import { AuthStore, AuthStoreError, KeyKind } from './AuthStore'
import type { KeyData } from './AuthStore'

const bytes = (length: number, seed: number) =>
  Uint8Array.from({ length }, (_, i) => (seed + i) & 0xff)

const keyPair = (seed: number) => ({
  publicKey: bytes(32, seed),
  privateKey: bytes(32, seed + 100),
})

const freshCreds: AuthCreds = {
  noiseKey: keyPair(1),
  pairingEphemeralKeyPair: keyPair(2),
  signedIdentityKey: keyPair(3),
  signedPreKey: { keyId: 1, keyPair: keyPair(4), signature: bytes(64, 5) },
  registrationId: 1234,
  advSecretKey: bytes(32, 6),
  nextPreKeyId: 1,
  firstUnuploadedPreKeyId: 1,
  signalIdentities: [],
  registered: false,
  processedHistoryMessages: [],
  accountSyncCounter: 0,
}

/** Every optional field set, so the round trip covers all of them. */
const pairedCreds: AuthCreds = {
  ...freshCreds,
  me: { id: '15551234567:4@s.whatsapp.net', lid: '999:4@lid', name: 'Test' },
  account: {
    details: bytes(40, 7),
    accountSignatureKey: bytes(32, 8),
    accountSignature: bytes(64, 9),
    deviceSignature: bytes(64, 10),
  },
  signalIdentities: [
    {
      identifier: { name: '999@lid', deviceId: 0 },
      identifierKey: bytes(33, 11),
    },
  ],
  platform: 'smba',
  routingInfo: bytes(5, 12),
  pairingCode: 'ABCD1234',
  registered: true,
  processedHistoryMessages: [
    {
      key: {
        remoteJid: '15557654321@s.whatsapp.net',
        fromMe: false,
        id: 'HISTORY1',
        participant: '15550001111@s.whatsapp.net',
      },
      messageTimestamp: 1_700_000_000,
    },
  ],
  accountSyncCounter: 2,
  lastAccountSyncTimestamp: 1_700_000_100,
  myAppStateKeyId: 'AAAAAAAB',
}

/** One value per kind of key material, stored under the id `'1'`. */
const everyKind = {
  'pre-key': { '1': keyPair(20) },
  session: { '1': bytes(300, 21) },
  'sender-key': { '1': bytes(100, 22) },
  'sender-key-memory': {
    '1': { '15551112222:1@s.whatsapp.net': true, '15553334444@lid': false },
  },
  'app-state-sync-key': { '1': bytes(32, 23) },
  'app-state-sync-version': {
    '1': {
      version: 3,
      hash: bytes(128, 24),
      indexValueMap: { 'aW5kZXg=': bytes(32, 27) },
    },
  },
  'lid-mapping': { '1': '15551112222@lid' },
  'device-list': { '1': ['0', '1', '7'] },
  'identity-key': { '1': bytes(32, 25) },
  tctoken: { '1': { token: bytes(16, 26), timestamp: '1700000000' } },
} satisfies KeyData

const kinds = [
  'pre-key',
  'session',
  'sender-key',
  'sender-key-memory',
  'app-state-sync-key',
  'app-state-sync-version',
  'lid-mapping',
  'device-list',
  'identity-key',
  'tctoken',
] as const

/** Lets other fibers run for a while, to show that one is blocked. */
const settle = Effect.forEach(
  Array.from({ length: 25 }),
  () => Effect.yieldNow,
  {
    discard: true,
  },
)

const behaviours = (it: Vitest.MethodsNonLive<AuthStore>) => {
  it.effect('lists every kind of key it can store', () =>
    Effect.sync(() => {
      assert.sameMembers([...kinds], Object.keys(KeyKind))
    }),
  )

  it.effect('has no creds before the first save', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      assert.isTrue(Option.isNone(yield* store.creds))
    }),
  )

  it.effect('round-trips fresh creds', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.saveCreds(freshCreds)
      const loaded = yield* store.creds
      assert.isTrue(Option.isSome(loaded))
      if (Option.isSome(loaded)) {
        assert.deepStrictEqual(loaded.value, freshCreds)
        assert.instanceOf(loaded.value.noiseKey.privateKey, Uint8Array)
        assert.notProperty(loaded.value, 'me')
        assert.notProperty(loaded.value, 'routingInfo')
      }
    }),
  )

  it.effect('round-trips creds with every optional field', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.saveCreds(pairedCreds)
      const loaded = yield* store.creds
      assert.deepStrictEqual(Option.getOrUndefined(loaded), pairedCreds)
    }),
  )

  it.effect('replaces creds on every save', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.saveCreds(pairedCreds)
      yield* store.saveCreds(freshCreds)
      assert.deepStrictEqual(
        Option.getOrUndefined(yield* store.creds),
        freshCreds,
      )
    }),
  )

  it.effect('round-trips every kind of key', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.setKeys(everyKind)
      for (const kind of kinds) {
        const found = yield* store.getKeys(kind, ['1'])
        assert.deepStrictEqual(found, everyKind[kind])
      }
    }),
  )

  it.effect('returns only the ids that exist', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.setKeys({
        'lid-mapping': { a: '1@lid', b: '2@lid', c: '3@lid' },
      })
      const found = yield* store.getKeys('lid-mapping', ['a', 'c', 'missing'])
      assert.deepStrictEqual(found, { a: '1@lid', c: '3@lid' })
      assert.deepStrictEqual(yield* store.getKeys('lid-mapping', []), {})
      assert.deepStrictEqual(yield* store.getKeys('session', ['a']), {})
    }),
  )

  it.effect('keeps kinds apart when ids collide', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.setKeys({
        session: { x: bytes(4, 1) },
        'identity-key': { x: bytes(4, 2) },
      })
      yield* store.setKeys({ session: { x: null } })
      assert.deepStrictEqual(yield* store.getKeys('session', ['x']), {})
      assert.deepStrictEqual(yield* store.getKeys('identity-key', ['x']), {
        x: bytes(4, 2),
      })
    }),
  )

  it.effect('overwrites existing keys', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.setKeys({ 'device-list': { u: ['0'] } })
      yield* store.setKeys({ 'device-list': { u: ['0', '2'], v: [] } })
      assert.deepStrictEqual(yield* store.getKeys('device-list', ['u', 'v']), {
        u: ['0', '2'],
        v: [],
      })
    }),
  )

  it.effect('deletes keys that are set to null, ignoring absent ones', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.setKeys({
        'pre-key': { '1': keyPair(1), '2': keyPair(2), '3': keyPair(3) },
      })
      yield* store.setKeys({
        'pre-key': { '2': null, '99': null },
        session: { z: null },
      })
      const found = yield* store.getKeys('pre-key', ['1', '2', '3'])
      assert.deepStrictEqual(found, { '1': keyPair(1), '3': keyPair(3) })
    }),
  )

  it.effect('applies puts and deletes across kinds in one call', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.setKeys({
        session: { old: bytes(3, 1) },
        'lid-mapping': { old: '1@lid' },
      })
      yield* store.setKeys({
        session: { old: null, fresh: bytes(3, 2) },
        'lid-mapping': { old: null },
        'pre-key': { '7': keyPair(7) },
      })
      assert.deepStrictEqual(
        yield* store.getKeys('session', ['old', 'fresh']),
        {
          fresh: bytes(3, 2),
        },
      )
      assert.deepStrictEqual(yield* store.getKeys('lid-mapping', ['old']), {})
      assert.deepStrictEqual(yield* store.getKeys('pre-key', ['7']), {
        '7': keyPair(7),
      })
    }),
  )

  it.effect('does nothing for an empty write', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.setKeys({})
      yield* store.setKeys({ session: {} })
      assert.deepStrictEqual(yield* store.getKeys('session', ['a']), {})
    }),
  )

  it.effect('handles ids that look like object internals', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      const ids = ['__proto__', 'constructor', "o'brien", 'a b%_', '']
      yield* store.setKeys({
        'lid-mapping': Object.fromEntries(ids.map(id => [id, `${id}@lid`])),
      })
      const found = yield* store.getKeys('lid-mapping', ids)
      assert.deepStrictEqual(
        Object.entries(found).sort(),
        ids.map(id => [id, `${id}@lid`]).sort(),
      )
    }),
  )

  it.effect('writes and reads thousands of keys', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      const ids = Array.from({ length: 2_000 }, (_, i) => `id${i}`)
      yield* store.setKeys({
        'lid-mapping': Object.fromEntries(ids.map(id => [id, `${id}@lid`])),
      })
      const all = yield* store.getKeys('lid-mapping', ids)
      assert.strictEqual(Object.keys(all).length, 2_000)
      assert.strictEqual(all['id1999'], 'id1999@lid')

      const evens = ids.filter((_, i) => i % 2 === 0)
      yield* store.setKeys({
        'lid-mapping': Object.fromEntries(evens.map(id => [id, null])),
      })
      const rest = yield* store.getKeys('lid-mapping', ids)
      assert.strictEqual(Object.keys(rest).length, 1_000)
      assert.isUndefined(rest['id0'])
      assert.strictEqual(rest['id1'], 'id1@lid')
    }),
  )

  it.effect('clear removes the creds and every key', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.saveCreds(freshCreds)
      yield* store.setKeys(everyKind)
      yield* store.clear
      assert.isTrue(Option.isNone(yield* store.creds))
      for (const kind of kinds) {
        assert.deepStrictEqual(yield* store.getKeys(kind, ['1']), {})
      }
      // the store is still usable afterwards
      yield* store.saveCreds(pairedCreds)
      assert.deepStrictEqual(
        Option.getOrUndefined(yield* store.creds),
        pairedCreds,
      )
    }),
  )

  describeTransactions(it)
}

const describeTransactions = (it: Vitest.MethodsNonLive<AuthStore>) => {
  it.effect('returns the result of the body', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      assert.strictEqual(yield* store.transaction('k', Effect.succeed(42)), 42)
    }),
  )

  it.effect('passes the failure of the body through', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const error = yield* Effect.flip(
        store.transaction('k', Effect.fail('boom')),
      )
      assert.strictEqual(error, 'boom')
    }),
  )

  it.effect('serialises read-modify-write bodies on the same key', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const counter = yield* Ref.make(0)
      const increment = store.transaction(
        'counter',
        Effect.gen(function* () {
          const seen = yield* Ref.get(counter)
          yield* settle
          yield* Ref.set(counter, seen + 1)
          return seen
        }),
      )
      const seen = yield* Effect.all(
        Array.from({ length: 10 }, () => increment),
        { concurrency: 'unbounded' },
      )
      assert.deepStrictEqual(
        [...seen].sort((a, b) => a - b),
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      )
      assert.strictEqual(yield* Ref.get(counter), 10)
    }),
  )

  it.effect('makes a second body wait until the first one is done', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const log = yield* Ref.make<ReadonlyArray<string>>([])
      const record = (entry: string) =>
        Ref.update(log, entries => [...entries, entry])
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()

      const first = yield* store
        .transaction(
          'k',
          Effect.gen(function* () {
            yield* record('first:start')
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(release)
            yield* record('first:end')
          }),
        )
        .pipe(Effect.forkChild)
      yield* Deferred.await(entered)
      const second = yield* store
        .transaction('k', record('second'))
        .pipe(Effect.forkChild)

      yield* settle
      assert.deepStrictEqual(yield* Ref.get(log), ['first:start'])

      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      assert.deepStrictEqual(yield* Ref.get(log), [
        'first:start',
        'first:end',
        'second',
      ])
    }),
  )

  it.effect(
    'runs bodies on different keys at the same time',
    () =>
      Effect.gen(function* () {
        const store = yield* AuthStore
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()

        const slow = yield* store
          .transaction(
            'slow',
            Effect.andThen(
              Deferred.succeed(entered, undefined),
              Deferred.await(release),
            ),
          )
          .pipe(Effect.forkChild)
        yield* Deferred.await(entered)

        // would never finish if different keys shared a lock
        const fast = yield* store.transaction('fast', Effect.succeed('done'))
        assert.strictEqual(fast, 'done')

        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(slow)
      }),
    5_000,
  )

  it.effect(
    'lets a body re-enter a key it already holds',
    () =>
      Effect.gen(function* () {
        const store = yield* AuthStore
        const log = yield* Ref.make<ReadonlyArray<string>>([])
        const record = (entry: string) =>
          Ref.update(log, entries => [...entries, entry])
        const nested = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()

        const outer = yield* store
          .transaction(
            'k',
            Effect.gen(function* () {
              const same = yield* store.transaction('k', Effect.succeed(1))
              const viaOther = yield* store.transaction(
                'j',
                store.transaction('k', Effect.succeed(2)),
              )
              yield* record(`nested:${same + viaOther}`)
              yield* Deferred.succeed(nested, undefined)
              yield* Deferred.await(release)
              yield* record('outer:end')
            }),
          )
          .pipe(Effect.forkChild)
        yield* Deferred.await(nested)

        // leaving the nested calls must not have released the outer lock
        const other = yield* store
          .transaction('k', record('other'))
          .pipe(Effect.forkChild)
        yield* settle
        assert.deepStrictEqual(yield* Ref.get(log), ['nested:3'])

        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(outer)
        yield* Fiber.join(other)
        assert.deepStrictEqual(yield* Ref.get(log), [
          'nested:3',
          'outer:end',
          'other',
        ])
      }),
    5_000,
  )

  it.effect('releases the key when the body fails', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* Effect.flip(store.transaction('k', Effect.fail('boom')))
      yield* Effect.exit(store.transaction('k', Effect.die('defect')))
      assert.strictEqual(
        yield* store.transaction('k', Effect.succeed('after')),
        'after',
      )
    }),
  )

  it.effect('releases the key when the holder is interrupted', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const entered = yield* Deferred.make<void>()
      const holder = yield* store
        .transaction(
          'k',
          Effect.andThen(Deferred.succeed(entered, undefined), Effect.never),
        )
        .pipe(Effect.forkChild)
      yield* Deferred.await(entered)
      yield* Fiber.interrupt(holder)
      assert.strictEqual(
        yield* store.transaction('k', Effect.succeed('after')),
        'after',
      )
    }),
  )

  it.effect('lets the next waiter in when another waiter is interrupted', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const holder = yield* store
        .transaction(
          'k',
          Effect.andThen(
            Deferred.succeed(entered, undefined),
            Deferred.await(release),
          ),
        )
        .pipe(Effect.forkChild)
      yield* Deferred.await(entered)

      const impatient = yield* store
        .transaction('k', Effect.succeed('impatient'))
        .pipe(Effect.forkChild)
      const patient = yield* store
        .transaction('k', Effect.succeed('patient'))
        .pipe(Effect.forkChild)
      yield* settle
      yield* Fiber.interrupt(impatient)

      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(holder)
      assert.strictEqual(yield* Fiber.join(patient), 'patient')
    }),
  )
}

const sqlBehaviours = (
  it: Vitest.MethodsNonLive<AuthStore | SqlClient.SqlClient>,
) => {
  it.effect('can be built again over the same database', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.saveCreds(pairedCreds)
      yield* store.setKeys({ session: { a: bytes(8, 1) } })

      // `fresh` bypasses memoisation, so this really runs the DDL again
      const context = yield* Layer.build(Layer.fresh(AuthStore.layerSql))
      const again = Context.get(context, AuthStore)

      assert.deepStrictEqual(
        Option.getOrUndefined(yield* again.creds),
        pairedCreds,
      )
      assert.deepStrictEqual(yield* again.getKeys('session', ['a']), {
        a: bytes(8, 1),
      })
      yield* again.setKeys({ session: { b: bytes(8, 2) } })
      assert.deepStrictEqual(yield* store.getKeys('session', ['b']), {
        b: bytes(8, 2),
      })
    }),
  )

  it.effect('stores creds and keys as JSON text in its tables', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const store = yield* AuthStore
      yield* store.clear
      yield* store.saveCreds(freshCreds)
      yield* store.setKeys({ 'lid-mapping': { a: '1@lid' } })

      const creds = yield* sql`SELECT id, data FROM wa_creds`
      assert.strictEqual(creds.length, 1)
      assert.strictEqual(creds[0]?.id, 'creds')
      assert.strictEqual(
        JSON.parse(String(creds[0]?.data)).registrationId,
        freshCreds.registrationId,
      )

      const keys = yield* sql`SELECT kind, id, data FROM wa_keys`
      assert.deepStrictEqual(keys, [
        { kind: 'lid-mapping', id: 'a', data: '"1@lid"' },
      ])
    }),
  )

  it.effect('fails with AuthStoreError on rows it cannot decode', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const store = yield* AuthStore
      yield* store.clear
      yield* sql`INSERT INTO wa_keys (kind, id, data) VALUES ('session', 'bad', 'not json')`
      yield* sql`INSERT INTO wa_creds (id, data) VALUES ('creds', '{"nope":true}')`

      const keyError = yield* Effect.flip(store.getKeys('session', ['bad']))
      assert.instanceOf(keyError, AuthStoreError)
      assert.strictEqual(keyError.reason, 'decode session key')

      const credsError = yield* Effect.flip(store.creds)
      assert.instanceOf(credsError, AuthStoreError)
      assert.strictEqual(credsError.reason, 'decode creds')
    }),
  )

  it.effect('fails with AuthStoreError when the database does', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const store = yield* AuthStore
      yield* sql`ALTER TABLE wa_keys RENAME TO wa_keys_gone`
      const error = yield* Effect.flip(store.getKeys('session', ['a'])).pipe(
        Effect.ensuring(
          Effect.orDie(sql`ALTER TABLE wa_keys_gone RENAME TO wa_keys`),
        ),
      )
      assert.instanceOf(error, AuthStoreError)
      assert.strictEqual(error.reason, 'get keys')
      assert.isDefined(error.cause)
    }),
  )
}

const memoryBehaviours = (it: Vitest.MethodsNonLive<AuthStore>) => {
  it.effect('shares nothing between two builds of the layer', () =>
    Effect.gen(function* () {
      const store = yield* AuthStore
      yield* store.clear
      yield* store.saveCreds(freshCreds)
      yield* store.setKeys({ session: { a: bytes(2, 1) } })

      const context = yield* Layer.build(Layer.fresh(AuthStore.layerMemory))
      const other = Context.get(context, AuthStore)
      assert.isTrue(Option.isNone(yield* other.creds))
      assert.deepStrictEqual(yield* other.getKeys('session', ['a']), {})
    }),
  )
}

// One in-memory Postgres serves every block in this file.
const memoMap = Layer.makeMemoMapUnsafe()
const pglite = PgliteClient.layer({ dataDir: 'memory://' })
const options = { memoMap, timeout: '60 seconds' } as const

layer(AuthStore.layerMemory, options)('AuthStore.layerMemory', it => {
  behaviours(it)
  memoryBehaviours(it)
})

layer(AuthStore.layerSql.pipe(Layer.provideMerge(pglite)), options)(
  'AuthStore.layerSql (pglite)',
  it => {
    behaviours(it)
    sqlBehaviours(it)
  },
)
