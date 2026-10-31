import { assert, describe, it } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import * as LtHash from './LtHash'
import { ltHash as F } from './fixtures/appState'

describe('LtHash', () => {
  const a = hexToBytes(F.a)
  const b = hexToBytes(F.b)
  const c = hexToBytes(F.c)

  it('matches the reference for additions and a replacement', () => {
    const h1 = LtHash.subtractThenAdd(LtHash.empty(), [], [a])
    assert.strictEqual(bytesToHex(h1), F.h1)
    const h2 = LtHash.subtractThenAdd(h1, [], [b])
    assert.strictEqual(bytesToHex(h2), F.h2)
    const h3 = LtHash.subtractThenAdd(h2, [a], [c])
    assert.strictEqual(bytesToHex(h3), F.h3)
  })

  it('does not depend on the order of the values', () => {
    const forward = LtHash.subtractThenAdd(LtHash.empty(), [], [a, b, c])
    const backward = LtHash.subtractThenAdd(LtHash.empty(), [], [c, b, a])
    assert.strictEqual(bytesToHex(forward), bytesToHex(backward))
    const viaSteps = LtHash.subtractThenAdd(
      LtHash.subtractThenAdd(LtHash.empty(), [], [a, b]),
      [],
      [c],
    )
    assert.strictEqual(bytesToHex(viaSteps), bytesToHex(forward))
  })

  it('removing every value gives the empty hash back', () => {
    const full = LtHash.subtractThenAdd(LtHash.empty(), [], [a, b, c])
    const emptied = LtHash.subtractThenAdd(full, [a, b, c], [])
    assert.strictEqual(bytesToHex(emptied), bytesToHex(LtHash.empty()))
  })

  it('leaves its input alone', () => {
    const start = LtHash.empty()
    LtHash.subtractThenAdd(start, [], [a])
    assert.strictEqual(bytesToHex(start), bytesToHex(LtHash.empty()))
  })

  it('rejects a hash of the wrong length', () => {
    assert.throws(() => LtHash.subtractThenAdd(new Uint8Array(16), [], [a]))
  })
})
