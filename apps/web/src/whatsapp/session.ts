import {
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Scope,
  SubscriptionRef,
} from 'effect'
import { FetchHttpClient, HttpClient } from 'effect/http'
import { ManagedResource } from 'foldkit'

import { BrowserCrypto, BrowserSocket } from '@effect/platform-browser'
import { AuthStore, WebVersion, WhatsAppClient } from '@robotina/whatsapp'
import type { ConnectionError } from '@robotina/whatsapp'

import { ClassificationStore } from '../classification/store'
import { type ConnectionSnapshot, fromConnectionState } from '../domain/session'
import { ChatStore } from './chatStore'
import { type DatabaseError, layer as database, memoMap } from './database'
import * as Projector from './projector'

/**
 * One connection to WhatsApp as a Managed Resource keyed on the session's
 * attempt: acquiring it dials the gateway and runs the Noise handshake over
 * the browser WebSocket, and a new attempt releases the old connection
 * (closing its socket) before dialing again. The client is built over the
 * database the `database` resource already holds, through the shared memo
 * map, and the projector that folds its events into the `ChatStore` is
 * forked beside it. Both live in a scope of their own inside the resource
 * scope, so an unlink can stop them (`shutdown`) before it wipes the stores.
 */

/**
 * The media CDN answers a browser's preflight without allowing the `b3` and
 * `traceparent` headers the HTTP client adds for tracing, so the history
 * blobs the phone sends after linking only download with propagation off.
 * The switch is a fiber reference read when a request runs, so every
 * request the client makes is wrapped rather than the layer being built
 * with it.
 */
const httpClient: Layer.Layer<HttpClient.HttpClient> = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, client =>
    HttpClient.transform(client, effect =>
      Effect.provideService(effect, HttpClient.TracerPropagationEnabled, false),
    ),
  ),
).pipe(Layer.provide(FetchHttpClient.layer))

/**
 * The client advertises the current WhatsApp Web version, read on every
 * attempt. WhatsApp's site sends no CORS headers, so a page cannot read it
 * from the service worker the way the CLI does; it reads the version list on
 * jsDelivr instead, and falls back to the library default when that fails.
 */
const clientLayer = WhatsAppClient.layerWebSocket.pipe(
  Layer.provide(WebVersion.layerVersionList),
  Layer.provide(database),
  Layer.provide(BrowserSocket.layerWebSocketConstructor),
  Layer.provide(httpClient),
  Layer.provide(BrowserCrypto.layerSecureRandom),
)

/** How long `shutdown` lets the projector fold what the closed connection delivered before it stops it. */
const PROJECTOR_DRAIN_TIMEOUT = Duration.seconds(10)

export type Session = Readonly<{
  client: WhatsAppClient['Service']
  /** The connection's state when acquiring finished. */
  snapshot: ConnectionSnapshot
  /**
   * Stops the client before the resource is released: it waits (bounded)
   * for the projector to fold the last event of a connection that has
   * closed, then closes the client's scope, which ends the connection and
   * every fiber the client runs (history downloads, app-state syncs). Once
   * it returns nothing of this connection writes to the stores. Releasing
   * the resource afterwards has nothing left to close.
   */
  shutdown: Effect.Effect<void>
}>

export const acquire: Effect.Effect<
  Session,
  ConnectionError | DatabaseError,
  Scope.Scope
> = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const databaseContext = yield* Layer.buildWithMemoMap(
    database,
    memoMap,
    scope,
  )
  const clientScope = yield* Scope.fork(scope)
  const clientContext = yield* Layer.buildWithMemoMap(
    clientLayer,
    memoMap,
    clientScope,
  )
  const client = Context.get(clientContext, WhatsAppClient)
  const chats = Context.get(databaseContext, ChatStore)
  const auth = Context.get(databaseContext, AuthStore)
  const classification = Context.get(databaseContext, ClassificationStore)

  const projector = yield* Effect.forkIn(
    Projector.run(client, chats, auth, classification),
    clientScope,
  )

  const shutdown = Fiber.join(projector).pipe(
    Effect.timeoutOption(PROJECTOR_DRAIN_TIMEOUT),
    Effect.andThen(Scope.close(clientScope, Exit.void)),
  )

  const state = yield* SubscriptionRef.get(client.state)

  return { client, snapshot: fromConnectionState(state), shutdown }
})

export const Session = ManagedResource.tag<Session>()('Session')

/** The requirement a Command or Subscription that calls `Session.get` carries. */
export type SessionService = ManagedResource.ServiceOf<typeof Session>
