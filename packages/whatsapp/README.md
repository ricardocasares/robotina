# @robotina/whatsapp

An [Effect](https://effect.website) v4 client for WhatsApp Web's multi-device
protocol. It speaks the same wire protocol as WhatsApp Web (Noise-protected
binary XMPP over a WebSocket, Signal-encrypted protobuf messages) and runs
unchanged in the browser, Node and Bun: the only platform-specific pieces —
the WebSocket, the database and the random number generator — are Effect
layers you provide.

Baileys served as research material for the protocol; the implementation is
written from scratch in Effect and verified against reference libraries
(`protobufjs`, `curve25519-js`, `libsignal`, Baileys' own codecs) with fixture
and interoperability tests.

## Usage

```ts
import { Effect, Layer, Stream } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { NodeCrypto, NodeSocket } from '@effect/platform-node'
import { PgClient } from '@effect/sql-pg'

import { AuthStore, MessageStore, WhatsAppClient } from '@robotina/whatsapp'

const program = Effect.gen(function* () {
  const client = yield* WhatsAppClient

  yield* client.events.pipe(
    Stream.runForEach(event =>
      event._tag === 'QrCode'
        ? Effect.log(`scan this: ${event.qr}`)
        : event._tag === 'MessagesUpsert'
          ? Effect.log(`got ${event.messages.length} message(s)`)
          : Effect.void,
    ),
    Effect.forkScoped,
  )

  yield* client.closed
})

const live = WhatsAppClient.layerWebSocket.pipe(
  Layer.provide(AuthStore.layerSql),
  Layer.provide(MessageStore.layerSql),
  Layer.provide(PgClient.layer({ url: '...' })),
  Layer.provide(NodeSocket.layerWebSocketConstructor),
  Layer.provide(FetchHttpClient.layer), // the media CDN
  Layer.provide(NodeCrypto.layer),
)

program.pipe(Effect.provide(live), Effect.scoped, Effect.runPromise)
```

Swap `NodeSocket`/`NodeCrypto` for `BunSocket`/`BunCrypto` or
`BrowserSocket`/`BrowserCrypto`, and `PgClient` for `PgliteClient`, a SQLite
client or any other `effect/sql` driver. `AuthStore.layerMemory` and
`MessageStore.layerMemory` keep everything in memory.

A connection never reconnects by itself: once `client.closed` resolves the
layer must be rebuilt. WhatsApp closes the stream with code `515` right after
a successful pairing, so a first run is "connect, show QR codes until the phone
scans one, reconnect".

```ts
const runUntilLoggedOut = program.pipe(
  Effect.provide(live),
  Effect.scoped,
  Effect.repeat({ until: disconnect => isLoggedOutCode(disconnect.code) }),
)
```

## Layers

| Service            | Provided by                                             | Needs                                                             |
| ------------------ | ------------------------------------------------------- | ----------------------------------------------------------------- |
| `WhatsAppClient`   | `WhatsAppClient.layer`, `WhatsAppClient.layerWebSocket` | `Connection`, `SignalRepository`, `Media`, stores, `SecureRandom` |
| `Connection`       | `Connection.layer`, `Connection.layerWebSocket`         | `Socket.Socket` or `Socket.WebSocketConstructor`                  |
| `Media`            | `Media.layer`                                           | `Connection`, `HttpClient.HttpClient`, `SecureRandom`             |
| `SignalRepository` | `SignalRepository.layer`                                | `AuthStore`, `SecureRandom`                                       |
| `AuthStore`        | `AuthStore.layerMemory`, `AuthStore.layerSql`           | `SqlClient.SqlClient` for the SQL layer                           |
| `MessageStore`     | `MessageStore.layerMemory`, `MessageStore.layerSql`     | `SqlClient.SqlClient` for the SQL layer                           |

Configuration lives in the `WhatsAppConfig` reference; override pieces with
`withConfig({ ... })`.

## Testing without WhatsApp

`@robotina/whatsapp/testing` ships a scripted gateway that speaks the real
wire protocol over an in-memory socket, plus a simulated remote user:

```ts
import {
  FakeServer,
  FakePeer,
  layerTestCrypto,
} from '@robotina/whatsapp/testing'
```

`FakeServer.make` runs the Noise responder with its own certificate authority
(configure the client with `withConfig({ noiseRootPublicKey: server.rootPublicKey })`),
decodes every stanza the client sends, answers the routine IQs, and offers
`pairDevice`, `completePairing`, `loginSuccess`, `streamError` and friends.
`FakePeer` holds a real Signal identity so tests can exchange encrypted
messages in both directions, `FakeMediaServer` is an in-memory media CDN
served as an `HttpClient` layer, so media uploads and downloads run without
the network too, and `FakeAppState` plays the server side of app-state sync
(collections, snapshots on the fake CDN, the patches a client publishes). The
package's own end-to-end tests are written this way.

## Layout

| Module                                   | Role                                                               |
| ---------------------------------------- | ------------------------------------------------------------------ |
| `Jid`, `BinaryNode`, `BinaryCodec`       | JIDs and the token-compressed binary XML the gateway speaks        |
| `Protobuf`, `Proto`                      | Minimal protobuf wire codec and the WhatsApp message definitions   |
| `Crypto`                                 | X25519, XEdDSA, AES, HMAC, HKDF, PBKDF2 on `@noble/*`              |
| `MediaCrypto`, `Media`                   | Media encryption, the media CDN (upload, download, re-upload)      |
| `HistorySync`                            | History-sync chunks: download, inflate, decode, process            |
| `AppState`, `LtHash`                     | App-state sync: collections, patches, snapshots, the LT-hash       |
| `Noise`, `FrameCodec`                    | Noise XX handshake, transport encryption and frame framing         |
| `SignalSession`, `SenderKey`             | Pure Signal protocol state transitions (1:1 and group)             |
| `SignalRepository`                       | Signal on top of the auth store, with per-address locking          |
| `AuthCreds`, `AuthStore`, `MessageStore` | Credentials, key material and messages, with memory and SQL layers |
| `Login`, `Pairing`, `PreKeys`            | Handshake payloads, QR/pairing-code flows, pre-key upload          |
| `Connection`                             | The live connection: read loop, queries, keep-alive, login         |
| `Messages`, `Groups`                     | Stanza encoding/decoding, device discovery, encryption fan-out     |
| `WhatsAppClient`                         | The facade: events, sending, receipts, pairing codes, logout       |

See [`DESIGN.md`](./DESIGN.md) for the module contracts and protocol notes and
[`AGENTS.md`](./AGENTS.md) for the development conventions.

## Scope

Text messages, reactions, receipts, QR and pairing-code login, groups via
sender keys, media (images, video, audio, documents and stickers in both
directions, including re-upload requests for expired media), history sync
(the chunks the phone sends after linking, and on-demand requests for older
messages), app-state sync (archived, pinned, muted and read chats, saved
contacts, the push name and settings, kept in step with the phone in both
directions) and persistence are implemented and tested end to end against the
simulated gateway. Newsletters, calls and business features are not
implemented yet. The library does no media processing: thumbnails,
dimensions, durations and waveforms are the caller's to supply. In a browser
the media CDN needs an `HttpClient` that goes through a proxy, because `fetch`
cannot set the `Origin` header the CDN expects. The client has not been run
against WhatsApp's production servers; the protocol details follow Baileys and
whatsmeow, which have.
