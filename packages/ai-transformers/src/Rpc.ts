import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'

import {
  CachedFile,
  DecideRequest,
  DecideResponse,
  EmbedRequest,
  EmbedResponse,
  GenerateEvent,
  GenerateRequest,
  ModelSpec,
  ProgressEvent,
  RuntimeInfo,
  TokenizeRequest,
  TokenizeResponse,
} from './Protocol'
import { TransformersConfigSchema } from './TransformersConfig'
import { TransformersError } from './TransformersError'

/**
 * The `TransformersClient` operations as RPCs, for the worker transports. The
 * worker runs `RpcServer` over this group and the page talks to it through
 * `RpcClient`; `TransformersWorker` turns the client back into a
 * `TransformersClient`.
 *
 * `Load` is a stream that emits the progress events of one model, then its
 * `ModelReady`, and then stays open: the model stays resident for as long as
 * the client keeps the stream running, and interrupting it releases the
 * handle. That maps the scoped `TransformersClient.load` onto the request's
 * lifetime.
 */
export class Info extends Rpc.make('Info', {
  success: RuntimeInfo,
  error: TransformersError,
}) {}

/** Every progress event of every model, as long as the stream is kept open. */
export class Progress extends Rpc.make('Progress', {
  success: ProgressEvent,
  error: TransformersError,
  stream: true,
}) {}

export class Load extends Rpc.make('Load', {
  payload: { spec: ModelSpec },
  success: ProgressEvent,
  error: TransformersError,
  stream: true,
}) {}

export class Generate extends Rpc.make('Generate', {
  payload: GenerateRequest,
  success: GenerateEvent,
  error: TransformersError,
  stream: true,
}) {}

export class Embed extends Rpc.make('Embed', {
  payload: EmbedRequest,
  success: EmbedResponse,
  error: TransformersError,
}) {}

export class Tokenize extends Rpc.make('Tokenize', {
  payload: TokenizeRequest,
  success: TokenizeResponse,
  error: TransformersError,
}) {}

export class Decide extends Rpc.make('Decide', {
  payload: DecideRequest,
  success: DecideResponse,
  error: TransformersError,
}) {}

export class IsCached extends Rpc.make('IsCached', {
  payload: { spec: ModelSpec },
  success: Schema.Boolean,
  error: TransformersError,
}) {}

/** The cached files of one model, or of every model when `modelId` is undefined. */
export class CachedFiles extends Rpc.make('CachedFiles', {
  payload: { modelId: Schema.UndefinedOr(Schema.String) },
  success: Schema.Array(CachedFile),
  error: TransformersError,
}) {}

/** Deletes the cached files of one model, or of every model when `modelId` is undefined. */
export class RemoveCached extends Rpc.make('RemoveCached', {
  payload: { modelId: Schema.UndefinedOr(Schema.String) },
  error: TransformersError,
}) {}

export const TransformersRpcs = RpcGroup.make(
  Info,
  Progress,
  Load,
  Generate,
  Embed,
  Tokenize,
  Decide,
  IsCached,
  CachedFiles,
  RemoveCached,
)

/** The configuration the page ships to the worker when it spawns. */
export const InitialMessage = Schema.Struct({
  config: TransformersConfigSchema,
})
