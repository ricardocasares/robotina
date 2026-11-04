import { Context, Effect, Layer, Option, Schema } from 'effect'
import type { Scope } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'
import { ManagedResource } from 'foldkit'
import { defineTaggedUnion } from 'foldkit/schema'

import { PgliteClient } from '@effect/sql-pglite'
import { AuthStore, MessageStore } from '@robotina/whatsapp'
import type {
  AuthCreds,
  AuthStoreError,
  MessageStoreError,
} from '@robotina/whatsapp'

import {
  ClassificationStore,
  type ClassificationStoreError,
  type ClassificationStoreService,
} from '../classification/store'
import { Link, toMe } from '../domain/session'
import {
  SettingsStore,
  type SettingsStoreError,
  type SettingsStoreService,
} from '../settings/store'
import {
  ChatStore,
  type ChatStoreError,
  type ChatStoreService,
} from './chatStore'
import { type TabLockError, databaseLock } from './tabLock'

/**
 * The browser's database: PGlite persisted in IndexedDB, with the client's
 * credential and message stores and the app's own chat store on top. It is
 * a Managed Resource held for as long as Robotina runs in this tab (from
 * boot, unless another tab runs it), and the session resource builds its
 * client over the same instances through the shared `memoMap`, which
 * reference-counts what it builds: the database survives every
 * reconnection because this resource keeps holding it.
 */

const DATA_DIR = 'idb://robotina'

/** Shared by the database and session resources, so both see one database. */
export const memoMap: Layer.MemoMap = Layer.makeMemoMapUnsafe()

/**
 * Strict durability on purpose: with `relaxedDurability` PGlite 0.5 flushes to
 * IndexedDB after the query returns and a close or reload can lose what was
 * just written, which for credentials means pairing again.
 *
 * The database lock is built first and so released last: PGlite opens only
 * once no other PGlite (another tab's, or this page's previous one still
 * closing) is open on the directory, and has closed before the next may.
 */
const sqlClient = PgliteClient.layer({ dataDir: DATA_DIR }).pipe(
  Layer.provide(databaseLock),
)

export type DatabaseError =
  | SqlError
  | AuthStoreError
  | MessageStoreError
  | ChatStoreError
  | ClassificationStoreError
  | SettingsStoreError
  | TabLockError

/** The five stores over one PGlite client. */
export const layer: Layer.Layer<
  AuthStore | MessageStore | ChatStore | ClassificationStore | SettingsStore,
  DatabaseError
> = Layer.mergeAll(
  AuthStore.layerSql,
  MessageStore.layerSql,
  ChatStore.layerSql,
  ClassificationStore.layerSql,
  SettingsStore.layerSql,
).pipe(Layer.provide(sqlClient))

export type Database = Readonly<{
  auth: AuthStore['Service']
  messages: MessageStore['Service']
  chats: ChatStoreService
  classification: ClassificationStoreService
  settings: SettingsStoreService
  /** Whether the stored credentials belong to a linked account, read once while acquiring. */
  link: Link
}>

/**
 * Linked when the credentials name an account: that is what the client itself
 * logs in with, so the two decisions agree. A pairing-code request also sets
 * `me` before the phone has confirmed; the login then fails with a logged-out
 * code and the root clears the credentials.
 */
const linkOf = (maybeCreds: Option.Option<AuthCreds>): Link =>
  Option.match(maybeCreds, {
    onNone: () => Link.Unlinked(),
    onSome: creds =>
      creds.me === undefined
        ? Link.Unlinked()
        : Link.Linked({ me: toMe(creds.me) }),
  })

/** Builds the stores in the resource scope through the memo map, reads whether the browser is linked and, in the background, makes the messages stored before search existed findable. */
export const acquire: Effect.Effect<Database, DatabaseError, Scope.Scope> =
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const context = yield* Layer.buildWithMemoMap(layer, memoMap, scope)
    const auth = Context.get(context, AuthStore)
    const messages = Context.get(context, MessageStore)
    const chats = Context.get(context, ChatStore)
    const classification = Context.get(context, ClassificationStore)
    const settings = Context.get(context, SettingsStore)
    const maybeCreds = yield* auth.creds

    yield* messages.backfillText.pipe(
      Effect.catchTag('MessageStoreError', error =>
        Effect.logWarning('the stored messages could not be indexed').pipe(
          Effect.annotateLogs({ reason: error.reason }),
        ),
      ),
      Effect.forkIn(scope),
    )

    return {
      auth,
      messages,
      chats,
      classification,
      settings,
      link: linkOf(maybeCreds),
    }
  })

export const Database = ManagedResource.tag<Database>()('Database')

/** The requirement a Command or Subscription that calls `Database.get` carries. */
export type DatabaseService = ManagedResource.ServiceOf<typeof Database>

/** The lifecycle the root Model keeps for the Managed Resource. `Starting` is also where it rests while Robotina runs in another tab. */
export const DatabaseState = defineTaggedUnion({
  Starting: {},
  Ready: { link: Link },
  Failed: { reason: Schema.String },
})
export type DatabaseState = typeof DatabaseState.Type

export const linkOfState = (state: DatabaseState): Link =>
  DatabaseState.matchOrElse<Link>(state, { Ready: ({ link }) => link }, () =>
    Link.Unlinked(),
  )
