import { Effect, Schema } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import { KeyPair } from './Types'

describe('Types', () => {
  it.effect('KeyPair round-trips through JSON', () =>
    Effect.gen(function* () {
      const pair = {
        publicKey: new Uint8Array([1, 2, 3]),
        privateKey: new Uint8Array([4, 5]),
      }
      const json = yield* Schema.encodeEffect(Schema.fromJsonString(KeyPair))(
        pair,
      )
      const back = yield* Schema.decodeEffect(Schema.fromJsonString(KeyPair))(
        json,
      )
      assert.deepStrictEqual(back, pair)
    }),
  )
})
