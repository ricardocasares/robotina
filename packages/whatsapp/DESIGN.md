# Design

`@robotina/whatsapp` connects to WhatsApp Web's multi-device gateway over a
WebSocket, speaks the Noise-protected binary XMPP dialect ("WABinary"), and
exchanges Signal-encrypted protobuf messages with other devices. Everything is
Effect: services are `Context.Service` classes, storage and transport are
layers the consumer picks, state lives in `Ref`s, and events are `Stream`s.

The consumer wires it like this:

```ts
const client = WhatsAppClient.layer.pipe(
  Layer.provide(AuthStore.layerSql),        // or AuthStore.layerMemory
  Layer.provide(MessageStore.layerSql),     // or MessageStore.layerMemory
  Layer.provide(PgClient.layer({ ... })),   // any effect/sql SqlClient
  Layer.provide(NodeSocket.layerWebSocketConstructor), // or Bun/Browser
  Layer.provide(NodeCrypto.layer),          // or Bun/Browser Crypto
)
```

## Module map

Phases are the order modules can be built; modules in the same phase have no
dependency on each other and are developed in parallel.

| Phase | Module            | File(s)                                                                   | Depends on                      |
| ----- | ----------------- | ------------------------------------------------------------------------- | ------------------------------- |
| 1     | JIDs              | `Jid.ts`                                                                  | –                               |
| 1     | Binary nodes      | `BinaryNode.ts`, `BinaryCodec.ts`, `internal/binaryTokens.ts`             | `Jid`                           |
| 1     | Protobuf          | `Protobuf.ts`, `proto/*.ts`                                               | –                               |
| 1     | Crypto primitives | `Crypto.ts`                                                               | `Types`                         |
| 1     | Stores            | `AuthStore.ts`, `MessageStore.ts`, `AuthCreds.ts`, `internal/sqlStore.ts` | `Types`                         |
| 2     | Noise             | `Noise.ts`                                                                | `Crypto`, `proto`, `FrameCodec` |
| 2     | Signal            | `SignalSession.ts`, `SenderKey.ts`, `SignalRepository.ts`                 | `Crypto`, `proto`, `AuthStore`  |
| 3     | Connection        | `Connection.ts`, `Pairing.ts`, `PreKeys.ts`, `testing/FakeServer.ts`      | phases 1–2                      |
| 4     | Messaging         | `Messages.ts`, `WhatsAppClient.ts`, `Events.ts`                           | phase 3                         |

Already written and shared by every phase: `Types.ts` (`Bytes`, `KeyPair`,
`SignedKeyPair`), `Config.ts` (`WhatsAppConfig` reference, `withConfig`,
`defaultConfig`, `WA_ROOT_PUBLIC_KEY`), `FrameCodec.ts` (`makeEncoder`,
`makeDecoder`, `introHeader`, `stripIntroHeader`, `NOISE_HEADER`) and
`testing/MemorySocket.ts` (`makePair`).

## Byte conventions

- All binary data is `Uint8Array`. Concatenate with a local `concat` helper,
  compare with constant-time equality for MACs.
- Base64/hex via `effect/encoding` (`Base64.encode`, `Base64.decode` returns a
  `Result`) or `@noble/hashes/utils`.
- Curve25519 public keys are stored and transmitted as 32 bytes. Signal's wire
  format prefixes them with `0x05` ("key bundle type"); only `Signal*.ts` and
  the pre-key upload code add or strip that prefix.

## Service contracts

These signatures are the agreement between modules. Keep names exactly; add
members only by extending, never by renaming.

### Crypto (`Crypto.ts`) — pure functions plus `Crypto.Crypto` for randomness

```ts
export namespace Curve {
  generateKeyPair(): Effect<KeyPair, never, Crypto.Crypto>   // x25519, clamped private key
  publicKeyFromPrivate(privateKey: Uint8Array): Uint8Array
  sharedSecret(privateKey: Uint8Array, publicKey: Uint8Array): Uint8Array  // x25519 ECDH, 32 bytes
  sign(privateKey: Uint8Array, message: Uint8Array): Effect<Uint8Array, never, Crypto.Crypto> // 64 bytes, XEdDSA (below), needs 64 random bytes
  verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean
}
export const sha256: (data: Uint8Array) => Uint8Array
export const sha512: (data: Uint8Array) => Uint8Array
export const md5: (data: Uint8Array) => Uint8Array
export const hmacSha256: (key: Uint8Array, data: Uint8Array) => Uint8Array
export const hkdf: (ikm: Uint8Array, length: number, options: { salt?: Uint8Array; info?: Uint8Array | string }) => Uint8Array // RFC 5869 SHA-256
export const pbkdf2Sha256: (password: Uint8Array, salt: Uint8Array, iterations: number, length: number) => Uint8Array
export const aesGcmEncrypt: (key: Uint8Array, iv: Uint8Array, plaintext: Uint8Array, aad: Uint8Array) => Uint8Array // ciphertext || 16-byte tag
export const aesGcmDecrypt: (key: Uint8Array, iv: Uint8Array, ciphertext: Uint8Array, aad: Uint8Array) => Result<Uint8Array, CryptoError>
export const aesCbcEncrypt: (key: Uint8Array, iv: Uint8Array, plaintext: Uint8Array) => Uint8Array // PKCS#7
export const aesCbcDecrypt: (key: Uint8Array, iv: Uint8Array, ciphertext: Uint8Array) => Result<Uint8Array, CryptoError>
export const aesCtr: (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => Uint8Array
export const randomBytes: (n: number) => Effect<Uint8Array, never, Crypto.Crypto>
export class CryptoError extends Schema.TaggedError<CryptoError>()('CryptoError', { reason: Schema.String })
```

XEdDSA as WhatsApp/libsignal use it (`curve25519-js` `sign`/`verify`):

- Let `a` be the clamped 32-byte private scalar (little-endian), `A = a·B` the
  Ed25519 public point, `A_bytes` its 32-byte encoding, `signBit = A_bytes[31] & 0x80`.
- `r = SHA-512(0xFE ‖ 0xFF×31 ‖ a ‖ message ‖ Z) mod L` where `Z` is 64 random bytes.
- `R = r·B`; `h = SHA-512(R_bytes ‖ A_bytes ‖ message) mod L`; `s = (r + h·a) mod L`.
- Signature `= R_bytes ‖ s_bytes(32 LE)` then `sig[63] |= signBit`.
- Verify given the Montgomery `u`: `y = (u − 1)/(u + 1) mod p`, encode `y`
  little-endian, set its top bit to `sig[63] & 0x80`, clear that bit in a copy
  of the signature, run standard Ed25519 verification (noble's
  `ed25519.verify` with `zip215: false` is fine; it must not reject the
  cofactor-multiple scalar).
- Cross-check both directions against `curve25519-js` in a scratchpad script
  and store vectors in `src/fixtures/curve.ts`.

### Binary nodes (`BinaryNode.ts`, `BinaryCodec.ts`)

```ts
export interface BinaryNode {
  readonly tag: string
  readonly attrs: Readonly<Record<string, string>>
  readonly content?: ReadonlyArray<BinaryNode> | string | Uint8Array | undefined
}
export const node: (
  tag: string,
  attrs?: Record<string, string | undefined>,
  content?: BinaryNode['content'],
) => BinaryNode
export const child: (
  node: BinaryNode | undefined,
  tag: string,
) => Option<BinaryNode>
export const children: (
  node: BinaryNode | undefined,
  tag: string,
) => ReadonlyArray<BinaryNode>
export const allChildren: (node: BinaryNode) => ReadonlyArray<BinaryNode>
export const childBytes: (
  node: BinaryNode | undefined,
  tag: string,
) => Option<Uint8Array>
export const childString: (
  node: BinaryNode | undefined,
  tag: string,
) => Option<string>
export const childUInt: (
  node: BinaryNode | undefined,
  tag: string,
  byteLength: number,
) => Option<number>
export const errorOf: (
  node: BinaryNode,
) => Option<{ code: number; text: string }> // <error code= text=/> child
export const toXml: (node: BinaryNode) => string // debugging aid
export const encode: (node: BinaryNode) => Uint8Array // prefixed with 0x00 (no compression) exactly like Baileys' encodeBinaryNode buffer=[0]
export const decode: (
  bytes: Uint8Array,
) => Effect<BinaryNode, BinaryDecodeError> // handles the 0x02 zlib flag via DecompressionStream('deflate')
export const decodeUncompressed: (
  bytes: Uint8Array,
) => Result<BinaryNode, BinaryDecodeError>
```

Attribute values that are `undefined` are dropped at encode time. Encoding
rules, token tables and tags follow Baileys `src/WABinary` (`constants.ts`
holds `SINGLE_BYTE_TOKENS`, `DOUBLE_BYTE_TOKENS`, `TAGS`); copy the token
tables verbatim into `internal/binaryTokens.ts` (they are protocol constants).

### JIDs (`Jid.ts`)

```ts
export type Server = 'c.us' | 'g.us' | 'broadcast' | 's.whatsapp.net' | 'call' | 'lid' | 'newsletter' | 'bot' | 'hosted' | 'hosted.lid'
export interface Jid { readonly user: string; readonly server: Server; readonly device?: number; readonly agent?: number; readonly domainType: number }
export const decode: (jid: string) => Option<Jid>
export const encode: (user: string, server: Server, device?: number, agent?: number) => string
export const normalizeUser: (jid: string) => string   // strips device/agent, maps c.us → s.whatsapp.net
export const sameUser: (a: string, b: string) => boolean
export const isUser / isLid / isGroup / isBroadcast / isStatusBroadcast / isNewsletter / isHostedUser / isHostedLid / isBot: (jid: string) => boolean
export const S_WHATSAPP_NET = 's.whatsapp.net', SERVER_JID = 's.whatsapp.net' as the `to` for IQs, STATUS_BROADCAST = 'status@broadcast'
export const DomainType = { Whatsapp: 0, Lid: 1, Hosted: 128, HostedLid: 129 }
```

### Protobuf (`Protobuf.ts`, `proto/*.ts`)

A minimal proto3-compatible wire codec (varint, 64-bit, length-delimited,
32-bit; unknown fields skipped) plus a declarative message DSL that yields
`encode`/`decode` and a TypeScript type:

```ts
const UserAgent = Protobuf.message('UserAgent', {
  platform: Protobuf.enum(1, Platform),
  appVersion: Protobuf.message_(2, AppVersion),
  mcc: Protobuf.string(3),
})
type UserAgent = Protobuf.Type<typeof UserAgent>    // all fields optional; repeated fields are ReadonlyArray
UserAgent.encode(value): Uint8Array
UserAgent.decode(bytes): Result<UserAgent, ProtobufDecodeError>
```

Field kinds: `bool`, `uint32`, `int32`, `sint32`, `uint64`/`int64` (as
`bigint`), `fixed32`, `sfixed32`, `fixed64`, `float`, `double`, `string`,
`bytes`, `enum` (numeric literal union), `message_`, and `repeated(...)` of
any. Recursive messages use a lazy thunk (`Protobuf.lazy(() => Message)`).

Definitions needed, taken from `.repos/baileys/WAProto/WAProto.proto` (field
numbers are the contract; keep the WhatsApp names):

- `proto/Handshake.ts`: `HandshakeMessage` with `ClientHello` (2), `ServerHello` (3), `ClientFinish` (4); `CertChain`, `CertChain.NoiseCertificate`, `.Details`.
- `proto/ClientPayload.ts`: `ClientPayload` with the fields Baileys sets (`username`, `passive`, `userAgent`, `webInfo`, `pushName`, `connectType`, `connectReason`, `device`, `devicePairingData`, `pull`, `lidDbMigrated`), `UserAgent` (+`AppVersion`, `Platform`, `ReleaseChannel`), `WebInfo` (+`WebSubPlatform`), `DevicePairingRegistrationData`, `DeviceProps` (+`AppVersion`, `PlatformType`, `HistorySyncConfig`).
- `proto/Adv.ts`: `ADVSignedDeviceIdentityHMAC`, `ADVSignedDeviceIdentity`, `ADVDeviceIdentity`, `ADVEncryptionType`.
- `proto/Signal.ts`: `WhisperMessage { ephemeralKey=1 bytes, counter=2 uint32, previousCounter=3 uint32, ciphertext=4 bytes }`, `PreKeyWhisperMessage { registrationId=5 uint32, preKeyId=1 uint32, signedPreKeyId=6 uint32, baseKey=2 bytes, identityKey=3 bytes, message=4 bytes }`, `SenderKeyDistributionMessage { id=1, iteration=2, chainKey=3, signingKey=4 }`, `SenderKeyMessage { id=1, iteration=2, ciphertext=3 }`.
- `proto/Message.ts`: `Message` with `conversation` (1), `senderKeyDistributionMessage` (2), `extendedTextMessage` (6), `protocolMessage` (12), `deviceSentMessage` (31), `messageContextInfo` (35), `reactionMessage` (46), `editedMessage` (58, as `FutureProofMessage { message=1 }`), `ephemeralMessage` (40), `viewOnceMessage` (37). Sub-messages: `ExtendedTextMessage` (text, matchedText, description, title, contextInfo), `ContextInfo` (stanzaId=1, participant=2, quotedMessage=3, remoteJid=4, mentionedJid=15 repeated, expiration=25), `ProtocolMessage` (key=1, type=2, ephemeralExpiration=4, editedMessage=14, timestampMs=15), `DeviceSentMessage` (destinationJid=1, message=2, phash=3), `MessageContextInfo` (deviceListMetadata=1, deviceListMetadataVersion=2, messageSecret=3, paddingBytes=4), `DeviceListMetadata` (senderKeyHash=1, senderTimestamp=2, recipientKeyHash=8, recipientTimestamp=9), `ReactionMessage` (key=1, text=2, groupingKey=3, senderTimestampMs=4), `MessageKey` (remoteJid=1, fromMe=2, id=3, participant=4), `WebMessageInfo` (key=1, message=2, messageTimestamp=3, status=4, participant=5, pushName=19, messageStubType=24, messageStubParameters=26 repeated) and its `Status`/`StubType` enums (only the values used).

Verify encodings against `protobufjs` loading the `.proto` file in a
scratchpad script; keep a handful of vectors in `src/fixtures/proto.ts`.

### Stores (`AuthStore.ts`, `MessageStore.ts`, `AuthCreds.ts`)

`AuthCreds.ts` defines the persisted credentials, a `Schema.Struct` whose
byte fields are `Bytes`:

```ts
AuthCreds = {
  noiseKey: KeyPair, pairingEphemeralKeyPair: KeyPair, signedIdentityKey: KeyPair,
  signedPreKey: SignedKeyPair, registrationId: Int, advSecretKey: Bytes (32 random bytes),
  nextPreKeyId: Int, firstUnuploadedPreKeyId: Int,
  me?: { id: string; lid?: string; name?: string },
  account?: { details: Bytes; accountSignatureKey: Bytes; accountSignature: Bytes; deviceSignature: Bytes },
  signalIdentities: Array<{ identifier: { name: string; deviceId: Int }; identifierKey: Bytes }>,
  platform?: string, routingInfo?: Bytes, pairingCode?: string, registered: boolean,
  processedHistoryMessages: Array<{ key: MessageKey; messageTimestamp: Int }>, accountSyncCounter: Int,
  lastAccountSyncTimestamp?: Int, myAppStateKeyId?: string
}
AuthCreds.init: Effect<AuthCreds, never, Crypto.Crypto>   // fresh identity, signedPreKey id 1, registrationId = random uint16 & 0x3fff
```

Signal key material is keyed by type and id. Each type has a schema so the SQL
layer serialises uniformly:

```ts
export const KeyKind = {
  'pre-key': KeyPair, session: Bytes, 'sender-key': Bytes, 'sender-key-memory': Record<string, boolean>,
  'app-state-sync-key': Bytes, 'app-state-sync-version': Bytes, 'lid-mapping': String,
  'device-list': Array<String>, 'identity-key': Bytes, tctoken: { token: Bytes; timestamp?: string }
}
export type KeyKind = keyof typeof KeyKind
export class AuthStore extends Context.Service<AuthStore, {
  readonly creds: Effect<Option<AuthCreds>, AuthStoreError>
  saveCreds(creds: AuthCreds): Effect<void, AuthStoreError>
  getKeys<K extends KeyKind>(kind: K, ids: ReadonlyArray<string>): Effect<Record<string, KeyValue<K>>, AuthStoreError>
  setKeys(data: Partial<{ [K in KeyKind]: Record<string, KeyValue<K> | null> }>): Effect<void, AuthStoreError>  // null deletes
  readonly clear: Effect<void, AuthStoreError>
  transaction<A, E, R>(key: string, body: Effect<A, E, R>): Effect<A, E | AuthStoreError, R>  // serialises concurrent access per key (Semaphore keyed by `key`); nested calls with the same key run inline
}>()('@robotina/whatsapp/AuthStore') {
  static readonly layerMemory: Layer<AuthStore>
  static readonly layerSql: Layer<AuthStore, AuthStoreError, SqlClient.SqlClient>  // creates tables if missing
}
```

`MessageStore` holds decrypted messages for the consumer and for retry
handling:

```ts
StoredMessage = { key: MessageKey, timestamp: Int (seconds), status: Int (WebMessageInfo.Status), pushName?: string, message?: Bytes (encoded proto Message), stubType?: Int, stubParameters?: Array<String> }
export class MessageStore extends Context.Service<MessageStore, {
  upsert(messages: ReadonlyArray<StoredMessage>): Effect<void, MessageStoreError>
  get(key: MessageKey): Effect<Option<StoredMessage>, MessageStoreError>
  list(chatJid: string, options?: { limit?: number; before?: number }): Effect<ReadonlyArray<StoredMessage>, MessageStoreError>  // newest first
  updateStatus(key: MessageKey, status: number): Effect<void, MessageStoreError>
  delete(keys: ReadonlyArray<MessageKey>): Effect<void, MessageStoreError>
}>()('@robotina/whatsapp/MessageStore') {
  static readonly layerMemory: Layer<MessageStore>
  static readonly layerSql: Layer<MessageStore, MessageStoreError, SqlClient.SqlClient>
}
```

`MessageKey` (`AuthCreds.ts` or `MessageStore.ts`, re-exported by both):
`{ remoteJid: string; fromMe: boolean; id: string; participant?: string }`.

SQL layers use dialect-neutral statements only: `CREATE TABLE IF NOT EXISTS`,
`TEXT` columns holding JSON produced by `Schema.fromJsonString(...)`,
`INSERT ... ON CONFLICT (...) DO UPDATE SET`, parameterised with the `sql`
tag. Tables: `wa_creds(id TEXT PRIMARY KEY, data TEXT)`, `wa_keys(kind TEXT,
id TEXT, data TEXT, PRIMARY KEY (kind, id))`, `wa_messages(chat_jid TEXT, id
TEXT, from_me INTEGER, participant TEXT, timestamp INTEGER, data TEXT, PRIMARY
KEY (chat_jid, id, from_me, participant))` — booleans as `0/1` integers since
SQLite has no boolean. Tests run against `@effect/sql-pglite` in memory and
against the memory layer with the same test suite.

### Noise (`Noise.ts`, `FrameCodec.ts`)

Handshake `Noise_XX_25519_AESGCM_SHA256`, prologue/header bytes
`WA\x06\x03` (`[87, 65, 6, 3]`, the last byte is the token dictionary
version). Baileys `noise-handler.ts` is the reference for the state machine.

- `h = SHA256("Noise_XX_25519_AESGCM_SHA256\0\0\0\0")` (the protocol name padded to 32 bytes; it is exactly 32 bytes so `h` is the padded name itself). `ck = h`.
- `mixHash(data)`: `h = SHA256(h ‖ data)`. `mixKey(ikm)`: `[ck, k] = HKDF(ikm, salt = ck, info = '', 64 bytes)`, reset nonce counter to 0.
- `encrypt(p) = AES-256-GCM(k, iv = 0×8 ‖ counter(u32 BE), aad = h)` then `mixHash(ciphertext)`; `decrypt` symmetric, mixing the ciphertext.
- Initiator: `mixHash(header)`, `mixHash(e.pub)`, send `ClientHello{ephemeral: e.pub}`.
- On `ServerHello{ephemeral: re, static: encStatic, payload: encCert}`: `mixHash(re)`, `mixKey(DH(e, re))`, `rs = decrypt(encStatic)`, `mixKey(DH(e, rs))`, `cert = decrypt(encCert)` → `CertChain`; verify `leaf.signature` with the intermediate's `Details.key` over `leaf.details`, verify `intermediate.signature` with the root key over `intermediate.details`, check `intermediate.Details.issuerSerial === 0`. Root key: `142375574d0a587166aae71ebe516437c4a28b73e3695c6ce1f7f9545da8ee6b` (hex), overridable via `WhatsAppConfig.noiseRootPublicKey` so the fake server can present its own chain.
- Then `encS = encrypt(s.pub)` (our static noise key from creds), `mixKey(DH(s, re))`, `encPayload = encrypt(ClientPayload bytes)`, send `ClientFinish{static: encS, payload: encPayload}`.
- Split: `[write, read] = HKDF(empty, salt = ck, info = '', 64)`; transport encrypts with `write` and decrypts with `read`, each with its own u32 counter, `iv = 0×8 ‖ counter`, empty aad.
- Responder (for `testing/FakeServer.ts`): the mirror image; its "read" key is the initiator's "write" key.
- Framing: every WebSocket binary message is `[intro header once per connection] ‖ len(u24 BE) ‖ payload`. The intro header is `WA\x06\x03` or, with routing info, `ED\x00\x01 ‖ len(u24 BE) ‖ routingInfo ‖ WA\x06\x03`. Incoming data may split or coalesce frames; `FrameCodec.decoder` is a stateful byte accumulator yielding complete payloads.

```ts
export class Noise {
  static initiator(options: { staticKeyPair: KeyPair; rootPublicKey: Uint8Array }): Effect<NoiseInitiator, never, Crypto.Crypto>
}
interface NoiseInitiator {
  readonly clientHello: Uint8Array                      // encoded HandshakeMessage
  processServerHello(bytes: Uint8Array, payload: Uint8Array): Effect<{ clientFinish: Uint8Array; transport: NoiseTransport }, NoiseError>
}
interface NoiseTransport { encrypt(plaintext: Uint8Array): Uint8Array; decrypt(ciphertext: Uint8Array): Result<Uint8Array, NoiseError> } // stateful counters
export class Noise { static responder(options: { staticKeyPair: KeyPair; certificate: CertChain bytes signer... }): ... } // in testing/
```

### Signal (`SignalSession.ts`, `SenderKey.ts`, `SignalRepository.ts`)

Implements the Signal protocol as WhatsApp speaks it (version byte `0x33` =
`(3 << 4) | 3`). Constants and algorithm (from the public Signal specs, with
the libsignal-javascript wire details):

- `deriveSecrets(ikm, salt(32 bytes), info, n ≤ 3)`: HKDF-SHA256 expand producing `n` 32-byte chunks (RFC 5869 with `T(i) = HMAC(PRK, T(i−1) ‖ info ‖ i)`); salt is 32 zero bytes unless stated.
- X3DH (`initOutgoing` with a pre-key bundle `{registrationId, identityKey, signedPreKey{keyId, publicKey, signature}, preKey?{keyId, publicKey}}`): verify the signed pre-key signature with the bundle identity key; generate `baseKey`; `secrets = 0xFF×32 ‖ DH(ourIdentity, theirSignedPreKey) ‖ DH(baseKey, theirIdentity) ‖ DH(baseKey, theirSignedPreKey) [‖ DH(baseKey, theirPreKey)]`; `rootKey = deriveSecrets(secrets, zeros, "WhisperText", 1)` (only the root key is used); the sending chain is derived immediately with a fresh ratchet key: `[rootKey', chainKey] = deriveSecrets(DH(ratchet, theirSignedPreKey), rootKey, "WhisperRatchet", 2)`. Store `pendingPreKey = {signedKeyId, baseKey, preKeyId?}` so the first messages go out as `PreKeyWhisperMessage`s.
- Incoming (`initIncoming` from a `PreKeyWhisperMessage`): mirror with our signed pre-key (and one-time pre-key if `preKeyId` present, which is then deleted after a successful decrypt); DH order: slot 1 is `DH(ourSignedPreKey, theirIdentity)` and slot 2 is `DH(ourIdentity, theirBaseKey)`, mirroring the initiator's `DH(ourIdentity, theirSignedPreKey)` and `DH(baseKey, theirIdentity)` so both sides compute identical bytes. The receiver's first ratchet key pair is its signed pre-key.
- Chains: `messageKey(i) = HMAC(chainKey, 0x01)`, `chainKey(i+1) = HMAC(chainKey, 0x02)`, counter starts at −1 so the first message has counter 0. Skipped message keys are kept per chain (cap 2000 ahead → error).
- Message keys: `[cipherKey, macKey, iv32] = deriveSecrets(messageKey, zeros, "WhisperMessageKeys", 3)`, `iv = iv32[0..16]`, AES-256-CBC/PKCS#7.
- `WhisperMessage` wire: `0x33 ‖ protobuf(WhisperMessage{ephemeralKey = 0x05‖ratchetPub, counter, previousCounter, ciphertext}) ‖ mac[0..8]` where `mac = HMAC(macKey, senderIdentity(33) ‖ receiverIdentity(33) ‖ 0x33 ‖ protobuf)`; identities carry the `0x05` prefix.
- `PreKeyWhisperMessage` wire: `0x33 ‖ protobuf(PreKeyWhisperMessage{identityKey = 0x05‖ours, registrationId, baseKey = 0x05‖base, signedPreKeyId, preKeyId?, message = whisperMessageBytes})`.
- DH ratchet step on receiving a new ratchet key: close the previous receiving chain (fill keys up to `previousCounter`), derive receiving chain `deriveSecrets(DH(ourRatchet, theirKey), rootKey, "WhisperRatchet", 2)`, generate a new ratchet pair, derive the new sending chain the same way, remember `previousCounter` of the old sending chain.
- Session records keep up to 40 closed sessions plus the open one; decrypt tries the open session first then closed ones, most-recently-used first; a successful `PreKeyWhisperMessage` with a new base key closes the current open session. Persist records as JSON (`Schema` with `Bytes` fields) under `AuthStore` kind `session`, id `${user}.${device}` (Signal protocol address: `user` is the JID user part; `@lid` users use `${user}_1`, hosted use `_128`/`_129`, matching Baileys' `jidToSignalProtocolAddress`).
- Identity keys (`identity-key` kind) are trusted on first use; a changed key for an existing address is reported as `IdentityChanged` and replaces the stored one (WhatsApp does not block).
- Sender keys (groups): `SenderKeyName = ${groupJid}::${user}::${device}`. `SenderKeyDistributionMessage` wire `0x33 ‖ protobuf{id, iteration, chainKey, signingKey = 0x05‖pub}`. Chain: `messageKey = HMAC(chainKey, 0x01)`, `next = HMAC(chainKey, 0x02)`; `[k0, k1] = deriveSecrets(messageKeySeed, zeros, "WhisperGroup", 2)`, `iv = k0[0..16]`, `cipherKey = k0[16..32] ‖ k1[0..16]`; `SenderKeyMessage` wire `0x33 ‖ protobuf{id, iteration, ciphertext} ‖ XEdDSA signature(64) over everything before it`. Records hold up to 5 states; per-state skipped keys cap 2000. Encrypting advances the chain; the very first message uses iteration 0.
- Plaintext padding for WhatsApp messages: `pad = (random byte & 0x0f) + 1` bytes each equal to `pad` appended before encryption; stripped after decryption (`unpadRandomMax16`).

```ts
export class SignalRepository extends Context.Service<
  SignalRepository,
  {
    encryptMessage(
      jid: string,
      plaintext: Uint8Array,
    ): Effect<{ type: 'pkmsg' | 'msg'; ciphertext: Uint8Array }, SignalError>
    decryptMessage(
      jid: string,
      type: 'pkmsg' | 'msg',
      ciphertext: Uint8Array,
    ): Effect<Uint8Array, SignalError>
    encryptGroupMessage(
      groupJid: string,
      meJid: string,
      plaintext: Uint8Array,
    ): Effect<
      { ciphertext: Uint8Array; senderKeyDistributionMessage: Uint8Array },
      SignalError
    >
    decryptGroupMessage(
      groupJid: string,
      authorJid: string,
      ciphertext: Uint8Array,
    ): Effect<Uint8Array, SignalError>
    processSenderKeyDistributionMessage(
      groupJid: string,
      authorJid: string,
      bytes: Uint8Array,
    ): Effect<void, SignalError>
    injectE2ESession(
      jid: string,
      bundle: PreKeyBundle,
    ): Effect<void, SignalError>
    hasSession(jid: string): Effect<boolean, SignalError>
    deleteSessions(jids: ReadonlyArray<string>): Effect<void, SignalError>
  }
>()('@robotina/whatsapp/SignalRepository') {
  static readonly layer: Layer<
    SignalRepository,
    never,
    AuthStore | Crypto.Crypto
  >
}
```

`SignalError` has a tagged `reason`: `NoSession`, `InvalidMessage`,
`InvalidMac`, `DuplicateMessage` (counter already used), `UntrustedIdentity`,
`InvalidPreKey`, `InvalidSignature`, `Store` (wrapping `AuthStoreError`).

Interop tests: with `libsignal` (dev dependency, Node only) acting as the peer,
a session established by our `injectE2ESession` from a libsignal pre-key bundle
must decrypt on the libsignal side, and vice versa; group messages encrypted
by Baileys-style `GroupCipher` semantics round-trip between two instances of
ours. Vectors beyond that are generated in the scratchpad.

### Connection (`Connection.ts`)

```ts
export class Connection extends Context.Service<Connection, {
  readonly state: SubscriptionRef<ConnectionState>  // Connecting | Handshaking | Open { me } | Closed { reason }
  readonly nodes: Stream<BinaryNode, never>         // every decoded stanza after the handshake; shared PubSub
  send(node: BinaryNode): Effect<void, ConnectionError>
  query(node: BinaryNode, options?: { timeout?: Duration }): Effect<BinaryNode, ConnectionError | QueryError>  // assigns attrs.id when missing, resolves on the stanza with the same id, fails on <error/> child
  readonly generateMessageTag: Effect<string>       // `${prefix}${epoch++}` prefix `${u16}.${u16}-`
  readonly serverTimeOffsetMs: Effect<number>
  readonly close: Effect<void>
}>()('@robotina/whatsapp/Connection') {
  static readonly layer: Layer<Connection, ConnectionError, Socket.WebSocketConstructor | AuthStore | Crypto.Crypto>  // scoped: dials, handshakes, forks the read loop and keep-alive; the layer scope owns the connection
  static readonly layerFromSocket: (socket: Socket.Socket) => Layer<...>  // used by tests with MemorySocket
}
```

Behaviour (Baileys `socket.ts` is the reference):

- Dial `wss://web.whatsapp.com/ws/chat` (`?ED=<base64url routingInfo>` when creds carry it). Send `ClientHello` as the first frame, wait for one frame, run Noise, send `ClientFinish` whose payload is `ClientPayload`: registration (`passive: false, pull: false, devicePairingData`) when `creds.me` is absent, login (`passive: true, pull: true, username: +user, device, lidDbMigrated: false`) otherwise. `devicePairingData = { eRegid: u32 BE registrationId, eKeytype: 0x05, eIdent: identity pub, eSkeyId: u24 BE signedPreKey.keyId, eSkeyVal, eSkeySig, buildHash: md5("2.3000.1043857760"), deviceProps: DeviceProps bytes }`. `UserAgent`: `platform WEB`, `releaseChannel RELEASE`, `appVersion {2, 3000, 1043857760}`, `mcc/mnc "000"`, `osVersion "0.1"`, `device "Desktop"`, `osBuildNumber "0.1"`, `localeLanguageIso6391 "en"`, `localeCountryIso31661Alpha2 "US"`; `webInfo.webSubPlatform WEB_BROWSER` (DARWIN/WIN32 when the browser description is a desktop one); `connectType WIFI_UNKNOWN`, `connectReason USER_ACTIVATED`.
- After `ClientFinish`, every frame is a Noise-encrypted binary node. The read loop decodes and publishes to `nodes`; `query` matches `attrs.id`. Keep-alive: every 30 s send `<iq to=s.whatsapp.net type=get xmlns=w:p><ping/></iq>`; if nothing has been received for interval + 5 s, fail the connection with `ConnectionLost`.
- Stanzas the connection itself handles: `<iq type=set><pair-device>…<ref>…</ref></pair-device>` → reply `<iq type=result id>` and emit QR strings `https://wa.me/settings/linked_devices#<ref>,<noiseKey b64>,<identityKey b64>,<advSecretKey b64>,<platformId>` (one per `ref`, rotating every 60 s then 20 s) as `ConnectionState` / event `QrCode`; `<iq><pair-success>` → `Pairing.configureSuccessfulPairing` (verify the HMAC with `advSecretKey` over `details` (prefix `0x06 0x05` for hosted accounts), decode `ADVSignedDeviceIdentity`, verify `accountSignature` with `accountSignatureKey` over `0x06 0x00 ‖ details ‖ ourIdentityPub`, produce `deviceSignature = sign(ourIdentityPriv, 0x06 0x01 ‖ details ‖ ourIdentityPub ‖ accountSignatureKey)`, save `me {id: device.jid, lid, name: biz.name}`, `account`, `signalIdentities += {identifier: {name: lid, deviceId: 0}, identifierKey: 0x05‖accountSignatureKey}`, `platform`) and reply `<iq type=result id><pair-device-sign><device-identity key-index=N>ADVSignedDeviceIdentity(without accountSignatureKey)</device-identity></pair-device-sign></iq>`; the server then closes the stream (`restart required`, code 515) and the client reconnects as logged in; `<success lid=…>` → state `Open`, save `me.lid`, upload pre-keys if the server count (`<iq type=get xmlns=encrypt><count/></iq>` → `<count value=N/>`) is low (≤ 5 → upload 812 initially, 5 later), send `<iq xmlns=passive type=set><active/></iq>`; `<stream:error>`, `<failure reason>`, `<xmlstreamend/>`, `<ib><downgrade_webclient/>` → close with the mapped reason (`401/403/419` logged out, `515` restart required, `440` connection replaced, `408` timed out, `428` connection lost, `411` multidevice mismatch, `500` bad session, `503` unavailable).
- Pre-key upload node: `<iq xmlns=encrypt type=set to=s.whatsapp.net><registration>u32 BE</registration><type>0x05</type><identity>identityPub</identity><list><key><id>u24 BE</id><value>pub</value></key>…</list><skey><id>u24 BE</id><value/><signature/></skey></iq>`; keys are generated and stored under `pre-key` kind before sending, `nextPreKeyId`/`firstUnuploadedPreKeyId` advanced.

`WhatsAppConfig` (`Context.Reference`): `{ url, version: [2, 3000, 1043857760], browser: ['Mac OS', 'Chrome', '14.4.1'], connectTimeout, keepAliveInterval, queryTimeout, qrTimeout, noiseRootPublicKey, countryCode: 'US', syncFullHistory: false, markOnlineOnConnect: true }`. The QR platform id is Baileys' `CompanionWebClientType` for `browser[1]` (`Chrome` → `1`, `Edge` → `2`, `Firefox` → `3`, `IE` → `4`, `Opera` → `5`, `Safari` → `6`, `Desktop` → `7` or `8` on Windows, anything else → `9`); `Utils/companion-reg-client-utils.ts` is the reference. `DeviceProps.platformType` in the registration payload uses the `DeviceProps.PlatformType` enum instead (`CHROME` = 1 by default).

### Messaging (`Messages.ts`, `WhatsAppClient.ts`)

- Outgoing 1:1 text: `Message{ extendedTextMessage{ text } }` (plain `conversation` for text without context also works; use `extendedTextMessage` always for simplicity). Message id: `3EB0` + 18 uppercase hex chars (from `generateMessageIDV2`: sha256 over `u64 BE seconds ‖ user@c.us ‖ 16 random bytes`, first 18 hex chars). Device list: `<iq to=s.whatsapp.net type=get xmlns=usync><usync sid=<tag> mode=query context=message index=0 last=true><query><devices version=2/></query><list><user jid=…/>…</list></usync></iq>` → `<list><user jid><devices><device-list><device id=N key-index=…/>…</device-list></devices></user></list>`; include our own other devices and exclude our own device. For each device without a session: `<iq to=s.whatsapp.net type=get xmlns=encrypt><key><user jid=…/>…</key></iq>` → `<list><user jid><registration>u32</registration><type>0x05</type><identity>32</identity><skey><id/><value/><signature/></skey><key><id/><value/></key></user></list>` → `injectE2ESession`. Then `<message id to type=text><participants><to jid><enc v=2 type=pkmsg|msg>…</enc></to>…</participants></message>` where our own devices receive `DeviceSentMessage{destinationJid, message}` wrapped in `Message`, and the recipient devices receive the plain `Message`; append `<device-identity>` (ADVSignedDeviceIdentity with the account signature key) when any `pkmsg` is present. The server answers `<ack id class=message/>`.
- Groups: `<message to=group type=text><enc v=2 type=skmsg/>` with the `SenderKeyDistributionMessage` delivered to each participant device inside `Message{ senderKeyDistributionMessage{ groupId, axolotlSenderKeyDistributionMessage } }` as `pkmsg`/`msg` under `<participants>` the first time, and `phash` attribute `2:` + base64(sha256(sorted participant jids))[0..6].
- Incoming `<message from id t notify participant? ><enc type=pkmsg|msg|skmsg v=2>…</enc></message>`: decode address context (`decodeMessageNode` in Baileys), decrypt via `SignalRepository`, unpad, `Message.decode`, unwrap `deviceSentMessage`, process any `senderKeyDistributionMessage`, emit `MessagesUpsert`, persist to `MessageStore`, send `<ack id to class=message type? participant? from=me/>` and a `<receipt to id type=…?>`. Failed decrypts emit a stub (`CIPHERTEXT`) and send a retry receipt `<receipt id to type=retry><retry count=1 id t v=1/><registration>u32</registration></receipt>` (include our keys for the second attempt as Baileys does).
- Incoming `<receipt type=read|delivery|…>` → `MessageReceiptUpdate`; `<ack class=message>` → status `SERVER_ACK`; `<notification>`, `<presence>`, `<call>` are surfaced raw as `Notification` events for now.

```ts
export type WhatsAppEvent =
  | { _tag: 'ConnectionUpdate'; state: ConnectionState }
  | { _tag: 'QrCode'; qr: string }
  | { _tag: 'PairingSuccess'; me: Me }
  | { _tag: 'CredsUpdate' }
  | {
      _tag: 'MessagesUpsert'
      messages: ReadonlyArray<StoredMessage>
      type: 'notify' | 'append'
    }
  | { _tag: 'MessageStatusUpdate'; key: MessageKey; status: number }
  | {
      _tag: 'MessageReceipt'
      key: MessageKey
      receiptType: string
      participant?: string
      timestamp: number
    }
  | { _tag: 'UnhandledNode'; node: BinaryNode }
export class WhatsAppClient extends Context.Service<
  WhatsAppClient,
  {
    readonly events: Stream<WhatsAppEvent>
    readonly state: SubscriptionRef<ConnectionState>
    sendText(
      jid: string,
      text: string,
      options?: { quoted?: StoredMessage },
    ): Effect<StoredMessage, SendError>
    sendMessage(
      jid: string,
      message: Message,
      options?: { messageId?: string },
    ): Effect<StoredMessage, SendError>
    readMessages(keys: ReadonlyArray<MessageKey>): Effect<void, SendError>
    requestPairingCode(phoneNumber: string): Effect<string, ConnectionError>
    readonly logout: Effect<void, ConnectionError>
  }
>()('@robotina/whatsapp/WhatsAppClient') {
  static readonly layer: Layer<
    WhatsAppClient,
    ConnectionError,
    Connection | SignalRepository | AuthStore | MessageStore | Crypto.Crypto
  >
}
```

## Testing strategy

Every protocol layer is tested from both sides so a test can play WhatsApp:

- `testing/MemorySocket.ts`: `makePair: Effect<{ client: Socket.Socket; server: Socket.Socket; close }, never, Scope>` built with `Socket.make`, two `Queue`s and a close signal. A `pull` on a closed side fails with `SocketError` (`SocketCloseError`), exactly like the WebSocket implementation, and `write` after close fails. Frames written before the next pull are coalesced into one batch, so consumers must run them through `FrameCodec.makeDecoder`.
- `testing/FakeServer.ts`: owns the server socket, runs the Noise responder with a self-signed certificate chain (root key pair generated per server; the client under test is configured with its public key), decodes/encodes frames and binary nodes, and exposes `nodes: Stream<BinaryNode>` / `send(node)` plus scripted flows: `expectClientHello`, `completeHandshake(decodeClientPayload)`, `pairDevice({ refs })`, `pairSuccess({ phoneIdentity })`, `loginSuccess({ lid })`, `deliverMessage(from, encFn)`. It also hosts a simulated remote peer (`FakeServer.peer(jid)`) with its own identity, signed pre-key and one-time pre-keys so tests exercise the real Signal flow in both directions: the peer answers `usync` and `encrypt` IQs and decrypts what the client sends.
- Unit tests for codecs use fixtures generated from the reference implementations.
- Integration tests (`WhatsAppClient.test.ts`) drive the whole stack through `MemorySocket` + `FakeServer`: fresh install → QR → pair → restart → login → receive a message → reply → receipts, all with `TestClock` for timers where possible.

## Out of scope for the first version

Media upload/download, app-state sync (LT-hash), history sync processing,
newsletters, calls, business features, LID↔PN migration beyond storing the
mappings received in stanzas. The module boundaries leave room for them.
