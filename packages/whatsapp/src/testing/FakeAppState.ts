/**
 * The server side of app-state sync, simulated: five collections of
 * encrypted records with their versions and LT-hashes, served to a client
 * through a `FakeServer` and written to by the "phone" (the test) and by the
 * client itself.
 *
 * It answers `<iq xmlns="w:sync:app:state">` queries the way the real server
 * does: a collection asked for with `return_snapshot="true"` gets a snapshot
 * on the fake CDN (`FakeMediaServer`), otherwise the patches after the
 * requested version (`pageSize` of them per reply, with `has_more_patches`
 * when more remain). A patch the client publishes is verified against the
 * server's state and appended when its version is current; a stale version
 * is refused with `<error code="409"/>`.
 *
 * The records are made with the same `AppState` functions the client uses,
 * so a test exercises the real encodings in both directions.
 *
 * @module
 */
import { Effect, Option, Ref, Result } from 'effect'
import { SecureRandom } from 'effect/crypto'

import {
  COLLECTIONS,
  decodePatches,
  emptyState,
  encodePatch,
  expandKey,
  isCollection,
  keyIdToString,
  snapshotMac,
} from '../AppState'
import type {
  Collection,
  Keys,
  LtHashState,
  Mutation,
  MutationKeys,
  PatchInput,
} from '../AppState'
import { allChildren, child, children, node } from '../BinaryNode'
import type { BinaryNode } from '../BinaryNode'
import { randomBytes } from '../Crypto'
import { S_WHATSAPP_NET } from '../Jid'
import { encryptWithKey } from '../MediaCrypto'
import {
  ExternalBlobReference,
  SyncdMutations,
  SyncdOperation,
  SyncdPatch,
  SyncdSnapshot,
} from '../proto/AppState'
import type { SyncdMutation, SyncdRecord } from '../proto/AppState'
import { ProtocolMessageType } from '../proto/Message'
import type { Message } from '../proto/Message'
import type { FakeMediaServer } from './FakeMediaServer'
import type { FakeServer } from './FakeServer'

export interface FakeAppStateOptions {
  /** The account's app-state key, as the phone shares it. */
  readonly key: { readonly id: Uint8Array; readonly keyData: Uint8Array }
  /**
   * Where snapshots and external patches go. Without one a request for a
   * snapshot is answered with every patch from version 0 instead.
   */
  readonly cdn?: FakeMediaServer | undefined
  /** Patches per reply; the rest come with `has_more_patches`. Default: all. */
  readonly pageSize?: number | undefined
}

/** A patch the client published, decoded with the server's keys. */
export interface PublishedPatch {
  readonly name: Collection
  /** The version the patch brought the collection to. */
  readonly version: number
  readonly mutations: ReadonlyArray<Mutation>
}

/** One collection as the server keeps it. */
interface ServerCollection {
  readonly state: LtHashState
  /** Every patch so far, oldest first; `patch.version` is set. */
  readonly patches: ReadonlyArray<SyncdPatch>
  /** The live records by index MAC (base64). */
  readonly live: ReadonlyMap<string, SyncdRecord>
}

export interface FakeAppState {
  /** Answers `w:sync:app:state` queries on `server`. */
  attach(server: FakeServer): Effect.Effect<void>
  /**
   * The phone writes a record: a new patch on the collection. With
   * `external`, the patch's mutations are served from the CDN. Returns the
   * collection's new version.
   */
  write(
    input: PatchInput,
    options?: { readonly external?: boolean | undefined },
  ): Effect.Effect<number>
  /** The version of a collection. */
  version(name: Collection): Effect.Effect<number>
  /** The server's state of a collection: what a device in step with it stores. */
  state(name: Collection): Effect.Effect<LtHashState>
  /** The patches the client published and the server accepted, oldest first. */
  readonly published: Effect.Effect<ReadonlyArray<PublishedPatch>>
  /** The sync requests received, oldest first, as the `<collection>` attributes. */
  readonly requests: Effect.Effect<
    ReadonlyArray<ReadonlyArray<Readonly<Record<string, string>>>>
  >
  /** The `APP_STATE_SYNC_KEY_SHARE` peer message that hands the client the key. */
  readonly keyShare: Message
  /** The store id of the key, as the client keeps it. */
  readonly keyId: string
}

const resultFor = (
  request: BinaryNode,
  content?: ReadonlyArray<BinaryNode>,
): BinaryNode =>
  node(
    'iq',
    { from: S_WHATSAPP_NET, type: 'result', id: request.attrs.id },
    content,
  )

const errorFor = (request: BinaryNode, code: string, text: string) =>
  node('iq', { from: S_WHATSAPP_NET, type: 'error', id: request.attrs.id }, [
    node('error', { code, text }),
  ])

const die = (message: string) =>
  Effect.die(new Error(`FakeAppState: ${message}`))

const emptyCollection = (): ServerCollection => ({
  state: emptyState(),
  patches: [],
  live: new Map(),
})

/** `live` after `mutations`. */
const applyToLive = (
  live: ReadonlyMap<string, SyncdRecord>,
  mutations: ReadonlyArray<SyncdMutation>,
): ReadonlyMap<string, SyncdRecord> => {
  const next = new Map(live)
  for (const mutation of mutations) {
    const record = mutation.record
    const index = record?.index?.blob
    if (record === undefined || index === undefined) continue
    const key = keyIdToString(index)
    if (mutation.operation === SyncdOperation.REMOVE) next.delete(key)
    else next.set(key, record)
  }
  return next
}

interface State {
  readonly key: { readonly id: Uint8Array; readonly keys: MutationKeys }
  readonly keyId: string
  readonly keys: Keys
  readonly collections: Ref.Ref<ReadonlyMap<Collection, ServerCollection>>
  readonly published: Ref.Ref<ReadonlyArray<PublishedPatch>>
  readonly requests: Ref.Ref<
    ReadonlyArray<ReadonlyArray<Readonly<Record<string, string>>>>
  >
  readonly blobs: Ref.Ref<number>
  readonly cdn: FakeMediaServer | undefined
  readonly pageSize: number | undefined
}

const collectionOf = (state: State, name: Collection) =>
  Ref.get(state.collections).pipe(
    Effect.map(all => all.get(name) ?? emptyCollection()),
  )

const setCollection = (
  state: State,
  name: Collection,
  collection: ServerCollection,
) => Ref.update(state.collections, all => new Map(all).set(name, collection))

/** Puts `plaintext` on the CDN as an app-state blob and returns its reference. */
const putBlob = Effect.fnUntraced(function* (
  state: State,
  cdn: FakeMediaServer,
  plaintext: Uint8Array,
) {
  const mediaKey = yield* randomBytes(32)
  const blob = encryptWithKey(plaintext, mediaKey, 'app-state')
  const n = yield* Ref.updateAndGet(state.blobs, count => count + 1)
  const directPath = `/v/app-state/${n}?ccb=11-4`
  yield* cdn.put(directPath, blob.data)
  return {
    mediaKey,
    directPath,
    fileSha256: blob.fileSha256,
    fileEncSha256: blob.fileEncSha256,
    fileSizeBytes: BigInt(blob.fileLength),
  } satisfies ExternalBlobReference
})

const write = Effect.fnUntraced(function* (
  state: State,
  input: PatchInput,
  options: { readonly external?: boolean | undefined } = {},
) {
  const current = yield* collectionOf(state, input.collection)
  const iv = yield* randomBytes(16)
  const encoded = encodePatch(input, state.key, current.state, iv)
  const mutations = encoded.patch.mutations ?? []
  let patch = encoded.patch
  if (options.external === true) {
    if (state.cdn === undefined) {
      return yield* die('external patches need a cdn')
    }
    const reference = yield* putBlob(
      state,
      state.cdn,
      SyncdMutations.encode({ mutations }),
    )
    const { mutations: _, ...rest } = patch
    patch = { ...rest, externalMutations: reference }
  }
  yield* setCollection(state, input.collection, {
    state: encoded.state,
    patches: [...current.patches, patch],
    live: applyToLive(current.live, mutations),
  })
  return encoded.state.version
})

/** The reply for one requested collection. */
const serveCollection = Effect.fnUntraced(function* (
  state: State,
  request: BinaryNode,
) {
  const name = request.attrs.name ?? ''
  if (!isCollection(name)) {
    return node('collection', { name, version: '0' }, [
      node('error', { code: '404', text: 'unknown collection' }),
    ])
  }
  const collection = yield* collectionOf(state, name)
  const version = Number(request.attrs.version ?? '0')
  const wantsSnapshot = request.attrs.return_snapshot === 'true'
  if (wantsSnapshot && state.cdn !== undefined) {
    const snapshot = SyncdSnapshot.encode({
      version: { version: BigInt(collection.state.version) },
      records: [...collection.live.values()],
      mac: snapshotMac(
        collection.state.hash,
        collection.state.version,
        name,
        state.key.keys.snapshotMacKey,
      ),
      keyId: { id: state.key.id },
    })
    const reference = yield* putBlob(state, state.cdn, snapshot)
    return node(
      'collection',
      { name, version: String(collection.state.version) },
      [node('snapshot', {}, ExternalBlobReference.encode(reference))],
    )
  }
  const since = wantsSnapshot ? 0 : version
  const newer = collection.patches.filter(
    patch => Number(patch.version?.version ?? 0n) > since,
  )
  const page =
    state.pageSize === undefined ? newer : newer.slice(0, state.pageSize)
  const served = page[page.length - 1]
  return node(
    'collection',
    {
      name,
      version: String(
        served === undefined
          ? collection.state.version
          : Number(served.version!.version),
      ),
      has_more_patches: String(page.length < newer.length),
    },
    page.length === 0
      ? []
      : [
          node(
            'patches',
            {},
            page.map(patch => node('patch', {}, SyncdPatch.encode(patch))),
          ),
        ],
  )
})

/** A patch the client published for one collection. */
const acceptPatch = Effect.fnUntraced(function* (
  state: State,
  request: BinaryNode,
  collectionNode: BinaryNode,
  patchNode: BinaryNode,
) {
  const name = collectionNode.attrs.name ?? ''
  if (!isCollection(name)) return errorFor(request, '404', 'unknown collection')
  if (!(patchNode.content instanceof Uint8Array)) {
    return errorFor(request, '400', 'patch without content')
  }
  const decoded = SyncdPatch.decode(patchNode.content)
  if (Result.isFailure(decoded)) {
    return errorFor(request, '400', 'patch does not decode')
  }
  const collection = yield* collectionOf(state, name)
  if (
    Number(collectionNode.attrs.version ?? '-1') !== collection.state.version
  ) {
    return errorFor(request, '409', 'conflict')
  }
  const patch = decoded.success
  const applied = decodePatches(
    name,
    [{ patch, mutations: patch.mutations ?? [] }],
    collection.state,
    state.keys,
  )
  if (Result.isFailure(applied)) {
    return errorFor(request, '400', applied.failure.message)
  }
  const versioned = {
    ...patch,
    version: { version: BigInt(applied.success.state.version) },
  }
  yield* setCollection(state, name, {
    state: applied.success.state,
    patches: [...collection.patches, versioned],
    live: applyToLive(collection.live, patch.mutations ?? []),
  })
  yield* Ref.update(state.published, all => [
    ...all,
    {
      name,
      version: applied.success.state.version,
      mutations: applied.success.mutations,
    },
  ])
  return resultFor(request, [
    node('sync', {}, [
      node('collection', {
        name,
        version: String(applied.success.state.version),
      }),
    ]),
  ])
})

const handle = Effect.fnUntraced(function* (state: State, request: BinaryNode) {
  const sync = child(request, 'sync')
  if (Option.isNone(sync)) return errorFor(request, '400', 'no sync')
  const collections = children(sync.value, 'collection')
  yield* Ref.update(state.requests, all => [
    ...all,
    collections.map(collection => collection.attrs),
  ])
  const first = collections[0]
  const patch = first === undefined ? Option.none() : child(first, 'patch')
  if (first !== undefined && Option.isSome(patch)) {
    return yield* acceptPatch(state, request, first, patch.value)
  }
  const replies = yield* Effect.forEach(collections, collection =>
    serveCollection(state, collection),
  )
  return resultFor(request, [node('sync', {}, replies)])
})

const isSyncQuery = (stanza: BinaryNode): boolean =>
  stanza.tag === 'iq' &&
  stanza.attrs.xmlns === 'w:sync:app:state' &&
  allChildren(stanza).some(c => c.tag === 'sync')

/** Starts a fake app-state server; attach it to a `FakeServer` to serve a client. */
export const make = Effect.fn('FakeAppState.make')(function* (
  options: FakeAppStateOptions,
): Effect.fn.Return<FakeAppState, never, SecureRandom.SecureRandom> {
  const crypto = yield* SecureRandom.SecureRandom
  const keyId = keyIdToString(options.key.id)
  const keys = expandKey(options.key.keyData)
  const state: State = {
    key: { id: options.key.id, keys },
    keyId,
    keys: new Map([[keyId, keys]]),
    collections: yield* Ref.make<ReadonlyMap<Collection, ServerCollection>>(
      new Map(COLLECTIONS.map(name => [name, emptyCollection()])),
    ),
    published: yield* Ref.make<ReadonlyArray<PublishedPatch>>([]),
    requests: yield* Ref.make<
      ReadonlyArray<ReadonlyArray<Readonly<Record<string, string>>>>
    >([]),
    blobs: yield* Ref.make(0),
    cdn: options.cdn,
    pageSize: options.pageSize,
  }
  const withCrypto = <A, E>(
    self: Effect.Effect<A, E, SecureRandom.SecureRandom>,
  ) => Effect.provideService(self, SecureRandom.SecureRandom, crypto)
  return {
    attach: server =>
      server.handle(isSyncQuery, request =>
        withCrypto(handle(state, request)).pipe(Effect.map(Option.some)),
      ),
    write: (input, writeOptions) =>
      withCrypto(write(state, input, writeOptions)),
    version: name =>
      collectionOf(state, name).pipe(
        Effect.map(collection => collection.state.version),
      ),
    state: name =>
      collectionOf(state, name).pipe(
        Effect.map(collection => collection.state),
      ),
    published: Ref.get(state.published),
    requests: Ref.get(state.requests),
    keyShare: {
      protocolMessage: {
        type: ProtocolMessageType.APP_STATE_SYNC_KEY_SHARE,
        appStateSyncKeyShare: {
          keys: [
            {
              keyId: { keyId: options.key.id },
              keyData: {
                keyData: options.key.keyData,
                fingerprint: { rawId: 1, currentIndex: 0, deviceIndexes: [0] },
                timestamp: 1_700_000_000_000n,
              },
            },
          ],
        },
      },
    },
    keyId,
  }
})
