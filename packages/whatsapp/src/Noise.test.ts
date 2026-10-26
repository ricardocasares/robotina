import { Cause, Crypto, Effect, Exit, Layer, Option, Result } from 'effect'

import { assert, describe, it, layer } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import { Curve, concat } from './Crypto'
import { makeDecoder, makeEncoder, stripIntroHeader } from './FrameCodec'
import type { FrameDecoder } from './FrameCodec'
import { Noise, NoiseError, verifyCertificateChain } from './Noise'
import type {
  NoiseErrorReason,
  NoiseInitiator,
  NoiseResponder,
  NoiseTransport,
} from './Noise'
import type { KeyPair } from './Types'
import { noiseVector } from './fixtures/noise'
import {
  CertChain,
  HandshakeMessage,
  NoiseCertificateDetails,
} from './proto/Handshake'
import { makePair } from './testing/MemorySocket'
import {
  makeCertificateChain,
  makeTestAuthority,
} from './testing/NoiseCertificate'
import type { TestAuthority } from './testing/NoiseCertificate'
import { layerTestCrypto } from './testing/TestCrypto'

const hex = (value: Uint8Array): string => bytesToHex(value)
const utf8 = new TextEncoder()
const text = (value: string): Uint8Array => utf8.encode(value)
const textOf = (value: Uint8Array): string => new TextDecoder().decode(value)

const CLIENT_PAYLOAD = text('an encoded ClientPayload would go here')

const flip = (value: Uint8Array, index: number): Uint8Array => {
  const out = Uint8Array.from(value)
  out[index] = out[index]! ^ 0x01
  return out
}

const defined = <T>(value: T | undefined, what: string): T =>
  value === undefined ? assert.fail(`${what} is missing`) : value

/** Asserts that a `Result` failed with a `NoiseError` of the given reason. */
const assertResultReason = <A>(
  result: Result.Result<A, NoiseError>,
  reason: NoiseErrorReason,
  label: string = reason,
): void => {
  if (Result.isSuccess(result)) {
    assert.fail(`${label}: expected NoiseError ${reason}, got a success`)
  }
  assert.instanceOf(result.failure, NoiseError, label)
  assert.strictEqual(result.failure._tag, 'NoiseError', label)
  assert.strictEqual(result.failure.reason, reason, label)
}

/**
 * Runs `effect` and asserts that it failed (not died, not succeeded) with a
 * `NoiseError` of the given reason.
 */
const assertNoiseFailure = <A>(
  effect: Effect.Effect<A, NoiseError>,
  reason: NoiseErrorReason,
  label: string = reason,
): Effect.Effect<void> =>
  Effect.exit(effect).pipe(
    Effect.map(exit => {
      if (Exit.isSuccess(exit)) {
        return assert.fail(
          `${label}: expected NoiseError ${reason}, got a success`,
        )
      }
      const failure = Cause.findErrorOption(exit.cause)
      if (Option.isNone(failure)) {
        return assert.fail(`${label}: expected a NoiseError, got a defect`)
      }
      assert.instanceOf(failure.value, NoiseError, label)
      assert.strictEqual(failure.value._tag, 'NoiseError', label)
      assert.strictEqual(failure.value.reason, reason, label)
    }),
  )

// ---------------------------------------------------------------------------
// A world to run handshakes in
// ---------------------------------------------------------------------------

interface World {
  readonly authority: TestAuthority
  readonly clientStatic: KeyPair
  readonly serverStatic: KeyPair
}

const makeWorld = Effect.gen(function* () {
  const authority = yield* makeTestAuthority()
  const clientStatic = yield* Curve.generateKeyPair()
  const serverStatic = yield* Curve.generateKeyPair()
  return { authority, clientStatic, serverStatic } satisfies World
})

const startHandshake = Effect.fnUntraced(function* (
  world: World,
  options: {
    readonly certificateChain?: Uint8Array | undefined
    readonly rootPublicKey?: Uint8Array | undefined
  } = {},
) {
  const certificateChain =
    options.certificateChain ??
    (yield* world.authority.certificateFor(world.serverStatic.publicKey))
  const initiator = yield* Noise.initiator({
    staticKeyPair: world.clientStatic,
    rootPublicKey:
      options.rootPublicKey ?? world.authority.rootKeyPair.publicKey,
  })
  const responder = yield* Noise.responder({
    staticKeyPair: world.serverStatic,
    certificateChain,
  })
  return { initiator, responder }
})

const runHandshake = Effect.fnUntraced(function* (
  initiator: NoiseInitiator,
  responder: NoiseResponder,
  clientPayload: Uint8Array = CLIENT_PAYLOAD,
) {
  const hello = yield* responder.processClientHello(initiator.clientHello)
  const client = yield* initiator.processServerHello(
    hello.serverHello,
    clientPayload,
  )
  const server = yield* hello.processClientFinish(client.clientFinish)
  return { hello, client, server }
})

const newHandshake = Effect.gen(function* () {
  const world = yield* makeWorld
  const { initiator, responder } = yield* startHandshake(world)
  return { world, ...(yield* runHandshake(initiator, responder)) }
})

const decodeHandshake = (bytes: Uint8Array): HandshakeMessage =>
  Result.getOrThrow(HandshakeMessage.decode(bytes))

const decodeChain = (bytes: Uint8Array): CertChain =>
  Result.getOrThrow(CertChain.decode(bytes))

const expectOpen = (
  transport: NoiseTransport,
  frame: Uint8Array,
  expected: string,
): void => {
  assert.strictEqual(
    textOf(Result.getOrThrow(transport.decrypt(frame))),
    expected,
  )
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

layer(layerTestCrypto)('Noise handshake', it => {
  it.effect('carries the client payload and static key to the server', () =>
    Effect.gen(function* () {
      const { world, hello, client, server } = yield* newHandshake

      assert.strictEqual(hex(server.clientPayload), hex(CLIENT_PAYLOAD))
      assert.strictEqual(
        hex(server.clientStaticPublicKey),
        hex(world.clientStatic.publicKey),
      )

      // Message shapes: 32-byte ephemerals, AES-GCM adds a 16-byte tag.
      const serverHello = defined(
        decodeHandshake(hello.serverHello).serverHello,
        'serverHello',
      )
      assert.strictEqual(defined(serverHello.ephemeral, 'ephemeral').length, 32)
      assert.strictEqual(defined(serverHello.static, 'static').length, 32 + 16)
      const clientFinish = defined(
        decodeHandshake(client.clientFinish).clientFinish,
        'clientFinish',
      )
      assert.strictEqual(defined(clientFinish.static, 'static').length, 32 + 16)
      assert.strictEqual(
        defined(clientFinish.payload, 'payload').length,
        CLIENT_PAYLOAD.length + 16,
      )
    }),
  )

  it.effect('sends the ephemeral key in the ClientHello', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const { initiator } = yield* startHandshake(world)

      const message = decodeHandshake(initiator.clientHello)
      assert.deepStrictEqual(Object.keys(message), ['clientHello'])
      assert.deepStrictEqual(Object.keys(message.clientHello ?? {}), [
        'ephemeral',
      ])
      assert.strictEqual(
        hex(defined(message.clientHello?.ephemeral, 'ephemeral')),
        hex(initiator.ephemeralKeyPair.publicKey),
      )
      assert.strictEqual(
        hex(Curve.publicKeyFromPrivate(initiator.ephemeralKeyPair.privateKey)),
        hex(initiator.ephemeralKeyPair.publicKey),
      )
    }),
  )

  it.effect('round-trips an empty and a large client payload', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      for (const length of [0, 1, 70_000]) {
        const payload = Uint8Array.from({ length }, (_, i) => (i * 7) & 0xff)
        const { initiator, responder } = yield* startHandshake(world)
        const { server } = yield* runHandshake(initiator, responder, payload)
        assert.strictEqual(hex(server.clientPayload), hex(payload))
      }
    }),
  )

  it.effect('interoperates in both directions as the counters advance', () =>
    Effect.gen(function* () {
      const { client, server } = yield* newHandshake
      const seen = new Set<string>()

      for (let i = 0; i < 6; i++) {
        const up = client.transport.encrypt(text('same plaintext'))
        const down = server.transport.encrypt(text('same plaintext'))
        assert.strictEqual(up.length, 'same plaintext'.length + 16)
        expectOpen(server.transport, up, 'same plaintext')
        expectOpen(client.transport, down, 'same plaintext')
        seen.add(hex(up))
        seen.add(hex(down))
      }
      // Each frame has its own nonce, and each direction its own key.
      assert.strictEqual(seen.size, 12)

      const empty = client.transport.encrypt(new Uint8Array(0))
      assert.strictEqual(empty.length, 16)
      expectOpen(server.transport, empty, '')
    }),
  )

  it.effect('does not read its own frames back (no reflection)', () =>
    Effect.gen(function* () {
      const { client, server } = yield* newHandshake
      const frame = client.transport.encrypt(text('hello'))
      assertResultReason(client.transport.decrypt(frame), 'DecryptionFailed')
      // The failure left the server's view of the stream intact.
      expectOpen(server.transport, frame, 'hello')
    }),
  )

  it.effect('rejects frames out of order or replayed, without desyncing', () =>
    Effect.gen(function* () {
      const { client, server } = yield* newHandshake
      const first = client.transport.encrypt(text('first'))
      const second = client.transport.encrypt(text('second'))

      assertResultReason(server.transport.decrypt(second), 'DecryptionFailed')
      expectOpen(server.transport, first, 'first')
      assertResultReason(server.transport.decrypt(first), 'DecryptionFailed')
      expectOpen(server.transport, second, 'second')
    }),
  )

  it.effect('fails tampered or truncated transport ciphertext', () =>
    Effect.gen(function* () {
      const { client, server } = yield* newHandshake
      const frame = client.transport.encrypt(text('some payload'))

      const bad: ReadonlyArray<readonly [string, Uint8Array]> = [
        ['first byte flipped', flip(frame, 0)],
        ['middle byte flipped', flip(frame, 5)],
        ['tag flipped', flip(frame, frame.length - 1)],
        ['last byte dropped', frame.slice(0, -1)],
        ['extra byte appended', concat(frame, Uint8Array.of(0))],
        ['tag only', frame.slice(-16)],
        ['shorter than a tag', frame.slice(0, 15)],
        ['empty', new Uint8Array(0)],
      ]
      for (const [label, ciphertext] of bad) {
        assertResultReason(
          server.transport.decrypt(ciphertext),
          'DecryptionFailed',
          label,
        )
      }
      // None of that disturbed the counter: the real frame still opens.
      expectOpen(server.transport, frame, 'some payload')
    }),
  )

  it.effect('a second handshake produces different messages and keys', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const one = yield* startHandshake(world).pipe(
        Effect.flatMap(h => runHandshake(h.initiator, h.responder)),
      )
      const two = yield* startHandshake(world).pipe(
        Effect.flatMap(h => runHandshake(h.initiator, h.responder)),
      )

      assert.notStrictEqual(
        hex(one.hello.serverHello),
        hex(two.hello.serverHello),
      )
      assert.notStrictEqual(
        hex(one.client.clientFinish),
        hex(two.client.clientFinish),
      )

      const a = one.client.transport.encrypt(text('same plaintext'))
      const b = two.client.transport.encrypt(text('same plaintext'))
      assert.notStrictEqual(hex(a), hex(b))
      // Keys are per handshake: one session cannot read the other's frames.
      assertResultReason(two.server.transport.decrypt(a), 'DecryptionFailed')
      expectOpen(one.server.transport, a, 'same plaintext')
    }),
  )

  it.effect('processServerHello is repeatable and survives a bad attempt', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const { initiator, responder } = yield* startHandshake(world)
      const hello = yield* responder.processClientHello(initiator.clientHello)

      yield* assertNoiseFailure(
        initiator.processServerHello(
          flip(hello.serverHello, 10),
          CLIENT_PAYLOAD,
        ),
        'DecryptionFailed',
      )
      const first = yield* initiator.processServerHello(
        hello.serverHello,
        CLIENT_PAYLOAD,
      )
      const second = yield* initiator.processServerHello(
        hello.serverHello,
        CLIENT_PAYLOAD,
      )
      assert.strictEqual(hex(first.clientFinish), hex(second.clientFinish))

      const server = yield* hello.processClientFinish(first.clientFinish)
      expectOpen(
        server.transport,
        second.transport.encrypt(text('via the second run')),
        'via the second run',
      )
    }),
  )

  it.effect('rejects a ServerHello from another handshake', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const mine = yield* startHandshake(world)
      const theirs = yield* startHandshake(world)
      const hello = yield* theirs.responder.processClientHello(
        theirs.initiator.clientHello,
      )
      yield* assertNoiseFailure(
        mine.initiator.processServerHello(hello.serverHello, CLIENT_PAYLOAD),
        'DecryptionFailed',
      )
    }),
  )
})

// ---------------------------------------------------------------------------
// Certificate chains
// ---------------------------------------------------------------------------

layer(layerTestCrypto)('Noise certificate verification', it => {
  /** Runs the server's hello, built around `certificateChain`, past the client. */
  const expectChainRejected = Effect.fnUntraced(function* (
    world: World,
    certificateChain: Uint8Array,
    reason: NoiseErrorReason,
    label: string,
    rootPublicKey?: Uint8Array,
  ) {
    const { initiator, responder } = yield* startHandshake(world, {
      certificateChain,
      rootPublicKey,
    })
    const hello = yield* responder.processClientHello(initiator.clientHello)
    yield* assertNoiseFailure(
      initiator.processServerHello(hello.serverHello, CLIENT_PAYLOAD),
      reason,
      label,
    )
  })

  const validChain = (world: World) =>
    world.authority.certificateFor(world.serverStatic.publicKey)

  const editChain = (
    chain: Uint8Array,
    edit: (chain: CertChain) => CertChain,
  ): Uint8Array => CertChain.encode(edit(decodeChain(chain)))

  it.effect('accepts a valid chain, with or without validity windows', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const plain = yield* validChain(world)
      const windowed = yield* makeCertificateChain({
        rootKeyPair: world.authority.rootKeyPair,
        intermediateKeyPair: world.authority.intermediateKeyPair,
        serverStaticPublicKey: world.serverStatic.publicKey,
        serial: 41,
        notBefore: 1_600_000_000n,
        notAfter: 4_000_000_000n,
      })

      for (const certificateChain of [plain, windowed]) {
        const { initiator, responder } = yield* startHandshake(world, {
          certificateChain,
        })
        yield* runHandshake(initiator, responder)
        assert.isTrue(
          Result.isSuccess(
            verifyCertificateChain({
              rootPublicKey: world.authority.rootKeyPair.publicKey,
              certificateChain,
              serverStaticPublicKey: world.serverStatic.publicKey,
            }),
          ),
        )
      }
    }),
  )

  it.effect('builds the chain it documents', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const chain = decodeChain(yield* validChain(world))
      const { rootKeyPair, intermediateKeyPair } = world.authority

      const intermediate = defined(chain.intermediate, 'intermediate')
      const leaf = defined(chain.leaf, 'leaf')
      const intermediateDetails = Result.getOrThrow(
        NoiseCertificateDetails.decode(
          defined(intermediate.details, 'details'),
        ),
      )
      const leafDetails = Result.getOrThrow(
        NoiseCertificateDetails.decode(defined(leaf.details, 'details')),
      )

      assert.strictEqual(intermediateDetails.serial, 1)
      assert.strictEqual(intermediateDetails.issuerSerial, 0)
      assert.strictEqual(
        hex(defined(intermediateDetails.key, 'key')),
        hex(intermediateKeyPair.publicKey),
      )
      assert.strictEqual(leafDetails.serial, 2)
      assert.strictEqual(leafDetails.issuerSerial, 1)
      assert.strictEqual(
        hex(defined(leafDetails.key, 'key')),
        hex(world.serverStatic.publicKey),
      )
      assert.isUndefined(leafDetails.notBefore)
      assert.isUndefined(leafDetails.notAfter)
      assert.isTrue(
        Curve.verify(
          rootKeyPair.publicKey,
          defined(intermediate.details, 'details'),
          defined(intermediate.signature, 'signature'),
        ),
      )
      assert.isTrue(
        Curve.verify(
          intermediateKeyPair.publicKey,
          defined(leaf.details, 'details'),
          defined(leaf.signature, 'signature'),
        ),
      )
    }),
  )

  it.effect('rejects a chain that does not lead to the configured root', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const otherRoot = yield* Curve.generateKeyPair()
      yield* expectChainRejected(
        world,
        yield* validChain(world),
        'CertificateSignature',
        'wrong root key',
        otherRoot.publicKey,
      )
    }),
  )

  it.effect('rejects a chain signed by a different root', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const impostor = yield* makeTestAuthority()
      yield* expectChainRejected(
        world,
        yield* impostor.certificateFor(world.serverStatic.publicKey),
        'CertificateSignature',
        'chain from another authority',
      )
    }),
  )

  it.effect('rejects tampered signatures and details', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const chain = yield* validChain(world)
      const tamper = (
        which: 'leaf' | 'intermediate',
        field: 'details' | 'signature',
      ) =>
        editChain(chain, c => {
          const certificate = defined(c[which], which)
          return {
            ...c,
            [which]: {
              ...certificate,
              [field]: flip(defined(certificate[field], field), 3),
            },
          }
        })

      for (const which of ['leaf', 'intermediate'] as const) {
        for (const field of ['details', 'signature'] as const) {
          yield* expectChainRejected(
            world,
            tamper(which, field),
            'CertificateSignature',
            `${which} ${field} tampered`,
          )
        }
      }
    }),
  )

  it.effect(
    'rejects a leaf signed by someone other than the intermediate',
    () =>
      Effect.gen(function* () {
        const world = yield* makeWorld
        const stranger = yield* Curve.generateKeyPair()
        const chain = yield* makeCertificateChain({
          rootKeyPair: world.authority.rootKeyPair,
          intermediateKeyPair: world.authority.intermediateKeyPair,
          serverStaticPublicKey: world.serverStatic.publicKey,
          invalid: { leafSigningKeyPair: stranger },
        })
        yield* expectChainRejected(
          world,
          chain,
          'CertificateSignature',
          'leaf signed by a stranger',
        )
      }),
  )

  it.effect(
    'rejects a leaf whose issuerSerial is not the intermediate serial',
    () =>
      Effect.gen(function* () {
        const world = yield* makeWorld
        const chain = yield* makeCertificateChain({
          rootKeyPair: world.authority.rootKeyPair,
          intermediateKeyPair: world.authority.intermediateKeyPair,
          serverStaticPublicKey: world.serverStatic.publicKey,
          invalid: { leafIssuerSerial: 99 },
        })
        yield* expectChainRejected(
          world,
          chain,
          'CertificateIssuer',
          'leaf issuerSerial',
        )
      }),
  )

  it.effect('rejects an intermediate that the root did not issue', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const chain = yield* makeCertificateChain({
        rootKeyPair: world.authority.rootKeyPair,
        intermediateKeyPair: world.authority.intermediateKeyPair,
        serverStaticPublicKey: world.serverStatic.publicKey,
        invalid: { intermediateIssuerSerial: 1 },
      })
      yield* expectChainRejected(
        world,
        chain,
        'CertificateIssuer',
        'intermediate issuerSerial',
      )
    }),
  )

  it.effect('rejects a leaf that certifies another static key', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const someoneElse = yield* Curve.generateKeyPair()
      yield* expectChainRejected(
        world,
        yield* world.authority.certificateFor(someoneElse.publicKey),
        'CertificateKeyMismatch',
        'leaf key mismatch',
      )
    }),
  )

  it.effect('rejects incomplete and malformed chains', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const chain = yield* validChain(world)
      const without = (
        which: 'leaf' | 'intermediate',
        field?: 'details' | 'signature',
      ): Uint8Array =>
        editChain(chain, c => {
          if (field === undefined) return { ...c, [which]: undefined }
          const { [field]: _removed, ...rest } = defined(c[which], which)
          return { ...c, [which]: rest }
        })

      const cases: ReadonlyArray<readonly [string, Uint8Array]> = [
        ['no intermediate', without('intermediate')],
        ['no leaf', without('leaf')],
        ['intermediate without details', without('intermediate', 'details')],
        [
          'intermediate without signature',
          without('intermediate', 'signature'),
        ],
        ['leaf without details', without('leaf', 'details')],
        ['leaf without signature', without('leaf', 'signature')],
        ['empty chain', new Uint8Array(0)],
        ['not a protobuf', Uint8Array.of(0xff, 0xff, 0xff)],
        ['truncated chain', chain.slice(0, chain.length - 20)],
      ]
      for (const [label, certificateChain] of cases) {
        yield* expectChainRejected(
          world,
          certificateChain,
          'InvalidCertificate',
          label,
        )
      }
    }),
  )

  it.effect('only parses details after their signature verified', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const { rootKeyPair, intermediateKeyPair } = world.authority
      const chain = decodeChain(yield* validChain(world))
      const leaf = defined(chain.leaf, 'leaf')

      // Authentic (signed by the root) but unparseable or unusable details.
      const signedByRoot = (details: Uint8Array) =>
        Curve.sign(rootKeyPair.privateKey, details).pipe(
          Effect.map(signature =>
            CertChain.encode({
              leaf,
              intermediate: { details, signature },
            }),
          ),
        )
      yield* expectChainRejected(
        world,
        yield* signedByRoot(Uint8Array.of(0xff)),
        'InvalidCertificate',
        'signed garbage details',
      )
      yield* expectChainRejected(
        world,
        yield* signedByRoot(
          NoiseCertificateDetails.encode({
            serial: 1,
            issuerSerial: 0,
            key: intermediateKeyPair.publicKey.slice(0, 31),
          }),
        ),
        'InvalidCertificate',
        'signed intermediate key of 31 bytes',
      )
    }),
  )
})

// ---------------------------------------------------------------------------
// Malformed handshake messages
// ---------------------------------------------------------------------------

layer(layerTestCrypto)('Noise malformed input', it => {
  it.effect('rejects a ServerHello that is not a HandshakeMessage', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const { initiator } = yield* startHandshake(world)

      const garbage: ReadonlyArray<readonly [string, Uint8Array]> = [
        ['truncated tag', Uint8Array.of(0xff, 0xff, 0xff)],
        ['length past the end', Uint8Array.of(0x1a, 0x7f, 0x01)],
        ['deeply truncated message', Uint8Array.of(0x1a, 0x05, 0x0a, 0x20)],
      ]
      for (const [label, bytes] of garbage) {
        yield* assertNoiseFailure(
          initiator.processServerHello(bytes, CLIENT_PAYLOAD),
          'InvalidHandshakeMessage',
          label,
        )
      }
    }),
  )

  it.effect('rejects a ServerHello with missing or malformed fields', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const { initiator, responder } = yield* startHandshake(world)
      const hello = yield* responder.processClientHello(initiator.clientHello)
      const real = defined(
        decodeHandshake(hello.serverHello).serverHello,
        'serverHello',
      )
      const ephemeral = defined(real.ephemeral, 'ephemeral')
      const encrypted = defined(real.static, 'static')
      const payload = defined(real.payload, 'payload')
      const withHello = (serverHello: typeof real) =>
        HandshakeMessage.encode({ serverHello })

      const cases: ReadonlyArray<readonly [string, Uint8Array]> = [
        ['empty message', new Uint8Array(0)],
        ['a ClientHello instead', initiator.clientHello],
        ['empty ServerHello', withHello({})],
        ['no ephemeral', withHello({ static: encrypted, payload })],
        ['no static', withHello({ ephemeral, payload })],
        ['no payload', withHello({ ephemeral, static: encrypted })],
        [
          'ephemeral too short',
          withHello({
            ephemeral: ephemeral.slice(0, 31),
            static: encrypted,
            payload,
          }),
        ],
        [
          'ephemeral with a type prefix',
          withHello({
            ephemeral: concat(Uint8Array.of(5), ephemeral),
            static: encrypted,
            payload,
          }),
        ],
        [
          'low-order ephemeral',
          withHello({
            ephemeral: new Uint8Array(32),
            static: encrypted,
            payload,
          }),
        ],
      ]
      for (const [label, bytes] of cases) {
        yield* assertNoiseFailure(
          initiator.processServerHello(bytes, CLIENT_PAYLOAD),
          'InvalidServerHello',
          label,
        )
      }
    }),
  )

  it.effect('rejects truncated or altered ServerHello ciphertexts', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const { initiator, responder } = yield* startHandshake(world)
      const hello = yield* responder.processClientHello(initiator.clientHello)
      const real = defined(
        decodeHandshake(hello.serverHello).serverHello,
        'serverHello',
      )
      const ephemeral = defined(real.ephemeral, 'ephemeral')
      const encrypted = defined(real.static, 'static')
      const payload = defined(real.payload, 'payload')
      const withHello = (fields: {
        static?: Uint8Array
        payload?: Uint8Array
      }) =>
        HandshakeMessage.encode({
          serverHello: { ephemeral, static: encrypted, payload, ...fields },
        })

      const cases: ReadonlyArray<readonly [string, Uint8Array]> = [
        [
          'static truncated by a byte',
          withHello({ static: encrypted.slice(0, -1) }),
        ],
        [
          'static shorter than a tag',
          withHello({ static: encrypted.slice(0, 10) }),
        ],
        ['static empty', withHello({ static: new Uint8Array(0) })],
        ['static tampered', withHello({ static: flip(encrypted, 0) })],
        ['static tag tampered', withHello({ static: flip(encrypted, 47) })],
        [
          'payload truncated by a byte',
          withHello({ payload: payload.slice(0, -1) }),
        ],
        [
          'payload cut in half',
          withHello({ payload: payload.slice(0, payload.length >> 1) }),
        ],
        [
          'payload shorter than a tag',
          withHello({ payload: payload.slice(0, 4) }),
        ],
        ['payload empty', withHello({ payload: new Uint8Array(0) })],
        ['payload tampered', withHello({ payload: flip(payload, 20) })],
        [
          'static and payload swapped',
          withHello({ static: payload, payload: encrypted }),
        ],
      ]
      for (const [label, bytes] of cases) {
        yield* assertNoiseFailure(
          initiator.processServerHello(bytes, CLIENT_PAYLOAD),
          'DecryptionFailed',
          label,
        )
      }
    }),
  )

  it.effect('rejects bad ClientHello messages at the responder', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const { responder } = yield* startHandshake(world)
      const ephemeral = (yield* Curve.generateKeyPair()).publicKey

      yield* assertNoiseFailure(
        responder.processClientHello(Uint8Array.of(0xff, 0xff, 0xff)),
        'InvalidHandshakeMessage',
        'garbage',
      )
      const invalid: ReadonlyArray<readonly [string, Uint8Array]> = [
        ['empty message', new Uint8Array(0)],
        ['no ephemeral', HandshakeMessage.encode({ clientHello: {} })],
        [
          'a ServerHello instead',
          HandshakeMessage.encode({ serverHello: { ephemeral } }),
        ],
        [
          'ephemeral too long',
          HandshakeMessage.encode({
            clientHello: { ephemeral: concat(ephemeral, Uint8Array.of(0)) },
          }),
        ],
        [
          'low-order ephemeral',
          HandshakeMessage.encode({
            clientHello: { ephemeral: new Uint8Array(32) },
          }),
        ],
      ]
      for (const [label, bytes] of invalid) {
        yield* assertNoiseFailure(
          responder.processClientHello(bytes),
          'InvalidClientHello',
          label,
        )
      }
    }),
  )

  it.effect('rejects bad ClientFinish messages at the responder', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const { initiator, responder } = yield* startHandshake(world)
      const hello = yield* responder.processClientHello(initiator.clientHello)
      const { clientFinish } = yield* initiator.processServerHello(
        hello.serverHello,
        CLIENT_PAYLOAD,
      )
      const real = defined(
        decodeHandshake(clientFinish).clientFinish,
        'clientFinish',
      )
      const encrypted = defined(real.static, 'static')
      const payload = defined(real.payload, 'payload')
      const withFinish = (fields: {
        static?: Uint8Array
        payload?: Uint8Array
      }) =>
        HandshakeMessage.encode({
          clientFinish: { static: encrypted, payload, ...fields },
        })

      yield* assertNoiseFailure(
        hello.processClientFinish(Uint8Array.of(0xff, 0xff, 0xff)),
        'InvalidHandshakeMessage',
        'garbage',
      )
      const missing: ReadonlyArray<readonly [string, Uint8Array]> = [
        ['empty message', new Uint8Array(0)],
        ['a ClientHello instead', initiator.clientHello],
        ['no static', HandshakeMessage.encode({ clientFinish: { payload } })],
        [
          'no payload',
          HandshakeMessage.encode({ clientFinish: { static: encrypted } }),
        ],
      ]
      for (const [label, bytes] of missing) {
        yield* assertNoiseFailure(
          hello.processClientFinish(bytes),
          'InvalidClientFinish',
          label,
        )
      }
      const corrupt: ReadonlyArray<readonly [string, Uint8Array]> = [
        ['static truncated', withFinish({ static: encrypted.slice(0, -1) })],
        ['static tampered', withFinish({ static: flip(encrypted, 2) })],
        ['static empty', withFinish({ static: new Uint8Array(0) })],
        ['payload truncated', withFinish({ payload: payload.slice(0, -1) })],
        [
          'payload shorter than a tag',
          withFinish({ payload: payload.slice(0, 7) }),
        ],
        ['payload tampered', withFinish({ payload: flip(payload, 0) })],
        ['fields swapped', withFinish({ static: payload, payload: encrypted })],
      ]
      for (const [label, bytes] of corrupt) {
        yield* assertNoiseFailure(
          hello.processClientFinish(bytes),
          'DecryptionFailed',
          label,
        )
      }

      // The real message still goes through after all of that.
      const server = yield* hello.processClientFinish(clientFinish)
      assert.strictEqual(hex(server.clientPayload), hex(CLIENT_PAYLOAD))
    }),
  )

  it.effect('rejects a ClientFinish replayed into another handshake', () =>
    Effect.gen(function* () {
      const world = yield* makeWorld
      const one = yield* startHandshake(world)
      const two = yield* startHandshake(world)
      const helloOne = yield* one.responder.processClientHello(
        one.initiator.clientHello,
      )
      const { clientFinish } = yield* one.initiator.processServerHello(
        helloOne.serverHello,
        CLIENT_PAYLOAD,
      )
      const helloTwo = yield* two.responder.processClientHello(
        two.initiator.clientHello,
      )
      yield* assertNoiseFailure(
        helloTwo.processClientFinish(clientFinish),
        'DecryptionFailed',
      )
    }),
  )
})

// ---------------------------------------------------------------------------
// Over the wire
// ---------------------------------------------------------------------------

type Chunk = Uint8Array | string

/** Pulls one batch, strips the intro header if asked, and decodes frames. */
const receiveFrames = <E>(
  pull: Effect.Effect<ReadonlyArray<Chunk>, E>,
  decoder: FrameDecoder,
  options: { readonly introHeader: boolean },
): Effect.Effect<ReadonlyArray<Uint8Array>, E> =>
  pull.pipe(
    Effect.map(batch =>
      batch.flatMap((chunk, index) => {
        if (typeof chunk === 'string') return assert.fail('expected binary')
        return decoder.feed(
          options.introHeader && index === 0
            ? stripIntroHeader(chunk).rest
            : chunk,
        )
      }),
    ),
  )

layer(layerTestCrypto)('Noise over a MemorySocket', it => {
  it.effect(
    'handshakes and exchanges encrypted frames, as framed on the wire',
    () =>
      Effect.gen(function* () {
        const world = yield* makeWorld
        const { initiator, responder } = yield* startHandshake(world)
        const { client, server } = yield* makePair
        const clientWriter = yield* client.writer
        const clientReader = yield* client.reader
        const serverWriter = yield* server.writer
        const serverReader = yield* server.reader

        const clientEncoder = makeEncoder()
        const clientDecoder = makeDecoder()
        const serverDecoder = makeDecoder()
        // The server never sends the intro header: spend the encoder's on an
        // empty frame so that every real frame goes out bare.
        const serverEncoder = makeEncoder()
        serverEncoder.encode(new Uint8Array(0))

        // ClientHello, with the intro header in front of the first frame.
        yield* clientWriter.write(clientEncoder.encode(initiator.clientHello))
        const helloFrames = yield* receiveFrames(
          serverReader.pull,
          serverDecoder,
          {
            introHeader: true,
          },
        )
        assert.lengthOf(helloFrames, 1)
        const hello = yield* responder.processClientHello(helloFrames[0]!)

        // ServerHello.
        yield* serverWriter.write(serverEncoder.encode(hello.serverHello))
        const serverHelloFrames = yield* receiveFrames(
          clientReader.pull,
          clientDecoder,
          { introHeader: false },
        )
        assert.lengthOf(serverHelloFrames, 1)
        const finished = yield* initiator.processServerHello(
          serverHelloFrames[0]!,
          CLIENT_PAYLOAD,
        )

        // ClientFinish and the first encrypted frame leave before the server
        // pulls, so they arrive coalesced in a single batch.
        yield* clientWriter.write(clientEncoder.encode(finished.clientFinish))
        yield* clientWriter.write(
          clientEncoder.encode(
            finished.transport.encrypt(text('hello server')),
          ),
        )
        const finishFrames = yield* receiveFrames(
          serverReader.pull,
          serverDecoder,
          {
            introHeader: false,
          },
        )
        assert.lengthOf(finishFrames, 2)
        const done = yield* hello.processClientFinish(finishFrames[0]!)
        assert.strictEqual(hex(done.clientPayload), hex(CLIENT_PAYLOAD))
        assert.strictEqual(
          hex(done.clientStaticPublicKey),
          hex(world.clientStatic.publicKey),
        )
        expectOpen(done.transport, finishFrames[1]!, 'hello server')

        // And one encrypted frame back.
        yield* serverWriter.write(
          serverEncoder.encode(done.transport.encrypt(text('hello client'))),
        )
        const replyFrames = yield* receiveFrames(
          clientReader.pull,
          clientDecoder,
          {
            introHeader: false,
          },
        )
        assert.lengthOf(replyFrames, 1)
        expectOpen(finished.transport, replyFrames[0]!, 'hello client')
      }).pipe(Effect.scoped),
  )

  it.effect(
    'a tampered frame on the wire fails the transport, not the socket',
    () =>
      Effect.gen(function* () {
        const { client: clientSide, server: serverSide } = yield* newHandshake
        const { client, server } = yield* makePair
        const clientWriter = yield* client.writer
        const serverReader = yield* server.reader
        const serverDecoder = makeDecoder()
        const clientEncoder = makeEncoder()

        const sealed = clientSide.transport.encrypt(text('payload'))
        yield* clientWriter.write(clientEncoder.encode(flip(sealed, 4)))
        const frames = yield* receiveFrames(serverReader.pull, serverDecoder, {
          introHeader: true,
        })
        assert.lengthOf(frames, 1)
        assertResultReason(
          serverSide.transport.decrypt(frames[0]!),
          'DecryptionFailed',
        )
      }).pipe(Effect.scoped),
  )
})

// ---------------------------------------------------------------------------
// Reference vector
// ---------------------------------------------------------------------------

/**
 * `layerTestCrypto` replaced by two scripted draws: the 32 bytes behind the
 * initiator's ephemeral key, then the 32 bytes behind the responder's.
 */
const scriptedDraws = (...draws: ReadonlyArray<Uint8Array>) =>
  Layer.sync(Crypto.Crypto, () => {
    let next = 0
    return Crypto.make({
      randomBytes: size => {
        const draw = defined(draws[next++], `random draw #${next}`)
        assert.strictEqual(draw.length, size)
        return Uint8Array.from(draw)
      },
      digest: () => Effect.die('digest is not used by the handshake'),
    })
  })

describe('Noise reference vector', () => {
  /**
   * The vector in `fixtures/noise.ts` comes from an independent port of
   * Baileys' noise handler, not from this implementation and not from a real
   * WhatsApp server: the certificate chain is ours, under a throwaway root.
   * It pins the byte-level key schedule (hash order, HKDF salts and splits,
   * nonce layout, protobuf framing) against the reference.
   */
  it.effect('reproduces every handshake message and transport frame', () => {
    const v = noiseVector
    const keyPair = (pair: {
      privateKey: string
      publicKey: string
    }): KeyPair => ({
      privateKey: hexToBytes(pair.privateKey),
      publicKey: hexToBytes(pair.publicKey),
    })
    const draws = scriptedDraws(
      hexToBytes(v.clientEphemeralSeed),
      hexToBytes(v.serverEphemeralSeed),
    )

    return Effect.gen(function* () {
      const initiator = yield* Noise.initiator({
        staticKeyPair: keyPair(v.clientStatic),
        rootPublicKey: hexToBytes(v.rootPublicKey),
      })
      const responder = yield* Noise.responder({
        staticKeyPair: keyPair(v.serverStatic),
        certificateChain: hexToBytes(v.certificateChain),
      })
      assert.strictEqual(
        hex(initiator.ephemeralKeyPair.publicKey),
        v.clientEphemeralPublicKey,
      )

      assert.strictEqual(hex(initiator.clientHello), v.clientHello)
      const hello = yield* responder.processClientHello(initiator.clientHello)
      assert.strictEqual(hex(hello.serverHello), v.serverHello)
      const client = yield* initiator.processServerHello(
        hello.serverHello,
        hexToBytes(v.clientPayload),
      )
      assert.strictEqual(hex(client.clientFinish), v.clientFinish)
      const server = yield* hello.processClientFinish(client.clientFinish)
      assert.strictEqual(hex(server.clientPayload), v.clientPayload)
      assert.strictEqual(
        hex(server.clientStaticPublicKey),
        v.clientStatic.publicKey,
      )

      for (const frame of v.clientToServer) {
        assert.strictEqual(
          hex(client.transport.encrypt(text(frame.plaintext))),
          frame.ciphertext,
        )
        expectOpen(
          server.transport,
          hexToBytes(frame.ciphertext),
          frame.plaintext,
        )
      }
      for (const frame of v.serverToClient) {
        assert.strictEqual(
          hex(server.transport.encrypt(text(frame.plaintext))),
          frame.ciphertext,
        )
        expectOpen(
          client.transport,
          hexToBytes(frame.ciphertext),
          frame.plaintext,
        )
      }
    }).pipe(Effect.provide(draws))
  })

  it.effect('the vector certificate chain verifies under its root', () =>
    Effect.sync(() => {
      assert.isTrue(
        Result.isSuccess(
          verifyCertificateChain({
            rootPublicKey: hexToBytes(noiseVector.rootPublicKey),
            certificateChain: hexToBytes(noiseVector.certificateChain),
            serverStaticPublicKey: hexToBytes(
              noiseVector.serverStatic.publicKey,
            ),
          }),
        ),
      )
      assert.isTrue(
        Result.isFailure(
          verifyCertificateChain({
            rootPublicKey: hexToBytes(noiseVector.rootPublicKey),
            certificateChain: hexToBytes(noiseVector.certificateChain),
            serverStaticPublicKey: hexToBytes(
              noiseVector.clientStatic.publicKey,
            ),
          }),
        ),
      )
    }),
  )
})
