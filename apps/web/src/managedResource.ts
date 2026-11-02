import { Effect, Option, Predicate, Schema } from 'effect'
import { ManagedResource } from 'foldkit'

import { TransformersError } from '@robotina/ai-transformers'

import { Engine, EngineState, acquire as acquireEngine } from './ai/engine'
import { maybeRequirements } from './domain/session'
import { Message } from './message'
import type { Model } from './model'
import { Database, acquire as acquireDatabase } from './whatsapp/database'
import { Session, acquire as acquireSession } from './whatsapp/session'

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
 * - `database`: always wanted, so it is acquired at boot and never released.
 * - `session`, keyed on the attempt in `model.session`: a new attempt
 *   releases the connection and dials again; states that want no
 *   connection release it.
 */
export const managedResources = ManagedResource.make<Model, Message>()(
  entry => ({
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
      modelToMaybeRequirements: () => Option.some(null),
      acquire: () => acquireDatabase,
      release: () => Effect.void,
      onAcquired: ({ link }) => Message.StartedDatabase({ link }),
      onReleased: () => Message.StoppedDatabase(),
      onAcquireError: error =>
        Message.FailedStartDatabase({ reason: describeFailure(error) }),
    }),
    session: entry(Schema.Option(Schema.Struct({ attempt: Schema.Int })), {
      resource: Session,
      modelToMaybeRequirements: model => maybeRequirements(model.session),
      acquire: () => acquireSession,
      release: () => Effect.void,
      onAcquired: ({ snapshot }) => Message.StartedSession({ snapshot }),
      onReleased: () => Message.StoppedSession(),
      onAcquireError: error =>
        Message.FailedStartSession({ reason: describeFailure(error) }),
    }),
  }),
)
