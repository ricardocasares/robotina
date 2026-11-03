import {
  Array,
  Effect,
  Match,
  Option,
  Record,
  Stream,
  SubscriptionRef,
  pipe,
} from 'effect'

import { AppState, Jid } from '@robotina/whatsapp'
import type {
  AuthStore,
  WhatsAppClient,
  WhatsAppEvent,
} from '@robotina/whatsapp'

import type { ClassificationStoreService, Job } from '../classification/store'
import { type ChatJid, decode, isLid, userOf } from '../domain/chatJid'
import * as ChatMessage from '../domain/chatMessage'
import { isEligible } from '../domain/classificationInput'
import * as Directory from '../domain/directory'
import { toMe } from '../domain/session'
import type { ChatStoreService } from './chatStore'

/**
 * Folds the client's events into the `ChatStore`, so the directory follows
 * the account whether or not the chat page is open: history chunks, live
 * messages, delivery statuses and app-state changes each become one
 * `update`. The session resource forks it in its scope, so it lives as long
 * as the connection.
 */

type Change = (directory: Directory.Directory) => Directory.Directory

/** The change an event makes to the directory, or `None` for an event the directory does not follow. */
const toChange = (event: WhatsAppEvent): Option.Option<Change> =>
  Match.value(event).pipe(
    Match.withReturnType<Option.Option<Change>>(),
    Match.tag('HistorySync', ({ chunk }) =>
      Option.some(directory => Directory.applyHistoryChunk(directory, chunk)),
    ),
    Match.tag('MessagesUpsert', ({ messages }) => {
      const chatMessages = Array.getSomes(
        Array.map(messages, ChatMessage.fromStored),
      )

      return Array.isReadonlyArrayNonEmpty(chatMessages)
        ? Option.some(directory =>
            Directory.applyMessages(directory, chatMessages),
          )
        : Option.none()
    }),
    Match.tag('MessageStatusUpdate', ({ key, status }) =>
      Option.some(directory =>
        Directory.applyStatus(
          directory,
          key,
          ChatMessage.statusFromCode(status),
        ),
      ),
    ),
    Match.tag('AppStateSync', ({ changes }) =>
      Option.some(directory =>
        Directory.applyActions(
          directory,
          Array.map(changes, change => change.action),
        ),
      ),
    ),
    Match.tag('PairingSuccess', ({ me }) =>
      Option.some(directory =>
        Directory.withMe(directory, Option.some(toMe(me))),
      ),
    ),
    Match.orElse(() => Option.none()),
  )

/**
 * One event, folded in. Whatever goes wrong with it is logged and the next
 * event is processed: a store failure, and a reducer that throws while the
 * event is turned into a change.
 */
const handle = (chats: ChatStoreService, event: WhatsAppEvent) =>
  Effect.suspend(() =>
    Option.match(toChange(event), {
      onNone: () => Effect.void,
      onSome: change => Effect.asVoid(chats.update(change)),
    }),
  ).pipe(
    Effect.catchTag('ChatStoreError', error =>
      Effect.logWarning('the chat store did not take an event').pipe(
        Effect.annotateLogs({ event: event._tag, reason: error.reason }),
      ),
    ),
    Effect.catchDefect(defect =>
      Effect.logWarning('an event could not be turned into a change').pipe(
        Effect.annotateLogs({ event: event._tag, defect: String(defect) }),
      ),
    ),
  )

const toJob = (message: ChatMessage.ChatMessage): Job => ({
  chatJid: message.chatJid,
  messageId: ChatMessage.idOf(message.key),
  key: message.key,
  timestamp: message.timestamp,
  attempts: 0,
})

/** The live messages a decision model should read go on the classification queue; a store failure is logged and the next event is processed. */
const enqueue = (
  classification: ClassificationStoreService,
  event: WhatsAppEvent,
): Effect.Effect<void> =>
  Match.value(event).pipe(
    Match.withReturnType<Effect.Effect<void>>(),
    Match.tag('MessagesUpsert', ({ messages }) =>
      classification
        .enqueue(
          pipe(
            messages,
            Array.map(ChatMessage.fromStored),
            Array.getSomes,
            Array.filter(isEligible),
            Array.map(toJob),
          ),
        )
        .pipe(
          Effect.catchTag('ClassificationStoreError', error =>
            Effect.logWarning(
              'the classification queue did not take an event',
            ).pipe(
              Effect.annotateLogs({ event: event._tag, reason: error.reason }),
            ),
          ),
        ),
    ),
    Match.orElse(() => Effect.void),
  )

/** The client files the LID to phone-number pairs it learns from stanzas under this key, by `${lidUser}_reverse`. */
const reverseKeyOf = (lid: ChatJid): string => `${userOf(lid)}_reverse`

const lidMappingOf = (
  lid: ChatJid,
  found: Readonly<Record<string, string>>,
): Option.Option<AppState.Action> =>
  pipe(
    Option.fromNullishOr(found[reverseKeyOf(lid)]),
    Option.map(pnUser =>
      AppState.Action.LidMapping({
        lid,
        pn: Jid.encode(pnUser, Jid.S_WHATSAPP_NET),
      }),
    ),
  )

/**
 * The client learns LID to phone-number pairs from stanzas the directory
 * never sees as events; a chat still filed under a LID is looked up there and,
 * when the pair is known, folded into its phone-number chat.
 */
const reconcileLidMappings = (
  chats: ChatStoreService,
  auth: AuthStore['Service'],
) =>
  Effect.gen(function* () {
    const directory = yield* SubscriptionRef.get(chats.directory)
    const unmapped = pipe(
      Record.keys(directory.chats),
      Array.map(decode),
      Array.getSomes,
      Array.filter(lid => isLid(lid) && !Record.has(directory.lidToPn, lid)),
    )

    if (Array.isReadonlyArrayEmpty(unmapped)) {
      return
    }

    const found = yield* auth.getKeys(
      'lid-mapping',
      Array.map(unmapped, reverseKeyOf),
    )
    const actions = Array.getSomes(
      Array.map(unmapped, lid => lidMappingOf(lid, found)),
    )

    if (Array.isReadonlyArrayNonEmpty(actions)) {
      yield* chats.update(current => Directory.applyActions(current, actions))
    }
  }).pipe(
    Effect.catch(error =>
      Effect.logWarning('the LID mappings could not be reconciled').pipe(
        Effect.annotateLogs({ reason: error.reason }),
      ),
    ),
    Effect.catchDefect(defect =>
      Effect.logWarning('reconciling the LID mappings died').pipe(
        Effect.annotateLogs({ defect: String(defect) }),
      ),
    ),
  )

/** Whether an event can leave a chat filed under a LID the client already knows the number of. */
const mayFileUnderLid = (event: WhatsAppEvent): boolean =>
  Match.value(event).pipe(
    Match.withReturnType<boolean>(),
    Match.tag('HistorySync', 'MessagesUpsert', () => true),
    Match.orElse(() => false),
  )

/** Chats a directory kept before it knew their phone numbers are folded once, before any event. */
const foldKeptDuplicates = (chats: ChatStoreService) =>
  Effect.asVoid(chats.update(Directory.foldDuplicateChats)).pipe(
    Effect.catchTag('ChatStoreError', error =>
      Effect.logWarning('the chat store did not fold its duplicate chats').pipe(
        Effect.annotateLogs({ reason: error.reason }),
      ),
    ),
  )

/**
 * Folds what the directory already held and looks up the pairs the client
 * knows, then consumes `client.events` in order until it ends, looking the
 * pairs up again after an event that may have filed a chat under a LID;
 * never fails.
 */
export const run = (
  client: WhatsAppClient['Service'],
  chats: ChatStoreService,
  auth: AuthStore['Service'],
  classification: ClassificationStoreService,
): Effect.Effect<void> =>
  foldKeptDuplicates(chats).pipe(
    Effect.andThen(reconcileLidMappings(chats, auth)),
    Effect.andThen(
      Stream.runForEach(client.events, event =>
        handle(chats, event).pipe(
          Effect.andThen(enqueue(classification, event)),
          Effect.andThen(
            mayFileUnderLid(event)
              ? reconcileLidMappings(chats, auth)
              : Effect.void,
          ),
        ),
      ),
    ),
  )
