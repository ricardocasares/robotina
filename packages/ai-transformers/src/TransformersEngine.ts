import {
  Cause,
  Duration,
  Effect,
  Equal,
  Hash,
  Layer,
  PubSub,
  Queue,
  RcMap,
  Ref,
  Scope,
  Stream,
} from 'effect'

import { modelKey } from './Protocol'
import type {
  DecideRequest,
  EmbedRequest,
  GenerateEvent,
  GenerateRequest,
  ModelSpec,
  ProgressEvent,
  TokenizeRequest,
} from './Protocol'
import { TransformersClient } from './TransformersClient'
import type { TransformersClientService } from './TransformersClient'
import { TransformersConfig } from './TransformersConfig'
import { transformersError } from './TransformersError'
import type { TransformersError } from './TransformersError'
import {
  isCached as checkCached,
  removeCached as evictCached,
  cachedFiles as listCached,
} from './internal/engine/cache'
import { decide as runDecide } from './internal/engine/decide'
import { embed as runEmbed } from './internal/engine/embed'
import { applyConfig, probeRuntime } from './internal/engine/env'
import { generate as runGenerate } from './internal/engine/generate'
import type { EventQueue } from './internal/engine/generate'
import { load as loadModel } from './internal/engine/loader'
import type {
  Decision,
  Embedding,
  Generative,
  LoadContext,
  Loaded,
} from './internal/engine/loader'
import { tokenize as runTokenize } from './internal/engine/tokenize'

/**
 * `TransformersClient` backed by Transformers.js in the current thread (the
 * page, a dedicated worker or a service worker). It is the engine every
 * transport ends in: `TransformersWorkerRunner` serves this layer inside the
 * worker.
 *
 * Building the layer writes `TransformersConfig` onto the library's `env`,
 * probes WebGPU once and sets up the progress broadcast and the map of
 * resident models; it never fails, every failure belongs to the operation
 * that caused it. Models are keyed by `modelKey(spec)`: concurrent loads of
 * one key share a single load, a failed load fails every waiter and is
 * forgotten, and sessions are disposed once the last handle is released and
 * `TransformersConfig.modelIdleTimeToLiveMillis` has passed.
 *
 * Every successful `load` publishes a `ModelReady` for its model on
 * `progress` before it returns, also when the model was already resident
 * (then without file events); a load triggered by `generate`, `embed`,
 * `tokenize` or `decide` publishes one when it completes. A failed load
 * publishes `ModelFailed`.
 *
 * The cache operations (`isCached`, `cachedFiles`, `removeCached`) read and
 * delete the model files in the Cache API named by the configuration; see
 * `internal/engine/cache.ts`.
 *
 * ```ts
 * program.pipe(Effect.provide(TransformersEngine.layer))
 * ```
 *
 * @module
 */

/** `ModelSpec` with value equality on `modelKey`, as the `RcMap` key. */
class SpecKey implements Equal.Equal {
  readonly key: string

  constructor(readonly spec: ModelSpec) {
    this.key = modelKey(spec)
  }

  [Equal.symbol](that: Equal.Equal): boolean {
    return that instanceof SpecKey && that.key === this.key
  }

  [Hash.symbol](): number {
    return Hash.string(this.key)
  }
}

/**
 * A resident model. `unannounced` is set until some request has published
 * the load's `ModelReady`, so a load triggered by `generate`, `embed`,
 * `tokenize` or `decide` still ends with one.
 */
interface Resident {
  readonly loaded: Loaded
  readonly unannounced: Ref.Ref<boolean>
}

type Models = RcMap.RcMap<SpecKey, Resident, TransformersError>

const wrongTask = (loaded: Loaded, operation: string): TransformersError =>
  transformersError('UnsupportedModel', {
    modelId: loaded.info.modelId,
    detail: `a ${loaded.info.task} model cannot ${operation}`,
  })

const generative = (
  loaded: Loaded,
): Effect.Effect<Generative, TransformersError> =>
  loaded._tag === 'Generative'
    ? Effect.succeed(loaded)
    : Effect.fail(wrongTask(loaded, 'generate text'))

const embedding = (
  loaded: Loaded,
): Effect.Effect<Embedding, TransformersError> =>
  loaded._tag === 'Embedding'
    ? Effect.succeed(loaded)
    : Effect.fail(wrongTask(loaded, 'embed text'))

const decision = (
  loaded: Loaded,
): Effect.Effect<Decision, TransformersError> =>
  loaded._tag === 'Decision'
    ? Effect.succeed(loaded)
    : Effect.fail(wrongTask(loaded, 'answer decisions'))

/** What the operations of one engine share. */
interface Engine {
  readonly models: Models
  readonly progress: PubSub.PubSub<ProgressEvent>
}

const announce = (engine: Engine, loaded: Loaded): Effect.Effect<void> =>
  PubSub.publish(engine.progress, {
    _tag: 'ModelReady',
    modelId: loaded.info.modelId,
    info: loaded.info,
  }).pipe(Effect.asVoid)

/**
 * A handle on the model for the current scope. `ModelReady` is published
 * for every `load` (`always`), and otherwise once per actual load.
 */
const acquire = (
  engine: Engine,
  spec: ModelSpec,
  always: boolean,
): Effect.Effect<Loaded, TransformersError, Scope.Scope> =>
  RcMap.get(engine.models, new SpecKey(spec)).pipe(
    Effect.tap(resident =>
      Ref.getAndSet(resident.unannounced, false).pipe(
        Effect.flatMap(fresh =>
          fresh || always ? announce(engine, resident.loaded) : Effect.void,
        ),
      ),
    ),
    Effect.map(resident => resident.loaded),
  )

/**
 * One generation as the producer of `Stream.callback`: acquires a handle,
 * waits for the model's permit and runs the generation, all in a scope of
 * its own so the handle is released only after the model has stopped.
 */
const produce = (
  engine: Engine,
  request: GenerateRequest,
  queue: EventQueue,
): Effect.Effect<void> =>
  acquire(engine, request.model, false).pipe(
    Effect.flatMap(generative),
    Effect.flatMap(loaded =>
      loaded.semaphore.withPermits(1)(runGenerate(loaded, request, queue)),
    ),
    Effect.scoped,
    Effect.catch(error => Queue.fail(queue, error)),
    // A bug must still end the stream instead of leaving the consumer waiting.
    Effect.catchDefect(defect => Queue.failCause(queue, Cause.die(defect))),
  )

const resident = (
  spec: ModelSpec,
  context: LoadContext,
): Effect.Effect<Resident, TransformersError, Scope.Scope> =>
  loadModel(spec, context).pipe(
    Effect.flatMap(loaded =>
      Effect.map(Ref.make(true), unannounced => ({ loaded, unannounced })),
    ),
  )

/**
 * Builds the engine in the current scope; closing the scope disposes every
 * resident model. Prefer `layer` unless the client is needed as a value.
 */
export const make: Effect.Effect<
  TransformersClientService,
  never,
  Scope.Scope
> = Effect.gen(function* () {
  const config = yield* TransformersConfig
  applyConfig(config)
  const runtime = yield* probeRuntime
  const progress = yield* PubSub.unbounded<ProgressEvent>()
  yield* Effect.addFinalizer(() => PubSub.shutdown(progress))
  const context: LoadContext = { config, runtime, progress }

  const ttl = config.modelIdleTimeToLiveMillis
  const models: Models = yield* RcMap.make({
    // A failed load is dropped from the map so the next request retries it.
    lookup: (key: SpecKey) =>
      resident(key.spec, context).pipe(
        Effect.tapError(() => RcMap.invalidate(models, key)),
      ),
    ...(ttl === undefined ? {} : { idleTimeToLive: Duration.millis(ttl) }),
  })
  const engine: Engine = { models, progress }

  return TransformersClient.of({
    info: Effect.succeed(runtime),
    progress: PubSub.subscribe(progress).pipe(
      Effect.map(Stream.fromSubscription),
    ),
    load: spec =>
      acquire(engine, spec, true).pipe(Effect.map(loaded => loaded.info)),
    generate: (
      request: GenerateRequest,
    ): Stream.Stream<GenerateEvent, TransformersError> =>
      Stream.callback<GenerateEvent, TransformersError>(queue =>
        produce(engine, request, queue),
      ),
    embed: (request: EmbedRequest) =>
      acquire(engine, request.model, false).pipe(
        Effect.flatMap(embedding),
        Effect.flatMap(loaded => runEmbed(loaded, request)),
        Effect.scoped,
      ),
    tokenize: (request: TokenizeRequest) =>
      acquire(engine, request.model, false).pipe(
        Effect.flatMap(loaded => runTokenize(loaded, request)),
        Effect.scoped,
      ),
    decide: (request: DecideRequest) =>
      acquire(engine, request.model, false).pipe(
        Effect.flatMap(decision),
        Effect.flatMap(loaded =>
          loaded.semaphore.withPermits(1)(runDecide(loaded, request)),
        ),
        Effect.scoped,
      ),
    isCached: spec => checkCached(spec, context),
    cachedFiles: modelId => listCached(config, modelId),
    removeCached: modelId => evictCached(config, modelId),
  })
})

/**
 * The in-process engine as a layer. Configure it by providing
 * `TransformersConfig` below it (`TransformersConfig.layer({ ... })`).
 */
export const layer: Layer.Layer<TransformersClient> = Layer.effect(
  TransformersClient,
  make,
)
