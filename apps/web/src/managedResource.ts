import { Effect, Option, Schema } from 'effect'
import { ManagedResource } from 'foldkit'

import { TransformersError } from '@robotina/ai-transformers'

import { Engine, EngineState, acquire as acquireEngine } from './ai/engine'
import { Message } from './message'
import type { Model } from './model'

/** Why the engine could not start, for the status line: the provider's own message when it is a `TransformersError`. */
export const describeStartFailure = (error: unknown): string =>
  error instanceof TransformersError ? error.message : String(error)

/**
 * The engine, as a Foldkit Managed Resource keyed on `model.engine`: asked for
 * while the engine is `Starting` or `Ready`, released while it has `Failed`.
 * `acquire` builds the engine layer in the resource scope, so its finalizers
 * (the worker) run when the scope closes and `release` has nothing to do.
 * Setting `Starting` again after a failure re-acquires it.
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
  }),
)
