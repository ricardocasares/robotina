import { Crypto, Effect, Exit, Layer, Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import {
  CryptoError,
  Curve,
  aesCbcDecrypt,
  aesCbcEncrypt,
  aesCtr,
  aesGcmDecrypt,
  aesGcmEncrypt,
  concat,
  equals,
  hkdf,
  hmacSha256,
  md5,
  pbkdf2Sha256,
  randomBytes,
  sha256,
  sha512,
} from './Crypto'
import { agreementVectors, signatureVectors } from './fixtures/curve'

const hex = (value: Uint8Array): string => bytesToHex(value)
const bytes = (value: string): Uint8Array =>
  hexToBytes(value.replaceAll(/\s+/g, ''))
const ascii = (value: string): Uint8Array => new TextEncoder().encode(value)
const filled = (length: number, byte: number): Uint8Array =>
  new Uint8Array(length).fill(byte)
const range = (from: number, to: number): Uint8Array =>
  Uint8Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** A `Crypto` service whose `randomBytes` always returns copies of `fixed`. */
const fixedRandom = (fixed: Uint8Array) =>
  Layer.succeed(
    Crypto.Crypto,
    Crypto.make({
      randomBytes: size => {
        assert.strictEqual(size, fixed.length)
        return Uint8Array.from(fixed)
      },
      digest: () => Effect.die('digest is not used by the Crypto module'),
    }),
  )

const unwrap = (result: Result.Result<Uint8Array, CryptoError>): string =>
  hex(Result.getOrThrow(result))

const assertCryptoFailure = (
  result: Result.Result<Uint8Array, CryptoError>,
): void => {
  if (Result.isSuccess(result)) {
    assert.fail('expected a CryptoError, got a success')
  }
  assert.instanceOf(result.failure, CryptoError)
  assert.strictEqual(result.failure._tag, 'CryptoError')
}

describe('byte helpers', () => {
  it('concat joins any number of arrays into a fresh array', () => {
    const a = Uint8Array.of(1, 2)
    const joined = concat(a, new Uint8Array(0), Uint8Array.of(3), range(4, 5))
    assert.strictEqual(hex(joined), '0102030405')
    assert.strictEqual(hex(concat()), '')
    joined[0] = 9
    assert.strictEqual(a[0], 1)
  })

  it('equals compares contents and lengths', () => {
    assert.isTrue(equals(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 3)))
    assert.isTrue(equals(new Uint8Array(0), new Uint8Array(0)))
    assert.isFalse(equals(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 4)))
    assert.isFalse(equals(Uint8Array.of(1, 2, 3), Uint8Array.of(0, 2, 3)))
    assert.isFalse(equals(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2)))
  })
})

describe('hashes and MACs', () => {
  // FIPS 180-4 / RFC 1321 "abc" examples, cross-checked with node:crypto.
  it('sha256 of "abc"', () => {
    assert.strictEqual(
      hex(sha256(ascii('abc'))),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })

  it('sha512 of "abc"', () => {
    assert.strictEqual(
      hex(sha512(ascii('abc'))),
      'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a' +
        '2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
    )
  })

  it('md5 of "abc" and of the empty input', () => {
    assert.strictEqual(
      hex(md5(ascii('abc'))),
      '900150983cd24fb0d6963f7d28e17f72',
    )
    assert.strictEqual(
      hex(md5(new Uint8Array(0))),
      'd41d8cd98f00b204e9800998ecf8427e',
    )
  })

  // RFC 4231 section 4.2 and 4.3.
  it('hmacSha256 matches RFC 4231 test cases 1 and 2', () => {
    assert.strictEqual(
      hex(hmacSha256(filled(20, 0x0b), ascii('Hi There'))),
      'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
    )
    assert.strictEqual(
      hex(hmacSha256(ascii('Jefe'), ascii('what do ya want for nothing?'))),
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    )
  })
})

describe('hkdf', () => {
  // RFC 5869 appendix A.1 (basic).
  it('matches RFC 5869 test case 1', () => {
    assert.strictEqual(
      hex(
        hkdf(filled(22, 0x0b), 42, {
          salt: range(0x00, 0x0c),
          info: range(0xf0, 0xf9),
        }),
      ),
      '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf' +
        '34007208d5b887185865',
    )
  })

  // RFC 5869 appendix A.2 (longer inputs and outputs).
  it('matches RFC 5869 test case 2', () => {
    assert.strictEqual(
      hex(
        hkdf(range(0x00, 0x4f), 82, {
          salt: range(0x60, 0xaf),
          info: range(0xb0, 0xff),
        }),
      ),
      'b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c' +
        '59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71' +
        'cc30c58179ec3e87c14c01d5c1f3434f1d87',
    )
  })

  // RFC 5869 appendix A.3 (zero-length salt and info).
  it('matches RFC 5869 test case 3 with no salt and no info', () => {
    const expected =
      '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d' +
      '9d201395faa4b61a96c8'
    assert.strictEqual(hex(hkdf(filled(22, 0x0b), 42, {})), expected)
    assert.strictEqual(hex(hkdf(filled(22, 0x0b), 42)), expected)
    assert.strictEqual(
      hex(
        hkdf(filled(22, 0x0b), 42, {
          salt: new Uint8Array(0),
          info: new Uint8Array(0),
        }),
      ),
      expected,
    )
  })

  it('treats an omitted salt as HashLen zero bytes', () => {
    const ikm = ascii('input keying material')
    assert.strictEqual(
      hex(hkdf(ikm, 64, { info: 'ctx' })),
      hex(hkdf(ikm, 64, { salt: new Uint8Array(32), info: 'ctx' })),
    )
  })

  it('UTF-8 encodes a string info', () => {
    const ikm = ascii('input keying material')
    assert.strictEqual(
      hex(hkdf(ikm, 80, { salt: ascii('s'), info: 'WhatsApp Image Keys' })),
      hex(
        hkdf(ikm, 80, {
          salt: ascii('s'),
          info: ascii('WhatsApp Image Keys'),
        }),
      ),
    )
  })
})

describe('pbkdf2Sha256', () => {
  // RFC 7914 section 11.
  it('matches the RFC 7914 vector with one iteration', () => {
    assert.strictEqual(
      hex(pbkdf2Sha256(ascii('passwd'), ascii('salt'), 1, 64)),
      '55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc' +
        '49ca9cccf179b645991664b39d77ef317c71b845b1e30bd509112041d3a19783',
    )
  })

  it('matches the RFC 7914 vector with 80000 iterations', () => {
    assert.strictEqual(
      hex(pbkdf2Sha256(ascii('Password'), ascii('NaCl'), 80000, 64)),
      '4ddcd8f60b98be21830cee5ef22701f9641a4418d04c0414aeff08876b34ab56' +
        'a1d425a1225833549adb841b51c9b3176a272bdebba1d078478f62b397f33c8d',
    )
  })

  // Not in an RFC; produced with node:crypto's pbkdf2Sync('password',
  // 'salt', 4096, 32, 'sha256') in a scratch script, and equal to the widely
  // published PBKDF2-HMAC-SHA256 vector for these inputs.
  it('matches node:crypto for 4096 iterations', () => {
    assert.strictEqual(
      hex(pbkdf2Sha256(ascii('password'), ascii('salt'), 4096, 32)),
      'c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a',
    )
  })
})

describe('AES-GCM', () => {
  // McGrew & Viega, "The Galois/Counter Mode of Operation (GCM)", test
  // cases 4 (AES-128) and 16 (AES-256); also cross-checked with node:crypto.
  const plaintext = bytes(`
    d9313225f88406e5a55909c5aff5269a 86a7a9531534f7da2e4c303d8a318a72
    1c3c0c95956809532fcf0e2449a6b525 b16aedf5aa0de657ba637b39`)
  const aad = bytes('feedfacedeadbeeffeedfacedeadbeefabaddad2')
  const iv = bytes('cafebabefacedbaddecaf888')
  const vectors = [
    {
      name: 'AES-128 (test case 4)',
      key: bytes('feffe9928665731c6d6a8f9467308308'),
      ciphertext: `
        42831ec2217774244b7221b784d0d49c e3aa212f2c02a4e035c17e2329aca12e
        21d514b25466931c7d8f6a5aac84aa05 1ba30b396a0aac973d58e091`,
      tag: '5bc94fbc3221a5db94fae95ae7121a47',
    },
    {
      name: 'AES-256 (test case 16)',
      key: bytes(
        'feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308',
      ),
      ciphertext: `
        522dc1f099567d07f47f37a32a84427d 643a8cdcbfe5c0c97598a2bd2555d1aa
        8cb08e48590dbb3da7b08b1056828838 c5f61e6393ba7a0abcc9f662`,
      tag: '76fc6ece0f4e1768cddf8853bb2d551b',
    },
  ]

  for (const vector of vectors) {
    const expected = hex(bytes(vector.ciphertext + vector.tag))

    it(`encrypts ${vector.name} to ciphertext || tag`, () => {
      assert.strictEqual(
        hex(aesGcmEncrypt(vector.key, iv, plaintext, aad)),
        expected,
      )
    })

    it(`decrypts ${vector.name}`, () => {
      assert.strictEqual(
        unwrap(aesGcmDecrypt(vector.key, iv, bytes(expected), aad)),
        hex(plaintext),
      )
    })
  }

  // Test case 2: empty AAD, one zero block, all-zero key and IV.
  it('handles empty AAD (test case 2)', () => {
    const key = new Uint8Array(16)
    const nonce = new Uint8Array(12)
    const sealed = aesGcmEncrypt(
      key,
      nonce,
      new Uint8Array(16),
      new Uint8Array(0),
    )
    assert.strictEqual(
      hex(sealed),
      '0388dace60b6a392f328c2b971b2fe78ab6e47d42cec13bdf53a67b21257bddf',
    )
    assert.strictEqual(
      unwrap(aesGcmDecrypt(key, nonce, sealed, new Uint8Array(0))),
      hex(new Uint8Array(16)),
    )
  })

  it('round-trips an empty plaintext as a bare tag', () => {
    const key = filled(32, 7)
    const nonce = filled(12, 1)
    const sealed = aesGcmEncrypt(key, nonce, new Uint8Array(0), ascii('header'))
    assert.strictEqual(sealed.length, 16)
    assert.strictEqual(
      unwrap(aesGcmDecrypt(key, nonce, sealed, ascii('header'))),
      '',
    )
  })

  describe('rejects', () => {
    const key = vectors[0]!.key
    const sealed = bytes(vectors[0]!.ciphertext + vectors[0]!.tag)

    it('a flipped ciphertext bit', () => {
      const bad = Uint8Array.from(sealed)
      bad[0] = bad[0]! ^ 1
      assertCryptoFailure(aesGcmDecrypt(key, iv, bad, aad))
    })

    it('a flipped tag bit', () => {
      const bad = Uint8Array.from(sealed)
      bad[bad.length - 1] = bad[bad.length - 1]! ^ 0x80
      assertCryptoFailure(aesGcmDecrypt(key, iv, bad, aad))
    })

    it('different AAD', () => {
      assertCryptoFailure(aesGcmDecrypt(key, iv, sealed, ascii('other')))
    })

    it('a different IV', () => {
      assertCryptoFailure(aesGcmDecrypt(key, filled(12, 9), sealed, aad))
    })

    it('a different key', () => {
      assertCryptoFailure(aesGcmDecrypt(filled(16, 1), iv, sealed, aad))
    })

    it('input shorter than the tag', () => {
      assertCryptoFailure(aesGcmDecrypt(key, iv, sealed.subarray(0, 15), aad))
      assertCryptoFailure(aesGcmDecrypt(key, iv, new Uint8Array(0), aad))
    })
  })
})

/**
 * CBC without padding, built from the library by encrypting whole blocks with
 * PKCS#7 and dropping the extra padding block: CBC chains forward, so the
 * leading blocks are unaffected.
 */
const aesCbcEncryptUnpadded = (
  key: Uint8Array,
  iv: Uint8Array,
  blocks: Uint8Array,
): Uint8Array => aesCbcEncrypt(key, iv, blocks).subarray(0, blocks.length)

describe('AES-CBC', () => {
  // NIST SP 800-38A F.2.1 (CBC-AES128.Encrypt) and F.2.5 (CBC-AES256.Encrypt)
  // plaintext. The standard has no padding, so with PKCS#7 the first four
  // blocks equal the NIST ciphertext and a fifth block encrypts the all-padding
  // block; that last block was cross-checked with node:crypto.
  const iv = bytes('000102030405060708090a0b0c0d0e0f')
  const plaintext = bytes(`
    6bc1bee22e409f96e93d7e117393172a ae2d8a571e03ac9c9eb76fac45af8e51
    30c81c46a35ce411e5fbc1191a0a52ef f69f2445df4f9b17ad2b417be66c3710`)
  const key128 = bytes('2b7e151628aed2a6abf7158809cf4f3c')
  const key256 = bytes(
    '603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4',
  )
  const nist128 = `
    7649abac8119b246cee98e9b12e9197d 5086cb9b507219ee95db113a917678b2
    73bed6b8e3c1743b7116e69e22229516 3ff1caa1681fac09120eca307586e1a7`
  const nist256 = `
    f58c4c04d6e5f1ba779eabfb5f7bfbd6 9cfc4e967edb808d679f777bc6702c7d
    39f23369a9d9bacfa530e26304231461 b2eb05e2c39be9fcda6c19078c6a9d1b`

  it('encrypts the NIST AES-128 vector, then a PKCS#7 padding block', () => {
    const sealed = aesCbcEncrypt(key128, iv, plaintext)
    assert.strictEqual(
      hex(sealed),
      hex(bytes(`${nist128} 8cb82807230e1321d3fae00d18cc2012`)),
    )
  })

  it('encrypts the NIST AES-256 vector, then a PKCS#7 padding block', () => {
    const sealed = aesCbcEncrypt(key256, iv, plaintext)
    assert.strictEqual(hex(sealed.subarray(0, 64)), hex(bytes(nist256)))
    assert.strictEqual(sealed.length, 80)
    assert.strictEqual(
      unwrap(aesCbcDecrypt(key256, iv, sealed)),
      hex(plaintext),
    )
  })

  it('decrypts back to the plaintext', () => {
    const sealed = bytes(`${nist128} 8cb82807230e1321d3fae00d18cc2012`)
    assert.strictEqual(
      unwrap(aesCbcDecrypt(key128, iv, sealed)),
      hex(plaintext),
    )
  })

  // 23 bytes of the NIST plaintext: ciphertext from node:crypto aes-128-cbc.
  it('pads a partial final block', () => {
    const partial = plaintext.subarray(0, 23)
    const sealed = aesCbcEncrypt(key128, iv, partial)
    assert.strictEqual(
      hex(sealed),
      '7649abac8119b246cee98e9b12e9197d8c45751e5ba51c111c6f3537b2cb5526',
    )
    assert.strictEqual(unwrap(aesCbcDecrypt(key128, iv, sealed)), hex(partial))
  })

  it('round-trips the empty plaintext as one padding block', () => {
    const sealed = aesCbcEncrypt(key128, iv, new Uint8Array(0))
    assert.strictEqual(sealed.length, 16)
    assert.strictEqual(unwrap(aesCbcDecrypt(key128, iv, sealed)), '')
  })

  describe('rejects', () => {
    const sealed = aesCbcEncrypt(key128, iv, plaintext)

    it('a length that is not a multiple of 16', () => {
      assertCryptoFailure(aesCbcDecrypt(key128, iv, sealed.subarray(0, 79)))
    })

    it('empty input', () => {
      assertCryptoFailure(aesCbcDecrypt(key128, iv, new Uint8Array(0)))
    })

    it('invalid padding from a corrupted final block', () => {
      const bad = Uint8Array.from(sealed)
      bad[bad.length - 1] = bad[bad.length - 1]! ^ 0xff
      assertCryptoFailure(aesCbcDecrypt(key128, iv, bad))
    })

    it('padding bytes that do not all match the count', () => {
      // Encrypt a block whose last byte says "4" but whose padding is not 4s.
      const forged = aesCbcEncryptUnpadded(
        key128,
        iv,
        concat(filled(12, 1), bytes('01020304')),
      )
      assertCryptoFailure(aesCbcDecrypt(key128, iv, forged))
    })
  })
})

describe('aesCtr', () => {
  const plaintext = bytes(`
    6bc1bee22e409f96e93d7e117393172a ae2d8a571e03ac9c9eb76fac45af8e51
    30c81c46a35ce411e5fbc1191a0a52ef f69f2445df4f9b17ad2b417be66c3710`)
  const counter = bytes('f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff')

  // NIST SP 800-38A F.5.1 (CTR-AES128.Encrypt).
  it('matches NIST SP 800-38A F.5.1 (AES-128)', () => {
    assert.strictEqual(
      hex(
        aesCtr(bytes('2b7e151628aed2a6abf7158809cf4f3c'), counter, plaintext),
      ),
      hex(
        bytes(`
          874d6191b620e3261bef6864990db6ce 9806f66b7970fdff8617187bb9fffdff
          5ae4df3edbd5d35e5b4f09020db03eab 1e031dda2fbe03d1792170a0f3009cee`),
      ),
    )
  })

  // NIST SP 800-38A F.5.5 (CTR-AES256.Encrypt). The counter carries through
  // the last byte on the second block.
  const key256 = bytes(
    '603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4',
  )
  const ciphertext256 = bytes(`
    601ec313775789a5b7a7f504bbf3d228 f443e3ca4d62b59aca84e990cacaf5c5
    2b0930daa23de94ce87017ba2d84988d dfc9c58db67aada613c2dd08457941a6`)

  it('matches NIST SP 800-38A F.5.5 (AES-256)', () => {
    assert.strictEqual(
      hex(aesCtr(key256, counter, plaintext)),
      hex(ciphertext256),
    )
  })

  it('decrypts with the same call', () => {
    assert.strictEqual(
      hex(aesCtr(key256, counter, ciphertext256)),
      hex(plaintext),
    )
  })

  it('handles partial blocks as a prefix of the keystream', () => {
    assert.strictEqual(
      hex(aesCtr(key256, counter, plaintext.subarray(0, 21))),
      hex(ciphertext256.subarray(0, 21)),
    )
  })

  // Produced with node:crypto aes-256-ctr over 48 zero bytes with this IV: the
  // counter carries across seven bytes, so it is a full 128-bit increment.
  it('increments the counter as a 128-bit big-endian integer', () => {
    assert.strictEqual(
      hex(
        aesCtr(
          key256,
          bytes('00000000000000ffffffffffffffffff'),
          new Uint8Array(48),
        ),
      ),
      '0d829d4421235ef5f9ad3755c8a54d8e0ace370f7b14652a7f2e9be6fd64d6df' +
        '74312f0fb7ecfa5a86a6f903bb5f8bbe',
    )
  })
})

describe('randomBytes', () => {
  it.effect('draws from the Crypto service', () =>
    Effect.gen(function* () {
      const out = yield* randomBytes(4)
      assert.strictEqual(hex(out), '01020304')
    }).pipe(Effect.provide(fixedRandom(Uint8Array.of(1, 2, 3, 4)))),
  )
})

describe('Curve', () => {
  // RFC 7748 section 6.1.
  const alice = {
    privateKey: bytes(
      '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a',
    ),
    publicKey: bytes(
      '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a',
    ),
  }
  const bob = {
    privateKey: bytes(
      '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb',
    ),
    publicKey: bytes(
      'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f',
    ),
  }
  const shared =
    '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742'

  describe('key agreement', () => {
    it('derives the RFC 7748 public keys', () => {
      assert.strictEqual(
        hex(Curve.publicKeyFromPrivate(alice.privateKey)),
        hex(alice.publicKey),
      )
      assert.strictEqual(
        hex(Curve.publicKeyFromPrivate(bob.privateKey)),
        hex(bob.publicKey),
      )
    })

    it('derives the RFC 7748 shared secret from both sides', () => {
      assert.strictEqual(
        hex(Curve.sharedSecret(alice.privateKey, bob.publicKey)),
        shared,
      )
      assert.strictEqual(
        hex(Curve.sharedSecret(bob.privateKey, alice.publicKey)),
        shared,
      )
    })

    // RFC 7748 section 5.2: the second vector has the top bit of u set, which
    // must be ignored, and an unclamped scalar.
    it('matches the RFC 7748 section 5.2 scalar multiplication vectors', () => {
      assert.strictEqual(
        hex(
          Curve.sharedSecret(
            bytes(
              'a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4',
            ),
            bytes(
              'e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c',
            ),
          ),
        ),
        'c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552',
      )
      assert.strictEqual(
        hex(
          Curve.sharedSecret(
            bytes(
              '4b66e9d4d1b4673c5ad22691957d6af5c11b6421e0ea01d42ca4169e7918ba0d',
            ),
            bytes(
              'e5210f12786811d3f4b7959d0538ae2c31dbe7106fc03c3efc4cd549c715a493',
            ),
          ),
        ),
        '95cbde9476e8907d7aade45cb4b873f88b595a68799fa152e6f8f7647aac7957',
      )
    })

    it('accepts a 0x05-prefixed public key', () => {
      assert.strictEqual(
        hex(
          Curve.sharedSecret(
            alice.privateKey,
            concat(Uint8Array.of(5), bob.publicKey),
          ),
        ),
        shared,
      )
    })

    it('matches curve25519-js agreement vectors', () => {
      for (const vector of agreementVectors) {
        assert.strictEqual(
          hex(
            Curve.sharedSecret(
              bytes(vector.privateKey),
              bytes(vector.publicKey),
            ),
          ),
          vector.shared,
        )
      }
    })

    it('fails for a low-order public key without throwing from trySharedSecret', () => {
      for (const lowOrder of [
        new Uint8Array(32),
        concat(Uint8Array.of(1), new Uint8Array(31)),
      ]) {
        assertCryptoFailure(Curve.trySharedSecret(alice.privateKey, lowOrder))
        assert.throws(() => Curve.sharedSecret(alice.privateKey, lowOrder))
      }
    })

    it('trySharedSecret succeeds for valid keys', () => {
      assert.strictEqual(
        unwrap(Curve.trySharedSecret(alice.privateKey, bob.publicKey)),
        shared,
      )
    })

    it('trySharedSecret fails for a wrong-sized public key', () => {
      assertCryptoFailure(
        Curve.trySharedSecret(alice.privateKey, new Uint8Array(31)),
      )
    })
  })

  describe('generateKeyPair', () => {
    // The stub returns Alice's RFC 7748 private key as "random" bytes.
    it.effect(
      'clamps the private key and derives the matching public key',
      () =>
        Effect.gen(function* () {
          const pair = yield* Curve.generateKeyPair()
          assert.strictEqual(
            hex(pair.privateKey),
            '70076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c6a',
          )
          assert.strictEqual(hex(pair.publicKey), hex(alice.publicKey))
          assert.strictEqual(pair.publicKey.length, 32)
          assert.strictEqual(
            hex(Curve.publicKeyFromPrivate(pair.privateKey)),
            hex(pair.publicKey),
          )
        }).pipe(Effect.provide(fixedRandom(alice.privateKey))),
    )

    it.effect('does not modify the random bytes it was given', () => {
      const seed = Uint8Array.from(alice.privateKey)
      const layer = Layer.succeed(
        Crypto.Crypto,
        Crypto.make({
          randomBytes: () => seed,
          digest: () => Effect.die('unused'),
        }),
      )
      return Effect.gen(function* () {
        yield* Curve.generateKeyPair()
        assert.strictEqual(hex(seed), hex(alice.privateKey))
      }).pipe(Effect.provide(layer))
    })

    it.effect('always clamps, whatever the random bytes', () =>
      Effect.gen(function* () {
        for (const fill of [0x00, 0xff, 0xaa, 0x55]) {
          const layer = fixedRandom(filled(32, fill))
          const pair = yield* Curve.generateKeyPair().pipe(
            Effect.provide(layer),
          )
          assert.strictEqual(pair.privateKey[0]! & 7, 0)
          assert.strictEqual(pair.privateKey[31]! & 0xc0, 0x40)
          assert.strictEqual(
            hex(Curve.publicKeyFromPrivate(pair.privateKey)),
            hex(pair.publicKey),
          )
        }
      }),
    )

    it.effect('two generated pairs agree on a shared secret', () =>
      Effect.gen(function* () {
        const first = yield* Curve.generateKeyPair().pipe(
          Effect.provide(fixedRandom(alice.privateKey)),
        )
        const second = yield* Curve.generateKeyPair().pipe(
          Effect.provide(fixedRandom(bob.privateKey)),
        )
        assert.strictEqual(
          hex(Curve.sharedSecret(first.privateKey, second.publicKey)),
          shared,
        )
        assert.strictEqual(
          hex(Curve.sharedSecret(second.privateKey, first.publicKey)),
          shared,
        )
      }),
    )
  })

  describe('XEdDSA', () => {
    for (const [index, vector] of signatureVectors.entries()) {
      const label = `vector ${index} (sign bit ${vector.signBit}, ${bytes(vector.message).length} byte message)`
      const publicKey = bytes(vector.publicKey)
      const message = bytes(vector.message)
      const signature = bytes(vector.signature)

      it(`verifies the curve25519-js signature: ${label}`, () => {
        assert.isTrue(Curve.verify(publicKey, message, signature))
        assert.strictEqual(signature[63]! >> 7, vector.signBit)
      })

      it(`verifies with a 0x05-prefixed public key: ${label}`, () => {
        assert.isTrue(
          Curve.verify(concat(Uint8Array.of(5), publicKey), message, signature),
        )
      })

      it(`derives the same public key: ${label}`, () => {
        assert.strictEqual(
          hex(Curve.publicKeyFromPrivate(bytes(vector.privateKey))),
          vector.publicKey,
        )
      })

      it.effect(
        `reproduces the curve25519-js signature bit for bit: ${label}`,
        () =>
          Effect.gen(function* () {
            const ours = yield* Curve.sign(bytes(vector.privateKey), message)
            assert.strictEqual(hex(ours), vector.signature)
          }).pipe(Effect.provide(fixedRandom(bytes(vector.random)))),
      )

      it(`rejects tampering: ${label}`, () => {
        // Message: flip a bit, truncate, extend.
        const flipped = Uint8Array.from(message)
        if (flipped.length > 0) {
          flipped[0] = flipped[0]! ^ 1
          assert.isFalse(Curve.verify(publicKey, flipped, signature))
          assert.isFalse(
            Curve.verify(
              publicKey,
              message.subarray(0, message.length - 1),
              signature,
            ),
          )
        }
        assert.isFalse(
          Curve.verify(publicKey, concat(message, Uint8Array.of(0)), signature),
        )

        // Signature: flip one bit in R, in s, and the sign bit.
        for (const position of [0, 31, 32, 62]) {
          const bad = Uint8Array.from(signature)
          bad[position] = bad[position]! ^ 1
          assert.isFalse(
            Curve.verify(publicKey, message, bad),
            `byte ${position}`,
          )
        }
        const badSign = Uint8Array.from(signature)
        badSign[63] = badSign[63]! ^ 0x80
        assert.isFalse(Curve.verify(publicKey, message, badSign))

        // Key: flip one bit.
        const badKey = Uint8Array.from(publicKey)
        badKey[0] = badKey[0]! ^ 1
        assert.isFalse(Curve.verify(badKey, message, signature))
      })
    }

    it('rejects a signature made for another key', () => {
      const first = signatureVectors[0]!
      const second = signatureVectors[1]!
      assert.isFalse(
        Curve.verify(
          bytes(second.publicKey),
          bytes(first.message),
          bytes(first.signature),
        ),
      )
    })

    it('never throws on malformed input', () => {
      const vector = signatureVectors[0]!
      const publicKey = bytes(vector.publicKey)
      const message = bytes(vector.message)
      const signature = bytes(vector.signature)
      const prime = bytes(
        'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
      )
      const minusOne = bytes(
        'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
      )

      assert.isFalse(
        Curve.verify(publicKey, message, signature.subarray(0, 63)),
      )
      assert.isFalse(
        Curve.verify(publicKey, message, concat(signature, Uint8Array.of(0))),
      )
      assert.isFalse(Curve.verify(publicKey, message, new Uint8Array(0)))
      assert.isFalse(
        Curve.verify(publicKey.subarray(0, 31), message, signature),
      )
      assert.isFalse(Curve.verify(new Uint8Array(0), message, signature))
      assert.isFalse(
        Curve.verify(concat(Uint8Array.of(6), publicKey), message, signature),
      )
      assert.isFalse(
        Curve.verify(concat(publicKey, Uint8Array.of(5)), message, signature),
      )
      // u = 0 and u = p are the same low-order point; u = -1 would divide by
      // zero when converting to the Edwards y coordinate.
      assert.isFalse(Curve.verify(new Uint8Array(32), message, signature))
      assert.isFalse(Curve.verify(minusOne, message, signature))
      assert.isFalse(Curve.verify(prime, message, signature))
      assert.isFalse(Curve.verify(filled(32, 0xff), message, filled(64, 0xff)))
      assert.isFalse(Curve.verify(publicKey, message, filled(64, 0x00)))
      assert.isFalse(Curve.verify(publicKey, message, filled(64, 0xff)))
    })

    it.effect('signs differently each time but always verifiably', () =>
      Effect.gen(function* () {
        const privateKey = bytes(signatureVectors[0]!.privateKey)
        const publicKey = bytes(signatureVectors[0]!.publicKey)
        const message = ascii('same message')
        const one = yield* Curve.sign(privateKey, message).pipe(
          Effect.provide(fixedRandom(filled(64, 1))),
        )
        const two = yield* Curve.sign(privateKey, message).pipe(
          Effect.provide(fixedRandom(filled(64, 2))),
        )
        assert.notStrictEqual(hex(one), hex(two))
        assert.isTrue(Curve.verify(publicKey, message, one))
        assert.isTrue(Curve.verify(publicKey, message, two))
        assert.strictEqual(one.length, 64)
      }),
    )

    it('throws on wrong-sized private keys', () => {
      assert.throws(() => Curve.publicKeyFromPrivate(new Uint8Array(31)))
      assert.throws(() =>
        Curve.sharedSecret(new Uint8Array(33), new Uint8Array(32)),
      )
    })

    it.effect('dies rather than failing on a wrong-sized private key', () =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          Curve.sign(new Uint8Array(31), ascii('message')),
        )
        assert.isTrue(Exit.isFailure(exit))
        if (Exit.isFailure(exit)) {
          assert.isTrue(
            exit.cause.reasons.every(reason => reason._tag === 'Die'),
          )
        }
      }).pipe(Effect.provide(fixedRandom(filled(64, 3)))),
    )

    it.effect('signs with a generated key pair', () =>
      Effect.gen(function* () {
        const pair = yield* Curve.generateKeyPair().pipe(
          Effect.provide(fixedRandom(bytes('11'.repeat(32)))),
        )
        const message = ascii('signed pre-key')
        const signature = yield* Curve.sign(pair.privateKey, message).pipe(
          Effect.provide(fixedRandom(filled(64, 0x42))),
        )
        assert.isTrue(Curve.verify(pair.publicKey, message, signature))
        assert.isTrue(
          Curve.verify(
            concat(Uint8Array.of(5), pair.publicKey),
            message,
            signature,
          ),
        )
        assert.isFalse(Curve.verify(pair.publicKey, ascii('other'), signature))
      }),
    )
  })
})
