/**
 * App-state sync: how every device of an account keeps the same chat settings
 * (archived, pinned, muted, read), saved contacts, the user's own push name
 * and a few account settings, and how a companion both follows and makes
 * changes.
 *
 * Everything here is a plain synchronous function over values; the client
 * does the storing, querying and downloading. Wire facts follow Baileys
 * (`Utils/chat-utils.ts`, `Socket/chats.ts`) and WhatsApp Web, written from
 * scratch:
 *
 * - The state is five **collections** ({@link COLLECTIONS}), each a set of
 *   records keyed by an **index** (a JSON array such as
 *   `["archive", "<jid>"]`) with a `SyncActionValue` as value, versioned by
 *   an integer. A device fetches a collection with
 *   `<iq type="set" xmlns="w:sync:app:state"><sync><collection name version
 *   return_snapshot/></sync></iq>` ({@link syncQuery}) and gets back the
 *   patches after its version, or a snapshot of the whole collection when it
 *   asked for one or is too far behind ({@link parseSyncReply}). It publishes
 *   a change as a one-mutation patch with the same IQ ({@link patchQuery}).
 * - Records are encrypted and authenticated with the account's **app-state
 *   keys**, 32 bytes each, which the phone hands a companion in an
 *   `APP_STATE_SYNC_KEY_SHARE` peer message ({@link keyShareOf}) and can be
 *   asked for again ({@link keyRequest}). A key expands with HKDF into five
 *   ({@link expandKey}): the index MAC key, the value encryption key (AES-256
 *   CBC, random IV in front), the value MAC key (HMAC-SHA512 truncated to 32
 *   bytes over `op ‖ keyId ‖ ciphertext ‖ u64be(len(op ‖ keyId))`), the
 *   snapshot MAC key and the patch MAC key (both HMAC-SHA256).
 * - A collection's integrity is an **LT-hash** (`LtHash.ts`) over the value
 *   MACs of its live records, kept in {@link LtHashState} together with the
 *   version and the value MAC of each live index, so a `REMOVE` can subtract
 *   the value it replaces. Every patch carries the MAC of the hash after it
 *   (`snapshotMac`, over `hash ‖ u64be(version) ‖ name`) and the MAC of the
 *   patch itself (`patchMac`, over `snapshotMac ‖ valueMacs… ‖ u64be(version)
 *   ‖ name`); a snapshot carries the former as `mac`. Decoding verifies all of
 *   them ({@link decodeSnapshot}, {@link decodePatches}).
 * - Big snapshots and patches live on the media CDN as `ExternalBlobReference`
 *   blobs of media type `app-state`; the caller downloads them.
 * - A decoded record is a {@link Mutation}; {@link actionOf} turns it into the
 *   {@link Action} the consumer cares about, and {@link patchFor} builds the
 *   mutation for a change a consumer wants to make ({@link ChatModification}).
 *
 * @module
 */
import { Data, Option, Result, Schema } from 'effect'
import { Base64 } from 'effect/encoding'

import type { MessageKey } from './AuthCreds'
import type { LtHashState } from './AuthStore'
import { child, children, node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import {
  aesCbcDecrypt,
  aesCbcEncrypt,
  concat,
  equals,
  hkdf,
  hmacSha256,
  hmacSha512,
} from './Crypto'
import { S_WHATSAPP_NET } from './Jid'
import * as LtHash from './LtHash'
import { protoKey, unwrapMessage } from './Messages'
import {
  ExternalBlobReference,
  SyncActionData,
  SyncdMutations,
  SyncdOperation,
  SyncdPatch,
  SyncdSnapshot,
} from './proto/AppState'
import type {
  SyncActionMessageRange,
  SyncActionValue,
  SyncdMutation,
  SyncdRecord,
} from './proto/AppState'
import { ProtocolMessageType } from './proto/Message'
import type { Message } from './proto/Message'

// ---------------------------------------------------------------------------
// Collections and errors

/** The five collections, as the server names them. */
export const COLLECTIONS = [
  'critical_block',
  'critical_unblock_low',
  'regular_high',
  'regular_low',
  'regular',
] as const
export type Collection = (typeof COLLECTIONS)[number]

export const isCollection = (name: string): name is Collection =>
  COLLECTIONS.some(collection => collection === name)

/**
 * Why app-state data could not be used.
 *
 * - `MissingKey`: a record or patch names an app-state key the caller did
 *   not supply (`keyId`); the phone has to share it.
 * - `Mac`: a patch or snapshot MAC does not verify: the local state diverged
 *   from the server's, or the data was tampered with. The remedy is a fresh
 *   snapshot.
 * - `Decode`: bytes that are not the protobuf they should be.
 * - `Protocol`: a stanza or message without the parts it must have.
 */
export class AppStateError extends Schema.TaggedError<AppStateError>()(
  'AppStateError',
  {
    reason: Schema.Literals(['MissingKey', 'Mac', 'Decode', 'Protocol']),
    message: Schema.String,
    /** For `MissingKey`: the key's id, as stored. */
    keyId: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

export type AppStateErrorReason = AppStateError['reason']

const missingKey = (keyId: string) =>
  new AppStateError({
    reason: 'MissingKey',
    message: `app-state key ${keyId} is not known`,
    keyId,
  })

const protocolError = (message: string) =>
  new AppStateError({ reason: 'Protocol', message })

// ---------------------------------------------------------------------------
// State

/**
 * What a device remembers about a collection: its version, the LT-hash of its
 * live records and, per live index MAC (base64), the value MAC that hash
 * includes. Stored under the `app-state-sync-version` key kind by collection
 * name; the schema lives with the other key kinds in `AuthStore.ts`.
 */
export type { LtHashState } from './AuthStore'

/** A collection nobody has written to yet. */
export const emptyState = (): LtHashState => ({
  version: 0,
  hash: LtHash.empty(),
  indexValueMap: {},
})

// ---------------------------------------------------------------------------
// Keys and MACs

/** An app-state key expanded for use. */
export interface MutationKeys {
  readonly indexKey: Uint8Array
  readonly valueEncryptionKey: Uint8Array
  readonly valueMacKey: Uint8Array
  readonly snapshotMacKey: Uint8Array
  readonly patchMacKey: Uint8Array
}

const KEY_INFO = 'WhatsApp Mutation Keys'

/** The five keys an app-state key expands to: HKDF-SHA256, 160 bytes, no salt. */
export const expandKey = (keyData: Uint8Array): MutationKeys => {
  const expanded = hkdf(keyData, 160, { info: KEY_INFO })
  return {
    indexKey: expanded.subarray(0, 32),
    valueEncryptionKey: expanded.subarray(32, 64),
    valueMacKey: expanded.subarray(64, 96),
    snapshotMacKey: expanded.subarray(96, 128),
    patchMacKey: expanded.subarray(128, 160),
  }
}

/** The store id of a key: its wire id as base64. */
export const keyIdToString = (id: Uint8Array): string => Base64.encode(id)

/** The wire id of a stored key, `None` for an id that is not base64. */
export const keyIdFromString = (id: string): Option.Option<Uint8Array> =>
  Result.getSuccess(Base64.decode(id))

/** The keys a decode may need, by store id. */
export type Keys = ReadonlyMap<string, MutationKeys>

const u64be = (value: number): Uint8Array => {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value), false)
  return bytes
}

const utf8 = new TextEncoder()
const utf8Decoder = new TextDecoder()

/** The MAC of a record's ciphertext: HMAC-SHA512 truncated to 32 bytes. */
export const valueMac = (
  operation: SyncdOperation,
  ciphertext: Uint8Array,
  keyId: Uint8Array,
  key: Uint8Array,
): Uint8Array => {
  const prefix = concat(
    Uint8Array.of(operation === SyncdOperation.SET ? 0x01 : 0x02),
    keyId,
  )
  return hmacSha512(
    key,
    concat(prefix, ciphertext, u64be(prefix.length)),
  ).subarray(0, 32)
}

/** The MAC of a record's index (its JSON as UTF-8). */
export const indexMac = (index: Uint8Array, key: Uint8Array): Uint8Array =>
  hmacSha256(key, index)

/** The MAC of a collection's LT-hash at a version. */
export const snapshotMac = (
  hash: Uint8Array,
  version: number,
  name: Collection,
  key: Uint8Array,
): Uint8Array =>
  hmacSha256(key, concat(hash, u64be(version), utf8.encode(name)))

/** The MAC of a patch: over the snapshot MAC and its value MACs. */
export const patchMac = (
  snapshot: Uint8Array,
  valueMacs: ReadonlyArray<Uint8Array>,
  version: number,
  name: Collection,
  key: Uint8Array,
): Uint8Array =>
  hmacSha256(
    key,
    concat(snapshot, ...valueMacs, u64be(version), utf8.encode(name)),
  )

const VALUE_MAC_LENGTH = 32
const IV_LENGTH = 16

/** `iv ‖ AES-256-CBC(plaintext)`, as records are encrypted. */
export const encryptValue = (
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array,
): Uint8Array => concat(iv, aesCbcEncrypt(key, iv, plaintext))

/** The inverse of {@link encryptValue}; `None` for bad input. */
export const decryptValue = (
  key: Uint8Array,
  ciphertext: Uint8Array,
): Option.Option<Uint8Array> =>
  ciphertext.length < IV_LENGTH
    ? Option.none()
    : Result.getSuccess(
        aesCbcDecrypt(
          key,
          ciphertext.subarray(0, IV_LENGTH),
          ciphertext.subarray(IV_LENGTH),
        ),
      )

// ---------------------------------------------------------------------------
// Mutations

export type Operation = 'set' | 'remove'

/** A decoded record of a collection. */
export interface Mutation {
  readonly operation: Operation
  /** The record's name, for example `["archive", "<jid>"]`. */
  readonly index: ReadonlyArray<string>
  /** What the record says; its `timestamp` is in milliseconds. */
  readonly value: SyncActionValue
  /** The app-state API version the writer used. */
  readonly apiVersion: number | undefined
}

/** What decoding a snapshot or patches yields. */
export interface Decoded {
  /** The state after the data; store it under the collection's name. */
  readonly state: LtHashState
  /**
   * The mutations, oldest first, one per index: a later mutation of the same
   * index replaces an earlier one. Empty when `since` filtered them all out.
   */
  readonly mutations: ReadonlyArray<Mutation>
  /** Records that were skipped because their value did not verify or decrypt. */
  readonly skipped: number
}

/** What `decodeSnapshot` and `decodePatches` take beyond the data. */
export interface DecodeOptions {
  /**
   * Only report mutations from versions after this one: the version the
   * device had before, so a resync from a snapshot does not announce every
   * record again. Omit to report them all.
   */
  readonly since?: number | undefined
}

const operationOf = (operation: SyncdOperation | undefined): Operation =>
  operation === SyncdOperation.REMOVE ? 'remove' : 'set'

const keyIdOf = (
  keyId: { readonly id?: Uint8Array | undefined } | undefined,
) => (keyId?.id === undefined ? undefined : keyIdToString(keyId.id))

const lookupKey = (
  keys: Keys,
  id: string | undefined,
): Result.Result<MutationKeys, AppStateError> => {
  if (id === undefined)
    return Result.fail(protocolError('a record has no key id'))
  const key = keys.get(id)
  return key === undefined ? Result.fail(missingKey(id)) : Result.succeed(key)
}

const parseIndex = (bytes: Uint8Array): Option.Option<ReadonlyArray<string>> =>
  Result.getSuccess(
    Result.try({
      try: () => JSON.parse(utf8Decoder.decode(bytes)) as unknown,
      catch: () => undefined,
    }),
  ).pipe(
    Option.filter(
      (value): value is ReadonlyArray<string> =>
        Array.isArray(value) && value.every(item => typeof item === 'string'),
    ),
  )

/** An `LtHashState` being built: its hash and map change in place. */
interface Working {
  hash: Uint8Array
  readonly indexValueMap: Record<string, Uint8Array>
}

/** Mixes the index and value MACs of a mutation into `working`. */
const mix = (
  working: Working,
  operation: Operation,
  index: Uint8Array,
  value: Uint8Array,
): void => {
  const key = Base64.encode(index)
  const previous = working.indexValueMap[key]
  const removed = previous === undefined ? [] : [previous]
  if (operation === 'remove') {
    // Removing a record we never had: WhatsApp Web skips the subtraction
    // and lets the snapshot MAC catch a divergence.
    if (previous !== undefined) delete working.indexValueMap[key]
    working.hash = LtHash.subtractThenAdd(working.hash, removed, [])
    return
  }
  working.indexValueMap[key] = value
  working.hash = LtHash.subtractThenAdd(working.hash, removed, [value])
}

/**
 * Decodes one record: verifies the value MAC, decrypts, verifies the index
 * MAC. `None` when the record does not verify or decrypt (it is skipped);
 * only a missing key fails.
 */
const decodeRecord = (
  keys: Keys,
  operation: Operation,
  record: SyncdRecord,
): Result.Result<Option.Option<Mutation>, AppStateError> => {
  const blob = record.value?.blob
  const indexBlob = record.index?.blob
  if (blob === undefined || indexBlob === undefined) {
    return Result.fail(protocolError('a record has no index or value'))
  }
  return lookupKey(keys, keyIdOf(record.keyId)).pipe(
    Result.map(key => {
      if (blob.length < VALUE_MAC_LENGTH + IV_LENGTH) return Option.none()
      const ciphertext = blob.subarray(0, blob.length - VALUE_MAC_LENGTH)
      const mac = blob.subarray(blob.length - VALUE_MAC_LENGTH)
      const wireOperation =
        operation === 'remove' ? SyncdOperation.REMOVE : SyncdOperation.SET
      const expected = valueMac(
        wireOperation,
        ciphertext,
        record.keyId?.id ?? new Uint8Array(0),
        key.valueMacKey,
      )
      if (!equals(mac, expected)) return Option.none()
      return decryptValue(key.valueEncryptionKey, ciphertext).pipe(
        Option.flatMap(plaintext =>
          Result.getSuccess(SyncActionData.decode(plaintext)),
        ),
        Option.flatMap(data => {
          if (data.index === undefined) return Option.none()
          if (!equals(indexMac(data.index, key.indexKey), indexBlob)) {
            return Option.none()
          }
          return parseIndex(data.index).pipe(
            Option.map(index => ({
              operation,
              index,
              value: data.value ?? {},
              apiVersion: data.version,
            })),
          )
        }),
      )
    }),
  )
}

/**
 * Decodes records in order into `working` (mutated) and `mutations` (keyed
 * by index JSON; a later mutation replaces an earlier one). Every record is
 * mixed into the hash, decodable or not, because the server's MAC covers them
 * all.
 */
const decodeRecords = (
  keys: Keys,
  working: Working,
  mutations: Map<string, Mutation>,
  records: ReadonlyArray<{
    readonly operation: Operation
    readonly record: SyncdRecord
  }>,
  report: boolean,
): Result.Result<number, AppStateError> => {
  let skipped = 0
  for (const { operation, record } of records) {
    const decoded = decodeRecord(keys, operation, record)
    if (Result.isFailure(decoded)) return Result.fail(decoded.failure)
    const blob = record.value!.blob!
    mix(
      working,
      operation,
      record.index!.blob!,
      blob.subarray(blob.length - VALUE_MAC_LENGTH),
    )
    if (Option.isNone(decoded.success)) {
      skipped++
      continue
    }
    if (report) {
      mutations.set(
        JSON.stringify(decoded.success.value.index),
        decoded.success.value,
      )
    }
  }
  return Result.succeed(skipped)
}

const recordsOf = (
  mutations: ReadonlyArray<SyncdMutation> | undefined,
): Result.Result<
  ReadonlyArray<{
    readonly operation: Operation
    readonly record: SyncdRecord
  }>,
  AppStateError
> => {
  const out: Array<{ operation: Operation; record: SyncdRecord }> = []
  for (const mutation of mutations ?? []) {
    if (mutation.record === undefined) {
      return Result.fail(protocolError('a mutation has no record'))
    }
    out.push({
      operation: operationOf(mutation.operation),
      record: mutation.record,
    })
  }
  return Result.succeed(out)
}

const versionOf = (
  version: { readonly version?: bigint | undefined } | undefined,
) => (version?.version === undefined ? undefined : Number(version.version))

/**
 * Decodes a whole collection from a snapshot: a fresh state at the snapshot's
 * version, whose MAC must match the snapshot's `mac`. With `since` set, the
 * mutations are reported only when the snapshot is newer than that version.
 */
export const decodeSnapshot = (
  name: Collection,
  snapshot: SyncdSnapshot,
  keys: Keys,
  options: DecodeOptions = {},
): Result.Result<Decoded, AppStateError> => {
  const version = versionOf(snapshot.version)
  if (version === undefined || snapshot.mac === undefined) {
    return Result.fail(protocolError('a snapshot has no version or mac'))
  }
  const working: Working = { hash: LtHash.empty(), indexValueMap: {} }
  const mutations = new Map<string, Mutation>()
  const report = options.since === undefined || version > options.since
  return decodeRecords(
    keys,
    working,
    mutations,
    (snapshot.records ?? []).map(record => ({ operation: 'set', record })),
    report,
  ).pipe(
    Result.flatMap(skipped =>
      lookupKey(keys, keyIdOf(snapshot.keyId)).pipe(
        Result.flatMap(key => {
          const expected = snapshotMac(
            working.hash,
            version,
            name,
            key.snapshotMacKey,
          )
          if (!equals(expected, snapshot.mac!)) {
            return Result.fail(
              new AppStateError({
                reason: 'Mac',
                message: `the ${name} snapshot at version ${version} does not verify`,
              }),
            )
          }
          return Result.succeed({
            state: {
              version,
              hash: working.hash,
              indexValueMap: working.indexValueMap,
            },
            mutations: [...mutations.values()],
            skipped,
          })
        }),
      ),
    ),
  )
}

/**
 * A patch whose external mutations the caller downloaded and decoded
 * ({@link decodeExternalMutations}), merged in. A patch without a version on
 * the wire gets the one after the previous patch (the server leaves it out
 * in sync replies).
 */
export interface ResolvedPatch {
  readonly patch: SyncdPatch
  /** The patch's mutations, the external ones included. */
  readonly mutations: ReadonlyArray<SyncdMutation>
}

/**
 * The store ids of every key `patches` and `snapshot` were written with, each
 * once: what to load before decoding them.
 */
export const keyIdsOf = (
  patches: ReadonlyArray<ResolvedPatch>,
  snapshot?: SyncdSnapshot,
): ReadonlyArray<string> => {
  const ids = new Set<string>()
  const note = (
    keyId: { readonly id?: Uint8Array | undefined } | undefined,
  ) => {
    const id = keyIdOf(keyId)
    if (id !== undefined) ids.add(id)
  }
  for (const { patch, mutations } of patches) {
    note(patch.keyId)
    for (const mutation of mutations) note(mutation.record?.keyId)
  }
  if (snapshot !== undefined) {
    note(snapshot.keyId)
    for (const record of snapshot.records ?? []) note(record.keyId)
  }
  return [...ids]
}

/** The mutations of an external blob, once downloaded. */
export const decodeExternalMutations = (
  bytes: Uint8Array,
): Result.Result<ReadonlyArray<SyncdMutation>, AppStateError> =>
  SyncdMutations.decode(bytes).pipe(
    Result.map(decoded => decoded.mutations ?? []),
    Result.mapError(
      error =>
        new AppStateError({
          reason: 'Decode',
          message: `external mutations do not decode: ${error.message}`,
          cause: error,
        }),
    ),
  )

/**
 * Applies patches, oldest first, to `initial`: each patch's MAC and the
 * snapshot MAC after it must verify. Fails on the first patch that does not,
 * and with `MissingKey` on the first record whose key is unknown. With
 * `since` set, only mutations from patches after that version are reported.
 */
export const decodePatches = (
  name: Collection,
  patches: ReadonlyArray<ResolvedPatch>,
  initial: LtHashState,
  keys: Keys,
  options: DecodeOptions = {},
): Result.Result<Decoded, AppStateError> => {
  const working: Working = {
    hash: initial.hash,
    indexValueMap: { ...initial.indexValueMap },
  }
  const mutations = new Map<string, Mutation>()
  let version = initial.version
  let skipped = 0
  for (const { patch, mutations: wire } of patches) {
    version = versionOf(patch.version) ?? version + 1
    if (patch.snapshotMac === undefined || patch.patchMac === undefined) {
      return Result.fail(protocolError(`a ${name} patch has no macs`))
    }
    const key = lookupKey(keys, keyIdOf(patch.keyId))
    if (Result.isFailure(key)) return Result.fail(key.failure)
    const records = recordsOf(wire)
    if (Result.isFailure(records)) return Result.fail(records.failure)
    const valueMacs = records.success.map(({ record }) => {
      const blob = record.value?.blob ?? new Uint8Array(0)
      return blob.subarray(Math.max(0, blob.length - VALUE_MAC_LENGTH))
    })
    const expectedPatchMac = patchMac(
      patch.snapshotMac,
      valueMacs,
      version,
      name,
      key.success.patchMacKey,
    )
    if (!equals(expectedPatchMac, patch.patchMac)) {
      return Result.fail(
        new AppStateError({
          reason: 'Mac',
          message: `the ${name} patch to version ${version} does not verify`,
        }),
      )
    }
    const report = options.since === undefined || version > options.since
    const decoded = decodeRecords(
      keys,
      working,
      mutations,
      records.success,
      report,
    )
    if (Result.isFailure(decoded)) return Result.fail(decoded.failure)
    skipped += decoded.success
    const expectedSnapshotMac = snapshotMac(
      working.hash,
      version,
      name,
      key.success.snapshotMacKey,
    )
    if (!equals(expectedSnapshotMac, patch.snapshotMac)) {
      return Result.fail(
        new AppStateError({
          reason: 'Mac',
          message: `the ${name} state after version ${version} does not match the server's`,
        }),
      )
    }
  }
  return Result.succeed({
    state: {
      version,
      hash: working.hash,
      indexValueMap: working.indexValueMap,
    },
    mutations: [...mutations.values()],
    skipped,
  })
}

// ---------------------------------------------------------------------------
// Encoding a change

/** A change to publish: one record of one collection. */
export interface PatchInput {
  readonly collection: Collection
  readonly index: ReadonlyArray<string>
  readonly value: SyncActionValue
  readonly operation: Operation
  /** The app-state API version of this kind of record, as WhatsApp Web sends it. */
  readonly apiVersion: number
}

/** What encoding a patch yields: the patch to send and the state after it. */
export interface Encoded {
  readonly patch: SyncdPatch
  readonly state: LtHashState
}

/**
 * Encodes `input` as a patch on top of `state` under the device's own key
 * (`keyId` is the wire id, `iv` 16 random bytes). The patch brings the
 * collection to `state.version + 1`; send it with {@link patchQuery} and
 * store the new state once the server accepted it.
 */
export const encodePatch = (
  input: PatchInput,
  key: { readonly id: Uint8Array; readonly keys: MutationKeys },
  state: LtHashState,
  iv: Uint8Array,
): Encoded => {
  const index = utf8.encode(JSON.stringify(input.index))
  const plaintext = SyncActionData.encode({
    index,
    value: input.value,
    padding: new Uint8Array(0),
    version: input.apiVersion,
  })
  const operation =
    input.operation === 'remove' ? SyncdOperation.REMOVE : SyncdOperation.SET
  const ciphertext = encryptValue(key.keys.valueEncryptionKey, iv, plaintext)
  const mac = valueMac(operation, ciphertext, key.id, key.keys.valueMacKey)
  const indexBlob = indexMac(index, key.keys.indexKey)
  const working: Working = {
    hash: state.hash,
    indexValueMap: { ...state.indexValueMap },
  }
  mix(working, input.operation, indexBlob, mac)
  const version = state.version + 1
  const snapshot = snapshotMac(
    working.hash,
    version,
    input.collection,
    key.keys.snapshotMacKey,
  )
  return {
    patch: {
      version: { version: BigInt(version) },
      mutations: [
        {
          operation,
          record: {
            index: { blob: indexBlob },
            value: { blob: concat(ciphertext, mac) },
            keyId: { id: key.id },
          },
        },
      ],
      snapshotMac: snapshot,
      patchMac: patchMac(
        snapshot,
        [mac],
        version,
        input.collection,
        key.keys.patchMacKey,
      ),
      keyId: { id: key.id },
    },
    state: {
      version,
      hash: working.hash,
      indexValueMap: working.indexValueMap,
    },
  }
}

// ---------------------------------------------------------------------------
// Stanzas

/** What to ask for about one collection. */
export interface CollectionRequest {
  readonly name: Collection
  /** The version the device has; 0 for none. */
  readonly version: number
  /** Ask for a snapshot instead of the patches since `version`. */
  readonly returnSnapshot: boolean
}

const collectionNode = (
  request: CollectionRequest,
  content?: ReadonlyArray<BinaryNode>,
): BinaryNode =>
  node(
    'collection',
    {
      name: request.name,
      version: String(request.version),
      return_snapshot: String(request.returnSnapshot),
    },
    content,
  )

/** `<iq type="set" xmlns="w:sync:app:state"><sync><collection…/>…</sync></iq>`. */
export const syncQuery = (
  requests: ReadonlyArray<CollectionRequest>,
): BinaryNode =>
  node('iq', { to: S_WHATSAPP_NET, xmlns: 'w:sync:app:state', type: 'set' }, [
    node(
      'sync',
      {},
      requests.map(request => collectionNode(request)),
    ),
  ])

/**
 * The same IQ carrying one patch: `<collection name version=<before>
 * return_snapshot="false"><patch>bytes</patch></collection>`.
 */
export const patchQuery = (
  name: Collection,
  versionBefore: number,
  patch: SyncdPatch,
): BinaryNode =>
  node('iq', { to: S_WHATSAPP_NET, xmlns: 'w:sync:app:state', type: 'set' }, [
    node('sync', {}, [
      collectionNode({ name, version: versionBefore, returnSnapshot: false }, [
        node('patch', {}, SyncdPatch.encode(patch)),
      ]),
    ]),
  ])

/** One collection of a sync reply. */
export interface CollectionReply {
  readonly name: Collection
  /** The patches after the requested version, oldest first; versions may be absent. */
  readonly patches: ReadonlyArray<SyncdPatch>
  /** A snapshot to download and decode before the patches, when the server sent one. */
  readonly snapshot: Option.Option<ExternalBlobReference>
  /** The server has more patches than it sent: ask again from the new version. */
  readonly hasMorePatches: boolean
  /** The server could not serve the collection: its `<error code text/>`. */
  readonly error: Option.Option<{
    readonly code: string
    readonly text: string
  }>
}

const decodeError = (what: string) => (error: { readonly message: string }) =>
  new AppStateError({
    reason: 'Decode',
    message: `${what} does not decode: ${error.message}`,
    cause: error,
  })

const bytesOf = (candidate: BinaryNode): Option.Option<Uint8Array> =>
  candidate.content instanceof Uint8Array
    ? Option.some(candidate.content)
    : Option.none()

const parseCollection = (
  collection: BinaryNode,
): Result.Result<CollectionReply, AppStateError> => {
  const name = collection.attrs.name ?? ''
  if (!isCollection(name)) {
    return Result.fail(protocolError(`unknown collection ${name}`))
  }
  const error = child(collection, 'error').pipe(
    Option.map(found => ({
      code: found.attrs.code ?? '',
      text: found.attrs.text ?? '',
    })),
  )
  const patchNodes = children(
    child(collection, 'patches').pipe(Option.getOrElse(() => collection)),
    'patch',
  )
  const patches: Array<SyncdPatch> = []
  for (const patchNode of patchNodes) {
    const bytes = bytesOf(patchNode)
    if (Option.isNone(bytes)) continue
    const decoded = SyncdPatch.decode(bytes.value).pipe(
      Result.mapError(decodeError(`a ${name} patch`)),
    )
    if (Result.isFailure(decoded)) return Result.fail(decoded.failure)
    patches.push(decoded.success)
  }
  const snapshotBytes = child(collection, 'snapshot').pipe(
    Option.flatMap(bytesOf),
  )
  const snapshot = Option.isNone(snapshotBytes)
    ? Result.succeed(Option.none<ExternalBlobReference>())
    : ExternalBlobReference.decode(snapshotBytes.value).pipe(
        Result.map(Option.some),
        Result.mapError(decodeError(`the ${name} snapshot reference`)),
      )
  return snapshot.pipe(
    Result.map(reference => ({
      name,
      patches,
      snapshot: reference,
      hasMorePatches: collection.attrs.has_more_patches === 'true',
      error,
    })),
  )
}

/** The collections of a sync reply (`<iq><sync><collection…/>…</sync></iq>`). */
export const parseSyncReply = (
  reply: BinaryNode,
): Result.Result<ReadonlyArray<CollectionReply>, AppStateError> => {
  const sync = child(reply, 'sync')
  if (Option.isNone(sync)) {
    return Result.fail(protocolError('the sync reply has no <sync>'))
  }
  return Result.all(children(sync.value, 'collection').map(parseCollection))
}

/** The `ExternalBlobReference` of a snapshot or patch as the media service wants it. */
export const blobReference = (reference: ExternalBlobReference) => ({
  mediaKey: reference.mediaKey ?? new Uint8Array(0),
  directPath: reference.directPath,
  fileSha256: reference.fileSha256,
  fileEncSha256: reference.fileEncSha256,
  fileLength: reference.fileSizeBytes,
})

/** The collections a `<notification type="server_sync">` says changed. */
export const serverSyncCollections = (
  notification: BinaryNode,
): ReadonlyArray<Collection> =>
  children(notification, 'collection')
    .map(collection => collection.attrs.name ?? '')
    .filter(isCollection)

/** Decodes the `SyncdSnapshot` a snapshot blob holds. */
export const decodeSnapshotBlob = (
  bytes: Uint8Array,
): Result.Result<SyncdSnapshot, AppStateError> =>
  SyncdSnapshot.decode(bytes).pipe(Result.mapError(decodeError('a snapshot')))

// ---------------------------------------------------------------------------
// Key messages

/** An app-state key as the phone shares it. */
export interface SharedKey {
  /** The store id (base64 of the wire id). */
  readonly id: string
  readonly keyData: Uint8Array
  /** When the phone made the key, in milliseconds. */
  readonly timestamp: number | undefined
}

/**
 * The keys of an `APP_STATE_SYNC_KEY_SHARE` message, seen through any
 * wrappers; `None` for any other message. Keys without an id or data are
 * left out.
 */
export const keyShareOf = (
  message: Message,
): Option.Option<ReadonlyArray<SharedKey>> => {
  const protocol = unwrapMessage(message).protocolMessage
  if (protocol?.type !== ProtocolMessageType.APP_STATE_SYNC_KEY_SHARE) {
    return Option.none()
  }
  return Option.some(
    (protocol.appStateSyncKeyShare?.keys ?? []).flatMap(key => {
      const id = key.keyId?.keyId
      const keyData = key.keyData?.keyData
      if (id === undefined || keyData === undefined) return []
      const timestamp = key.keyData?.timestamp
      return [
        {
          id: keyIdToString(id),
          keyData,
          timestamp: timestamp === undefined ? undefined : Number(timestamp),
        },
      ]
    }),
  )
}

/** The peer message that asks the phone for the keys with these store ids. */
export const keyRequest = (keyIds: ReadonlyArray<string>): Message => ({
  protocolMessage: {
    type: ProtocolMessageType.APP_STATE_SYNC_KEY_REQUEST,
    appStateSyncKeyRequest: {
      keyIds: keyIds.flatMap(id =>
        keyIdFromString(id).pipe(
          Option.match({
            onNone: () => [],
            onSome: keyId => [{ keyId }],
          }),
        ),
      ),
    },
  },
})

// ---------------------------------------------------------------------------
// Actions: what a mutation means

/** The id of a message a `star` or `deleteMessageForMe` index names. */
const messageKeyOf = (
  index: ReadonlyArray<string>,
): Option.Option<MessageKey> => {
  const [, jid, id, fromMe, participant] = index
  if (jid === undefined || id === undefined) return Option.none()
  return Option.some({
    remoteJid: jid,
    fromMe: fromMe === '1',
    id,
    ...(participant === undefined || participant === '' || participant === '0'
      ? {}
      : { participant }),
  })
}

/**
 * What a mutation means to a consumer. Chats are named by the JID in the
 * record's index; times are in milliseconds unless noted. `Unknown` is a
 * record this client does not interpret (its `index` and `value` are in the
 * {@link Mutation}).
 */
export type Action = Data.TaggedEnum<{
  Archive: { readonly jid: string; readonly archived: boolean }
  Pin: { readonly jid: string; readonly pinned: boolean }
  /** `until` is the end of the mute in milliseconds; `None` is forever (or not muted). */
  Mute: {
    readonly jid: string
    readonly muted: boolean
    readonly until: Option.Option<number>
  }
  MarkRead: { readonly jid: string; readonly read: boolean }
  Star: { readonly key: MessageKey; readonly starred: boolean }
  DeleteMessage: { readonly key: MessageKey }
  ClearChat: { readonly jid: string }
  DeleteChat: { readonly jid: string }
  Lock: { readonly jid: string; readonly locked: boolean }
  /** A saved contact; `jid` is a phone-number or LID JID, `lid`/`pn` its other identity when known. */
  Contact: {
    readonly jid: string
    readonly name: string | undefined
    readonly firstName: string | undefined
    readonly username: string | undefined
    readonly lid: string | undefined
    readonly pn: string | undefined
  }
  /** The user's own display name. */
  PushName: { readonly name: string }
  /** A LID and the phone-number JID of the same account. */
  LidMapping: { readonly lid: string; readonly pn: string }
  Setting: {
    readonly setting: 'locale' | 'timeFormat24h' | 'unarchiveChats'
    readonly value: string | boolean
  }
  Label: {
    readonly id: string
    readonly name: string | undefined
    readonly color: number | undefined
    readonly deleted: boolean
  }
  LabelAssociation: {
    readonly labelId: string
    readonly jid: string
    readonly messageId: string | undefined
    readonly labeled: boolean
  }
  Unknown: {}
}>
export const Action = Data.taggedEnum<Action>()

/** A mutation and what it means. */
export interface Change {
  readonly mutation: Mutation
  readonly action: Action
}

/** Every mutation with its action. */
export const changesOf = (
  mutations: ReadonlyArray<Mutation>,
): ReadonlyArray<Change> =>
  mutations.map(mutation => ({ mutation, action: actionOf(mutation) }))

const nonEmpty = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value

/** Interprets a mutation. */
export const actionOf = (mutation: Mutation): Action => {
  const { value, index } = mutation
  const [, id] = index
  if (value.muteAction !== undefined && id !== undefined) {
    const until = value.muteAction.muteEndTimestamp
    return Action.Mute({
      jid: id,
      muted: value.muteAction.muted === true,
      until:
        until === undefined || until === 0n
          ? Option.none()
          : Option.some(Number(until)),
    })
  }
  if (value.archiveChatAction !== undefined && id !== undefined) {
    return Action.Archive({
      jid: id,
      archived: value.archiveChatAction.archived === true,
    })
  }
  if (value.markChatAsReadAction !== undefined && id !== undefined) {
    return Action.MarkRead({
      jid: id,
      read: value.markChatAsReadAction.read === true,
    })
  }
  if (value.pinAction !== undefined && id !== undefined) {
    return Action.Pin({ jid: id, pinned: value.pinAction.pinned === true })
  }
  if (value.starAction !== undefined) {
    return messageKeyOf(index).pipe(
      Option.match({
        onNone: () => Action.Unknown(),
        onSome: key =>
          Action.Star({ key, starred: value.starAction?.starred === true }),
      }),
    )
  }
  if (value.deleteMessageForMeAction !== undefined) {
    return messageKeyOf(index).pipe(
      Option.match({
        onNone: () => Action.Unknown(),
        onSome: key => Action.DeleteMessage({ key }),
      }),
    )
  }
  if (value.clearChatAction !== undefined && id !== undefined) {
    return Action.ClearChat({ jid: id })
  }
  if (value.deleteChatAction !== undefined && id !== undefined) {
    return Action.DeleteChat({ jid: id })
  }
  if (value.lockChatAction !== undefined && id !== undefined) {
    return Action.Lock({
      jid: id,
      locked: value.lockChatAction.locked === true,
    })
  }
  if (value.contactAction !== undefined && id !== undefined) {
    const contact = value.contactAction
    const lid = nonEmpty(contact.lidJid)
    return Action.Contact({
      jid: id,
      name: nonEmpty(contact.fullName),
      firstName: nonEmpty(contact.firstName),
      username: nonEmpty(contact.username),
      lid: lid !== undefined ? lid : id.endsWith('@lid') ? id : undefined,
      pn:
        nonEmpty(contact.pnJid) ??
        (id.endsWith('@s.whatsapp.net') ? id : undefined),
    })
  }
  if (value.lidContactAction !== undefined && id !== undefined) {
    const contact = value.lidContactAction
    return Action.Contact({
      jid: id,
      name: nonEmpty(contact.fullName),
      firstName: nonEmpty(contact.firstName),
      username: nonEmpty(contact.username),
      lid: id.endsWith('@lid') ? id : undefined,
      pn: undefined,
    })
  }
  if (value.pnForLidChatAction !== undefined && id !== undefined) {
    const pn = nonEmpty(value.pnForLidChatAction.pnJid)
    return pn === undefined
      ? Action.Unknown()
      : Action.LidMapping({ lid: id, pn })
  }
  if (value.pushNameSetting !== undefined) {
    const name = nonEmpty(value.pushNameSetting.name)
    return name === undefined ? Action.Unknown() : Action.PushName({ name })
  }
  if (value.localeSetting !== undefined) {
    const locale = nonEmpty(value.localeSetting.locale)
    return locale === undefined
      ? Action.Unknown()
      : Action.Setting({ setting: 'locale', value: locale })
  }
  if (value.timeFormatAction !== undefined) {
    return Action.Setting({
      setting: 'timeFormat24h',
      value: value.timeFormatAction.isTwentyFourHourFormatEnabled === true,
    })
  }
  if (value.unarchiveChatsSetting !== undefined) {
    return Action.Setting({
      setting: 'unarchiveChats',
      value: value.unarchiveChatsSetting.unarchiveChats === true,
    })
  }
  if (value.labelEditAction !== undefined && id !== undefined) {
    const label = value.labelEditAction
    return Action.Label({
      id,
      name: nonEmpty(label.name),
      color: label.color,
      deleted: label.deleted === true,
    })
  }
  if (value.labelAssociationAction !== undefined) {
    const [, labelId, jid, messageId] = index
    if (labelId === undefined || jid === undefined) return Action.Unknown()
    return Action.LabelAssociation({
      labelId,
      jid,
      messageId,
      labeled: value.labelAssociationAction.labeled === true,
    })
  }
  return Action.Unknown()
}

/**
 * The LID mappings a batch of mutations carries, as `lid-mapping` entries
 * (both directions, like history sync stores them).
 */
export const lidMappingEntries = (
  actions: ReadonlyArray<Action>,
): Record<string, string> => {
  const entries: Record<string, string> = {}
  for (const action of actions) {
    const pair =
      action._tag === 'LidMapping'
        ? { lid: action.lid, pn: action.pn }
        : action._tag === 'Contact' &&
            action.lid !== undefined &&
            action.pn !== undefined
          ? { lid: action.lid, pn: action.pn }
          : undefined
    if (pair === undefined) continue
    const lidUser = pair.lid.split('@')[0] ?? ''
    const pnUser = pair.pn.split('@')[0] ?? ''
    if (lidUser === '' || pnUser === '') continue
    entries[pnUser] = pair.lid
    entries[`${lidUser}_reverse`] = pair.pn
  }
  return entries
}

// ---------------------------------------------------------------------------
// Changes a consumer makes

/** A message a chat change applies up to: its key and timestamp in seconds. */
export interface LastMessage {
  readonly key: MessageKey
  readonly timestamp: number
}

/**
 * A change to a chat. The changes WhatsApp scopes to a point in the chat
 * (archive, read, clear, delete) take the chat's latest messages, newest
 * last, so other devices know which messages the change covers.
 */
export type ChatModification = Data.TaggedEnum<{
  Archive: {
    readonly archived: boolean
    readonly lastMessages: ReadonlyArray<LastMessage>
  }
  Pin: { readonly pinned: boolean }
  /** `until` in milliseconds; `None` with `muted` means forever. */
  Mute: { readonly muted: boolean; readonly until: Option.Option<number> }
  MarkRead: {
    readonly read: boolean
    readonly lastMessages: ReadonlyArray<LastMessage>
  }
  Star: { readonly key: MessageKey; readonly starred: boolean }
  /** Deletes one message on this account's devices (`timestamp` in seconds). */
  DeleteMessage: { readonly key: MessageKey; readonly timestamp: number }
  ClearChat: { readonly lastMessages: ReadonlyArray<LastMessage> }
  DeleteChat: { readonly lastMessages: ReadonlyArray<LastMessage> }
  /** Saves the chat's contact under a name. */
  Contact: { readonly name: string; readonly firstName?: string | undefined }
}>
export const ChatModification = Data.taggedEnum<ChatModification>()

const messageRange = (
  lastMessages: ReadonlyArray<LastMessage>,
): SyncActionMessageRange => {
  const newest = lastMessages[lastMessages.length - 1]
  return {
    ...(newest === undefined
      ? {}
      : { lastMessageTimestamp: BigInt(newest.timestamp) }),
    ...(lastMessages.length === 0
      ? {}
      : {
          messages: lastMessages.map(message => ({
            key: protoKey(message.key),
            timestamp: BigInt(message.timestamp),
          })),
        }),
  }
}

const messageIndex = (kind: string, jid: string, key: MessageKey) => [
  kind,
  jid,
  key.id,
  key.fromMe ? '1' : '0',
  key.participant ?? '0',
]

/**
 * The record a change to `jid` writes, with the collection and API version
 * WhatsApp Web uses for it. `timestampMs` is the change's time.
 */
export const patchFor = (
  jid: string,
  modification: ChatModification,
  timestampMs: number,
): PatchInput => {
  const timestamp = BigInt(timestampMs)
  switch (modification._tag) {
    case 'Archive':
      return {
        collection: 'regular_low',
        index: ['archive', jid],
        value: {
          timestamp,
          archiveChatAction: {
            archived: modification.archived,
            messageRange: messageRange(modification.lastMessages),
          },
        },
        operation: 'set',
        apiVersion: 3,
      }
    case 'Pin':
      return {
        collection: 'regular_low',
        index: ['pin_v1', jid],
        value: { timestamp, pinAction: { pinned: modification.pinned } },
        operation: 'set',
        apiVersion: 5,
      }
    case 'Mute':
      return {
        collection: 'regular_high',
        index: ['mute', jid],
        value: {
          timestamp,
          muteAction: {
            muted: modification.muted,
            ...(Option.isSome(modification.until) && modification.muted
              ? { muteEndTimestamp: BigInt(modification.until.value) }
              : {}),
          },
        },
        operation: 'set',
        apiVersion: 2,
      }
    case 'MarkRead':
      return {
        collection: 'regular_low',
        index: ['markChatAsRead', jid],
        value: {
          timestamp,
          markChatAsReadAction: {
            read: modification.read,
            messageRange: messageRange(modification.lastMessages),
          },
        },
        operation: 'set',
        apiVersion: 3,
      }
    case 'Star':
      return {
        collection: 'regular_low',
        index: messageIndex('star', jid, modification.key),
        value: { timestamp, starAction: { starred: modification.starred } },
        operation: 'set',
        apiVersion: 2,
      }
    case 'DeleteMessage':
      return {
        collection: 'regular_high',
        index: messageIndex('deleteMessageForMe', jid, modification.key),
        value: {
          timestamp,
          deleteMessageForMeAction: {
            deleteMedia: false,
            messageTimestamp: BigInt(modification.timestamp),
          },
        },
        operation: 'set',
        apiVersion: 3,
      }
    case 'ClearChat':
      return {
        collection: 'regular_high',
        index: ['clearChat', jid, '1', '0'],
        value: {
          timestamp,
          clearChatAction: {
            messageRange: messageRange(modification.lastMessages),
          },
        },
        operation: 'set',
        apiVersion: 6,
      }
    case 'DeleteChat':
      return {
        collection: 'regular_high',
        index: ['deleteChat', jid, '1'],
        value: {
          timestamp,
          deleteChatAction: {
            messageRange: messageRange(modification.lastMessages),
          },
        },
        operation: 'set',
        apiVersion: 6,
      }
    case 'Contact':
      return {
        collection: 'critical_unblock_low',
        index: ['contact', jid],
        value: {
          timestamp,
          contactAction: {
            fullName: modification.name,
            ...(modification.firstName === undefined
              ? {}
              : { firstName: modification.firstName }),
            saveOnPrimaryAddressbook: true,
          },
        },
        operation: 'set',
        apiVersion: 2,
      }
  }
}
