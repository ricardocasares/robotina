import {
  Array,
  Effect,
  Layer,
  Option,
  Record,
  Ref,
  Stream,
  SubscriptionRef,
} from 'effect'
import { describe, expect, it } from 'vitest'

import { AuthStore, ConnectionState, WhatsAppEvent } from '@robotina/whatsapp'
import type {
  AppState,
  HistorySync,
  StoredMessage,
  WhatsAppClient,
} from '@robotina/whatsapp'

import { ClassificationStore } from '../classification/store'
import { type ChatJid, decode } from '../domain/chatJid'
import * as ChatMessage from '../domain/chatMessage'
import * as Directory from '../domain/directory'
import { toMe } from '../domain/session'
import { ChatStore, ChatStoreError } from './chatStore'
import type { ChatStoreService } from './chatStore'
import { run } from './projector'

// ---------------------------------------------------------------------------
// Fixtures

const ANN: ChatJid = Option.getOrThrow(decode('5491112345678@s.whatsapp.net'))

const unused = () => Effect.die('unused')

/** A client whose events are the given ones; nothing else of it is ever called. */
const clientOf = (
  events: ReadonlyArray<WhatsAppEvent>,
): WhatsAppClient['Service'] => ({
  events: Stream.fromIterable(events),
  state: Effect.runSync(
    SubscriptionRef.make<ConnectionState>(
      ConnectionState.Closed({ code: 0, reason: '' }),
    ),
  ),
  me: Effect.die('unused'),
  closed: Effect.die('unused'),
  sendText: unused,
  sendMessage: unused,
  sendMedia: unused,
  downloadMedia: unused,
  requestMediaReupload: unused,
  requestHistory: unused,
  readMessages: unused,
  modifyChat: unused,
  syncAppState: unused,
  sendReceipt: unused,
  requestPairingCode: unused,
  logout: Effect.die('unused'),
  groupMetadata: unused,
})

const chunk: HistorySync.HistoryChunk = {
  syncType: 0,
  chats: [],
  contacts: [],
  messages: [],
  statusMessages: [],
  lidMappings: [],
  pastParticipants: [],
}

const stored: StoredMessage = {
  key: { remoteJid: ANN, fromMe: false, id: 'M1' },
  timestamp: 1_700_000_000,
  status: 2,
}

const archive: AppState.Change = {
  mutation: {
    operation: 'set',
    index: ['archive', ANN],
    value: {},
    apiVersion: undefined,
  },
  action: { _tag: 'Archive', jid: ANN, archived: true },
}

const me = { id: ANN, lid: undefined, name: 'Ann' }

const history = WhatsAppEvent.HistorySync({
  chunk,
  isLatest: true,
  peerDataRequestSessionId: undefined,
})
const upsert = WhatsAppEvent.MessagesUpsert({
  messages: [stored],
  type: 'notify',
})
const status = WhatsAppEvent.MessageStatusUpdate({ key: stored.key, status: 4 })
const appState = WhatsAppEvent.AppStateSync({
  collection: 'regular',
  version: 1,
  changes: [archive],
})
const pairing = WhatsAppEvent.PairingSuccess({ me })

const qrCode = WhatsAppEvent.QrCode({ qr: 'qr' })

/** Events the directory does not follow. */
const ignored: ReadonlyArray<WhatsAppEvent> = [
  qrCode,
  WhatsAppEvent.CredsUpdate(),
  WhatsAppEvent.ConnectionUpdate({ state: ConnectionState.Connecting() }),
  WhatsAppEvent.MessageReceipt({
    key: stored.key,
    receiptType: 'read',
    participant: undefined,
    timestamp: 1_700_000_000,
  }),
]

type Change = (directory: Directory.Directory) => Directory.Directory

/** The reducers, applied the way the projector should apply them to `events`. */
const expectedChanges: ReadonlyArray<Change> = [
  directory => Directory.applyHistoryChunk(directory, chunk),
  directory =>
    Directory.applyMessages(
      directory,
      Array.getSomes(Array.map([stored], ChatMessage.fromStored)),
    ),
  directory =>
    Directory.applyStatus(directory, stored.key, ChatMessage.statusFromCode(4)),
  directory => Directory.applyActions(directory, [archive.action]),
  directory => Directory.withMe(directory, Option.some(toMe(me))),
]

const foldChanges = (changes: ReadonlyArray<Change>): Directory.Directory =>
  Array.reduce(changes, Directory.empty(), (directory, change) =>
    change(directory),
  )

/** A store that counts the updates it is asked for and fails the ones `failure` picks. */
const instrumented = (
  failure: (
    call: number,
  ) => Option.Option<Effect.Effect<never, ChatStoreError>>,
) =>
  Effect.gen(function* () {
    const memory = yield* ChatStore
    const calls = yield* Ref.make(0)
    const service: ChatStoreService = {
      ...memory,
      update: change =>
        Ref.getAndUpdate(calls, count => count + 1).pipe(
          Effect.flatMap(call =>
            Option.match(failure(call), {
              onNone: () => memory.update(change),
              onSome: failing => failing,
            }),
          ),
        ),
    }

    return { service, calls }
  })

const noFailure = () => Option.none<Effect.Effect<never, ChatStoreError>>()

const provided = <A, E>(
  effect: Effect.Effect<A, E, ChatStore | AuthStore | ClassificationStore>,
): Promise<A> =>
  Effect.runPromise(
    Effect.provide(
      effect,
      Layer.mergeAll(
        ChatStore.layerMemory,
        AuthStore.layerMemory,
        ClassificationStore.layerMemory,
      ),
    ),
  )

// ---------------------------------------------------------------------------

describe('Projector.run', () => {
  it('folds the events into the store, in order', () =>
    provided(
      Effect.gen(function* () {
        const auth = yield* AuthStore
        const classification = yield* ClassificationStore
        const store = yield* ChatStore

        yield* run(
          clientOf([history, upsert, status, appState, pairing]),
          store,
          auth,
          classification,
        )

        expect(yield* SubscriptionRef.get(store.directory)).toEqual(
          foldChanges(expectedChanges),
        )
      }),
    ))

  it('queues the live messages a decision model should read', () =>
    provided(
      Effect.gen(function* () {
        const auth = yield* AuthStore
        const store = yield* ChatStore
        const classification = yield* ClassificationStore
        const text = new TextEncoder().encode('hola')
        const incoming: StoredMessage = {
          key: { remoteJid: ANN, fromMe: false, id: 'T1' },
          timestamp: 1_700_000_100,
          status: 2,
          message: new Uint8Array([0x0a, text.length, ...text]),
        }
        const mine: StoredMessage = {
          ...incoming,
          key: { remoteJid: ANN, fromMe: true, id: 'T2' },
        }

        yield* run(
          clientOf([
            WhatsAppEvent.MessagesUpsert({
              messages: [stored, incoming, mine],
              type: 'notify',
            }),
          ]),
          store,
          auth,
          classification,
        )

        expect(yield* classification.dequeue(10)).toEqual([
          {
            chatJid: ANN,
            messageId: 'them-T1',
            key: incoming.key,
            timestamp: 1_700_000_100,
            attempts: 0,
          },
        ])
      }),
    ))

  it('applies each event after the one before it', () =>
    provided(
      Effect.gen(function* () {
        const auth = yield* AuthStore
        const classification = yield* ClassificationStore
        const store = yield* ChatStore
        const first = WhatsAppEvent.PairingSuccess({
          me: { id: ANN, lid: undefined, name: 'First' },
        })
        const second = WhatsAppEvent.PairingSuccess({
          me: { id: ANN, lid: undefined, name: 'Second' },
        })

        yield* run(
          clientOf([first, qrCode, second]),
          store,
          auth,
          classification,
        )

        expect((yield* SubscriptionRef.get(store.directory)).maybeMe).toEqual(
          Option.some(toMe({ id: ANN, name: 'Second' })),
        )
      }),
    ))

  it('makes one update to fold kept duplicates, then one per event it follows and none for the rest', () =>
    provided(
      Effect.gen(function* () {
        const auth = yield* AuthStore
        const classification = yield* ClassificationStore
        const { service, calls } = yield* instrumented(noFailure)

        yield* run(
          clientOf([
            ...ignored,
            history,
            status,
            ...ignored,
            appState,
            pairing,
            WhatsAppEvent.MessagesUpsert({ messages: [], type: 'append' }),
          ]),
          service,
          auth,
          classification,
        )

        expect(yield* Ref.get(calls)).toBe(5)
      }),
    ))

  it('keeps going after a store failure', () =>
    provided(
      Effect.gen(function* () {
        const auth = yield* AuthStore
        const classification = yield* ClassificationStore
        const { service, calls } = yield* instrumented(call =>
          call === 1
            ? Option.some(
                Effect.fail(new ChatStoreError({ reason: 'save directory' })),
              )
            : Option.none(),
        )
        const store = yield* ChatStore

        const finished = yield* run(
          clientOf([pairing, status, pairing]),
          service,
          auth,
          classification,
        )

        expect(finished).toBeUndefined()
        expect(yield* Ref.get(calls)).toBe(4)
        expect((yield* SubscriptionRef.get(store.directory)).maybeMe).toEqual(
          Option.some(toMe(me)),
        )
      }),
    ))

  it('keeps going after an update that dies', () =>
    provided(
      Effect.gen(function* () {
        const auth = yield* AuthStore
        const classification = yield* ClassificationStore
        const { service, calls } = yield* instrumented(call =>
          call === 1 ? Option.some(Effect.die('boom')) : Option.none(),
        )
        const store = yield* ChatStore

        yield* run(clientOf([history, pairing]), service, auth, classification)

        expect(yield* Ref.get(calls)).toBe(3)
        expect((yield* SubscriptionRef.get(store.directory)).maybeMe).toEqual(
          Option.some(toMe(me)),
        )
      }),
    ))

  it('completes when the stream is empty', () =>
    provided(
      Effect.gen(function* () {
        const auth = yield* AuthStore
        const classification = yield* ClassificationStore
        const store = yield* ChatStore

        yield* run(clientOf([]), store, auth, classification)

        expect(yield* SubscriptionRef.get(store.directory)).toEqual(
          Directory.empty(),
        )
      }),
    ))

  it('files a chat under the number the client already knows for its LID', () =>
    provided(
      Effect.gen(function* () {
        const auth = yield* AuthStore
        const classification = yield* ClassificationStore
        const store = yield* ChatStore
        const lid = Option.getOrThrow(decode('98765432109876@lid'))
        const kept: Directory.Directory = {
          ...Directory.empty(),
          chats: {
            [lid]: {
              jid: lid,
              kind: 'Person',
              maybeName: Option.none(),
              unreadCount: 2,
              isArchived: false,
              maybePinnedAt: Option.none(),
              mute: { _tag: 'NotMuted' },
              isReadOnly: false,
              maybeLastMessage: Option.none(),
              lastActivityAt: 7,
              isHistoryComplete: false,
            },
          },
        }

        yield* store.update(() => kept)
        yield* auth.setKeys({
          'lid-mapping': {
            '5491112345678': '98765432109876',
            '98765432109876_reverse': '5491112345678',
          },
        })
        yield* run(clientOf([]), store, auth, classification)

        const directory = yield* SubscriptionRef.get(store.directory)

        expect(Record.keys(directory.chats)).toEqual([ANN])
        expect(directory.lidToPn).toEqual({ [lid]: ANN })
        expect(
          Option.map(
            Record.get(directory.chats, ANN),
            chat => chat.unreadCount,
          ),
        ).toEqual(Option.some(2))
      }),
    ))
})
