import { Effect } from 'effect'
import type { Scope } from 'effect'

import type { ModelSpec } from '../Protocol'
import type { TransformersClientService } from '../TransformersClient'

/**
 * Keeps a model resident for the lifetime of the current scope by holding a
 * `TransformersClient.load` handle in a background fiber. The load starts at
 * once, so building a provider layer begins the download. A failure is logged
 * at debug level and otherwise ignored: the request that needs the model
 * reports the real error through its own error channel.
 */
export const hold = (
  client: TransformersClientService,
  spec: ModelSpec,
): Effect.Effect<void, never, Scope.Scope> =>
  client.load(spec).pipe(
    Effect.andThen(Effect.never),
    Effect.scoped,
    Effect.catchCause(cause =>
      Effect.logDebug('model residency load failed', cause),
    ),
    Effect.forkScoped,
    Effect.asVoid,
  )
