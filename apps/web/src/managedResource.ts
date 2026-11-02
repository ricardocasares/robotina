import { Effect, Option, Predicate, Schema } from 'effect'
import { ManagedResource } from 'foldkit'

import { TransformersError } from '@robotina/ai-transformers'

import { Engine, EngineState, acquire as acquireEngine } from './ai/engine'
import { isOwned, maybeLockRequirements } from './domain/ownership'
import { maybeRequirements } from './domain/session'
import { Message } from './message'
import type { Model } from './model'
import { Database, acquire as acquireDatabase } from './whatsapp/database'
import { Session, acquire as acquireSession } from './whatsapp/session'
import {
  TabLock,
  TabLockHeld,
  acquire as acquireTabLock,
} from './whatsapp/tabLock'

/** Why the engine could not start, for the status line: the provider's own message when it is a `TransformersError`. */
export const describeStartFailure = (error: unknown): string =>
  error instanceof TransformersError ? error.message : String(error)

/** Why a resource could not be acquired, in its own words when it has any. */
export const describeFailure = (error: unknown): string =>
  Predicate.hasProperty(error, 'message') && Predicate.isString(error.message)
    ? error.message
    : String(error)

/**
 * The app's Managed Resources:
 *
 * - `engine`, keyed on `model.engine`: asked for while the engine is
 *   `Starting` or `Ready`, released while it has `Failed`. `acquire` builds
 *   the engine layer in the resource scope, so its finalizers (the worker)
 *   run when the scope closes and `release` has nothing to do. Setting
 *   `Starting` again after a failure re-acquires it.
 * - `tabLock`: asked for in every ownership state but `TakingOver` and
 *   `Failed` (`maybeLockRequirements`), so it is acquired at boot. Another
 *   tab holding it is `DeniedTabLock`, not a failure.
 * - `database`: wanted while this tab owns Robotina, so it is acquired once
 *   the tab lock is granted and released when another tab takes over.
 * - `session`, keyed on the attempt in `model.session` and wanted only
 *   while this tab owns Robotina: a new attempt releases the connection and
 *   dials again; states that want no connection release it.
 */
export const managedResources = ManagedResource.make<Model, Message>()(
  entry => ({
    tabLock: entry(Schema.Option(Schema.Null), {
      resource: TabLock,
      modelToMaybeRequirements: model => maybeLockRequirements(model.ownership),
      acquire: () => acquireTabLock,
      release: () => Effect.void,
      onAcquired: ({ since }) => Message.GrantedTabLock({ since }),
      onReleased: () => Message.ReleasedTabLock(),
      onAcquireError: error =>
        error instanceof TabLockHeld
          ? Message.DeniedTabLock()
          : Message.FailedRequestTabLock({ reason: describeFailure(error) }),
    }),
    engine: entry(Schema.Option(Schema.Null), {
      resource: Engine,
      modelToMaybeRequirements: model =>
        EngineState.match(model.engine, {
          Starting: () => Option.some(null),
          Ready: () => Option.some(null),
          Failed: () => Option.none(),
        }),
      acquire: () => acquireEngine,
      release: () => Effect.void,
      onAcquired: ({ runtime }) => Message.StartedEngine({ runtime }),
      onReleased: () => Message.StoppedEngine(),
      onAcquireError: error =>
        Message.FailedStartEngine({ reason: describeStartFailure(error) }),
    }),
    database: entry(Schema.Option(Schema.Null), {
      resource: Database,
      modelToMaybeRequirements: model =>
        isOwned(model.ownership) ? Option.some(null) : Option.none(),
      acquire: () => acquireDatabase,
      release: () => Effect.void,
      onAcquired: ({ link }) => Message.StartedDatabase({ link }),
      onReleased: () => Message.StoppedDatabase(),
      onAcquireError: error =>
        Message.FailedStartDatabase({ reason: describeFailure(error) }),
    }),
    session: entry(Schema.Option(Schema.Struct({ attempt: Schema.Int })), {
      resource: Session,
      modelToMaybeRequirements: model =>
        isOwned(model.ownership)
          ? maybeRequirements(model.session)
          : Option.none(),
      acquire: () => acquireSession,
      release: () => Effect.void,
      onAcquired: ({ snapshot }) => Message.StartedSession({ snapshot }),
      onReleased: () => Message.StoppedSession(),
      onAcquireError: error =>
        Message.FailedStartSession({ reason: describeFailure(error) }),
    }),
  }),
)
