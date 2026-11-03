import {
  Array,
  Clock,
  Duration,
  Effect,
  Match,
  Option,
  Predicate,
  Record,
  Schema,
  Stream,
  SubscriptionRef,
} from 'effect'
import { Command, Submodel, Subscription, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Alert, Button, Empty, Icon, Spinner, cn } from '@robotina/ui'
import { MessageKey } from '@robotina/whatsapp'

import { ChatJid } from '../../domain/chatJid'
import { ChatMessage, DeliveryStatus } from '../../domain/chatMessage'
import { Classifier, ClassifierId, findById } from '../../domain/classifier'
import { findTarget } from '../../domain/classifierFilter'
import {
  Directory,
  aliasesOf,
  canonicalJid,
  empty as emptyDirectory,
  isHistoryComplete,
  markRead,
  unreadTotal,
} from '../../domain/directory'
import { Link, SessionState } from '../../domain/session'
import { Verdict } from '../../domain/verdict'
import { type ChatRoute, chatListHref } from '../../route'
import {
  Database,
  type DatabaseService,
  DatabaseState,
} from '../../whatsapp/database'
import { ChatEvent, toChatEvent } from '../../whatsapp/events'
import type { MediaCache } from '../../whatsapp/mediaCache'
import { Session, type SessionService } from '../../whatsapp/session'
import * as LinkPage from './link/page'
import * as ListPage from './list/page'
import * as ThreadPage from './thread/page'

/**
 * The chat area: the link page while the browser is not linked to an
 * account, and otherwise the chat list beside the open conversation, laid
 * out like WhatsApp Web. It keeps the last `Directory` snapshot the store
 * published, a clock for the relative times, and the progress of the
 * initial history sync, and it forwards the client's events to the thread.
 *
 * It is a Submodel the root keeps across visits. Which chat is open lives in
 * the URL: `enterRoute` opens or closes the thread, and the rows of the
 * list are links. The session's lifecycle is the root's; the area tells its
 * link page about new attempts through `informSession` and asks the root
 * for a new connection through its OutMessages.
 */

// MODEL

/** The latest verdict of every chat for every classifier, as the store keeps it. */
export const LatestByChat = Schema.Record(
  ChatJid,
  Schema.Record(ClassifierId, Verdict),
)
export type LatestByChat = typeof LatestByChat.Type

export const Model = Schema.Struct({
  link: LinkPage.Model,
  list: ListPage.Model,
  maybeThread: Schema.Option(ThreadPage.Model),
  directory: Directory,
  nowSeconds: Schema.Int,
  maybeSyncProgress: Schema.Option(Schema.Int),
  classifiers: Schema.Array(Classifier),
  latestByChat: LatestByChat,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  link: LinkPage.init(),
  list: ListPage.init(),
  maybeThread: Option.none(),
  directory: emptyDirectory(),
  nowSeconds: 0,
  maybeSyncProgress: Option.none(),
  classifiers: [],
  latestByChat: {},
})

// MESSAGE

export const Message = defineMessageUnion({
  GotLinkMessage: { message: LinkPage.Message },
  GotListMessage: { message: ListPage.Message },
  GotThreadMessage: { message: ThreadPage.Message },
  ChangedDirectory: { directory: Directory },
  ReceivedMessages: { messages: Schema.Array(ChatMessage) },
  ChangedMessageStatus: { key: MessageKey, status: DeliveryStatus },
  ReceivedHistoryChunk: {
    chatJids: Schema.Array(ChatJid),
    isOnDemand: Schema.Boolean,
    maybeProgress: Schema.Option(Schema.Int),
  },
  Ticked: { nowSeconds: Schema.Int },
  ChangedClassifiers: { classifiers: Schema.Array(Classifier) },
  ChangedLatestVerdicts: { latestByChat: LatestByChat },
  ReceivedVerdicts: { verdicts: Schema.Array(Verdict) },
  ClickedReconnect: {},
  CompletedMarkChatRead: { jid: ChatJid },
  FailedMarkChatRead: { jid: ChatJid, reason: Schema.String },
})
export type Message = typeof Message.Type

/** What the root must act on: the person wants a new code (a new connection) or the connection back. */
export const OutMessage = defineTaggedUnion({
  RequestedRefresh: {},
  RequestedReconnect: {},
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

const describeFailure = (failure: unknown): string =>
  Predicate.hasProperty(failure, 'message') &&
  Predicate.isString(failure.message)
    ? failure.message
    : String(failure)

/** Zeroes the chat's unread count in the store, so the list and a reload agree with what the reader has seen. */
export const MarkChatRead = Command.define('MarkChatRead', {
  args: { jid: ChatJid },
  messages: [Message.CompletedMarkChatRead, Message.FailedMarkChatRead],
  execute: ({ jid }) =>
    Database.get.pipe(
      Effect.flatMap(({ chats }) =>
        chats.update(directory => markRead(directory, jid)),
      ),
      Effect.as(Message.CompletedMarkChatRead({ jid })),
      Effect.catch(failure =>
        Effect.succeed(
          Message.FailedMarkChatRead({ jid, reason: describeFailure(failure) }),
        ),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(
          Message.FailedMarkChatRead({ jid, reason: String(defect) }),
        ),
      ),
    ),
})

// UPDATE

type Requirements = DatabaseService | SessionService | MediaCache

type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage,
  Requirements
>

type UpdateStep = Update.Step<Model, Message, Requirements>

const linkFold = {
  read: (model: Model) => Option.some(model.link),
  write: (model: Model, nextLink: LinkPage.Model): Model =>
    modifyFields(model, { link: () => nextLink }),
  toParentMessage: (message: LinkPage.Message): Message =>
    Message.GotLinkMessage({ message }),
}

const foldLink = Update.foldChild({
  update: LinkPage.update,
  ...linkFold,
  foldOutMessage: LinkPage.OutMessage.match<
    Update.StepWithOutMessage<Model, Message, OutMessage>
  >({
    RequestedRefresh: () => stepModel => ({
      model: stepModel,
      outMessage: OutMessage.RequestedRefresh(),
    }),
  }),
})

const foldLinkConnecting = Update.foldChildStep({
  update: LinkPage.informConnecting,
  ...linkFold,
})

const foldLinkPairing = Update.foldChildStep({
  update: LinkPage.informPairing,
  ...linkFold,
})

const foldList = Update.foldChild({
  update: ListPage.update,
  read: (model: Model) => Option.some(model.list),
  write: (model, nextList) => modifyFields(model, { list: () => nextList }),
  toParentMessage: message => Message.GotListMessage({ message }),
})

const threadFold = {
  read: (model: Model) => model.maybeThread,
  write: (model: Model, nextThread: ThreadPage.Model): Model =>
    modifyFields(model, { maybeThread: () => Option.some(nextThread) }),
  toParentMessage: (message: ThreadPage.Message): Message =>
    Message.GotThreadMessage({ message }),
}

const foldThread = Update.foldChild({
  update: ThreadPage.update,
  ...threadFold,
})

const foldThreadEnsureLoaded = Update.foldChildStep({
  update: ThreadPage.ensureLoaded,
  ...threadFold,
})

const foldThreadConnected = Update.foldChildStep({
  update: ThreadPage.informConnected,
  ...threadFold,
})

const foldThreadMessages = (messages: ReadonlyArray<ChatMessage>): UpdateStep =>
  Update.foldChildStep({
    update: (thread: ThreadPage.Model) =>
      ThreadPage.receiveMessages(thread, messages),
    ...threadFold,
  })

const foldThreadStatus = (
  key: MessageKey,
  status: DeliveryStatus,
): UpdateStep =>
  Update.foldChildStep({
    update: (thread: ThreadPage.Model) =>
      ThreadPage.applyStatus(thread, key, status),
    ...threadFold,
  })

const foldThreadHistoryChunk = (
  chatJids: ReadonlyArray<ChatJid>,
  isOnDemand: boolean,
): UpdateStep =>
  Update.foldChildStep({
    update: (thread: ThreadPage.Model) =>
      ThreadPage.receiveHistoryChunk(thread, chatJids, isOnDemand),
    ...threadFold,
  })

const foldThreadHistoryComplete = Update.foldChildStep({
  update: ThreadPage.informHistoryComplete,
  ...threadFold,
})

const foldThreadVerdicts = (verdicts: ReadonlyArray<Verdict>): UpdateStep =>
  Update.foldChildStep({
    update: (thread: ThreadPage.Model) =>
      ThreadPage.receiveVerdicts(thread, verdicts),
    ...threadFold,
  })

const foldLinkQrCode = (qr: string): UpdateStep =>
  Update.foldChildStep({
    update: (link: LinkPage.Model) => LinkPage.receiveQrCode(link, qr),
    ...linkFold,
  })

/** The root calls it with every QR code the connection hands out. */
export const receiveQrCode = (model: Model, qr: string): UpdateReturn =>
  foldLinkQrCode(qr)(model)

const maybeOpenChatJid = (model: Model): Option.Option<ChatJid> =>
  Option.map(model.maybeThread, thread => thread.thread.chatJid)

/** Zeroes the unread count in the snapshot at once and in the store when it is open. */
const markReadLocally =
  (jid: ChatJid, isDatabaseReady: boolean): UpdateStep =>
  model => ({
    model: modifyFields(model, {
      directory: directory => markRead(directory, jid),
    }),
    ...(isDatabaseReady ? { commands: [MarkChatRead({ jid })] } : {}),
  })

const isIncomingTo = (jid: ChatJid, message: ChatMessage): boolean =>
  message.chatJid === jid && !message.isFromMe

/** An incoming message to the open chat is read as it arrives. */
const markOpenChatRead =
  (messages: ReadonlyArray<ChatMessage>): UpdateStep =>
  model =>
    Option.match(maybeOpenChatJid(model), {
      onNone: () => ({ model }),
      onSome: jid =>
        Array.some(messages, message => isIncomingTo(jid, message))
          ? markReadLocally(jid, true)(model)
          : { model },
    })

const SYNC_COMPLETE = 100

const recordSyncProgress =
  (isOnDemand: boolean, maybeProgress: Option.Option<number>): UpdateStep =>
  model =>
    isOnDemand
      ? { model }
      : {
          model: modifyFields(model, {
            maybeSyncProgress: () =>
              Option.filter(
                maybeProgress,
                progress => progress < SYNC_COMPLETE,
              ),
          }),
        }

const sameAliases = (
  a: ReadonlyArray<ChatJid>,
  b: ReadonlyArray<ChatJid>,
): boolean =>
  a.length === b.length && Array.every(a, jid => Array.contains(b, jid))

/** A thread for `jid` under its canonical address, read at once when the store is open and left for `informDatabaseReady` otherwise. */
const openThread = (
  model: Model,
  jid: ChatJid,
  isDatabaseReady: boolean,
): UpdateReturn => {
  const canonical = canonicalJid(model.directory, jid)
  const aliases = aliasesOf(model.directory, canonical)
  const isComplete = isHistoryComplete(model.directory, canonical)
  const isAlreadyOpen = Option.exists(
    maybeOpenChatJid(model),
    openJid => openJid === canonical,
  )

  if (isAlreadyOpen) {
    return { model }
  }

  const threadBoot = isDatabaseReady
    ? ThreadPage.boot(canonical, aliases, isComplete)
    : { model: ThreadPage.init(canonical, aliases, isComplete) }

  return Update.combine(model, [
    stepModel => ({
      model: modifyFields(stepModel, {
        maybeThread: () => Option.some(threadBoot.model),
      }),
      commands: Command.mapMessages(threadBoot.commands, message =>
        Message.GotThreadMessage({ message }),
      ),
    }),
    markReadLocally(canonical, isDatabaseReady),
  ])
}

const closeThread = (model: Model): UpdateReturn =>
  Option.isNone(model.maybeThread)
    ? { model }
    : { model: modifyFields(model, { maybeThread: () => Option.none() }) }

/**
 * Opens the chat the route names (keeping a thread that is already open) or
 * closes the open one. While the database is not ready the thread is opened
 * without reading it; `informDatabaseReady` reads it then.
 */
export const enterRoute = (
  model: Model,
  route: ChatRoute,
  isDatabaseReady: boolean,
): UpdateReturn =>
  Match.value(route).pipe(
    Match.tagsExhaustive({
      Chat: ({ classifier, target }): UpdateReturn =>
        closeThread(applyFilterFromRoute(model, classifier, target)),
      ChatThread: ({ jid }): UpdateReturn =>
        openThread(model, jid, isDatabaseReady),
    }),
  )

/** The list filtered as the address asks, when it names a classifier the area knows and one of its targets; otherwise the list as it is. */
const applyFilterFromRoute = (
  model: Model,
  maybeClassifierId: Option.Option<ClassifierId>,
  maybeTargetKey: Option.Option<string>,
): Model =>
  Option.match(
    Option.flatMap(maybeClassifierId, id =>
      Option.flatMap(findById(model.classifiers, id), classifier =>
        Option.map(
          Option.flatMap(maybeTargetKey, key => findTarget(classifier, key)),
          target => ({ classifier, target }),
        ),
      ),
    ),
    {
      onNone: () => model,
      onSome: ({ classifier, target }) =>
        modifyFields(model, {
          list: list =>
            ListPage.applyClassifierFilter(list, classifier, target),
        }),
    },
  )

/** The root calls it when the database becomes ready: a thread opened before then reads its first page and is marked read in the store. */
export const informDatabaseReady = (model: Model): UpdateReturn =>
  Option.match(maybeOpenChatJid(model), {
    onNone: () => ({ model }),
    onSome: jid =>
      Update.combine(model, [
        foldThreadEnsureLoaded,
        stepModel => ({ model: stepModel, commands: [MarkChatRead({ jid })] }),
      ]),
  })

/**
 * A new directory snapshot can change where the open chat is filed (its
 * phone number became known) or which addresses its messages sit under; the
 * thread is then opened again under the canonical address.
 */
const realignThread: UpdateStep = model =>
  Option.match(model.maybeThread, {
    onNone: () => ({ model }),
    onSome: thread => {
      const canonical = canonicalJid(model.directory, thread.thread.chatJid)
      const aliases = aliasesOf(model.directory, canonical)
      const isAligned =
        canonical === thread.thread.chatJid &&
        sameAliases(aliases, thread.thread.aliases)

      if (isAligned) {
        return { model }
      }

      const threadBoot = ThreadPage.boot(
        canonical,
        aliases,
        isHistoryComplete(model.directory, canonical),
      )

      return {
        model: modifyFields(model, {
          maybeThread: () => Option.some(threadBoot.model),
        }),
        commands: Command.mapMessages(threadBoot.commands, message =>
          Message.GotThreadMessage({ message }),
        ),
      }
    },
  })

/** The phone said the open chat has nothing older: its thread stops asking once the store runs dry. */
const followHistoryCompletion: UpdateStep = model =>
  Option.exists(
    model.maybeThread,
    thread =>
      !thread.thread.isHistoryComplete &&
      isHistoryComplete(model.directory, thread.thread.chatJid),
  )
    ? foldThreadHistoryComplete(model)
    : { model }

/** The root calls it once an unlink has wiped the stores: no thread stays open on the old account's messages, and nothing of its directory or sync is shown until the next account's arrives. */
export const informAccountForgotten = (model: Model): UpdateReturn => ({
  model: modifyFields(model, {
    list: () => ListPage.init(),
    maybeThread: () => Option.none(),
    directory: () => emptyDirectory(),
    maybeSyncProgress: () => Option.none(),
    latestByChat: () => ({}),
  }),
})

/** The unread messages across the inbox, for the badge the shell puts on the Chat destination. */
export const unreadCount = (model: Model): number =>
  unreadTotal(model.directory, model.nowSeconds)

/** The root calls it on every session change: a new attempt resets the link page, a pairing connection renews its code, a connected one lets a dry thread ask the phone. */
export const informSession = (
  model: Model,
  session: SessionState,
): UpdateReturn =>
  SessionState.matchOrElse<UpdateReturn>(
    session,
    {
      Connecting: () => foldLinkConnecting(model),
      Pairing: () => foldLinkPairing(model),
      Connected: () => foldThreadConnected(model),
    },
    () => ({ model }),
  )

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotLinkMessage: ({ message: linkMessage }) => foldLink(model, linkMessage),

    GotListMessage: ({ message: listMessage }) => foldList(model, listMessage),

    GotThreadMessage: ({ message: threadMessage }) =>
      foldThread(model, threadMessage),

    ChangedDirectory: ({ directory }) =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, { directory: () => directory }),
        }),
        realignThread,
        followHistoryCompletion,
      ]),

    ReceivedMessages: ({ messages }) =>
      Update.combine(model, [
        foldThreadMessages(messages),
        markOpenChatRead(messages),
      ]),

    ChangedMessageStatus: ({ key, status }) =>
      foldThreadStatus(key, status)(model),

    ReceivedHistoryChunk: ({ chatJids, isOnDemand, maybeProgress }) =>
      Update.combine(model, [
        recordSyncProgress(isOnDemand, maybeProgress),
        foldThreadHistoryChunk(chatJids, isOnDemand),
      ]),

    Ticked: ({ nowSeconds }) => ({
      model: modifyFields(model, { nowSeconds: () => nowSeconds }),
    }),

    ChangedClassifiers: ({ classifiers }) => ({
      model: modifyFields(model, { classifiers: () => classifiers }),
    }),

    ChangedLatestVerdicts: ({ latestByChat }) => ({
      model: modifyFields(model, { latestByChat: () => latestByChat }),
    }),

    ReceivedVerdicts: ({ verdicts }) => foldThreadVerdicts(verdicts)(model),

    ClickedReconnect: () => ({
      model,
      outMessage: OutMessage.RequestedReconnect(),
    }),

    CompletedMarkChatRead: () => ({ model }),

    FailedMarkChatRead: () => ({ model }),
  })

// SUBSCRIPTION

const CLOCK_INTERVAL = Duration.seconds(30)

const MILLIS_PER_SECOND = 1000

const directoryChanges: Stream.Stream<Message, never, DatabaseService> =
  Stream.unwrap(
    Database.get.pipe(
      Effect.map(({ chats }) =>
        SubscriptionRef.changes(chats.directory).pipe(
          Stream.map(directory => Message.ChangedDirectory({ directory })),
        ),
      ),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(Stream.empty),
      ),
    ),
  )

/** The classifiers, the current ones first, from the store the database holds. */
const classifierChanges: Stream.Stream<Message, never, DatabaseService> =
  Stream.unwrap(
    Database.get.pipe(
      Effect.map(({ classification }) =>
        SubscriptionRef.changes(classification.classifiers).pipe(
          Stream.map(classifiers =>
            Message.ChangedClassifiers({ classifiers }),
          ),
        ),
      ),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(Stream.empty),
      ),
    ),
  )

/** The latest verdict of every chat for every classifier, the current state first, from the store the database holds. */
const latestVerdictChanges: Stream.Stream<Message, never, DatabaseService> =
  Stream.unwrap(
    Database.get.pipe(
      Effect.map(({ classification }) =>
        SubscriptionRef.changes(classification.latestByChat).pipe(
          Stream.map(latestByChat =>
            Message.ChangedLatestVerdicts({ latestByChat }),
          ),
        ),
      ),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(Stream.empty),
      ),
    ),
  )

/** Every batch of verdicts the worker settles. */
const verdictBatches: Stream.Stream<Message, never, DatabaseService> =
  Stream.unwrap(
    Database.get.pipe(
      Effect.map(({ classification }) =>
        classification.verdicts.pipe(
          Stream.map(verdicts => Message.ReceivedVerdicts({ verdicts })),
        ),
      ),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(Stream.empty),
      ),
    ),
  )

const toMessage = (event: ChatEvent): Message =>
  ChatEvent.match<Message>(event, {
    ReceivedMessages: ({ messages }) => Message.ReceivedMessages({ messages }),
    ChangedMessageStatus: ({ key, status }) =>
      Message.ChangedMessageStatus({ key, status }),
    ReceivedHistoryChunk: ({ chatJids, isOnDemand, maybeProgress }) =>
      Message.ReceivedHistoryChunk({ chatJids, isOnDemand, maybeProgress }),
  })

const chatEvents: Stream.Stream<Message, never, SessionService> = Stream.unwrap(
  Session.get.pipe(
    Effect.map(({ client }) =>
      client.events.pipe(
        Stream.map(toChatEvent),
        Stream.filter(Option.isSome),
        Stream.map(maybeEvent => toMessage(maybeEvent.value)),
      ),
    ),
    Effect.catchTag('ResourceNotAvailable', () => Effect.succeed(Stream.empty)),
  ),
)

const clockTicks: Stream.Stream<Message> = Stream.tick(CLOCK_INTERVAL).pipe(
  Stream.mapEffect(() => Clock.currentTimeMillis),
  Stream.map(millis =>
    Message.Ticked({ nowSeconds: Math.floor(millis / MILLIS_PER_SECOND) }),
  ),
)

/** `directory` runs while the database is ready and `events` while the session holds a client; the root gates them. */
const ownSubscriptions = Subscription.make<Model, Message, Requirements>()(
  entry => ({
    directory: entry(
      {},
      {
        modelToDependencies: () => ({}),
        dependenciesToStream: () => directoryChanges,
      },
    ),
    events: entry(
      {},
      {
        modelToDependencies: () => ({}),
        dependenciesToStream: () => chatEvents,
      },
    ),
    clock: entry(
      {},
      {
        modelToDependencies: () => ({}),
        dependenciesToStream: () => clockTicks,
      },
    ),
    classifiers: entry(
      {},
      {
        modelToDependencies: () => ({}),
        dependenciesToStream: () => classifierChanges,
      },
    ),
    verdicts: entry(
      {},
      {
        modelToDependencies: () => ({}),
        dependenciesToStream: () => verdictBatches,
      },
    ),
    latestVerdicts: entry(
      {},
      {
        modelToDependencies: () => ({}),
        dependenciesToStream: () => latestVerdictChanges,
      },
    ),
  }),
)

/** The link page's countdown, which gates itself on its own Model. */
const linkSubscriptions = Subscription.lift(LinkPage.subscriptions)<
  Model,
  Message
>({
  read: model => Option.some(model.link),
  toParentMessage: message => Message.GotLinkMessage({ message }),
})

/** The list's slider drag, which gates itself on the slider's own state. */
const listSubscriptions = Subscription.lift(ListPage.subscriptions)<
  Model,
  Message
>({
  read: model => Option.some(model.list),
  toParentMessage: message => Message.GotListMessage({ message }),
})

export const subscriptions = Subscription.aggregate(
  ownSubscriptions,
  linkSubscriptions,
  listSubscriptions,
)

// VIEW

export type ViewInputs = Readonly<{
  route: ChatRoute
  database: DatabaseState
  session: SessionState
}>

const CENTRED_CLASS_NAME =
  'flex h-full min-h-0 w-full items-center justify-center p-6'

const STATUS_LINE_CLASS_NAME =
  'flex items-center gap-2 border-b px-3 py-1.5 text-xs/relaxed text-muted-foreground'

const maybeSelectedJid = (
  directory: Directory,
  route: ChatRoute,
): Option.Option<ChatJid> =>
  Match.value(route).pipe(
    Match.tagsExhaustive({
      Chat: (): Option.Option<ChatJid> => Option.none(),
      ChatThread: ({ jid }): Option.Option<ChatJid> =>
        Option.some(canonicalJid(directory, jid)),
    }),
  )

const centred = (
  children: ReadonlyArray<Html>,
  h: HtmlBuilder<Message>,
): Html => h.div([h.Class(CENTRED_CLASS_NAME)], children)

const opening = (h: HtmlBuilder<Message>): Html =>
  centred(
    [
      h.p(
        [h.Class('flex items-center gap-2 text-sm text-muted-foreground')],
        [
          Spinner.view({ label: 'Opening your chats' }, h),
          'Opening your chats…',
        ],
      ),
    ],
    h,
  )

const databaseFailure = (reason: string, h: HtmlBuilder<Message>): Html =>
  centred(
    [
      Alert.view(
        {
          variant: 'destructive',
          className: 'max-w-md',
          icon: Icon.triangleAlert(''),
          title: ['Your chats could not be opened'],
          description: [reason],
        },
        h,
      ),
    ],
    h,
  )

const linkSlot = (
  model: Model,
  session: SessionState,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: 'chat-link',
    model: model.link,
    view: LinkPage.view,
    viewInputs: { session },
    toParentMessage: message => Message.GotLinkMessage({ message }),
  })

const linkPage = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => centred([linkSlot(model, inputs.session, h)], h)

const reconnectButton = (label: string, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'xs',
      onClick: Message.ClickedReconnect(),
      children: [label],
    },
    h,
  )

const statusLineContent = (
  session: SessionState,
  h: HtmlBuilder<Message>,
): Option.Option<ReadonlyArray<Html | string>> =>
  SessionState.match<Option.Option<ReadonlyArray<Html | string>>>(session, {
    Idle: () => Option.none(),
    Connected: () => Option.none(),
    Connecting: () =>
      Option.some([
        Spinner.view({ size: 'sm', label: 'Connecting' }, h),
        'Connecting…',
      ]),
    Pairing: () =>
      Option.some([
        Spinner.view({ size: 'sm', label: 'Connecting' }, h),
        'Connecting…',
      ]),
    Opening: () =>
      Option.some([
        Spinner.view({ size: 'sm', label: 'Connecting' }, h),
        'Connecting…',
      ]),
    Reconnecting: () =>
      Option.some([
        Spinner.view({ size: 'sm', label: 'Reconnecting' }, h),
        'Reconnecting…',
      ]),
    Expired: () =>
      Option.some([
        Icon.triangleAlert('size-3.5 shrink-0'),
        'The connection timed out.',
        reconnectButton('Reconnect', h),
      ]),
    Replaced: () =>
      Option.some([
        Icon.triangleAlert('size-3.5 shrink-0'),
        'WhatsApp is open elsewhere.',
        reconnectButton('Reconnect', h),
      ]),
    LoggedOut: () =>
      Option.some([Icon.triangleAlert('size-3.5 shrink-0'), 'Logged out.']),
    Unlinking: () =>
      Option.some([
        Spinner.view({ size: 'sm', label: 'Unlinking' }, h),
        'Unlinking…',
      ]),
    Forgetting: () =>
      Option.some([
        Spinner.view({ size: 'sm', label: 'Unlinking' }, h),
        'Unlinking…',
      ]),
    Failed: ({ reason }) =>
      Option.some([
        Icon.triangleAlert('size-3.5 shrink-0'),
        `Could not connect: ${reason}`,
        reconnectButton('Try again', h),
      ]),
  })

const statusLine = (session: SessionState, h: HtmlBuilder<Message>): Html =>
  Option.match(statusLineContent(session, h), {
    onNone: () => h.empty,
    onSome: content =>
      h.p([h.Role('status'), h.Class(STATUS_LINE_CLASS_NAME)], content),
  })

const listColumn = (
  model: Model,
  inputs: ViewInputs,
  selectedJid: Option.Option<ChatJid>,
  h: HtmlBuilder<Message>,
): Html =>
  h.section(
    [
      h.AriaLabel('Chats'),
      h.Class(
        cn(
          'min-h-0 w-full shrink-0 flex-col border-r md:flex md:w-80 lg:w-96',
          Option.isSome(selectedJid) ? 'hidden' : 'flex',
        ),
      ),
    ],
    [
      statusLine(inputs.session, h),
      h.submodel({
        slotId: 'chat-list',
        model: model.list,
        view: ListPage.view,
        viewInputs: {
          directory: model.directory,
          maybeSelectedJid: selectedJid,
          nowSeconds: model.nowSeconds,
          maybeSyncProgress: model.maybeSyncProgress,
          classifiers: model.classifiers,
          latestByChat: model.latestByChat,
        },
        toParentMessage: message => Message.GotListMessage({ message }),
      }),
    ],
  )

const noChatOpen = (h: HtmlBuilder<Message>): Html =>
  centred(
    [
      Empty.view(
        {
          className: 'max-w-sm',
          children: [
            Empty.header(
              {
                children: [
                  Empty.media(
                    { variant: 'icon', children: [Icon.messageCircle('')] },
                    h,
                  ),
                  Empty.title({ children: ['Select a chat'] }, h),
                  Empty.description(
                    {
                      children: [
                        'Pick a conversation from the list to start reading.',
                      ],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
          ],
        },
        h,
      ),
    ],
    h,
  )

const unknownChat = (h: HtmlBuilder<Message>): Html =>
  centred(
    [
      Empty.view(
        {
          className: 'max-w-sm',
          children: [
            Empty.header(
              {
                children: [
                  Empty.media(
                    { variant: 'icon', children: [Icon.messageCircle('')] },
                    h,
                  ),
                  Empty.title({ children: ['This chat is not here yet'] }, h),
                  Empty.description(
                    {
                      children: [
                        'Your phone has not sent it. It shows up in the list once it does.',
                      ],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            Empty.content(
              {
                children: [
                  h.a(
                    [
                      h.Href(chatListHref()),
                      h.Class(
                        Button.className({ variant: 'outline', size: 'sm' }),
                      ),
                    ],
                    ['Back to chats'],
                  ),
                ],
              },
              h,
            ),
          ],
        },
        h,
      ),
    ],
    h,
  )

const thread = (
  model: Model,
  inputs: ViewInputs,
  threadModel: ThreadPage.Model,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(
    Record.get(
      model.directory.chats,
      canonicalJid(model.directory, threadModel.thread.chatJid),
    ),
    {
      onNone: () => unknownChat(h),
      onSome: chat =>
        h.submodel({
          slotId: 'chat-thread',
          model: threadModel,
          view: ThreadPage.view,
          viewInputs: {
            chat,
            directory: model.directory,
            session: inputs.session,
            nowSeconds: model.nowSeconds,
            classifiers: model.classifiers,
            maybeFilter: model.list.maybeClassifierFilter,
          },
          toParentMessage: message => Message.GotThreadMessage({ message }),
        }),
    },
  )

const threadPane = (
  model: Model,
  inputs: ViewInputs,
  selectedJid: Option.Option<ChatJid>,
  h: HtmlBuilder<Message>,
): Html =>
  h.section(
    [
      h.AriaLabel('Conversation'),
      h.Class(
        cn(
          'min-h-0 min-w-0 flex-1 flex-col md:flex',
          Option.isSome(selectedJid) ? 'flex' : 'hidden',
        ),
      ),
    ],
    [
      Option.match(model.maybeThread, {
        onNone: () => noChatOpen(h),
        onSome: threadModel => thread(model, inputs, threadModel, h),
      }),
    ],
  )

const panes = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const selectedJid = maybeSelectedJid(model.directory, inputs.route)

  return h.div(
    [h.Class('flex h-full min-h-0 w-full')],
    [
      listColumn(model, inputs, selectedJid, h),
      threadPane(model, inputs, selectedJid, h),
    ],
  )
}

export type LinkViewInputs = Readonly<{ session: SessionState }>

/**
 * The link page alone, for another page that links the account (the
 * WhatsApp settings page): the same QR code and pairing-code state `/chat`
 * shows, so a code requested on one page is the code on the other.
 */
export const linkView = Submodel.defineView<Model, Message, LinkViewInputs>(
  (model, { session }, h) => linkSlot(model, session, h),
)

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    DatabaseState.match<Html>(inputs.database, {
      Starting: () => opening(h),
      Failed: ({ reason }) => databaseFailure(reason, h),
      Ready: ({ link }) =>
        Link.match<Html>(link, {
          Unlinked: () => linkPage(model, inputs, h),
          Linked: () => panes(model, inputs, h),
        }),
    }),
)
