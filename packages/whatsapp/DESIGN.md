# Design

`@robotina/whatsapp` connects to WhatsApp Web's multi-device gateway over a
WebSocket, speaks the Noise-protected binary XMPP dialect ("WABinary"), and
exchanges Signal-encrypted protobuf messages with other devices. Everything is
Effect: services are `Context.Service` classes, storage and transport are
layers the consumer picks, state lives in `Ref`s, and events are `Stream`s.

The consumer wires it like this:

```ts
const client = WhatsAppClient.layerWebSocket.pipe(
  Layer.provide(AuthStore.layerSql),        // or AuthStore.layerMemory
  Layer.provide(MessageStore.layerSql),     // or MessageStore.layerMemory
  Layer.provide(PgClient.layer({ ... })),   // any effect/sql SqlClient
  Layer.provide(NodeSocket.layerWebSocketConstructor), // or Bun/Browser
  Layer.provide(FetchHttpClient.layer),     // effect/http, for the media CDN
  Layer.provide(NodeCrypto.layer),          // or Bun/Browser Crypto
)
```

## Module map

Phases are the order modules can be built; modules in the same phase have no
dependency on each other and are developed in parallel.

| Phase | Module            | File(s)                                                                    | Depends on                                  |
| ----- | ----------------- | -------------------------------------------------------------------------- | ------------------------------------------- |
| 1     | JIDs              | `Jid.ts`                                                                   | –                                           |
| 1     | Binary nodes      | `BinaryNode.ts`, `BinaryCodec.ts`, `internal/binaryTokens.ts`              | `Jid`                                       |
| 1     | Protobuf          | `Protobuf.ts`, `proto/*.ts`                                                | –                                           |
| 1     | Crypto primitives | `Crypto.ts`                                                                | `Types`                                     |
| 1     | Media crypto      | `MediaCrypto.ts`                                                           | `Crypto`                                    |
| 1     | Stores            | `AuthStore.ts`, `MessageStore.ts`, `AuthCreds.ts`, `internal/sqlStore.ts`  | `Types`, `Messages.textOf` for `search`     |
| 2     | Noise             | `Noise.ts`                                                                 | `Crypto`, `proto`, `FrameCodec`             |
| 2     | Signal            | `SignalSession.ts`, `SenderKey.ts`, `SignalRepository.ts`                  | `Crypto`, `proto`, `AuthStore`              |
| 3     | Connection        | `Connection.ts`, `Pairing.ts`, `PreKeys.ts`, `testing/FakeServer.ts`       | phases 1–2                                  |
| 4     | Media             | `Media.ts`, `testing/FakeMediaServer.ts`                                   | `Connection`, `MediaCrypto`, `proto`        |
| 4     | History sync      | `HistorySync.ts`, `proto/HistorySync.ts`                                   | `Messages`, `MessageStore`, `proto`         |
| 4     | App-state sync    | `AppState.ts`, `LtHash.ts`, `proto/AppState.ts`, `testing/FakeAppState.ts` | `Crypto`, `Messages`, `proto`               |
| 4     | Messaging         | `Messages.ts`, `WhatsAppClient.ts`, `Events.ts`                            | phase 3, `Media`, `HistorySync`, `AppState` |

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

### Crypto (`Crypto.ts`) — pure functions plus `SecureRandom.SecureRandom` for randomness

```ts
export namespace Curve {
  generateKeyPair(): Effect<KeyPair, never, SecureRandom.SecureRandom>   // x25519, clamped private key
  publicKeyFromPrivate(privateKey: Uint8Array): Uint8Array
  sharedSecret(privateKey: Uint8Array, publicKey: Uint8Array): Uint8Array  // x25519 ECDH, 32 bytes
  sign(privateKey: Uint8Array, message: Uint8Array): Effect<Uint8Array, never, SecureRandom.SecureRandom> // 64 bytes, XEdDSA (below), needs 64 random bytes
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
export const randomBytes: (n: number) => Effect<Uint8Array, never, SecureRandom.SecureRandom>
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
- `proto/Message.ts`: `Message` with `conversation` (1), `senderKeyDistributionMessage` (2), `imageMessage` (3), `extendedTextMessage` (6), `documentMessage` (7), `audioMessage` (8), `videoMessage` (9), `protocolMessage` (12), `stickerMessage` (26), `deviceSentMessage` (31), `messageContextInfo` (35), `reactionMessage` (46), `editedMessage` (58, as `FutureProofMessage { message=1 }`), `ephemeralMessage` (40), `viewOnceMessage` (37), `ptvMessage` (66, a `VideoMessage`), `associatedChildMessage` (91, a `FutureProofMessage`: the HD copy a phone sends after a photo or video, or another message that belongs to a parent). Sub-messages: `ExtendedTextMessage` (text, matchedText, description, title, contextInfo), `ContextInfo` (stanzaId=1, participant=2, quotedMessage=3, remoteJid=4, mentionedJid=15 repeated, expiration=25), `ProtocolMessage` (key=1, type=2, ephemeralExpiration=4, historySyncNotification=6, editedMessage=14, timestampMs=15, peerDataOperationRequestMessage=16, peerDataOperationRequestResponseMessage=17), `DeviceSentMessage` (destinationJid=1, message=2, phash=3), `MessageContextInfo` (deviceListMetadata=1, deviceListMetadataVersion=2, messageSecret=3, paddingBytes=4, messageAssociation=10), `MessageAssociation` (associationType=1, parentMessageKey=2, messageIndex=3) and its `AssociationType` enum (all values; `HD_IMAGE_DUAL_UPLOAD` = 10, `HD_VIDEO_DUAL_UPLOAD` = 5, `MEDIA_ALBUM` = 1, `MOTION_PHOTO` = 12), `DeviceListMetadata` (senderKeyHash=1, senderTimestamp=2, recipientKeyHash=8, recipientTimestamp=9), `ReactionMessage` (key=1, text=2, groupingKey=3, senderTimestampMs=4), `MessageKey` (remoteJid=1, fromMe=2, id=3, participant=4), `WebMessageInfo` (key=1, message=2, messageTimestamp=3, status=4, participant=5, messageC2STimestamp=6, pushName=19, messageStubType=24, messageStubParameters=26 repeated, verifiedBizName=37, userReceipt=40 repeated) and its `Status`/`StubType` enums (only the values used). Media: `ImageMessage`, `VideoMessage`, `AudioMessage`, `DocumentMessage`, `StickerMessage` with the CDN reference fields (`url`, `directPath`, `mediaKey`, `fileSha256`, `fileEncSha256`, `fileLength`, `mediaKeyTimestamp`, `mimetype`) and the per-kind extras (`caption`, `width`/`height`, `seconds`, `ptt`, `gifPlayback`, `fileName`, `jpegThumbnail`, `viewOnce`, ...). History and peer data: `HistorySyncNotification`, `HistorySyncType`, `PeerDataOperationRequestMessage` (+ `HistorySyncOnDemandRequest`, `PlaceholderMessageResendRequest`, `PeerDataOperationRequestType`), `PeerDataOperationRequestResponseMessage` (+ `PeerDataOperationResult`, `PlaceholderMessageResendResponse`), `UserReceipt`. Media retry: `MediaRetryNotification` (+ `MediaRetryResultType`), `ServerErrorReceipt`.
- `proto/HistorySync.ts`: the history-sync chunk, `HistorySync` (syncType=1, conversations=2, statusV3Messages=3, chunkOrder=5, progress=6, pushnames=7, pastParticipants=12, phoneNumberToLidMappings=15), `Conversation` (the fields the processing reads: id, messages, name, displayName, unreadCount, archived, pinned, muteEndTime, ephemeral settings, conversationTimestamp, lastMsgTimestamp, endOfHistoryTransfer(Type), participant, tcToken(+Timestamp), pnJid, lidJid, username, accountLid, ...), `HistorySyncMsg` (message=1 `WebMessageInfo`, msgOrderId=2), `HistoryGroupParticipant` (the proto's `GroupParticipant`), `Pushname`, `PastParticipants`/`PastParticipant`, `PhoneNumberToLIDMapping`. `syncType`, `Conversation.id` and `GroupParticipant.userJid` have implicit presence in the `.proto`: a chunk without `syncType` on the wire is `INITIAL_BOOTSTRAP`.
- `proto/AppState.ts`: app-state sync ("syncd"). `SyncdPatch` (version=1, mutations=2, externalMutations=3, snapshotMac=4, patchMac=5, keyId=6, deviceIndex=8), `SyncdSnapshot` (version=1, records=2, mac=3, keyId=4), `SyncdMutation` (operation=1 `SyncdOperation` SET=0/REMOVE=1, record=2), `SyncdMutations`, `SyncdRecord` (index=1, value=2, keyId=3), `SyncdIndex`/`SyncdValue` (blob=1), `KeyId` (id=1), `SyncdVersion` (version=1 uint64), `ExternalBlobReference` (mediaKey=1, directPath=2, handle=3, fileSizeBytes=4, fileSha256=5, fileEncSha256=6), `SyncActionData` (index=1, value=2, padding=3, version=4) and `SyncActionValue` with the actions the client interprets: timestamp=1, starAction=2, contactAction=3, muteAction=4, pinAction=5, pushNameSetting=7, labelEditAction=14, labelAssociationAction=15, localeSetting=16, archiveChatAction=17, deleteMessageForMeAction=18, markChatAsReadAction=20, clearChatAction=21, deleteChatAction=22, unarchiveChatsSetting=23, timeFormatAction=30, pnForLidChatAction=37, lockChatAction=50, lidContactAction=61 (plus `SyncActionMessageRange`/`SyncActionMessage`). The app-state key messages live in `proto/Message.ts`: `AppStateSyncKeyShare` (keys=1 of `AppStateSyncKey { keyId=1, keyData=2 }`, `AppStateSyncKeyId { keyId=1 }`, `AppStateSyncKeyData { keyData=1, fingerprint=2, timestamp=3 }`, `AppStateSyncKeyFingerprint { rawId=1, currentIndex=2, deviceIndexes=3 packed }`), `AppStateSyncKeyRequest` (keyIds=1), `AppStateFatalExceptionNotification` (collectionNames=1, timestamp=2), as `ProtocolMessage` fields 7, 8 and 10.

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
AuthCreds.init: Effect<AuthCreds, never, SecureRandom.SecureRandom>   // fresh identity, signedPreKey id 1, registrationId = random uint16 & 0x3fff
```

Signal key material is keyed by type and id. Each type has a schema so the SQL
layer serialises uniformly:

```ts
export const KeyKind = {
  'pre-key': KeyPair, session: Bytes, 'sender-key': Bytes, 'sender-key-memory': Record<string, boolean>,
  'app-state-sync-key': Bytes,                 // an app-state key's 32 bytes, by its id (base64)
  'app-state-sync-version': LtHashState,       // { version: Int, hash: Bytes, indexValueMap: Record<string, Bytes> }, by collection
  'lid-mapping': String,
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
  incomingSince(since: number): Effect<ReadonlyArray<StoredMessage>, MessageStoreError>  // every chat, not fromMe, timestamp >= since, in no particular order
  search(needle: string): Effect<ReadonlyArray<MessageMatch>, MessageStoreError>  // { key, timestamp } of every message whose words hold the needle, whatever its case, newest first; blank finds nothing
  getMany(keys: ReadonlyArray<MessageKey>): Effect<ReadonlyArray<StoredMessage>, MessageStoreError>  // in no particular order, a key's participant not looked at
  readonly backfillText: Effect<void, MessageStoreError>  // the words of the messages stored before the column; run it in the background
  updateStatus(key: MessageKey, status: number): Effect<void, MessageStoreError>
  delete(keys: ReadonlyArray<MessageKey>): Effect<void, MessageStoreError>
  readonly summary: Effect<MessageStoreSummary, MessageStoreError>  // { messages, chats (distinct chat_jid), oldest?, newest? (seconds; absent when empty) }
  readonly clear: Effect<void, MessageStoreError>  // every message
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
TEXT, from_me INTEGER, participant TEXT, timestamp INTEGER, data TEXT,
search_text TEXT, PRIMARY KEY (chat_jid, id, from_me, participant))` — booleans
as `0/1` integers since SQLite has no boolean — indexed on `(chat_jid,
timestamp)` for `list` and on `(timestamp) WHERE from_me = 0` for
`incomingSince`. `search_text` is `Messages.textOf` the message in lower case
(`''` without words), written with the row, because `data` holds an encoded
protobuf no statement can look into; `search` is a `LIKE` over it. A table from
before the column gets it when the layer builds, and `backfillText` fills the
rows still `NULL` (`(chat_jid) WHERE search_text IS NULL` finds them), rewriting
that column alone in batches under the store's write lock. Tests run against `@effect/sql-pglite` in memory and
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
  static initiator(options: { staticKeyPair: KeyPair; rootPublicKey: Uint8Array }): Effect<NoiseInitiator, never, SecureRandom.SecureRandom>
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
    AuthStore | SecureRandom.SecureRandom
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
  static readonly layer: Layer<Connection, ConnectionError, Socket.WebSocketConstructor | AuthStore | SecureRandom.SecureRandom>  // scoped: dials, handshakes, forks the read loop and keep-alive; the layer scope owns the connection
  static readonly layerFromSocket: (socket: Socket.Socket) => Layer<...>  // used by tests with MemorySocket
}
```

Behaviour (Baileys `socket.ts` is the reference):

- Dial `wss://web.whatsapp.com/ws/chat` (`?ED=<base64url routingInfo>` when creds carry it). Send `ClientHello` as the first frame, wait for one frame, run Noise, send `ClientFinish` whose payload is `ClientPayload`: registration (`passive: false, pull: false, devicePairingData`) when `creds.me` is absent, login (`passive: true, pull: true, username: +user, device, lidDbMigrated: false`) otherwise. `devicePairingData = { eRegid: u32 BE registrationId, eKeytype: 0x05, eIdent: identity pub, eSkeyId: u24 BE signedPreKey.keyId, eSkeyVal, eSkeySig, buildHash: md5("2.3000.1052855845"), deviceProps: DeviceProps bytes }`. `UserAgent`: `platform WEB`, `releaseChannel RELEASE`, `appVersion {2, 3000, 1052855845}`, `mcc/mnc "000"`, `osVersion "0.1"`, `device "Desktop"`, `osBuildNumber "0.1"`, `localeLanguageIso6391 "en"`, `localeCountryIso31661Alpha2 "US"`; `webInfo.webSubPlatform WEB_BROWSER` (DARWIN/WIN32 when the browser description is a desktop one); `connectType WIFI_UNKNOWN`, `connectReason USER_ACTIVATED`.
- After `ClientFinish`, every frame is a Noise-encrypted binary node. The read loop decodes and publishes to `nodes`; `query` matches `attrs.id`. Keep-alive: every 30 s send `<iq to=s.whatsapp.net type=get xmlns=w:p><ping/></iq>`; if nothing has been received for interval + 5 s, fail the connection with `ConnectionLost`.
- Stanzas the connection itself handles: `<iq type=set><pair-device>…<ref>…</ref></pair-device>` → reply `<iq type=result id>` and emit QR strings `https://wa.me/settings/linked_devices#<ref>,<noiseKey b64>,<identityKey b64>,<advSecretKey b64>,<platformId>` (one per `ref`, rotating every 60 s then 20 s) as `ConnectionState` / event `QrCode`; `<iq><pair-success>` → `Pairing.configureSuccessfulPairing` (verify the HMAC with `advSecretKey` over `details` (prefix `0x06 0x05` for hosted accounts), decode `ADVSignedDeviceIdentity`, verify `accountSignature` with `accountSignatureKey` over `0x06 0x00 ‖ details ‖ ourIdentityPub`, produce `deviceSignature = sign(ourIdentityPriv, 0x06 0x01 ‖ details ‖ ourIdentityPub ‖ accountSignatureKey)`, save `me {id: device.jid, lid, name: biz.name}`, `account`, `signalIdentities += {identifier: {name: lid, deviceId: 0}, identifierKey: 0x05‖accountSignatureKey}`, `platform`) and reply `<iq type=result id><pair-device-sign><device-identity key-index=N>ADVSignedDeviceIdentity(without accountSignatureKey)</device-identity></pair-device-sign></iq>`; the server then closes the stream (`restart required`, code 515) and the client reconnects as logged in; `<success lid=…>` → state `Open`, save `me.lid`, upload pre-keys if the server count (`<iq type=get xmlns=encrypt><count/></iq>` → `<count value=N/>`) is low (≤ 5 → upload 812 initially, 5 later), send `<iq xmlns=passive type=set><active/></iq>`; `<stream:error>`, `<failure reason>`, `<xmlstreamend/>`, `<ib><downgrade_webclient/>` → close with the mapped reason (`401/403/419` logged out, `515` restart required, `440` connection replaced, `408` timed out, `428` connection lost, `411` multidevice mismatch, `500` bad session, `503` unavailable).
- Pre-key upload node: `<iq xmlns=encrypt type=set to=s.whatsapp.net><registration>u32 BE</registration><type>0x05</type><identity>identityPub</identity><list><key><id>u24 BE</id><value>pub</value></key>…</list><skey><id>u24 BE</id><value/><signature/></skey></iq>`; keys are generated and stored under `pre-key` kind before sending, `nextPreKeyId`/`firstUnuploadedPreKeyId` advanced.

`WhatsAppConfig` (`Context.Reference`): `{ url, version: [2, 3000, 1052855845], browser: ['Mac OS', 'Chrome', '14.4.1'], connectTimeout, keepAliveInterval, queryTimeout, qrTimeout, noiseRootPublicKey, countryCode: 'US', syncFullHistory: false, markOnlineOnConnect: true, mediaHost: 'mmg.whatsapp.net', mediaUploadTimeout: 30 s }`. The QR platform id is Baileys' `CompanionWebClientType` for `browser[1]` (`Chrome` → `1`, `Edge` → `2`, `Firefox` → `3`, `IE` → `4`, `Opera` → `5`, `Safari` → `6`, `Desktop` → `7` or `8` on Windows, anything else → `9`); `Utils/companion-reg-client-utils.ts` is the reference. `DeviceProps.platformType` in the registration payload uses the `DeviceProps.PlatformType` enum instead (`CHROME` = 1 by default).

The advertised `version` goes stale: the server turns away versions it no longer serves, so `WebVersion.ts` reads the live one through the consumer's `HttpClient` from one of two sources. `ServiceWorker` is the authority and reads it the way Baileys' `fetchLatestWaWebVersion` does (`GET https://web.whatsapp.com/sw.js`, then `"client_revision":<n>` gives `[2, 3000, n]`), but the site sends no CORS headers, so it only works outside a browser page. `VersionList` reads `currentVersion` (`2.3000.<n>-alpha`) from the list WPPConnect publishes (`https://cdn.jsdelivr.net/gh/wppconnect-team/wa-version@main/versions.json`), which jsDelivr serves with `Access-Control-Allow-Origin: *`; its caching (12 h at the edge, a week in the browser) lets it trail the site, well inside the two months the list gives each version. Both requests go out with trace propagation off, since jsDelivr's preflight does not allow those headers. `WebVersion.fetchLatest(source)` fails with a `WebVersionError` (`Http`, `Status`, `NoVersion`, `Timeout` after 10 s); `WebVersion.latestOr(fallback, source)` logs a warning and answers the fallback instead, so an unreachable source never stops a connection; `WebVersion.layer` (service worker, for Node, Bun and scripts) and `WebVersion.layerVersionList` (for a browser page) provide `WhatsAppConfig` with that version over whatever is configured. `defaultConfig.version` is only the fallback; bump it now and then (the md5 in `Login.test.ts` follows it).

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
  // Media and history (see the sections below)
  | {
      _tag: 'HistorySync'
      chunk: HistoryChunk
      isLatest: boolean
      peerDataRequestSessionId: string | undefined
    }
  | {
      _tag: 'MediaReupload'
      key: MessageKey
      result: Result<{ directPath: string }, MediaError>
    }
  | {
      _tag: 'PeerDataResponse'
      response: PeerDataOperationRequestResponseMessage
      messages: ReadonlyArray<StoredMessage>
    }
  // App state (see the section below)
  | {
      _tag: 'AppStateSync'
      collection: Collection
      version: number
      changes: ReadonlyArray<Change>
    }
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
    sendMedia(
      jid: string,
      media: MediaInput,
      options?: { messageId?: string; quoted?: StoredMessage },
    ): Effect<StoredMessage, SendError>
    downloadMedia(
      message: StoredMessage | Message,
      options?: { reupload?: boolean },
    ): Effect<Uint8Array, SendError>
    requestMediaReupload(
      message: StoredMessage,
    ): Effect<{ directPath: string }, SendError>
    requestHistory(options: {
      chatJid: string
      oldestMessage: StoredMessage
      count: number
    }): Effect<string, SendError>
    readMessages(keys: ReadonlyArray<MessageKey>): Effect<void, SendError>
    modifyChat(
      jid: string,
      modification: ChatModification,
    ): Effect<void, SendError>
    syncAppState(
      collections?: ReadonlyArray<Collection>,
    ): Effect<void, SendError>
    requestPairingCode(phoneNumber: string): Effect<string, ConnectionError>
    readonly logout: Effect<void, ConnectionError>
  }
>()('@robotina/whatsapp/WhatsAppClient') {
  static readonly layer: Layer<
    WhatsAppClient,
    never,
    | Connection
    | SignalRepository
    | AuthStore
    | MessageStore
    | Media
    | SecureRandom.SecureRandom
  >
  static readonly layerWebSocket: Layer<
    // layer + SignalRepository.layer + Connection.layerWebSocket + Media.layer
    WhatsAppClient,
    ConnectionError,
    | Socket.WebSocketConstructor
    | HttpClient.HttpClient
    | AuthStore
    | MessageStore
    | SecureRandom.SecureRandom
  >
}
```

### Media crypto (`MediaCrypto.ts`) — pure

How WhatsApp encrypts a blob before it goes to the media CDN (Baileys
`Utils/messages-media.ts` is the reference):

- `mediaKey`: 32 random bytes, carried inside the Signal-encrypted message.
- `expanded = HKDF-SHA256(ikm = mediaKey, salt = none, info = "WhatsApp <Label> Keys", 112)`; `iv = expanded[0..16)`, `cipherKey = [16..48)`, `macKey = [48..80)`, the rest unused. Labels (`MEDIA_KEY_LABELS`): `image`/`sticker` → `Image`, `video` → `Video`, `audio` → `Audio`, `document` → `Document`, `history` → `History`, `app-state` → `App State`, and `<Kind> Thumbnail` / `Link Thumbnail` for the thumbnail types.
- `ciphertext = AES-256-CBC(cipherKey, iv, plaintext)` with PKCS#7; `mac = HMAC-SHA256(macKey, iv ‖ ciphertext)[0..10)`; the CDN body is `ciphertext ‖ mac`. `fileSha256 = SHA-256(plaintext)`, `fileEncSha256 = SHA-256(ciphertext ‖ mac)`, `fileLength = plaintext.length`.
- Decryption verifies, in order, the length, the mac (constant time), the padding and whichever of `fileEncSha256`/`fileSha256`/`fileLength` the message promised; the first failure is a `MediaCryptoError` (`InvalidLength` | `InvalidMac` | `InvalidPadding` | `HashMismatch`). `decryptStream` does the same without buffering, holding back the last 26 bytes until the input ends; plaintext it releases before the end is not yet authenticated, so a consumer discards it when the stream fails.
- Upload token: base64url without padding of `fileEncSha256`. Upload URL: `https://<host><path>/<token>?auth=<encodeURIComponent(auth)>&token=<token>` with `UPLOAD_PATHS`: `image`/`sticker` → `/mms/image`, `video` → `/mms/video`, `audio` → `/mms/audio`, `document` → `/mms/document`, `history` → `/mms/md-app-state`; thumbnail and app-state types are never uploaded by a companion. Download URL: `https://<mediaHost><directPath>` when `directPath` is present (it must start with `/`), else the message's `url`.
- `retryKey = HKDF-SHA256(mediaKey, 32, info = "WhatsApp Media Retry Notification")`, for the re-upload exchange below.

```ts
export type MediaType = 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'history' | 'app-state' | 'image-thumbnail' | 'video-thumbnail' | 'document-thumbnail' | 'link-thumbnail'
export const deriveKeys: (mediaKey: Uint8Array, type: MediaType) => { iv; cipherKey; macKey }
export const encrypt: (plaintext: Uint8Array, type: MediaType) => Effect<Encrypted, never, SecureRandom.SecureRandom>   // Encrypted = { mediaKey, data, fileSha256, fileEncSha256, fileLength }
export const encryptWithKey: (plaintext, mediaKey, type) => Encrypted
export const decrypt: (data, mediaKey, type, expected?: ExpectedHashes) => Result<Uint8Array, MediaCryptoError>
export const decryptStream: (mediaKey, type, expected?) => <E, R>(self: Stream<Uint8Array, E, R>) => Stream<Uint8Array, E | MediaCryptoError, R>
export const uploadToken / uploadPath / uploadUrl / downloadUrl / retryKey
```

### Media (`Media.ts`)

The network half: the media connection, uploads, downloads and the message
helpers. It needs the `Connection` (for the `media_conn` IQ) and an
`HttpClient.HttpClient` from `effect/http` (`FetchHttpClient.layer` in Node,
Bun and the browser).

- Media connection: `<iq type="set" xmlns="w:m" to="s.whatsapp.net"><media_conn/></iq>` → `<media_conn auth ttl auth_ttl max_buckets><host hostname maxContentLengthBytes/>…</media_conn>`. Cached for `ttl` seconds behind a semaphore (concurrent callers share one query); a failed upload forces a refresh.
- Upload: encrypt, then `POST` `ciphertext ‖ mac` to the hosts in order with `Content-Type: application/octet-stream` and `Origin: https://web.whatsapp.com`, each attempt within `WhatsAppConfig.mediaUploadTimeout`. The reply is JSON `{ url, direct_path, meta_hmac?, ts?, fbid? }`; `url` or `direct_path` is enough, the other is derived. All hosts failing is `MediaError` `Upload`. Errors never repeat the URL, which carries the `auth` token.
- Download: `GET` the download URL with the `Origin` header; 404/410 → `Expired` (the phone must re-upload), other non-2xx → `Http`, verification failures → `Crypto`.
- Wrappers: `Messages.unwrapMessage` peels `deviceSentMessage` and the future-proof wrappers (`ephemeralMessage`, `viewOnceMessage`, `viewOnceMessageV2`, `viewOnceMessageV2Extension`, `documentWithCaptionMessage`, `editedMessage`, `associatedChildMessage`), at most 5 levels, like Baileys' `normalizeMessageContent`. `Messages.messageAssociation(message)` is the `MessageAssociation` in the context info of the message or of a message its wrappers carry, outermost first, so a consumer can tell an HD copy (`HD_*_DUAL_UPLOAD`) from the photo it copies.
- Message helpers: `mediaContent(message)` finds the media behind the wrappers (`imageMessage`, `videoMessage`/`ptvMessage`, `audioMessage`, `documentMessage`, `stickerMessage`) and is `None` without a `mediaKey`; `mediaMessage(input, uploaded)` builds the message for an upload (default mimetypes `image/jpeg`, `video/mp4`, `audio/ogg; codecs=opus`, `application/pdf`, `image/webp`; a document without `fileName` is `file`); `mediaTypeAttr(message)` is the `mediatype` every `<enc>` of a media stanza carries (`image`, `video`, `gif`, `audio`, `ptt`, `document`, `sticker`, `ptv`) and the stanza itself has `type="media"`. The library does no image processing: dimensions, durations, thumbnails and waveforms are the caller's.
- Media retry (expired media): `reuploadRequest` is `<receipt id=<msgId> to=<normalizeUser(me.id)> type="server-error"><encrypt><enc_p/><enc_iv/></encrypt><rmr jid from_me participant?/></receipt>` whose `<encrypt>` is `ServerErrorReceipt { stanzaId }` under AES-256-GCM with `retryKey(mediaKey)`, a random 12-byte iv and the message id as additional data. The phone answers `<notification type="mediaretry" id><rmr/><encrypt>…</encrypt></notification>` (or an `<error code/>`) decrypted the same way into `MediaRetryNotification { stanzaId, directPath, result }`; `decodeReuploadNotification` yields the new `directPath` on `SUCCESS`, `Expired` on `NOT_FOUND`, `Protocol` otherwise.

```ts
export class Media extends Context.Service<
  Media,
  {
    connection(options?: { force?: boolean }): Effect<MediaConn, MediaError>
    upload(plaintext: Uint8Array, type: MediaType): Effect<Uploaded, MediaError> // Uploaded = Encrypted & { url, directPath, mediaKeyTimestamp }
    download(
      reference: MediaReference,
      type: MediaType,
    ): Effect<Uint8Array, MediaError>
    downloadStream(
      reference: MediaReference,
      type: MediaType,
    ): Stream<Uint8Array, MediaError>
  }
>()('@robotina/whatsapp/Media') {
  static readonly layer: Layer<
    Media,
    never,
    Connection | HttpClient.HttpClient | SecureRandom.SecureRandom
  >
}
// MediaError.reason: 'Connection' | 'Iq' | 'Http' | 'Upload' | 'Expired' | 'Crypto' | 'Protocol' | 'NotMedia'
```

In a browser `fetch` refuses to set `Origin` and sends the page's own. The
CDN answers a page's downloads all the same, as long as the request carries
no tracing headers: its preflight does not allow `b3` or `traceparent`, so a
browser consumer turns `HttpClient.TracerPropagationEnabled` off (the web app
does, and downloads history blobs and message media that way). Uploads from a
page have not been tried; the CDN's CORS policy for them may still need a
proxy of the consumer's own.

### History sync (`HistorySync.ts`)

The phone hands a freshly linked device its chats, contacts and messages in
chunks (Baileys `Utils/history.ts` and `Utils/process-message.ts` are the
reference):

- Each chunk is announced by a peer message from our own account (`<message category="peer">`, decoded key `fromMe`) carrying `protocolMessage { type: HISTORY_SYNC_NOTIFICATION, historySyncNotification }`. A notification that is not `fromMe` is spoofed and dropped.
- The chunk is a zlib-compressed `HistorySync`: inline in `initialHistBootstrapInlinePayload`, else a `history` media blob (`directPath` + `mediaKey`, verified with `fileSha256`/`fileEncSha256`) downloaded through `Media`.
- Processed `syncType`s: `INITIAL_BOOTSTRAP`, `INITIAL_STATUS_V3`, `RECENT`, `PUSH_NAME`, `NON_BLOCKING_DATA`, `ON_DEMAND`, and `FULL` only with `WhatsAppConfig.syncFullHistory`. The rest are acknowledged only.
- `process(sync)` is pure and yields a `HistoryChunk`: chats (a `Conversation` without its messages, timestamps in seconds; `lastMessageReceivedTimestamp` is computed as the newest incoming message), one contact per conversation (`name` = displayName ?? name ?? username, `lid`, `phoneNumber`) plus `{ id, notify }` contacts from `PUSH_NAME` chunks, every message as a `StoredMessage`, status posts, LID↔PN mappings (the explicit list, `pnJid`/`lidJid` of a conversation, and the `userReceipt` of an outgoing message in a LID chat as a fallback; de-duplicated by LID) and past group participants.
- Bookkeeping the client does per chunk: `creds.processedHistoryMessages += { key, messageTimestamp }` (not for `ON_DEMAND`; `isLatest` is whether the list was empty before), `MessageStore.upsert` of the messages, `AuthStore` writes for `lid-mapping` (`{ [pnUser]: lidUser, [lidUser + '_reverse']: pnUser }`, Baileys' convention) and `tctoken` (newer tokens only), then the `HistorySync` event. After the usual `peer_msg` receipt the client sends `<receipt to=<normalizeUser(me.id)> id=<msgId> type="hist_sync"/>`. Chunks are processed in arrival order by one worker fiber so downloads do not block the stanza loop.
- On demand: `requestHistory` sends `protocolMessage { type: PEER_DATA_OPERATION_REQUEST_MESSAGE, peerDataOperationRequestMessage { peerDataOperationRequestType: HISTORY_SYNC_ON_DEMAND, historySyncOnDemandRequest { chatJid, oldestMsgId, oldestMsgFromMe, onDemandMsgCount, oldestMsgTimestampMs } } }` as a peer message: `<message to=<normalizeUser(me.id)> type="text" category="peer" push_priority="high_force"><enc …/><meta appdata="default"/>[<device-identity/>]</message>`, encrypted for the phone (device 0 of our account) only. The phone answers with `PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE` (surfaced as `PeerDataResponse`; placeholder resends inside it become `MessagesUpsert`) and `ON_DEMAND` chunks carrying the `peerDataRequestSessionId`.

```ts
export const shouldProcess: (notification: HistorySyncNotification, options: { syncFullHistory: boolean }) => boolean
export const notificationOf / peerDataResponseOf: (message: Message) => Option<...>
export const inflate: (compressed: Uint8Array) => Effect<Uint8Array, HistorySyncError>
export const decode: (bytes: Uint8Array) => Result<HistorySync, HistorySyncError>
export const process: (sync: HistorySync) => HistoryChunk
export const fromNotification: <E, R>(notification, download: (reference: HistoryBlobReference) => Effect<Uint8Array, E, R>) => Effect<HistoryChunk, HistorySyncError | E, R>
export const lidMappingEntries / tcTokenEntries   // the AuthStore writes
export const onDemandRequest / placeholderResendRequest: (...) => Message
```

### App-state sync (`AppState.ts`, `LtHash.ts`)

How every device of an account keeps the same chat settings (archived,
pinned, muted, read), saved contacts, the user's own push name and a few
account settings, and how a companion both follows and makes changes. The
module is pure; the client (`WhatsAppClient.ts`) owns the storing, querying
and downloading. Wire facts follow Baileys (`Utils/chat-utils.ts`,
`Socket/chats.ts`) and whatsmeow (`appstate/`).

- Five **collections**: `critical_block`, `critical_unblock_low`, `regular_high`, `regular_low`, `regular`. Each is a set of records keyed by an **index** (a JSON array, `["archive", "<jid>"]`, `["mute", "<jid>"]`, `["pin_v1", "<jid>"]`, `["markChatAsRead", "<jid>"]`, `["star", jid, msgId, fromMe "1"|"0", participant|"0"]`, `["deleteMessageForMe", ...the same]`, `["clearChat", jid, "1", "0"]`, `["deleteChat", jid, "1"]`, `["contact", jid]`, `["setting_pushName"]`, `["setting_locale"]`, `["setting_unarchiveChats"]`, `["label_edit", id]`, `["label_jid", id, jid]`, `["label_message", id, jid, msgId]`, ...) whose value is a `SyncActionValue`, versioned by an integer per collection.
- **Fetch**: `<iq type="set" xmlns="w:sync:app:state" to="s.whatsapp.net"><sync><collection name version return_snapshot="true|false"/>…</sync></iq>` → `<iq type="result"><sync><collection name version has_more_patches?><snapshot>ExternalBlobReference</snapshot>? <patches><patch>SyncdPatch</patch>…</patches>? <error code text/>? </collection>…</sync></iq>`. A device at version 0 (or forcing one) asks for a snapshot; otherwise it gets the patches after its version, possibly across several replies (`has_more_patches`). A patch's `version` may be absent in a reply: it is the previous one plus one. Snapshots, and the `externalMutations` of a large patch, are blobs on the media CDN (media type `app-state`, HKDF label `App State`), downloaded like media; the former decodes to `SyncdSnapshot`, the latter to `SyncdMutations`.
- **Publish**: the same IQ with `<collection name version=<version before> return_snapshot="false"><patch>SyncdPatch</patch></collection>`, one mutation per patch, encrypted under the device's own key (`creds.myAppStateKeyId`). The server refuses a stale version (an `<error>` reply).
- **Keys**: 32-byte app-state keys the phone sends in an `APP_STATE_SYNC_KEY_SHARE` peer message (`fromMe` only) right after linking and whenever it rotates them; stored under `app-state-sync-key` by id (base64 of the wire bytes); the newest becomes `myAppStateKeyId`. A key a collection needs and the device lacks is asked for with an `APP_STATE_SYNC_KEY_REQUEST` peer message (`keyRequest`). `expandKey = HKDF-SHA256(key, info = "WhatsApp Mutation Keys", 160)` → `indexKey ‖ valueEncryptionKey ‖ valueMacKey ‖ snapshotMacKey ‖ patchMacKey`.
- **Records**: `index.blob = HMAC-SHA256(indexKey, indexJson)`; `value.blob = iv ‖ AES-256-CBC(valueEncryptionKey, iv, SyncActionData) ‖ valueMac` with `valueMac = HMAC-SHA512(valueMacKey, op ‖ keyId ‖ ciphertext ‖ u64be(len(op ‖ keyId)))[0..32)`, `op` = 0x01 for SET and 0x02 for REMOVE.
- **LT-hash** (`LtHash.ts`): 64 little-endian `uint16` words (128 bytes), the sum of `HKDF-SHA256(valueMac, info = "WhatsApp Patch Integrity", 128)` over the live records' value MACs, with wrap-around; a REMOVE or a SET of an existing index subtracts the previous value MAC first. `LtHashState = { version, hash, indexValueMap }` keeps the value MAC per live index MAC so the subtraction is possible. `snapshotMac = HMAC-SHA256(snapshotMacKey, hash ‖ u64be(version) ‖ name)` authenticates the state after a patch (`SyncdPatch.snapshotMac`) or of a snapshot (`SyncdSnapshot.mac`); `patchMac = HMAC-SHA256(patchMacKey, snapshotMac ‖ valueMacs… ‖ u64be(version) ‖ name)` authenticates a patch. Decoding verifies them all and fails with `Mac` when one does not match; a record whose value MAC or decryption fails is skipped but still mixed into the hash (the server's MACs cover it).
- **Client behaviour** (`WhatsAppClient.ts`): one worker fiber runs syncs one at a time under a lock shared with `modifyChat`. A sync of every collection is requested on login when `myAppStateKeyId` is set, and on the first key share of a connection otherwise; a `<notification type="server_sync"><collection name/></notification>` requests its collection. A collection that needs a missing key is parked and the key requested once; the next key share resyncs the parked ones. One whose data does not verify is tried once more from a snapshot, then given up on (logged). Only mutations from versions after the stored one are announced (`DecodeOptions.since`); the last mutation per index wins. `modifyChat` syncs the collection, encodes the record on top of the stored state (`encodePatch`), sends it and stores the new state, then announces the change itself. Side effects of changes: `contactAction`/`pnForLidChatAction` LID↔PN pairs go to `lid-mapping`, a `pushNameSetting` into `creds.me.name`.

```ts
export const COLLECTIONS; export type Collection
export class AppStateError  // reason: 'MissingKey' (keyId) | 'Mac' | 'Decode' | 'Protocol'
export const expandKey: (keyData: Uint8Array) => MutationKeys
export const keyIdToString / keyIdFromString              // wire id ↔ store id (base64)
export const valueMac / indexMac / snapshotMac / patchMac  // pure, see above
export interface Mutation { operation: 'set' | 'remove'; index: ReadonlyArray<string>; value: SyncActionValue; apiVersion?: number }
export const decodeSnapshot: (name, snapshot: SyncdSnapshot, keys: Keys, options?: { since? }) => Result<Decoded, AppStateError>
export const decodePatches: (name, patches: ReadonlyArray<ResolvedPatch>, initial: LtHashState, keys, options?) => Result<Decoded, AppStateError>
export const keyIdsOf / decodeExternalMutations / decodeSnapshotBlob
export const encodePatch: (input: PatchInput, key: { id; keys }, state: LtHashState, iv: Uint8Array) => { patch: SyncdPatch; state: LtHashState }
export const syncQuery / patchQuery / parseSyncReply / serverSyncCollections / blobReference
export const keyShareOf: (message: Message) => Option<ReadonlyArray<SharedKey>>;  export const keyRequest: (keyIds) => Message
export type Action = TaggedEnum<{ Archive, Pin, Mute, MarkRead, Star, DeleteMessage, ClearChat, DeleteChat, Lock, Contact, PushName, LidMapping, Setting, Label, LabelAssociation, Unknown }>
export const actionOf: (mutation: Mutation) => Action;  export const changesOf;  export const lidMappingEntries
export type ChatModification = TaggedEnum<{ Archive, Pin, Mute, MarkRead, Star, DeleteMessage, ClearChat, DeleteChat, Contact }>
export const patchFor: (jid: string, modification: ChatModification, timestampMs: number) => PatchInput  // collection and apiVersion as WhatsApp Web uses them
```

## Testing strategy

Every protocol layer is tested from both sides so a test can play WhatsApp:

- `testing/MemorySocket.ts`: `makePair: Effect<{ client: Socket.Socket; server: Socket.Socket; close }, never, Scope>` built with `Socket.make`, two `Queue`s and a close signal. A `pull` on a closed side fails with `SocketError` (`SocketCloseError`), exactly like the WebSocket implementation, and `write` after close fails. Frames written before the next pull are coalesced into one batch, so consumers must run them through `FrameCodec.makeDecoder`.
- `testing/FakeServer.ts`: owns the server socket, runs the Noise responder with a self-signed certificate chain (root key pair generated per server; the client under test is configured with its public key), decodes/encodes frames and binary nodes, and exposes `nodes: Stream<BinaryNode>` / `send(node)` plus scripted flows: `expectClientHello`, `completeHandshake(decodeClientPayload)`, `pairDevice({ refs })`, `pairSuccess({ phoneIdentity })`, `loginSuccess({ lid })`, `deliverMessage(from, encFn)`. It also hosts a simulated remote peer (`FakeServer.peer(jid)`) with its own identity, signed pre-key and one-time pre-keys so tests exercise the real Signal flow in both directions: the peer answers `usync` and `encrypt` IQs and decrypts what the client sends.
- `testing/FakeMediaServer.ts`: an in-memory media CDN served as an `HttpClient` layer. It accepts the upload `POST`s on its hosts (recording URL, headers and body), serves `GET`s by `directPath`, and lets a test expire a blob (410), fail or delay a host and deliver a body in chunks. `FakeServer` answers the `media_conn` query with `FakeServerOptions.mediaHosts`.
- `testing/FakeAppState.ts`: the server side of app-state sync, attached to a `FakeServer` as the responder for `w:sync:app:state`. It keeps the five collections with their records, versions and LT-hashes, serves snapshots through the `FakeMediaServer` and patches (paged with `pageSize`, external through the CDN on request), verifies and appends the patches the client publishes (refusing a stale version with 409), and offers the `keyShare` peer message for the phone to send and the server-side `state` of a collection to seed a device with.
- Unit tests for codecs use fixtures generated from the reference implementations: `protobufjs` over the vendored `WAProto.proto` for protobuf, Node's `crypto`/`zlib` (in throwaway scripts only) for media encryption and compressed history chunks.
- Integration tests (`WhatsAppClient.test.ts`) drive the whole stack through `MemorySocket` + `FakeServer` (+ `FakeMediaServer`, `FakeAppState`): fresh install → QR → pair → restart → login → receive a message → reply → receipts, media in both directions including an expired download and its re-upload, history chunks from the phone, app-state sync from a key share, from a stored version, from a `server_sync` notification and after a diverged state, chat changes published as patches, all with `TestClock` for timers where possible.
- The app-state key expansion, LT-hash and MACs are checked against vectors from `whatsapp-rust-bridge` (the WebAssembly module Baileys v7 uses) in `src/fixtures/appState.ts`.

## Out of scope for the first version

Newsletters, calls, business features beyond labels, LID↔PN migration beyond
storing the mappings received in stanzas, history chunks and app-state
contacts, ranged (partial) media downloads, and media processing (thumbnails,
dimensions, durations, waveforms are the caller's). The module boundaries
leave room for them.
