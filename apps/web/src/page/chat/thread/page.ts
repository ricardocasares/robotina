import {
  Array,
  Data,
  Duration,
  Effect,
  Match,
  Option,
  Order,
  Predicate,
  Schema,
  String,
  pipe,
} from 'effect'
import { Command, ManagedResource, Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Avatar,
  Button,
  Icon,
  Spinner,
  Textarea,
  VirtualList,
} from '@robotina/ui'
import { MessageKey } from '@robotina/whatsapp'
import type {
  MessageStoreError,
  SendError,
  StoredMessage,
} from '@robotina/whatsapp'

import type { Chat } from '../../../domain/chat'
import { ChatJid } from '../../../domain/chatJid'
import {
  ChatMessage,
  DeliveryStatus,
  fromStored,
} from '../../../domain/chatMessage'
import * as Directory from '../../../domain/directory'
import { dayLabel } from '../../../domain/messageTime'
import * as PhoneNumber from '../../../domain/phoneNumber'
import { type SessionState, isConnected } from '../../../domain/session'
import * as Thread from '../../../domain/thread'
import { chatRouter } from '../../../route'
import { Database, type DatabaseService } from '../../../whatsapp/database'
import { Session, type SessionService } from '../../../whatsapp/session'
import * as Row from './row'

/**
 * One open conversation: its header, the messages in a virtual list that
 * loads older ones as the reader scrolls up (from the local store first,
 * then from the phone), and the composer.
 *
 * The chat area hands the client's events over through `receiveMessages`,
 * `applyStatus` and `receiveHistoryChunk`, which take the Model and return
 * an update record, so it never builds one of this page's Messages.
 */

// DOMAIN

export const SendState = defineTaggedUnion({
  Idle: {},
  Sending: {},
  Failed: { reason: Schema.String },
})
export type SendState = typeof SendState.Type

const LOAD_OLDER_THRESHOLD_PX = 120

const FOLLOW_END_THRESHOLD_PX = 48

const COMPOSER_ID = 'chat-composer'

const listId = (chatJid: ChatJid): string => `chat-thread-${chatJid}`

const isSending = (send: SendState): boolean =>
  SendState.matchOrElse<boolean>(send, { Sending: () => true }, () => false)

const ThreadListView = VirtualList.view<Thread.ThreadRow>()

// MODEL

export const Model = Schema.Struct({
  thread: Thread.Thread,
  list: VirtualList.Model,
  draft: Schema.String,
  send: SendState,
})
export type Model = typeof Model.Type

export const init = (
  chatJid: ChatJid,
  aliases: ReadonlyArray<ChatJid> = [],
  isHistoryComplete = false,
): Model => ({
  thread: Thread.init(chatJid, aliases, isHistoryComplete),
  list: VirtualList.init({
    id: listId(chatJid),
    rowHeightPx: Row.MESSAGE_ROW_HEIGHT_PX,
    initialScroll: { target: VirtualList.ScrollTarget.End() },
    followEnd: { thresholdPx: FOLLOW_END_THRESHOLD_PX },
  }),
  draft: '',
  send: SendState.Idle(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotListMessage: { message: VirtualList.Message },
  CompletedLoadMessages: {
    chatJid: ChatJid,
    chatJids: Schema.Array(ChatJid),
    maybeBefore: Schema.Option(Schema.Int),
    messages: Schema.Array(ChatMessage),
  },
  FailedLoadMessages: {
    chatJid: ChatJid,
    chatJids: Schema.Array(ChatJid),
    reason: Schema.String,
  },
  CompletedRequestHistory: { chatJid: ChatJid, before: Schema.Int },
  FailedRequestHistory: { chatJid: ChatJid, reason: Schema.String },
  CompletedWaitForHistoryAnswer: { chatJid: ChatJid, before: Schema.Int },
  ClickedRetryOlder: {},
  UpdatedDraft: { value: Schema.String },
  PressedComposerEnter: {},
  ClickedSend: {},
  SucceededSendText: { message: ChatMessage },
  FailedSendText: { text: Schema.String, reason: Schema.String },
})
export type Message = typeof Message.Type

// COMMAND

const CHATS_NOT_OPEN = 'The chats are not open yet'

const NOT_CONNECTED = 'Not connected'

const OLDEST_NOT_STORED = 'The oldest message is no longer stored'

class OldestMessageNotStored extends Data.TaggedError(
  'OldestMessageNotStored',
) {}

const NOT_SHOWN_AFTER_SENDING = 'The message was sent, but it cannot be shown'

type CommandFailure =
  | ManagedResource.ResourceNotAvailable
  | MessageStoreError
  | SendError
  | OldestMessageNotStored

const describeFailure = (failure: CommandFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', ({ resource }) =>
      resource === Database.key ? CHATS_NOT_OPEN : NOT_CONNECTED,
    ),
    Match.tag(
      'MessageStoreError',
      ({ reason }) => `The messages could not be read: ${reason}`,
    ),
    Match.tag('SendError', error =>
      error.reason === 'NotConnected' ? NOT_CONNECTED : error.message,
    ),
    Match.tag('OldestMessageNotStored', () => OLDEST_NOT_STORED),
    Match.exhaustive,
  )

const describeDefect = (defect: unknown): string =>
  Predicate.isError(defect) ? defect.message : globalThis.String(defect)

const recoverWith =
  <Failed>(onFailure: (reason: string) => Failed) =>
  <Succeeded, R>(
    effect: Effect.Effect<Succeeded, CommandFailure, R>,
  ): Effect.Effect<Succeeded | Failed, never, R> =>
    effect.pipe(
      Effect.catch(failure =>
        Effect.succeed(onFailure(describeFailure(failure))),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(onFailure(describeDefect(defect))),
      ),
    )

const byNewest: Order.Order<StoredMessage> = Order.mapInput(
  Order.Number,
  stored => -stored.timestamp,
)

/** The pages of every address merged into the one page the thread asked for: newest first, `PAGE_SIZE` long. */
const newestPage = (
  stored: ReadonlyArray<StoredMessage>,
): ReadonlyArray<ChatMessage> =>
  pipe(
    Array.sort(stored, byNewest),
    Array.take(Thread.PAGE_SIZE),
    Array.map(fromStored),
    Array.getSomes,
  )

/**
 * A page of the store: the newest `PAGE_SIZE` messages before `maybeBefore`
 * (the first page has none), read under every address the chat's messages
 * are stored under.
 *
 * NOTE: `MessageStore.list` bounds the timestamp exclusively, so reading
 * before the oldest loaded second would skip the messages of that second
 * that a full page left behind. The bound here is one second later; the
 * thread drops the messages it already holds.
 */
export const LoadMessages = Command.define('LoadMessages', {
  args: {
    chatJid: ChatJid,
    chatJids: Schema.Array(ChatJid),
    maybeBefore: Schema.Option(Schema.Int),
  },
  messages: [Message.CompletedLoadMessages, Message.FailedLoadMessages],
  execute: ({ chatJid, chatJids, maybeBefore }) =>
    Database.get.pipe(
      Effect.flatMap(({ messages }) =>
        Effect.forEach(chatJids, jid =>
          messages.list(
            jid,
            Option.match(maybeBefore, {
              onNone: () => ({ limit: Thread.PAGE_SIZE }),
              onSome: before => ({
                limit: Thread.PAGE_SIZE,
                before: before + 1,
              }),
            }),
          ),
        ),
      ),
      Effect.map(pages =>
        Message.CompletedLoadMessages({
          chatJid,
          chatJids,
          maybeBefore,
          messages: newestPage(Array.flatten(pages)),
        }),
      ),
      recoverWith(reason =>
        Message.FailedLoadMessages({ chatJid, chatJids, reason }),
      ),
    ),
})

/** Asks the phone for messages older than `oldestKey`, which the store has to hold: the client takes a stored message. The phone answers later, with a history chunk. */
export const RequestHistory = Command.define('RequestHistory', {
  args: { chatJid: ChatJid, oldestKey: MessageKey, before: Schema.Int },
  messages: [Message.CompletedRequestHistory, Message.FailedRequestHistory],
  execute: ({ chatJid, oldestKey, before }) =>
    Database.get.pipe(
      Effect.flatMap(({ messages }) => messages.get(oldestKey)),
      Effect.flatMap(Effect.fromOption),
      Effect.catchTag('NoSuchElementError', () =>
        Effect.fail(new OldestMessageNotStored()),
      ),
      Effect.flatMap(oldestMessage =>
        Session.get.pipe(
          Effect.flatMap(({ client }) =>
            client.requestHistory({
              chatJid: oldestMessage.key.remoteJid,
              oldestMessage,
              count: Thread.PAGE_SIZE,
            }),
          ),
        ),
      ),
      Effect.as(Message.CompletedRequestHistory({ chatJid, before })),
      recoverWith(reason => Message.FailedRequestHistory({ chatJid, reason })),
    ),
})

/** How long the phone gets to answer a history request before the thread gives up on it. */
const HISTORY_ANSWER_TIMEOUT = Duration.seconds(30)

const PHONE_DID_NOT_ANSWER = 'Your phone did not answer. Try again.'

/** Waits for the phone's answer to a history request; when it ends first, the thread reports the silence. */
export const WaitForHistoryAnswer = Command.define('WaitForHistoryAnswer', {
  args: { chatJid: ChatJid, before: Schema.Int },
  messages: [Message.CompletedWaitForHistoryAnswer],
  execute: ({ chatJid, before }) =>
    Effect.sleep(HISTORY_ANSWER_TIMEOUT).pipe(
      Effect.as(Message.CompletedWaitForHistoryAnswer({ chatJid, before })),
    ),
})

export const SendText = Command.define('SendText', {
  args: { chatJid: ChatJid, text: Schema.String },
  messages: [Message.SucceededSendText, Message.FailedSendText],
  execute: ({ chatJid, text }) =>
    Session.get.pipe(
      Effect.flatMap(({ client }) => client.sendText(chatJid, text)),
      Effect.map(stored =>
        Option.match(fromStored(stored), {
          onNone: () =>
            Message.FailedSendText({ text, reason: NOT_SHOWN_AFTER_SENDING }),
          onSome: message => Message.SucceededSendText({ message }),
        }),
      ),
      recoverWith(reason => Message.FailedSendText({ text, reason })),
    ),
})

// UPDATE

type Requirements = DatabaseService | SessionService

type UpdateReturn = Update.Return<Model, Message, Requirements>

type UpdateStep = Update.Step<Model, Message, Requirements>

const listFold = {
  read: (model: Model) => Option.some(model.list),
  write: (model: Model, nextList: VirtualList.Model): Model =>
    modifyFields(model, { list: () => nextList }),
  toParentMessage: (message: VirtualList.Message): Message =>
    Message.GotListMessage({ message }),
}

const foldList = Update.foldChild({
  update: VirtualList.update,
  ...listFold,
})

const foldListItemsChanged = (rowKeys: ReadonlyArray<string>): UpdateStep =>
  Update.foldChildStep({
    update: (list: VirtualList.Model) =>
      VirtualList.informItemsChanged(list, rowKeys),
    ...listFold,
  })

const foldListScrollToEnd = Update.foldChildStep({
  update: VirtualList.scrollToEnd,
  ...listFold,
})

const rowKeysOf = (thread: Thread.Thread): ReadonlyArray<string> =>
  Array.map(
    Thread.rows(thread, () => ''),
    Thread.rowKey,
  )

/** Tells the list its rows changed, so it keeps the row in view where it is. */
const informRowsChanged: UpdateStep = model =>
  foldListItemsChanged(rowKeysOf(model.thread))(model)

const isSameRowKeys = Array.makeEquivalence(String.Equivalence)

/** Tells the list its rows changed when they differ from `previousRowKeys`. */
const informRowsChangedFrom =
  (previousRowKeys: ReadonlyArray<string>): UpdateStep =>
  model => {
    const rowKeys = rowKeysOf(model.thread)

    return isSameRowKeys(previousRowKeys, rowKeys)
      ? { model }
      : foldListItemsChanged(rowKeys)(model)
  }

const setThread =
  (nextThread: Thread.Thread): UpdateStep =>
  model => ({
    model: modifyFields(model, { thread: () => nextThread }),
  })

const oldestTimestampOf = (thread: Thread.Thread): Option.Option<number> =>
  Option.map(Thread.maybeOldest(thread), ({ timestamp }) => timestamp)

/** Reads the page before the oldest loaded message (the first page while there is none). */
const loadPage = (model: Model): UpdateReturn => ({
  model,
  commands: [
    LoadMessages({
      chatJid: model.thread.chatJid,
      chatJids: Thread.jidsOf(model.thread),
      maybeBefore: oldestTimestampOf(model.thread),
    }),
  ],
})

const startLoadingPage: UpdateStep = model =>
  loadPage(modifyFields(model, { thread: Thread.startLoading }))

const isNearTop = (listMessage: VirtualList.Message): boolean =>
  Match.value(listMessage).pipe(
    Match.withReturnType<boolean>(),
    Match.tag(
      'ObservedContainerScroll',
      ({ scrollTop }) => scrollTop < LOAD_OLDER_THRESHOLD_PX,
    ),
    Match.orElse(() => false),
  )

const loadOlderWhenNearTop =
  (listMessage: VirtualList.Message): UpdateStep =>
  model =>
    isNearTop(listMessage) &&
    Thread.canLoadOlder(model.thread) &&
    Option.isSome(Thread.maybeOldest(model.thread))
      ? startLoadingPage(model)
      : { model }

/** Whether a page for `maybeBefore`, read under `chatJids`, is the one this thread is waiting for. */
const isAwaitedPage = (
  thread: Thread.Thread,
  chatJid: ChatJid,
  chatJids: ReadonlyArray<ChatJid>,
  maybeBefore: Option.Option<number>,
): boolean =>
  thread.chatJid === chatJid &&
  Thread.isReadUnder(thread, chatJids) &&
  Thread.OlderMessages.matchOrElse<boolean>(
    thread.older,
    {
      Unknown: () => Option.isNone(maybeBefore),
      Loading: () => true,
      AskingPhone: ({ before }) =>
        Option.exists(maybeBefore, b => b === before),
    },
    () => false,
  )

const isAwaitingStore = (
  thread: Thread.Thread,
  chatJid: ChatJid,
  chatJids: ReadonlyArray<ChatJid>,
): boolean =>
  thread.chatJid === chatJid &&
  Thread.isReadUnder(thread, chatJids) &&
  Thread.OlderMessages.matchOrElse<boolean>(
    thread.older,
    { Unknown: () => true, Loading: () => true, AskingPhone: () => true },
    () => false,
  )

/** Whether the thread still waits for the phone's answer to the request made from `before`. */
const isAwaitingPhoneFor = (
  thread: Thread.Thread,
  chatJid: ChatJid,
  before: number,
): boolean =>
  thread.chatJid === chatJid &&
  Thread.OlderMessages.matchOrElse<boolean>(
    thread.older,
    { AskingPhone: ({ before: asked }) => asked === before },
    () => false,
  )

const isAwaitingPhone = (thread: Thread.Thread, chatJid: ChatJid): boolean =>
  thread.chatJid === chatJid &&
  Thread.OlderMessages.matchOrElse<boolean>(
    thread.older,
    { AskingPhone: () => true },
    () => false,
  )

/** Asks the phone for the messages before `oldest`. */
const askPhoneFrom = (model: Model, oldest: ChatMessage): UpdateReturn => ({
  model: modifyFields(model, {
    thread: thread => Thread.askPhone(thread, oldest.timestamp),
  }),
  commands: [
    RequestHistory({
      chatJid: model.thread.chatJid,
      oldestKey: oldest.key,
      before: oldest.timestamp,
    }),
  ],
})

/**
 * A store with nothing older goes to the phone, from the oldest message the
 * phone knows; a thread without one has nothing to ask from, and neither has
 * one whose phone already sent the last it holds.
 */
const askPhoneWhenStoreIsDry: UpdateStep = model =>
  Thread.OlderMessages.matchOrElse<UpdateReturn>(
    model.thread.older,
    {
      StoreDry: () =>
        Option.match(Thread.maybeHistoryAnchor(model.thread), {
          onNone: () => ({
            model: modifyFields(model, { thread: Thread.exhaust }),
          }),
          onSome: oldest =>
            model.thread.isHistoryComplete
              ? { model: modifyFields(model, { thread: Thread.exhaust }) }
              : askPhoneFrom(model, oldest),
        }),
    },
    () => ({ model }),
  )

const applyPage = (
  model: Model,
  page: ReadonlyArray<ChatMessage>,
): UpdateReturn =>
  Update.combine(model, [
    setThread(Thread.prependPage(model.thread, page)),
    askPhoneWhenStoreIsDry,
    informRowsChangedFrom(rowKeysOf(model.thread)),
  ])

/** The request could not reach the phone because the connection was down: the store stays dry and `informConnected` asks again. */
const dryThread: UpdateStep = model => ({
  model: modifyFields(model, { thread: Thread.dry }),
})

const failThread =
  (reason: string): UpdateStep =>
  model => ({
    model: modifyFields(model, {
      thread: thread => Thread.fail(thread, reason),
    }),
  })

const retryOlder: UpdateStep = model =>
  Thread.OlderMessages.matchOrElse<UpdateReturn>(
    model.thread.older,
    { Failed: () => loadPage(modifyFields(model, { thread: Thread.retry })) },
    () => ({ model }),
  )

const sendDraft = (model: Model): UpdateReturn => {
  const text = String.trim(model.draft)

  return String.isEmpty(text) || isSending(model.send)
    ? { model }
    : {
        model: modifyFields(model, {
          draft: () => '',
          send: () => SendState.Sending(),
        }),
        commands: [SendText({ chatJid: model.thread.chatJid, text })],
      }
}

const restoreDraft = (draft: string, text: string): string =>
  String.isEmpty(draft) ? text : `${text}\n${draft}`

const appendSent =
  (message: ChatMessage): UpdateStep =>
  model =>
    Update.combine(model, [
      stepModel => ({
        model: modifyFields(stepModel, {
          thread: thread => Thread.appendLive(thread, [message]),
          send: () => SendState.Idle(),
        }),
      }),
      informRowsChanged,
      foldListScrollToEnd,
    ])

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotListMessage: ({ message: listMessage }) =>
      Update.combine(model, [
        loadOlderWhenNearTop(listMessage),
        foldList(listMessage),
      ]),

    CompletedLoadMessages: ({ chatJid, chatJids, maybeBefore, messages }) =>
      isAwaitedPage(model.thread, chatJid, chatJids, maybeBefore)
        ? applyPage(model, messages)
        : { model },

    FailedLoadMessages: ({ chatJid, chatJids, reason }) =>
      isAwaitingStore(model.thread, chatJid, chatJids)
        ? failThread(reason)(model)
        : { model },

    CompletedRequestHistory: ({ chatJid, before }) =>
      isAwaitingPhoneFor(model.thread, chatJid, before)
        ? { model, commands: [WaitForHistoryAnswer({ chatJid, before })] }
        : { model },

    CompletedWaitForHistoryAnswer: ({ chatJid, before }) =>
      isAwaitingPhoneFor(model.thread, chatJid, before)
        ? failThread(PHONE_DID_NOT_ANSWER)(model)
        : { model },

    FailedRequestHistory: ({ chatJid, reason }) =>
      isAwaitingPhone(model.thread, chatJid)
        ? (reason === NOT_CONNECTED ? dryThread : failThread(reason))(model)
        : { model },

    ClickedRetryOlder: () => retryOlder(model),

    UpdatedDraft: ({ value }) => ({
      model: modifyFields(model, { draft: () => value }),
    }),

    PressedComposerEnter: () => sendDraft(model),

    ClickedSend: () => sendDraft(model),

    SucceededSendText: ({ message: sent }) => appendSent(sent)(model),

    FailedSendText: ({ text, reason }) => ({
      model: modifyFields(model, {
        draft: draft => restoreDraft(draft, text),
        send: () => SendState.Failed({ reason }),
      }),
    }),
  })

/** A fresh thread for `chatJid` (and the aliases its messages are stored under, and whether the phone holds anything older) with its first page on the way. */
export const boot = (
  chatJid: ChatJid,
  aliases: ReadonlyArray<ChatJid> = [],
  isHistoryComplete = false,
): UpdateReturn => startLoadingPage(init(chatJid, aliases, isHistoryComplete))

/** The phone sent the last of the chat's messages it holds: a dry store is the start of the chat. */
export const informHistoryComplete = (model: Model): UpdateReturn => ({
  model: modifyFields(model, { thread: Thread.completeHistory }),
})

/** The connection is up: a thread whose store ran dry while it was down asks the phone now. */
export const informConnected = (model: Model): UpdateReturn =>
  Update.combine(model, [
    askPhoneWhenStoreIsDry,
    informRowsChangedFrom(rowKeysOf(model.thread)),
  ])

/** A thread that was opened before the store was ready gets its first page now; one that already read it is left alone. */
export const ensureLoaded = (model: Model): UpdateReturn =>
  Thread.OlderMessages.matchOrElse<UpdateReturn>(
    model.thread.older,
    { Unknown: () => startLoadingPage(model) },
    () => ({ model }),
  )

/** Live messages from the client: the ones of this chat are appended. */
export const receiveMessages = (
  model: Model,
  messages: ReadonlyArray<ChatMessage>,
): UpdateReturn =>
  Array.some(messages, ({ chatJid }) => Thread.belongs(model.thread, chatJid))
    ? Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, {
            thread: thread => Thread.appendLive(thread, messages),
          }),
        }),
        informRowsChanged,
      ])
    : { model }

/** A delivery status from the client, for a message of this chat. */
export const applyStatus = (
  model: Model,
  key: MessageKey,
  status: DeliveryStatus,
): UpdateReturn => ({
  model: modifyFields(model, {
    thread: thread => Thread.applyStatus(thread, key, status),
  }),
})

/** A history chunk arrived; the phone's answer to the thread's own request (on demand, naming this chat) makes it read the store again. */
export const receiveHistoryChunk = (
  model: Model,
  chatJids: ReadonlyArray<ChatJid>,
  isOnDemand: boolean,
): UpdateReturn =>
  Thread.OlderMessages.matchOrElse<UpdateReturn>(
    model.thread.older,
    {
      AskingPhone: ({ before }) =>
        isOnDemand &&
        Array.some(chatJids, jid => Thread.belongs(model.thread, jid))
          ? {
              model,
              commands: [
                LoadMessages({
                  chatJid: model.thread.chatJid,
                  chatJids: Thread.jidsOf(model.thread),
                  maybeBefore: Option.some(before),
                }),
              ],
            }
          : { model },
    },
    () => ({ model }),
  )

// VIEW

export type ViewInputs = Readonly<{
  chat: Chat
  directory: Directory.Directory
  session: SessionState
  nowSeconds: number
}>

const INITIALS_LENGTH = 2

const FIRST_LETTER = /\p{L}/u

const firstLetterOf = (word: string): Option.Option<string> =>
  Option.fromNullishOr(word.match(FIRST_LETTER)?.[0])

const initialsOf = (name: string): Option.Option<string> =>
  pipe(
    String.split(name, /\s+/),
    Array.map(firstLetterOf),
    Array.getSomes,
    Array.take(INITIALS_LENGTH),
    Array.join(''),
    String.toUpperCase,
    Option.liftPredicate(String.isNonEmpty),
  )

const avatarFallback = (
  chat: Chat,
  name: string,
): ReadonlyArray<Html | string> =>
  Match.value(chat.kind).pipe(
    Match.withReturnType<ReadonlyArray<Html | string>>(),
    Match.when('Group', () => [Icon.users('size-4')]),
    Match.when('Broadcast', () => [Icon.users('size-4')]),
    Match.when('Newsletter', () => [Icon.users('size-4')]),
    Match.orElse(() =>
      Option.match(initialsOf(name), {
        onNone: () => [Icon.user('size-4')],
        onSome: initials => [initials],
      }),
    ),
  )

const maybeNumberOf = (
  directory: Directory.Directory,
  chat: Chat,
): Option.Option<string> =>
  pipe(
    PhoneNumber.fromJid(chat.jid),
    Option.orElse(() =>
      pipe(
        Directory.resolveContact(directory, chat.jid),
        Option.flatMap(({ maybePhoneNumber }) => maybePhoneNumber),
      ),
    ),
    Option.map(PhoneNumber.format),
  )

const maybeSubtitleOf = (
  directory: Directory.Directory,
  chat: Chat,
): Option.Option<string> =>
  Match.value(chat.kind).pipe(
    Match.withReturnType<Option.Option<string>>(),
    Match.when('Group', () => Option.some('Group')),
    Match.when('Broadcast', () => Option.some('Broadcast')),
    Match.when('Newsletter', () => Option.some('Channel')),
    Match.when('Person', () => maybeNumberOf(directory, chat)),
    Match.when('Bot', () =>
      Option.orElse(maybeNumberOf(directory, chat), () => Option.some('Bot')),
    ),
    Match.exhaustive,
  )

const header = (
  { chat, directory }: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const name = Directory.chatName(directory, chat)

  return h.header(
    [h.Class('flex items-center gap-2 border-b border-border px-3 py-2')],
    [
      h.a(
        [
          h.Href(chatRouter()),
          h.AriaLabel('Back to chats'),
          h.Class(
            Button.className({
              variant: 'ghost',
              size: 'icon',
              className: 'md:hidden',
            }),
          ),
        ],
        [Icon.chevronLeft('')],
      ),
      Avatar.view(
        {
          alt: name,
          maybeSrc: Option.none(),
          fallback: avatarFallback(chat, name),
        },
        h,
      ),
      h.div(
        [h.Class('flex min-w-0 flex-1 flex-col')],
        [
          h.h2([h.Class('truncate text-sm font-medium')], [name]),
          Option.match(
            Option.filter(
              maybeSubtitleOf(directory, chat),
              subtitle => subtitle !== name,
            ),
            {
              onNone: () => h.empty,
              onSome: subtitle =>
                h.p(
                  [h.Class('truncate text-xs text-muted-foreground')],
                  [subtitle],
                ),
            },
          ),
        ],
      ),
    ],
  )
}

const STATUS_ROW_CLASS_NAME =
  'flex items-center justify-center gap-2 px-4 py-1.5 text-center text-xs/relaxed text-muted-foreground'

const progressRow = (label: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(STATUS_ROW_CLASS_NAME)],
    [Spinner.view({ size: 'sm', label }, h), h.span([], [label])],
  )

const failedRow = (reason: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class(
        'flex flex-wrap items-center justify-center gap-x-2 gap-y-1 px-4 py-1.5 text-center text-xs/relaxed text-destructive',
      ),
    ],
    [
      h.span([], [reason]),
      Button.view(
        {
          variant: 'link',
          size: 'sm',
          onClick: Message.ClickedRetryOlder(),
          children: ['Try again'],
        },
        h,
      ),
    ],
  )

const olderStatus = (
  thread: Thread.Thread,
  hasRows: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  Thread.OlderMessages.match<Html>(thread.older, {
    Unknown: () => h.empty,
    Available: () => h.empty,
    Loading: () =>
      hasRows ? progressRow('Loading older messages…', h) : h.empty,
    StoreDry: () => h.empty,
    AskingPhone: () => progressRow('Asking your phone for older messages…', h),
    Failed: ({ reason }) => failedRow(reason, h),
    Exhausted: () => h.empty,
  })

const BODY_CLASS_NAME =
  'flex min-h-0 flex-1 items-center justify-center p-6 text-center text-xs/relaxed text-muted-foreground'

const emptyBody = (thread: Thread.Thread, h: HtmlBuilder<Message>): Html =>
  Thread.OlderMessages.match<Html>(thread.older, {
    Unknown: () =>
      h.div([h.Class(BODY_CLASS_NAME)], ['No messages yet. Say hello.']),
    Available: () =>
      h.div([h.Class(BODY_CLASS_NAME)], ['No messages yet. Say hello.']),
    StoreDry: () =>
      h.div([h.Class(BODY_CLASS_NAME)], ['No messages yet. Say hello.']),
    Exhausted: () =>
      h.div([h.Class(BODY_CLASS_NAME)], ['No messages yet. Say hello.']),
    Loading: () =>
      h.div(
        [h.Class(BODY_CLASS_NAME)],
        [Spinner.view({ label: 'Loading messages' }, h)],
      ),
    AskingPhone: () => h.div([h.Class('min-h-0 flex-1')]),
    Failed: () => h.div([h.Class('min-h-0 flex-1')]),
  })

const messageList = (
  model: Model,
  inputs: ViewInputs,
  rows: ReadonlyArray<Thread.ThreadRow>,
  h: HtmlBuilder<Message>,
): Html => {
  const rowInputs: Row.RowInputs = {
    directory: inputs.directory,
    isGroup: inputs.chat.kind === 'Group',
  }

  return h.submodel({
    slotId: model.list.id,
    model: model.list,
    view: ThreadListView,
    viewInputs: {
      items: rows,
      itemToKey: Thread.rowKey,
      dynamicRowHeights: true,
      itemToEstimatedRowHeightPx: Row.estimatedHeightPx,
      contentAlignment: 'End',
      itemToContent: row => Row.view(row, rowInputs, h),
      label: `Messages with ${Directory.chatName(inputs.directory, inputs.chat)}`,
      className: 'min-h-0 flex-1 rounded-none ring-0',
      rowClassName: 'border-transparent px-4 py-1 gap-0',
    },
    toParentMessage: message => Message.GotListMessage({ message }),
  })
}

const canSend = (model: Model, session: SessionState): boolean =>
  isConnected(session) &&
  !isSending(model.send) &&
  pipe(model.draft, String.trim, String.isNonEmpty)

const sendFailure = (send: SendState): Option.Option<string> =>
  SendState.matchOrElse<Option.Option<string>>(
    send,
    { Failed: ({ reason }) => Option.some(reason) },
    () => Option.none(),
  )

const composer = (
  model: Model,
  { session }: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const isSessionConnected = isConnected(session)

  return h.div(
    [h.Class('border-t border-border p-3')],
    [
      h.div(
        [h.Class('flex items-start gap-2')],
        [
          Textarea.view(
            {
              id: COMPOSER_ID,
              value: model.draft,
              onInput: value => Message.UpdatedDraft({ value }),
              placeholder: 'Type a message',
              rows: 1,
              isDisabled: !isSessionConnected,
              label: [h.span([h.Class('sr-only')], ['Message'])],
              description: isSessionConnected
                ? undefined
                : ['Connect to send messages.'],
              error: Option.getOrUndefined(
                Option.map(sendFailure(model.send), reason => [reason]),
              ),
              className: 'min-w-0 flex-1 gap-1 [&>label]:sr-only',
              textareaClassName: 'max-h-32 min-h-8 py-1.25',
              textareaAttributes: [
                h.OnKeyDownPreventDefault((key, { shiftKey }) =>
                  key === 'Enter' && !shiftKey
                    ? Option.some(Message.PressedComposerEnter())
                    : Option.none(),
                ),
              ],
            },
            h,
          ),
          Button.view(
            {
              size: 'lg',
              isDisabled: !canSend(model, session),
              onClick: Message.ClickedSend(),
              children: ['Send'],
            },
            h,
          ),
        ],
      ),
    ],
  )
}

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) => {
    const rows = Thread.rows(model.thread, seconds =>
      dayLabel(seconds, inputs.nowSeconds),
    )
    const hasRows = Array.isReadonlyArrayNonEmpty(rows)

    return h.div(
      [h.Class('flex h-full min-h-0 flex-col')],
      [
        header(inputs, h),
        olderStatus(model.thread, hasRows, h),
        hasRows
          ? messageList(model, inputs, rows, h)
          : emptyBody(model.thread, h),
        composer(model, inputs, h),
      ],
    )
  },
)
