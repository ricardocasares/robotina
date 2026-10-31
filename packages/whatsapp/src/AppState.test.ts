import { Option, Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import * as AppState from './AppState'
import type { Collection, Keys, Mutation, PatchInput } from './AppState'
import { child, children, node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import * as F from './fixtures/appState'
import {
  ExternalBlobReference,
  Message,
  ProtocolMessageType,
  SyncdOperation,
  SyncdPatch,
} from './proto'
import type { SyncActionValue, SyncdSnapshot } from './proto'

/** `n` bytes counting up from `start`, as the generator made them. */
const run = (length: number, start: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (start + i) & 0xff)

const hex = hexToBytes
const utf8 = new TextEncoder()

const BOB = '5511999998888@s.whatsapp.net'
const BOB_LID = '98765432109876@lid'

const keyData = hex(F.keyData)
const keyId = hex(F.macs.keyId)
const KEY_ID = AppState.keyIdToString(keyId)
const mutationKeys = AppState.expandKey(keyData)
const keys: Keys = new Map([[KEY_ID, mutationKeys]])
const ownKey = { id: keyId, keys: mutationKeys }

/** A deterministic IV per patch, so encodings are repeatable. */
const ivFor = (n: number) => run(16, 0x80 + n)

const archive = (jid: string, archived: boolean): PatchInput => ({
  collection: 'regular_low',
  index: ['archive', jid],
  value: { timestamp: 1_700_000_000_000n, archiveChatAction: { archived } },
  operation: 'set',
  apiVersion: 3,
})

const resolved = (patch: SyncdPatch) => ({
  patch,
  mutations: patch.mutations ?? [],
})

/** The blob reference of `syncdPatchExternal`, reused as a snapshot reference. */
const snapshotRef = Result.getOrThrow(
  SyncdPatch.decode(hex(F.syncdPatchExternal)),
).externalMutations!

describe('keys and macs', () => {
  it('expands a key like WhatsApp Web', () => {
    const expanded = AppState.expandKey(keyData)
    assert.strictEqual(bytesToHex(expanded.indexKey), F.expandedKeys.indexKey)
    assert.strictEqual(
      bytesToHex(expanded.valueEncryptionKey),
      F.expandedKeys.valueEncryptionKey,
    )
    assert.strictEqual(
      bytesToHex(expanded.valueMacKey),
      F.expandedKeys.valueMacKey,
    )
    assert.strictEqual(
      bytesToHex(expanded.snapshotMacKey),
      F.expandedKeys.snapshotMacKey,
    )
    assert.strictEqual(
      bytesToHex(expanded.patchMacKey),
      F.expandedKeys.patchMacKey,
    )
  })

  it('computes the value mac for both operations', () => {
    const data = hex(F.macs.data)
    assert.strictEqual(
      bytesToHex(
        AppState.valueMac(
          SyncdOperation.SET,
          data,
          keyId,
          mutationKeys.valueMacKey,
        ),
      ),
      F.macs.contentMacSet,
    )
    assert.strictEqual(
      bytesToHex(
        AppState.valueMac(
          SyncdOperation.REMOVE,
          data,
          keyId,
          mutationKeys.valueMacKey,
        ),
      ),
      F.macs.contentMacRemove,
    )
  })

  it('computes the index mac', () => {
    const index = utf8.encode(JSON.stringify(['archive', BOB]))
    assert.strictEqual(bytesToHex(index), F.macs.index)
    assert.strictEqual(
      bytesToHex(AppState.indexMac(index, mutationKeys.indexKey)),
      F.macs.indexMac,
    )
  })

  it('computes the snapshot and patch macs', () => {
    assert.strictEqual(
      bytesToHex(
        AppState.snapshotMac(
          hex(F.ltHash.h3),
          7,
          'regular_high',
          mutationKeys.snapshotMacKey,
        ),
      ),
      F.macs.snapshotMac,
    )
    assert.strictEqual(
      bytesToHex(
        AppState.patchMac(
          run(32, 0x50),
          [run(32, 0x60), run(32, 0x70)],
          8,
          'regular_low',
          mutationKeys.patchMacKey,
        ),
      ),
      F.macs.patchMac,
    )
  })

  it('round-trips key ids through their store form', () => {
    assert.strictEqual(KEY_ID, 'AQID')
    assert.deepStrictEqual(AppState.keyIdFromString(KEY_ID), Option.some(keyId))
    assert.isTrue(Option.isNone(AppState.keyIdFromString('***')))
  })

  it('encrypts a value with the iv in front and decrypts it back', () => {
    const plaintext = utf8.encode('hello')
    const ciphertext = AppState.encryptValue(
      mutationKeys.valueEncryptionKey,
      ivFor(0),
      plaintext,
    )
    assert.deepStrictEqual(ciphertext.subarray(0, 16), ivFor(0))
    assert.deepStrictEqual(
      AppState.decryptValue(mutationKeys.valueEncryptionKey, ciphertext),
      Option.some(plaintext),
    )
    assert.isTrue(
      Option.isNone(
        AppState.decryptValue(mutationKeys.valueEncryptionKey, run(8, 0)),
      ),
    )
  })
})

describe('patches', () => {
  it('encodes a patch that decodes to the same mutation and state', () => {
    const encoded = AppState.encodePatch(
      archive(BOB, true),
      ownKey,
      AppState.emptyState(),
      ivFor(1),
    )
    assert.strictEqual(encoded.state.version, 1)
    assert.strictEqual(Object.keys(encoded.state.indexValueMap).length, 1)
    assert.deepStrictEqual(encoded.patch.keyId, { id: keyId })
    assert.strictEqual(encoded.patch.mutations?.length, 1)

    // The wire form survives protobuf.
    const bytes = SyncdPatch.encode(encoded.patch)
    const patch = Result.getOrThrow(SyncdPatch.decode(bytes))

    const decoded = Result.getOrThrow(
      AppState.decodePatches(
        'regular_low',
        [resolved(patch)],
        AppState.emptyState(),
        keys,
      ),
    )
    assert.deepStrictEqual(decoded.state, encoded.state)
    assert.strictEqual(decoded.skipped, 0)
    assert.deepStrictEqual(decoded.mutations, [
      {
        operation: 'set',
        index: ['archive', BOB],
        value: {
          timestamp: 1_700_000_000_000n,
          archiveChatAction: { archived: true },
        },
        apiVersion: 3,
      },
    ])
  })

  it('replaces a record, removes one, and reports the last mutation per index', () => {
    const first = AppState.encodePatch(
      archive(BOB, true),
      ownKey,
      AppState.emptyState(),
      ivFor(1),
    )
    const second = AppState.encodePatch(
      archive(BOB, false),
      ownKey,
      first.state,
      ivFor(2),
    )
    const other = AppState.encodePatch(
      archive(BOB_LID, true),
      ownKey,
      second.state,
      ivFor(3),
    )
    const removed = AppState.encodePatch(
      { ...archive(BOB, false), operation: 'remove' },
      ownKey,
      other.state,
      ivFor(4),
    )
    assert.strictEqual(removed.state.version, 4)
    // Only BOB_LID's record is live after the removal.
    assert.strictEqual(Object.keys(removed.state.indexValueMap).length, 1)

    const decoded = Result.getOrThrow(
      AppState.decodePatches(
        'regular_low',
        [first, second, other, removed].map(e => resolved(e.patch)),
        AppState.emptyState(),
        keys,
      ),
    )
    assert.deepStrictEqual(decoded.state, removed.state)
    assert.deepStrictEqual(
      decoded.mutations.map(m => [m.operation, m.index[1]]),
      [
        ['remove', BOB],
        ['set', BOB_LID],
      ],
    )
  })

  it('continues from a stored state and only reports newer versions', () => {
    const first = AppState.encodePatch(
      archive(BOB, true),
      ownKey,
      AppState.emptyState(),
      ivFor(1),
    )
    const second = AppState.encodePatch(
      archive(BOB_LID, true),
      ownKey,
      first.state,
      ivFor(2),
    )
    const decoded = Result.getOrThrow(
      AppState.decodePatches(
        'regular_low',
        [resolved(second.patch)],
        first.state,
        keys,
        { since: 1 },
      ),
    )
    assert.deepStrictEqual(decoded.state, second.state)
    assert.deepStrictEqual(
      decoded.mutations.map(m => m.index[1]),
      [BOB_LID],
    )
    const silent = Result.getOrThrow(
      AppState.decodePatches(
        'regular_low',
        [resolved(second.patch)],
        first.state,
        keys,
        { since: 2 },
      ),
    )
    assert.deepStrictEqual(silent.mutations, [])
    assert.deepStrictEqual(silent.state, second.state)
  })

  it('numbers patches without a version after the previous one', () => {
    const first = AppState.encodePatch(
      archive(BOB, true),
      ownKey,
      AppState.emptyState(),
      ivFor(1),
    )
    const { version: _, ...unversioned } = first.patch
    const decoded = Result.getOrThrow(
      AppState.decodePatches(
        'regular_low',
        [resolved(unversioned)],
        AppState.emptyState(),
        keys,
      ),
    )
    assert.strictEqual(decoded.state.version, 1)
  })

  it('fails with MissingKey, naming the key, when a patch uses an unknown key', () => {
    const first = AppState.encodePatch(
      archive(BOB, true),
      ownKey,
      AppState.emptyState(),
      ivFor(1),
    )
    const failure = AppState.decodePatches(
      'regular_low',
      [resolved(first.patch)],
      AppState.emptyState(),
      new Map(),
    )
    assert.isTrue(Result.isFailure(failure))
    if (Result.isFailure(failure)) {
      assert.strictEqual(failure.failure.reason, 'MissingKey')
      assert.strictEqual(failure.failure.keyId, KEY_ID)
    }
  })

  it('fails with Mac when the patch mac does not match', () => {
    const first = AppState.encodePatch(
      archive(BOB, true),
      ownKey,
      AppState.emptyState(),
      ivFor(1),
    )
    const tampered = { ...first.patch, patchMac: run(32, 0) }
    const failure = AppState.decodePatches(
      'regular_low',
      [resolved(tampered)],
      AppState.emptyState(),
      keys,
    )
    assert.isTrue(Result.isFailure(failure))
    if (Result.isFailure(failure)) {
      assert.strictEqual(failure.failure.reason, 'Mac')
    }
  })

  it('fails with Mac when the local state diverged from the server', () => {
    const first = AppState.encodePatch(
      archive(BOB, true),
      ownKey,
      AppState.emptyState(),
      ivFor(1),
    )
    const second = AppState.encodePatch(
      archive(BOB_LID, true),
      ownKey,
      first.state,
      ivFor(2),
    )
    // Applying the second patch to an empty state: the hash after it differs.
    const failure = AppState.decodePatches(
      'regular_low',
      [resolved(second.patch)],
      AppState.emptyState(),
      keys,
    )
    assert.isTrue(Result.isFailure(failure))
    if (Result.isFailure(failure)) {
      assert.strictEqual(failure.failure.reason, 'Mac')
      assert.include(failure.failure.message, 'does not match')
    }
  })

  it('skips a record whose value does not verify but keeps the hash right', () => {
    const first = AppState.encodePatch(
      archive(BOB, true),
      ownKey,
      AppState.emptyState(),
      ivFor(1),
    )
    // Flip a ciphertext byte: the value mac fails, the index and value macs
    // (which the server's macs cover) are untouched.
    const record = first.patch.mutations![0]!.record!
    const blob = Uint8Array.from(record.value!.blob!)
    blob[20] = (blob[20] ?? 0) ^ 0xff
    const corrupted = {
      ...first.patch,
      mutations: [
        {
          operation: SyncdOperation.SET,
          record: { ...record, value: { blob } },
        },
      ],
    }
    const decoded = Result.getOrThrow(
      AppState.decodePatches(
        'regular_low',
        [resolved(corrupted)],
        AppState.emptyState(),
        keys,
      ),
    )
    assert.strictEqual(decoded.skipped, 1)
    assert.deepStrictEqual(decoded.mutations, [])
    assert.deepStrictEqual(decoded.state, first.state)
  })

  it('decodes external mutations', () => {
    const mutations = Result.getOrThrow(
      AppState.decodeExternalMutations(hex(F.syncdMutations)),
    )
    assert.strictEqual(mutations.length, 1)
    assert.strictEqual(mutations[0]?.operation, SyncdOperation.REMOVE)
    assert.isTrue(
      Result.isFailure(AppState.decodeExternalMutations(run(5, 0xff))),
    )
  })
})

/** A snapshot of the live records after `patches`, as the server would build it. */
const snapshotAfter = (
  name: Collection,
  encoded: ReadonlyArray<AppState.Encoded>,
): SyncdSnapshot => {
  const last = encoded[encoded.length - 1]!
  const live = new Map<string, SyncdPatch['mutations']>()
  for (const { patch } of encoded) {
    for (const mutation of patch.mutations ?? []) {
      const index = bytesToHex(mutation.record!.index!.blob!)
      if (mutation.operation === SyncdOperation.REMOVE) live.delete(index)
      else live.set(index, [mutation])
    }
  }
  return {
    version: { version: BigInt(last.state.version) },
    records: [...live.values()].map(mutations => mutations![0]!.record!),
    mac: AppState.snapshotMac(
      last.state.hash,
      last.state.version,
      name,
      mutationKeys.snapshotMacKey,
    ),
    keyId: { id: keyId },
  }
}

describe('snapshots', () => {
  const first = AppState.encodePatch(
    archive(BOB, true),
    ownKey,
    AppState.emptyState(),
    ivFor(1),
  )
  const second = AppState.encodePatch(
    archive(BOB_LID, true),
    ownKey,
    first.state,
    ivFor(2),
  )
  const third = AppState.encodePatch(
    { ...archive(BOB, true), operation: 'remove' },
    ownKey,
    second.state,
    ivFor(3),
  )

  it('decodes a snapshot into the state the patches lead to', () => {
    const snapshot = snapshotAfter('regular_low', [first, second, third])
    const decoded = Result.getOrThrow(
      AppState.decodeSnapshot('regular_low', snapshot, keys),
    )
    assert.strictEqual(decoded.state.version, 3)
    assert.deepStrictEqual(decoded.state.hash, third.state.hash)
    assert.deepStrictEqual(
      decoded.state.indexValueMap,
      third.state.indexValueMap,
    )
    assert.deepStrictEqual(
      decoded.mutations.map(m => [m.operation, m.index[1]]),
      [['set', BOB_LID]],
    )
    // Patches after the snapshot continue from it.
    const fourth = AppState.encodePatch(
      archive(BOB, false),
      ownKey,
      decoded.state,
      ivFor(4),
    )
    const after = Result.getOrThrow(
      AppState.decodePatches(
        'regular_low',
        [resolved(fourth.patch)],
        decoded.state,
        keys,
      ),
    )
    assert.strictEqual(after.state.version, 4)
  })

  it('keeps quiet about a snapshot no newer than the stored version', () => {
    const snapshot = snapshotAfter('regular_low', [first, second])
    const decoded = Result.getOrThrow(
      AppState.decodeSnapshot('regular_low', snapshot, keys, { since: 2 }),
    )
    assert.deepStrictEqual(decoded.mutations, [])
    assert.strictEqual(decoded.state.version, 2)
  })

  it('fails with Mac on a tampered snapshot and MissingKey without the key', () => {
    const snapshot = snapshotAfter('regular_low', [first, second])
    const tampered = AppState.decodeSnapshot(
      'regular_low',
      { ...snapshot, mac: run(32, 0) },
      keys,
    )
    assert.isTrue(Result.isFailure(tampered))
    if (Result.isFailure(tampered)) {
      assert.strictEqual(tampered.failure.reason, 'Mac')
    }
    const unknown = AppState.decodeSnapshot('regular_low', snapshot, new Map())
    assert.isTrue(Result.isFailure(unknown))
    if (Result.isFailure(unknown)) {
      assert.strictEqual(unknown.failure.reason, 'MissingKey')
    }
  })

  it('decodes a snapshot blob', () => {
    const snapshot = Result.getOrThrow(
      AppState.decodeSnapshotBlob(hex(F.syncdSnapshot)),
    )
    assert.strictEqual(snapshot.version?.version, 5n)
    assert.strictEqual(snapshot.records?.length, 1)
  })
})

describe('stanzas', () => {
  it('builds the sync query', () => {
    const query = AppState.syncQuery([
      { name: 'regular_high', version: 0, returnSnapshot: true },
      { name: 'regular', version: 12, returnSnapshot: false },
    ])
    assert.deepStrictEqual(query.attrs, {
      to: 's.whatsapp.net',
      xmlns: 'w:sync:app:state',
      type: 'set',
    })
    const sync = Option.getOrThrow(child(query, 'sync'))
    assert.deepStrictEqual(
      children(sync, 'collection').map(c => c.attrs),
      [
        { name: 'regular_high', version: '0', return_snapshot: 'true' },
        { name: 'regular', version: '12', return_snapshot: 'false' },
      ],
    )
  })

  it('builds the patch query with the version before the patch', () => {
    const encoded = AppState.encodePatch(
      archive(BOB, true),
      ownKey,
      { ...AppState.emptyState(), version: 4 },
      ivFor(1),
    )
    const query = AppState.patchQuery('regular_low', 4, encoded.patch)
    const collection = Option.getOrThrow(
      child(Option.getOrThrow(child(query, 'sync')), 'collection'),
    )
    assert.deepStrictEqual(collection.attrs, {
      name: 'regular_low',
      version: '4',
      return_snapshot: 'false',
    })
    const patch = Option.getOrThrow(child(collection, 'patch'))
    assert.deepStrictEqual(
      Result.getOrThrow(SyncdPatch.decode(patch.content as Uint8Array)),
      encoded.patch,
    )
  })

  it('parses a sync reply with patches, a snapshot and an error', () => {
    const reply: BinaryNode = node('iq', { type: 'result' }, [
      node('sync', {}, [
        node(
          'collection',
          { name: 'regular_low', version: '3', has_more_patches: 'true' },
          [
            node('patches', {}, [
              node('patch', {}, hex(F.syncdPatch)),
              node('patch', {}, hex(F.syncdPatchExternal)),
            ]),
          ],
        ),
        node('collection', { name: 'regular_high', version: '0' }, [
          node('snapshot', {}, ExternalBlobReference.encode(snapshotRef)),
        ]),
        node('collection', { name: 'critical_block', version: '0' }, [
          node('error', { code: '404', text: 'not-found' }),
        ]),
      ]),
    ])
    const parsed = Result.getOrThrow(AppState.parseSyncReply(reply))
    assert.deepStrictEqual(
      parsed.map(c => [c.name, c.patches.length, c.hasMorePatches]),
      [
        ['regular_low', 2, true],
        ['regular_high', 0, false],
        ['critical_block', 0, false],
      ],
    )
    assert.strictEqual(
      parsed[0]?.patches[1]?.externalMutations?.directPath,
      '/v/t62.1-24/app-state?ccb=11-4&oh=x',
    )
    assert.deepStrictEqual(
      Option.map(parsed[1]!.snapshot, s => s.directPath),
      Option.some('/v/t62.1-24/app-state?ccb=11-4&oh=x'),
    )
    assert.deepStrictEqual(
      parsed[2]?.error,
      Option.some({ code: '404', text: 'not-found' }),
    )
  })

  it('rejects a reply without <sync> or with an unknown collection', () => {
    assert.isTrue(
      Result.isFailure(AppState.parseSyncReply(node('iq', { type: 'result' }))),
    )
    const unknown = AppState.parseSyncReply(
      node('iq', {}, [
        node('sync', {}, [node('collection', { name: 'nope', version: '0' })]),
      ]),
    )
    assert.isTrue(Result.isFailure(unknown))
  })

  it('reads the collections of a server_sync notification', () => {
    assert.deepStrictEqual(
      AppState.serverSyncCollections(
        node('notification', { type: 'server_sync' }, [
          node('collection', { name: 'regular', version: '9' }),
          node('collection', { name: 'bogus' }),
        ]),
      ),
      ['regular'],
    )
  })
})

describe('key messages', () => {
  it('reads a key share and ignores other messages', () => {
    const message = Result.getOrThrow(Message.decode(hex(F.keyShareMessage)))
    const shared = AppState.keyShareOf(message)
    assert.deepStrictEqual(
      Option.map(shared, keys => keys.map(k => [k.id, k.timestamp])),
      Option.some([[KEY_ID, 1_700_000_000_000]]),
    )
    assert.isTrue(Option.isNone(AppState.keyShareOf({ conversation: 'hi' })))
  })

  it('builds a key request, dropping ids that are not base64', () => {
    const request = AppState.keyRequest([KEY_ID, '***', 'BAUG'])
    assert.strictEqual(
      request.protocolMessage?.type,
      ProtocolMessageType.APP_STATE_SYNC_KEY_REQUEST,
    )
    assert.deepStrictEqual(
      request.protocolMessage?.appStateSyncKeyRequest?.keyIds?.map(
        k => k.keyId,
      ),
      [keyId, Uint8Array.from([4, 5, 6])],
    )
  })
})

const mutation = (
  index: ReadonlyArray<string>,
  value: SyncActionValue,
  operation: AppState.Operation = 'set',
): Mutation => ({ operation, index, value, apiVersion: 3 })

describe('actions', () => {
  it('interprets chat actions', () => {
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['archive', BOB], { archiveChatAction: { archived: true } }),
      ),
      AppState.Action.Archive({ jid: BOB, archived: true }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['pin_v1', BOB], { pinAction: { pinned: true } }),
      ),
      AppState.Action.Pin({ jid: BOB, pinned: true }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['mute', BOB], {
          muteAction: { muted: true, muteEndTimestamp: 1_700_086_400_000n },
        }),
      ),
      AppState.Action.Mute({
        jid: BOB,
        muted: true,
        until: Option.some(1_700_086_400_000),
      }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['mute', BOB], { muteAction: { muted: false } }),
      ),
      AppState.Action.Mute({ jid: BOB, muted: false, until: Option.none() }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['markChatAsRead', BOB], {
          markChatAsReadAction: { read: true },
        }),
      ),
      AppState.Action.MarkRead({ jid: BOB, read: true }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['star', BOB, 'MSG1', '1', '0'], {
          starAction: { starred: true },
        }),
      ),
      AppState.Action.Star({
        key: { remoteJid: BOB, fromMe: true, id: 'MSG1' },
        starred: true,
      }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['deleteMessageForMe', 'g@g.us', 'MSG2', '0', BOB], {
          deleteMessageForMeAction: { deleteMedia: false },
        }),
      ),
      AppState.Action.DeleteMessage({
        key: {
          remoteJid: 'g@g.us',
          fromMe: false,
          id: 'MSG2',
          participant: BOB,
        },
      }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['clearChat', BOB, '1', '0'], { clearChatAction: {} }),
      ),
      AppState.Action.ClearChat({ jid: BOB }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['deleteChat', BOB, '1'], { deleteChatAction: {} }),
      ),
      AppState.Action.DeleteChat({ jid: BOB }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['lock_chat', BOB], { lockChatAction: { locked: true } }),
      ),
      AppState.Action.Lock({ jid: BOB, locked: true }),
    )
  })

  it('interprets contacts, names and mappings', () => {
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['contact', BOB], {
          contactAction: {
            fullName: 'Bob Example',
            firstName: 'Bob',
            lidJid: BOB_LID,
          },
        }),
      ),
      AppState.Action.Contact({
        jid: BOB,
        name: 'Bob Example',
        firstName: 'Bob',
        username: undefined,
        lid: BOB_LID,
        pn: BOB,
      }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['contact', BOB_LID], {
          lidContactAction: { fullName: 'Bob' },
        }),
      ),
      AppState.Action.Contact({
        jid: BOB_LID,
        name: 'Bob',
        firstName: undefined,
        username: undefined,
        lid: BOB_LID,
        pn: undefined,
      }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['pn_for_lid_chat', BOB_LID], {
          pnForLidChatAction: { pnJid: BOB },
        }),
      ),
      AppState.Action.LidMapping({ lid: BOB_LID, pn: BOB }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['setting_pushName'], { pushNameSetting: { name: 'Rick' } }),
      ),
      AppState.Action.PushName({ name: 'Rick' }),
    )
  })

  it('interprets settings and labels, and reports the rest as unknown', () => {
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['setting_locale'], { localeSetting: { locale: 'en' } }),
      ),
      AppState.Action.Setting({ setting: 'locale', value: 'en' }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['setting_timeFormat'], {
          timeFormatAction: { isTwentyFourHourFormatEnabled: true },
        }),
      ),
      AppState.Action.Setting({ setting: 'timeFormat24h', value: true }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['setting_unarchiveChats'], {
          unarchiveChatsSetting: { unarchiveChats: false },
        }),
      ),
      AppState.Action.Setting({ setting: 'unarchiveChats', value: false }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['label_edit', '3'], {
          labelEditAction: { name: 'Work', color: 2 },
        }),
      ),
      AppState.Action.Label({
        id: '3',
        name: 'Work',
        color: 2,
        deleted: false,
      }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(
        mutation(['label_message', '3', BOB, 'MSG1'], {
          labelAssociationAction: { labeled: true },
        }),
      ),
      AppState.Action.LabelAssociation({
        labelId: '3',
        jid: BOB,
        messageId: 'MSG1',
        labeled: true,
      }),
    )
    assert.deepStrictEqual(
      AppState.actionOf(mutation(['something_else', 'x'], { timestamp: 1n })),
      AppState.Action.Unknown(),
    )
    assert.deepStrictEqual(
      AppState.actionOf(mutation(['star'], { starAction: { starred: true } })),
      AppState.Action.Unknown(),
    )
  })

  it('collects LID mappings from contacts and mapping actions', () => {
    assert.deepStrictEqual(
      AppState.lidMappingEntries([
        AppState.Action.LidMapping({ lid: BOB_LID, pn: BOB }),
        AppState.Action.Contact({
          jid: '15550001111@s.whatsapp.net',
          name: 'A',
          firstName: undefined,
          username: undefined,
          lid: '111@lid',
          pn: '15550001111@s.whatsapp.net',
        }),
        AppState.Action.Archive({ jid: BOB, archived: true }),
      ]),
      {
        '5511999998888': BOB_LID,
        '98765432109876_reverse': BOB,
        '15550001111': '111@lid',
        '111_reverse': '15550001111@s.whatsapp.net',
      },
    )
  })
})

describe('modifications', () => {
  const lastMessages = [
    {
      key: { remoteJid: BOB, fromMe: false, id: 'M1' },
      timestamp: 1_700_000_000,
    },
    {
      key: { remoteJid: BOB, fromMe: true, id: 'M2' },
      timestamp: 1_700_000_010,
    },
  ]

  it('builds the archive record with its message range', () => {
    const input = AppState.patchFor(
      BOB,
      AppState.ChatModification.Archive({ archived: true, lastMessages }),
      1_700_000_020_000,
    )
    assert.deepStrictEqual(input, {
      collection: 'regular_low',
      index: ['archive', BOB],
      value: {
        timestamp: 1_700_000_020_000n,
        archiveChatAction: {
          archived: true,
          messageRange: {
            lastMessageTimestamp: 1_700_000_010n,
            messages: [
              {
                key: { remoteJid: BOB, fromMe: false, id: 'M1' },
                timestamp: 1_700_000_000n,
              },
              {
                key: { remoteJid: BOB, fromMe: true, id: 'M2' },
                timestamp: 1_700_000_010n,
              },
            ],
          },
        },
      },
      operation: 'set',
      apiVersion: 3,
    })
  })

  it('builds the other records', () => {
    const at = 1_700_000_020_000
    const collections = (
      [
        AppState.ChatModification.Pin({ pinned: true }),
        AppState.ChatModification.Mute({
          muted: true,
          until: Option.some(at + 1000),
        }),
        AppState.ChatModification.Mute({ muted: false, until: Option.none() }),
        AppState.ChatModification.MarkRead({ read: false, lastMessages: [] }),
        AppState.ChatModification.Star({
          key: { remoteJid: BOB, fromMe: true, id: 'M2' },
          starred: true,
        }),
        AppState.ChatModification.DeleteMessage({
          key: { remoteJid: BOB, fromMe: false, id: 'M1', participant: BOB },
          timestamp: 1_700_000_000,
        }),
        AppState.ChatModification.ClearChat({ lastMessages }),
        AppState.ChatModification.DeleteChat({ lastMessages }),
        AppState.ChatModification.Contact({
          name: 'Bob Example',
          firstName: 'Bob',
        }),
      ] as const
    ).map(modification => AppState.patchFor(BOB, modification, at))
    assert.deepStrictEqual(
      collections.map(input => [
        input.collection,
        input.index,
        input.apiVersion,
      ]),
      [
        ['regular_low', ['pin_v1', BOB], 5],
        ['regular_high', ['mute', BOB], 2],
        ['regular_high', ['mute', BOB], 2],
        ['regular_low', ['markChatAsRead', BOB], 3],
        ['regular_low', ['star', BOB, 'M2', '1', '0'], 2],
        ['regular_high', ['deleteMessageForMe', BOB, 'M1', '0', BOB], 3],
        ['regular_high', ['clearChat', BOB, '1', '0'], 6],
        ['regular_high', ['deleteChat', BOB, '1'], 6],
        ['critical_unblock_low', ['contact', BOB], 2],
      ],
    )
    assert.deepStrictEqual(collections[1]?.value.muteAction, {
      muted: true,
      muteEndTimestamp: BigInt(at + 1000),
    })
    assert.deepStrictEqual(collections[2]?.value.muteAction, { muted: false })
    assert.deepStrictEqual(collections[3]?.value.markChatAsReadAction, {
      read: false,
      messageRange: {},
    })
    assert.deepStrictEqual(collections[8]?.value.contactAction, {
      fullName: 'Bob Example',
      firstName: 'Bob',
      saveOnPrimaryAddressbook: true,
    })
    // Every modification round-trips through its own action.
    for (const input of collections) {
      const encoded = AppState.encodePatch(
        input,
        ownKey,
        AppState.emptyState(),
        ivFor(9),
      )
      const decoded = Result.getOrThrow(
        AppState.decodePatches(
          input.collection,
          [resolved(encoded.patch)],
          AppState.emptyState(),
          keys,
        ),
      )
      assert.notStrictEqual(
        AppState.actionOf(decoded.mutations[0]!)._tag,
        'Unknown',
      )
    }
  })
})
