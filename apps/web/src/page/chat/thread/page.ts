import {
  Array,
  Clock,
  Data,
  Duration,
  Effect,
  Match,
  Option,
  Order,
  Predicate,
  Queue,
  Record,
  Result,
  Schema,
  Stream,
  String,
  pipe,
} from 'effect'
import type { Scope } from 'effect'
import { Command, ManagedResource, Mount, Submodel, Update } from 'foldkit'
import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Alert,
  Avatar,
  Button,
  Dialog,
  Disclosure,
  HoverCard,
  Icon,
  Progress,
  Select,
  Spinner,
  Textarea,
  Tint,
  VirtualList,
} from '@robotina/ui'
import {
  DEFAULT_MIMETYPES,
  MediaError,
  MessageKey,
  Proto,
  mediaContent,
} from '@robotina/whatsapp'
import type {
  MediaKind,
  MessageStoreError,
  SendError,
  StoredMessage,
} from '@robotina/whatsapp'

import type { ClassificationStoreError } from '../../../classification/store'
import { CONTEXT_MESSAGES } from '../../../classification/worker'
import type { Chat } from '../../../domain/chat'
import { ChatJid } from '../../../domain/chatJid'
import {
  ChatMessage,
  DeliveryStatus,
  MessageContent,
  downloadsOnRequest,
  fromStored,
  idOf,
  showsMedia,
} from '../../../domain/chatMessage'
import { YOU, isEligible, textOf } from '../../../domain/classificationInput'
import { Classifier, byName, findById } from '../../../domain/classifier'
import * as ClassifierColor from '../../../domain/classifierColor'
import * as ClassifierFilter from '../../../domain/classifierFilter'
import * as ClassifierTest from '../../../domain/classifierTest'
import * as Directory from '../../../domain/directory'
import {
  MediaState,
  isAwaitingConnection,
  isFailed,
  isLoading,
  isNotDownloaded,
  maybeUrl,
} from '../../../domain/mediaState'
import { dayLabel } from '../../../domain/messageTime'
import * as PhoneNumber from '../../../domain/phoneNumber'
import * as Playback from '../../../domain/playback'
import { type SessionState, isConnected } from '../../../domain/session'
import * as Thread from '../../../domain/thread'
import {
  Verdict,
  distribution,
  labelOf,
  strengthOf,
} from '../../../domain/verdict'
import { chatListHref, classifierTestsHref } from '../../../route'
import { Database, type DatabaseService } from '../../../whatsapp/database'
import {
  type BrokenMedia,
  type Download,
  MediaCache,
} from '../../../whatsapp/mediaCache'
import { Session, type SessionService } from '../../../whatsapp/session'
import * as Row from './row'

/**
 * One open conversation: its header, the messages in a virtual list that
 * loads older ones as the reader scrolls up (from the local store first,
 * then from the phone), and the composer.
 *
 * Photos, stickers, audio and GIFs are downloaded as their messages enter
 * the thread (newest first, through the `MediaCache`) and shown from object
 * URLs; a video shows at once only if the browser holds it, and otherwise
 * waits for the reader to download it. One note plays at a time: audio
 * through one `<audio>` element outside the list, so it keeps playing while
 * its row scrolls out of the virtual window, and a video note in its own
 * circle.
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

const NOTE_PLAYER_ID = 'chat-note-player'

const listId = (chatJid: ChatJid): string => `chat-thread-${chatJid}`

const isSending = (send: SendState): boolean =>
  SendState.matchOrElse<boolean>(send, { Sending: () => true }, () => false)

const TEST_DIALOG_ID = 'chat-test-dialog'

const TEST_CONTEXT_ID = 'chat-test-context'

const TEST_CLASSIFIER_SELECT_ID = 'chat-test-classifier'

const TEST_TARGET_SELECT_ID = 'chat-test-target'

const NO_TEST_CLASSIFIER = ''

const MILLIS_PER_SECOND = 1000

const ThreadListView = VirtualList.view<Thread.ThreadRow>()

const chipKeyOf = (messageId: string, classifierId: string): string =>
  `${messageId}/${classifierId}`

const chipCardOf = (model: Model, key: string): HoverCard.Model =>
  Option.getOrElse(Record.get(model.chipCards, key), () =>
    HoverCard.init({ id: `chip-card-${key}`, isAnimated: true }),
  )

export const TestSave = defineTaggedUnion({
  Idle: {},
  Saving: {},
  Saved: { classifier: Classifier },
  Failed: { reason: Schema.String },
})
export type TestSave = typeof TestSave.Type

const isSavingTest = (save: TestSave): boolean =>
  TestSave.matchOrElse<boolean>(save, { Saving: () => true }, () => false)

/** A message on its way to becoming a test case: the classifier and the answer being picked, and where the save stands. */
export const TestDraft = Schema.Struct({
  messageId: Schema.String,
  text: Schema.String,
  context: Schema.String, // the earlier lines of the thread as `from: text`
  maybeClassifier: Schema.Option(Classifier),
  targetKey: Schema.String,
  save: TestSave,
  isContextOpen: Schema.Boolean,
})
export type TestDraft = typeof TestDraft.Type

// MODEL

export const Model = Schema.Struct({
  thread: Thread.Thread,
  list: VirtualList.Model,
  draft: Schema.String,
  send: SendState,
  media: Schema.Record(Schema.String, MediaState), // by `idOf(key)`
  playback: Playback.Playback,
  verdicts: Schema.Record(Schema.String, Schema.Array(Verdict)), // by `idOf(key)`
  maybeMatchId: Schema.Option(Schema.String), // the message `Next match` or the address last went to
  maybeJumpId: Schema.Option(Schema.String), // the message the address names, until the list has scrolled to it
  chipCards: Schema.Record(Schema.String, HoverCard.Model), // by `chipKeyOf`
  testDialog: Dialog.Model,
  maybeTestDraft: Schema.Option(TestDraft),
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
  media: {},
  playback: Playback.Playback.Idle(),
  verdicts: {},
  maybeMatchId: Option.none(),
  maybeJumpId: Option.none(),
  chipCards: {},
  testDialog: Dialog.init({ id: TEST_DIALOG_ID, isAnimated: true }),
  maybeTestDraft: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotListMessage: { message: VirtualList.Message },
  CompletedLoadMessages: {
    chatJid: ChatJid,
    chatJids: Schema.Array(ChatJid),
    maybeBefore: Schema.Option(Schema.Int),
    messages: Schema.Array(ChatMessage),
    verdicts: Schema.Array(Verdict),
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
  SucceededDownloadMedia: { messageId: Schema.String, url: Schema.String },
  FailedDownloadMedia: { messageId: Schema.String, reason: Schema.String },
  CompletedFindMedia: {
    messageId: Schema.String,
    maybeUrl: Schema.Option(Schema.String),
  },
  ClickedDownloadMedia: { messageId: Schema.String },
  ClickedRetryMedia: { messageId: Schema.String },
  FailedShowMedia: { messageId: Schema.String, url: Schema.String },
  ClickedPlayNote: { messageId: Schema.String },
  ClickedPauseNote: { messageId: Schema.String },
  UpdatedNotePosition: {
    messageId: Schema.String,
    positionSeconds: Schema.Number,
  },
  StartedNotePlayback: { messageId: Schema.String },
  PausedNotePlayback: {
    messageId: Schema.String,
    positionSeconds: Schema.Number,
  },
  ProgressedNotePlayback: {
    messageId: Schema.String,
    positionSeconds: Schema.Number,
    maybeDurationSeconds: Schema.Option(Schema.Number),
  },
  EndedNotePlayback: { messageId: Schema.String },
  FailedNotePlayback: { messageId: Schema.String, reason: Schema.String },
  CompletedPauseNote: {},
  CompletedResumeNote: {},
  CompletedSeekNote: {},
  ClickedNextMatch: {
    filters: Schema.Array(ClassifierFilter.ClassifierFilter),
  },
  GotChipCardMessage: { chipId: Schema.String, message: HoverCard.Message },
  ClickedUseAsTest: {
    messageId: Schema.String,
    text: Schema.String,
    context: Schema.String,
  },
  GotTestDialogMessage: { message: Dialog.Message },
  ToggledTestContext: { isOpen: Schema.Boolean },
  SelectedTestClassifier: { maybeClassifier: Schema.Option(Classifier) },
  SelectedTestTarget: { key: Schema.String },
  ClickedSaveTest: {},
  CompletedSaveTest: { test: ClassifierTest.TestCase },
  FailedSaveTest: { reason: Schema.String },
})
export type Message = typeof Message.Type

// COMMAND

const CHATS_NOT_OPEN = 'The chats are not open yet'

const NOT_CONNECTED = 'Not connected'

const OLDEST_NOT_STORED = 'The oldest message is no longer stored'

class OldestMessageNotStored extends Data.TaggedError(
  'OldestMessageNotStored',
) {}

const NOT_SHOWN_AFTER_SENDING = 'Sent, but it cannot be shown'

type CommandFailure =
  | ManagedResource.ResourceNotAvailable
  | MessageStoreError
  | ClassificationStoreError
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
    Match.tag(
      'ClassificationStoreError',
      ({ reason }) => `The verdicts could not be read: ${reason}`,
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
/** The ids the verdicts of a page are filed under: its incoming messages'. */
const incomingIdsOf = (
  page: ReadonlyArray<ChatMessage>,
): ReadonlyArray<string> =>
  pipe(
    page,
    Array.filter(message => !message.isFromMe),
    Array.map(message => idOf(message.key)),
  )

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
      Effect.flatMap(({ messages, classification }) =>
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
        ).pipe(
          Effect.map(pages => newestPage(Array.flatten(pages))),
          Effect.flatMap(page =>
            classification
              .verdictsOf(incomingIdsOf(page))
              .pipe(Effect.map(verdicts => ({ page, verdicts }))),
          ),
        ),
      ),
      Effect.map(({ page, verdicts }) =>
        Message.CompletedLoadMessages({
          chatJid,
          chatJids,
          maybeBefore,
          messages: page,
          verdicts,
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

const PHONE_DID_NOT_ANSWER = 'Your phone did not answer.'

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

class MediaNotStored extends Data.TaggedError('MediaNotStored') {}

class UnsupportedMedia extends Data.TaggedError('UnsupportedMedia')<{
  readonly reason: string
}> {}

const MEDIA_NOT_AVAILABLE = 'Not available'

const MEDIA_EXPIRED = 'No longer on your phone'

const PHONE_DID_NOT_SEND_MEDIA = 'Your phone did not answer'

const MEDIA_NOT_DOWNLOADED = 'Could not download'

const MEDIA_NOT_SHOWN = 'Cannot be shown here'

const NOT_PLAYABLE = 'Cannot be played'

type MediaFailure =
  | ManagedResource.ResourceNotAvailable
  | MessageStoreError
  | SendError
  | MediaNotStored
  | UnsupportedMedia
  | BrokenMedia

const isExpiredMedia = (error: SendError): boolean =>
  error.cause instanceof MediaError && error.cause.reason === 'Expired'

const describeSendErrorForMedia = (error: SendError): string =>
  Match.value(error.reason).pipe(
    Match.withReturnType<string>(),
    Match.when('NotConnected', () => NOT_CONNECTED),
    Match.when('Connection', () => PHONE_DID_NOT_SEND_MEDIA),
    Match.when('Media', () =>
      isExpiredMedia(error) ? MEDIA_EXPIRED : MEDIA_NOT_DOWNLOADED,
    ),
    Match.orElse(() => MEDIA_NOT_DOWNLOADED),
  )

const describeMediaFailure = (failure: MediaFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', ({ resource }) =>
      resource === Database.key ? CHATS_NOT_OPEN : NOT_CONNECTED,
    ),
    Match.tag('MessageStoreError', () => MEDIA_NOT_AVAILABLE),
    Match.tag('SendError', describeSendErrorForMedia),
    Match.tag('MediaNotStored', () => MEDIA_NOT_AVAILABLE),
    Match.tag('UnsupportedMedia', ({ reason }) => reason),
    Match.tag('BrokenMedia', () => MEDIA_NOT_SHOWN),
    Match.exhaustive,
  )

type StoredMedia = Readonly<{
  stored: StoredMessage
  kind: MediaKind
  mimetype: string
}>

/** The media a stored message carries and its mimetype; `None` without a key to decrypt it with. */
const mediaOfStored = (stored: StoredMessage): Option.Option<StoredMedia> =>
  pipe(
    Option.fromNullishOr(stored.message),
    Option.flatMap(bytes => Result.getSuccess(Proto.Message.decode(bytes))),
    Option.flatMap(mediaContent),
    Option.map(({ kind, content }) => ({
      stored,
      kind,
      mimetype: content.mimetype ?? DEFAULT_MIMETYPES[kind],
    })),
  )

const ensurePlayable = (
  tagName: 'audio' | 'video',
  mimetype: string,
): Effect.Effect<void, UnsupportedMedia> =>
  Effect.sync(
    () => document.createElement(tagName).canPlayType(mimetype) !== '',
  ).pipe(
    Effect.flatMap(isPlayable =>
      isPlayable
        ? Effect.void
        : Effect.fail(new UnsupportedMedia({ reason: NOT_PLAYABLE })),
    ),
  )

/** Whether the browser can show the media: an image for a photo or a sticker (an animated Lottie sticker is not), audio or video it can play. */
const ensureShowable = ({
  kind,
  mimetype,
}: StoredMedia): Effect.Effect<void, UnsupportedMedia> =>
  Match.value(kind).pipe(
    Match.withReturnType<Effect.Effect<void, UnsupportedMedia>>(),
    Match.when('audio', () => ensurePlayable('audio', mimetype)),
    Match.when('video', () => ensurePlayable('video', mimetype)),
    Match.orElse(() =>
      String.startsWith('image/')(mimetype)
        ? Effect.void
        : Effect.fail(new UnsupportedMedia({ reason: MEDIA_NOT_SHOWN })),
    ),
  )

/** Reads the message from the store and downloads its media through the session; the cache runs this only for media it does not hold. */
const downloadOf = (
  key: MessageKey,
): Effect.Effect<
  Download,
  Exclude<MediaFailure, BrokenMedia>,
  DatabaseService | SessionService
> =>
  Database.get.pipe(
    Effect.flatMap(({ messages }) => messages.get(key)),
    Effect.flatMap(Effect.fromOption),
    Effect.catchTag('NoSuchElementError', () =>
      Effect.fail(new MediaNotStored()),
    ),
    Effect.flatMap(stored =>
      Option.match(mediaOfStored(stored), {
        onNone: () =>
          Effect.fail(new UnsupportedMedia({ reason: MEDIA_NOT_AVAILABLE })),
        onSome: Effect.succeed,
      }),
    ),
    Effect.tap(ensureShowable),
    Effect.flatMap(media =>
      Session.get.pipe(
        Effect.flatMap(({ client }) => client.downloadMedia(media.stored)),
        Effect.map(bytes => ({ bytes, mimetype: media.mimetype })),
      ),
    ),
  )

/**
 * The object URL of a message's media, from the `MediaCache`: held, read
 * back from the Cache API, or downloaded. `maybeBrokenUrl` is a URL the page
 * could not show it from, which the cache replaces (or, when it is its own,
 * reports as broken).
 */
export const DownloadMedia = Command.define('DownloadMedia', {
  args: {
    messageId: Schema.String,
    key: MessageKey,
    maybeBrokenUrl: Schema.Option(Schema.String),
  },
  messages: [Message.SucceededDownloadMedia, Message.FailedDownloadMedia],
  execute: ({ messageId, key, maybeBrokenUrl }) =>
    MediaCache.use(cache =>
      cache.resolve(key, downloadOf(key), { maybeBrokenUrl }),
    ).pipe(
      Effect.map(url => Message.SucceededDownloadMedia({ messageId, url })),
      Effect.catch(failure =>
        Effect.succeed(
          Message.FailedDownloadMedia({
            messageId,
            reason: describeMediaFailure(failure),
          }),
        ),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(
          Message.FailedDownloadMedia({
            messageId,
            reason: describeDefect(defect),
          }),
        ),
      ),
    ),
})

/** The object URL of a message's media when the browser already holds it; it downloads nothing. */
export const FindMedia = Command.define('FindMedia', {
  args: { messageId: Schema.String, key: MessageKey },
  messages: [Message.CompletedFindMedia],
  execute: ({ messageId, key }) =>
    MediaCache.use(cache => cache.find(key)).pipe(
      Effect.map(maybeUrl =>
        Message.CompletedFindMedia({ messageId, maybeUrl }),
      ),
    ),
})

const findNotePlayer: Effect.Effect<Option.Option<HTMLMediaElement>> =
  Effect.sync(() =>
    Option.liftPredicate(
      document.getElementById(NOTE_PLAYER_ID),
      (element): element is HTMLMediaElement =>
        element instanceof HTMLMediaElement,
    ),
  )

/** Runs `f` on the thread's audio element; nothing happens while there is none. */
const withNotePlayer = (
  f: (player: HTMLMediaElement) => Effect.Effect<void>,
): Effect.Effect<void> =>
  findNotePlayer.pipe(
    Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: f })),
  )

/** The element's `pause` event is what moves the Model. */
export const PauseNote = Command.define('PauseNote', {
  messages: [Message.CompletedPauseNote],
  execute: withNotePlayer(player => Effect.sync(() => player.pause())).pipe(
    Effect.as(Message.CompletedPauseNote()),
  ),
})

/** The element's `playing` event is what moves the Model; a play the browser refuses leaves the note paused. */
export const ResumeNote = Command.define('ResumeNote', {
  messages: [Message.CompletedResumeNote],
  execute: withNotePlayer(player =>
    Effect.tryPromise(() => player.play()).pipe(Effect.ignore),
  ).pipe(Effect.as(Message.CompletedResumeNote())),
})

export const SeekNote = Command.define('SeekNote', {
  args: { positionSeconds: Schema.Number },
  messages: [Message.CompletedSeekNote],
  execute: ({ positionSeconds }) =>
    withNotePlayer(player =>
      Effect.sync(() => {
        player.currentTime = positionSeconds
      }),
    ).pipe(Effect.as(Message.CompletedSeekNote())),
})

const nowSeconds: Effect.Effect<number> = Clock.currentTimeMillis.pipe(
  Effect.map(millis => Math.floor(millis / MILLIS_PER_SECOND)),
)

const newId: Effect.Effect<string> = Effect.sync(() => crypto.randomUUID())

const ANSWER_NOT_OFFERED = 'That answer is no longer an option.'

/** Stores the message and its context as a test case of the classifier, expecting the answer the draft picked. */
export const SaveTest = Command.define('SaveTest', {
  args: { classifier: Classifier, draft: TestDraft },
  messages: [Message.CompletedSaveTest, Message.FailedSaveTest],
  execute: ({ classifier, draft }) =>
    Effect.gen(function* () {
      const maybeExpected = ClassifierFilter.findTarget(
        classifier,
        draft.targetKey,
      )
      if (Option.isNone(maybeExpected)) {
        return Message.FailedSaveTest({ reason: ANSWER_NOT_OFFERED })
      }

      const id = yield* newId
      const createdAt = yield* nowSeconds
      const test = ClassifierTest.make({
        id,
        classifierId: classifier.id,
        text: draft.text,
        context: draft.context,
        expected: maybeExpected.value,
        source: 'FromChat',
        createdAt,
      })
      const { classification } = yield* Database.get
      yield* classification.saveTests([test])

      return Message.CompletedSaveTest({ test })
    }).pipe(recoverWith(reason => Message.FailedSaveTest({ reason }))),
})

type NoteMessage =
  | typeof Message.StartedNotePlayback.Type
  | typeof Message.PausedNotePlayback.Type
  | typeof Message.ProgressedNotePlayback.Type
  | typeof Message.EndedNotePlayback.Type
  | typeof Message.FailedNotePlayback.Type
  | typeof Message.FailedShowMedia.Type

const maybeDurationOf = (player: HTMLMediaElement): Option.Option<number> =>
  Option.liftPredicate(player.duration, Number.isFinite)

const isAbort = (cause: unknown): boolean =>
  cause instanceof DOMException && cause.name === 'AbortError'

const describePlayFailure = (cause: unknown): string =>
  cause instanceof DOMException && cause.name === 'NotAllowedError'
    ? 'Playback was blocked'
    : NOT_PLAYABLE

type NoteSource = Readonly<{
  messageId: string
  url: string
  startSeconds: number
  isPlaying: boolean
}>

/** The element's events as Messages; listening starts before playing, so the first `playing` is never missed. */
const listenToPlayer = (
  player: HTMLMediaElement,
  { messageId, url }: NoteSource,
  emit: (message: NoteMessage) => void,
): Effect.Effect<void, never, Scope.Scope> => {
  const progressed = () =>
    emit(
      Message.ProgressedNotePlayback({
        messageId,
        positionSeconds: player.currentTime,
        maybeDurationSeconds: maybeDurationOf(player),
      }),
    )
  const listeners: ReadonlyArray<readonly [string, () => void]> = [
    ['playing', () => emit(Message.StartedNotePlayback({ messageId }))],
    [
      'pause',
      () =>
        emit(
          Message.PausedNotePlayback({
            messageId,
            positionSeconds: player.currentTime,
          }),
        ),
    ],
    ['timeupdate', progressed],
    ['durationchange', progressed],
    ['ended', () => emit(Message.EndedNotePlayback({ messageId }))],
    ['error', () => emit(Message.FailedShowMedia({ messageId, url }))],
  ]

  return Effect.acquireRelease(
    Effect.sync(() =>
      Array.forEach(listeners, ([type, listener]) =>
        player.addEventListener(type, listener),
      ),
    ),
    () =>
      Effect.sync(() => {
        Array.forEach(listeners, ([type, listener]) =>
          player.removeEventListener(type, listener),
        )
        player.pause()
      }),
  )
}

const play = (
  player: HTMLMediaElement,
  messageId: string,
  emit: (message: NoteMessage) => void,
): Effect.Effect<void> =>
  Effect.tryPromise(() => player.play()).pipe(
    Effect.catch(({ cause }) =>
      isAbort(cause)
        ? Effect.void
        : Effect.sync(() =>
            emit(
              Message.FailedNotePlayback({
                messageId,
                reason: describePlayFailure(cause),
              }),
            ),
          ),
    ),
  )

const startPlayer = (
  player: HTMLMediaElement,
  { messageId, startSeconds, isPlaying }: NoteSource,
  emit: (message: NoteMessage) => void,
): Effect.Effect<void> =>
  Effect.sync(() => {
    player.currentTime = startSeconds
  }).pipe(
    Effect.andThen(isPlaying ? play(player, messageId, emit) : Effect.void),
  )

/**
 * Puts a note at `startSeconds` as soon as its element enters the page and
 * plays it when `isPlaying` (the person just asked for it, or a video note's
 * row came back while it played), then reports what the element does from
 * then on. A render that time travel installs does not play. Leaving the
 * page pauses it.
 */
export const PlayNote = Mount.defineStream('PlayNote', {
  args: {
    messageId: Schema.String,
    url: Schema.String,
    startSeconds: Schema.Number,
    isPlaying: Schema.Boolean,
  },
  messages: [
    Message.StartedNotePlayback,
    Message.PausedNotePlayback,
    Message.ProgressedNotePlayback,
    Message.EndedNotePlayback,
    Message.FailedNotePlayback,
    Message.FailedShowMedia,
  ],
  execute: ({ element, viewStateChanges, ...source }) =>
    Stream.callback<NoteMessage>(queue =>
      Effect.gen(function* () {
        const emit = (message: NoteMessage) => {
          Queue.offerUnsafe(queue, message)
        }

        if (!(element instanceof HTMLMediaElement)) {
          emit(
            Message.FailedNotePlayback({
              messageId: source.messageId,
              reason: NOT_PLAYABLE,
            }),
          )
          return yield* Effect.never
        }

        yield* listenToPlayer(element, source, emit)

        const maybeViewState = yield* Stream.runHead(viewStateChanges)

        if (Option.contains(maybeViewState, 'Live')) {
          yield* startPlayer(element, source, emit)
        }

        return yield* Effect.never
      }),
    ),
})

// UPDATE

type Requirements = DatabaseService | SessionService | MediaCache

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

const foldChipCardOutMessage = HoverCard.OutMessage.match<UpdateStep>({
  Opened: () => model => ({ model }),
  Closed: () => model => ({ model }),
})

const foldChipCard = Update.foldChildAt({
  update: HoverCard.update,
  readAt: (model: Model, key: string) => Option.some(chipCardOf(model, key)),
  writeAt: (model, key, nextChipCard) =>
    modifyFields(model, {
      chipCards: chipCards => Record.set(chipCards, key, nextChipCard),
    }),
  toParentMessage: (chipId, message) =>
    Message.GotChipCardMessage({ chipId, message }),
  foldOutMessage: () => foldChipCardOutMessage,
})

const testDialogFold = {
  read: (model: Model) => Option.some(model.testDialog),
  write: (model: Model, nextTestDialog: Dialog.Model): Model =>
    modifyFields(model, { testDialog: () => nextTestDialog }),
  toParentMessage: (message: Dialog.Message): Message =>
    Message.GotTestDialogMessage({ message }),
  foldOutMessage: Dialog.OutMessage.match<UpdateStep>({
    Opened: () => stepModel => ({ model: stepModel }),
    Closed: () => stepModel => ({
      model: modifyFields(stepModel, { maybeTestDraft: () => Option.none() }),
    }),
  }),
}

const foldTestDialog = Update.foldChild({
  update: Dialog.update,
  ...testDialogFold,
})

const openTestDialog = Update.foldChildStep({
  update: Dialog.open,
  ...testDialogFold,
})

const editTestDraft =
  (edit: (draft: TestDraft) => TestDraft) =>
  (model: Model): Model =>
    modifyFields(model, {
      maybeTestDraft: maybeDraft => Option.map(maybeDraft, edit),
    })

const firstTargetKeyOf = (classifier: Classifier): string =>
  pipe(
    ClassifierFilter.targetsOf(classifier),
    Array.head,
    Option.match({
      onNone: () => '',
      onSome: ClassifierFilter.targetKey,
    }),
  )

const startTestDraft = (
  messageId: string,
  text: string,
  context: string,
): TestDraft => ({
  messageId,
  text,
  context,
  maybeClassifier: Option.none(),
  targetKey: '',
  save: TestSave.Idle(),
  isContextOpen: false,
})

const selectTestClassifier =
  (
    maybeClassifier: Option.Option<Classifier>,
  ): ((draft: TestDraft) => TestDraft) =>
  draft =>
    modifyFields(draft, {
      maybeClassifier: () => maybeClassifier,
      targetKey: () =>
        Option.match(maybeClassifier, {
          onNone: () => '',
          onSome: firstTargetKeyOf,
        }),
    })

const saveTest = (model: Model): UpdateReturn =>
  Option.match(model.maybeTestDraft, {
    onNone: () => ({ model }),
    onSome: draft =>
      Option.match(draft.maybeClassifier, {
        onNone: () => ({ model }),
        onSome: classifier =>
          String.isNonEmpty(draft.targetKey) && !isSavingTest(draft.save)
            ? {
                model: editTestDraft(current =>
                  modifyFields(current, { save: () => TestSave.Saving() }),
                )(model),
                commands: [SaveTest({ classifier, draft })],
              }
            : { model },
      }),
  })

const settleTestSave = (
  model: Model,
  settle: (draft: TestDraft) => TestSave,
): UpdateReturn => ({
  model: editTestDraft(draft =>
    modifyFields(draft, { save: () => settle(draft) }),
  )(model),
})

const verdictsOf = (model: Model, messageId: string): ReadonlyArray<Verdict> =>
  Option.getOrElse(Record.get(model.verdicts, messageId), () => [])

/** The incoming messages with a verdict that matches every filter, newest first. */
const matchIdsOf = (
  model: Model,
  filters: ReadonlyArray<ClassifierFilter.ClassifierFilter>,
): ReadonlyArray<string> =>
  pipe(
    model.thread.messages,
    Array.filter(message => !message.isFromMe),
    Array.map(message => idOf(message.key)),
    Array.filter(messageId =>
      Array.every(filters, filter =>
        Array.some(verdictsOf(model, messageId), verdict =>
          ClassifierFilter.matches(filter, verdict),
        ),
      ),
    ),
    Array.reverse,
  )

const nextMatchIdOf = (
  matchIds: ReadonlyArray<string>,
  maybeMatchId: Option.Option<string>,
): Option.Option<string> =>
  pipe(
    maybeMatchId,
    Option.flatMap(matchId =>
      Array.findFirstIndex(matchIds, candidate => candidate === matchId),
    ),
    Option.flatMap(index => Array.get(matchIds, index + 1)),
    Option.orElse(() => Array.head(matchIds)),
  )

/** Scrolls the list to a loaded message and marks it as the current match. */
const scrollToMessage =
  (messageId: string): UpdateStep =>
  model =>
    Update.foldChildStep({
      update: (list: VirtualList.Model) =>
        VirtualList.scrollToKey(list, messageId, { alignment: 'Center' }),
      ...listFold,
    })(modifyFields(model, { maybeMatchId: () => Option.some(messageId) }))

const goToNextMatch = (
  model: Model,
  filters: ReadonlyArray<ClassifierFilter.ClassifierFilter>,
): UpdateReturn =>
  Option.match(nextMatchIdOf(matchIdsOf(model, filters), model.maybeMatchId), {
    onNone: () => ({ model }),
    onSome: nextId => scrollToMessage(nextId)(model),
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

const hasMessage = (model: Model, messageId: string): boolean =>
  Array.some(model.thread.messages, message => idOf(message.key) === messageId)

const withoutJump = (model: Model): Model =>
  modifyFields(model, { maybeJumpId: () => Option.none() })

const isListMeasured = (model: Model): boolean =>
  model.list.measurement._tag === 'Measured'

/** Whether the list is on its way to the message: it still has to find its row and scroll there. */
const isScrollingTo = (list: VirtualList.Model, messageId: string): boolean => {
  const { pendingScroll } = list

  return (
    pendingScroll._tag === 'Pending' &&
    pendingScroll.request._tag === 'Target' &&
    pendingScroll.request.target._tag === 'Key' &&
    pendingScroll.request.target.key === messageId
  )
}

/**
 * Reads page after page until the message the address names is loaded, and
 * goes to it. The jump lasts until the list says it is done, because a scroll
 * can be lost on the way: the pages of a chat just opened can all arrive
 * before the list has measured itself, and a scroll event still on its way
 * from an earlier page reads to the list as the reader scrolling, which
 * cancels what it was asked. The store holding no more of the chat ends the
 * search: a message the address names is one the store had, so the phone is
 * not asked.
 */
const followJump: UpdateStep = model =>
  Option.match(model.maybeJumpId, {
    onNone: () => ({ model }),
    onSome: messageId =>
      hasMessage(model, messageId)
        ? isListMeasured(model) && !isScrollingTo(model.list, messageId)
          ? scrollToMessage(messageId)(model)
          : { model }
        : Thread.OlderMessages.matchOrElse<UpdateReturn>(
            model.thread.older,
            {
              Unknown: () => ({ model }),
              Loading: () => ({ model }),
              Available: () => startLoadingPage(model),
            },
            () => ({ model: withoutJump(model) }),
          ),
  })

/** The list finished the scroll the jump asked of it, so the jump is over; one it answers with a skip would only be skipped again. */
const settleJump =
  (listMessage: VirtualList.Message): UpdateStep =>
  model =>
    Match.value(listMessage).pipe(
      Match.withReturnType<UpdateReturn>(),
      Match.tag('CompletedApplyScroll', ({ version }) =>
        version === model.list.pendingScrollVersion &&
        Option.exists(model.maybeJumpId, messageId =>
          isScrollingTo(model.list, messageId),
        )
          ? { model: withoutJump(model) }
          : { model },
      ),
      Match.orElse(() => ({ model })),
    )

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

const downloadMedia = (
  message: ChatMessage,
  maybeBrokenUrl: Option.Option<string> = Option.none(),
) =>
  DownloadMedia({
    messageId: idOf(message.key),
    key: message.key,
    maybeBrokenUrl,
  })

/** A video waits for the reader unless the browser holds it already; any other media is downloaded. */
const firstMediaCommand = (message: ChatMessage) =>
  downloadsOnRequest(message.content)
    ? FindMedia({ messageId: idOf(message.key), key: message.key })
    : downloadMedia(message)

/** Asks for the media of the thread's messages whose state `isWanted` accepts, newest first, since the list opens at the end. */
const requestMedia =
  (
    isWanted: (maybeState: Option.Option<MediaState>) => boolean,
    commandOf: (
      message: ChatMessage,
    ) => Command.Command<Message, never, Requirements>,
  ): UpdateStep =>
  model => {
    const wanted = pipe(
      model.thread.messages,
      Array.filter(
        message =>
          showsMedia(message.content) &&
          isWanted(Record.get(model.media, idOf(message.key))),
      ),
      Array.reverse,
    )

    return {
      model: modifyFields(model, {
        media: media =>
          Array.reduce(wanted, media, (next, message) =>
            Record.set(next, idOf(message.key), MediaState.Loading()),
          ),
      }),
      commands: Array.map(wanted, commandOf),
    }
  }

/** Media of messages the thread has not asked for yet. */
const requestNewMedia: UpdateStep = requestMedia(
  Option.isNone,
  firstMediaCommand,
)

/** Media that waited for the connection. */
const requestAwaitingMedia: UpdateStep = requestMedia(
  Option.exists(isAwaitingConnection),
  message => downloadMedia(message),
)

const maybeMessageOf = (
  model: Model,
  messageId: string,
): Option.Option<ChatMessage> =>
  Array.findFirst(
    model.thread.messages,
    message => idOf(message.key) === messageId,
  )

const maybeMediaOf = (
  model: Model,
  messageId: string,
): Option.Option<MediaState> => Record.get(model.media, messageId)

const setMedia =
  (messageId: string, state: MediaState): UpdateStep =>
  model => ({
    model: modifyFields(model, {
      media: media => Record.set(media, messageId, state),
    }),
  })

/** A download's result counts only while the media is still loading: a thread that let it go, or loaded it since, keeps what it has. */
const settleMedia =
  (messageId: string, state: MediaState): UpdateStep =>
  model =>
    Option.exists(maybeMediaOf(model, messageId), isLoading)
      ? setMedia(messageId, state)(model)
      : { model }

/** Downloads the media again, telling the cache the URL that could not be shown, if there was one. */
const reloadMedia =
  (messageId: string, maybeBrokenUrl: Option.Option<string>): UpdateStep =>
  model =>
    Option.match(maybeMessageOf(model, messageId), {
      onNone: () => ({ model }),
      onSome: message => ({
        model: modifyFields(model, {
          media: media => Record.set(media, messageId, MediaState.Loading()),
          playback: playback => Playback.stop(playback, messageId),
        }),
        commands: [downloadMedia(message, maybeBrokenUrl)],
      }),
    })

/** Downloads the media when it stands where the reader's click finds it; a click on media that moved on since changes nothing. */
const downloadMediaWhen =
  (isClickable: (state: MediaState) => boolean) =>
  (messageId: string): UpdateStep =>
  model =>
    Option.exists(maybeMediaOf(model, messageId), isClickable)
      ? reloadMedia(messageId, Option.none())(model)
      : { model }

const retryMedia = downloadMediaWhen(isFailed)

const downloadRequestedMedia = downloadMediaWhen(isNotDownloaded)

/** The page could not show the media from the URL it holds: the cache replaces a URL that died, and reports one that shows broken bytes. */
const recoverMedia =
  (messageId: string, url: string): UpdateStep =>
  model =>
    Option.exists(maybeMediaOf(model, messageId), state =>
      Option.contains(maybeUrl(state), url),
    )
      ? reloadMedia(messageId, Option.some(url))(model)
      : { model }

const isMediaReady = (model: Model, messageId: string): boolean =>
  Option.isSome(Option.flatMap(maybeMediaOf(model, messageId), maybeUrl))

const setPlayback =
  (next: (playback: Playback.Playback) => Playback.Playback): UpdateStep =>
  model => ({ model: modifyFields(model, { playback: next }) })

/** Play resumes a paused note, leaves one already on its way alone, and starts any other from the beginning in place of the note before it. */
const playNote =
  (messageId: string): UpdateStep =>
  model =>
    Playback.Playback.matchOrElse<UpdateReturn>(
      model.playback,
      {
        Paused: paused =>
          paused.messageId === messageId
            ? { model, commands: [ResumeNote()] }
            : setPlayback(() => Playback.start(messageId, 0))(model),
        Playing: playing =>
          playing.messageId === messageId
            ? { model }
            : setPlayback(() => Playback.start(messageId, 0))(model),
        Starting: starting =>
          starting.messageId === messageId
            ? { model }
            : setPlayback(() => Playback.start(messageId, 0))(model),
      },
      () => setPlayback(() => Playback.start(messageId, 0))(model),
    )

const pauseNote =
  (messageId: string): UpdateStep =>
  model =>
    Playback.isActive(model.playback, messageId)
      ? { model, commands: [PauseNote()] }
      : { model }

/** Moving the position of the note that is on seeks it; moving another's starts it from there. */
const moveNote =
  (messageId: string, positionSeconds: number): UpdateStep =>
  model =>
    Playback.isActive(model.playback, messageId)
      ? {
          model: modifyFields(model, {
            playback: playback =>
              Playback.seek(playback, messageId, positionSeconds),
          }),
          commands: [SeekNote({ positionSeconds })],
        }
      : setPlayback(() => Playback.start(messageId, positionSeconds))(model)

const whenMediaReady =
  (messageId: string, step: UpdateStep): UpdateStep =>
  model =>
    isMediaReady(model, messageId) ? step(model) : { model }

/** Merges verdicts into the thread's, a later verdict replacing an earlier one for the same message and classifier. */
const addVerdicts =
  (verdicts: ReadonlyArray<Verdict>): UpdateStep =>
  model => ({
    model: modifyFields(model, {
      verdicts: current =>
        Array.reduce(verdicts, current, (all, verdict) =>
          Record.set(all, verdict.messageId, [
            ...Array.filter(
              Option.getOrElse(Record.get(all, verdict.messageId), () => []),
              ({ classifierId }) => classifierId !== verdict.classifierId,
            ),
            verdict,
          ]),
        ),
    }),
  })

const applyPage = (
  model: Model,
  page: ReadonlyArray<ChatMessage>,
  verdicts: ReadonlyArray<Verdict>,
): UpdateReturn =>
  Update.combine(model, [
    setThread(Thread.prependPage(model.thread, page)),
    addVerdicts(verdicts),
    askPhoneWhenStoreIsDry,
    informRowsChangedFrom(rowKeysOf(model.thread)),
    requestNewMedia,
    followJump,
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
        settleJump(listMessage),
        foldList(listMessage),
        followJump,
      ]),

    CompletedLoadMessages: ({
      chatJid,
      chatJids,
      maybeBefore,
      messages,
      verdicts,
    }) =>
      isAwaitedPage(model.thread, chatJid, chatJids, maybeBefore)
        ? applyPage(model, messages, verdicts)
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

    SucceededDownloadMedia: ({ messageId, url }) =>
      settleMedia(messageId, MediaState.Ready({ url }))(model),

    FailedDownloadMedia: ({ messageId, reason }) =>
      settleMedia(
        messageId,
        reason === NOT_CONNECTED
          ? MediaState.AwaitingConnection()
          : MediaState.Failed({ reason }),
      )(model),

    CompletedFindMedia: ({ messageId, maybeUrl: maybeFoundUrl }) =>
      settleMedia(
        messageId,
        Option.match(maybeFoundUrl, {
          onNone: () => MediaState.NotDownloaded(),
          onSome: url => MediaState.Ready({ url }),
        }),
      )(model),

    ClickedDownloadMedia: ({ messageId }) =>
      downloadRequestedMedia(messageId)(model),

    ClickedRetryMedia: ({ messageId }) => retryMedia(messageId)(model),

    FailedShowMedia: ({ messageId, url }) =>
      recoverMedia(messageId, url)(model),

    ClickedPlayNote: ({ messageId }) =>
      whenMediaReady(messageId, playNote(messageId))(model),

    ClickedPauseNote: ({ messageId }) => pauseNote(messageId)(model),

    UpdatedNotePosition: ({ messageId, positionSeconds }) =>
      whenMediaReady(messageId, moveNote(messageId, positionSeconds))(model),

    StartedNotePlayback: ({ messageId }) =>
      setPlayback(playback => Playback.playing(playback, messageId))(model),

    PausedNotePlayback: ({ messageId, positionSeconds }) =>
      setPlayback(playback =>
        Playback.paused(playback, messageId, positionSeconds),
      )(model),

    ProgressedNotePlayback: ({
      messageId,
      positionSeconds,
      maybeDurationSeconds,
    }) =>
      setPlayback(playback =>
        Playback.progressed(
          playback,
          messageId,
          positionSeconds,
          maybeDurationSeconds,
        ),
      )(model),

    EndedNotePlayback: ({ messageId }) =>
      setPlayback(playback => Playback.ended(playback, messageId))(model),

    FailedNotePlayback: ({ messageId }) =>
      setPlayback(playback => Playback.stop(playback, messageId))(model),

    CompletedPauseNote: () => ({ model }),

    CompletedResumeNote: () => ({ model }),

    CompletedSeekNote: () => ({ model }),

    ClickedNextMatch: ({ filters }) => goToNextMatch(model, filters),

    GotChipCardMessage: ({ chipId, message: chipCardMessage }) =>
      foldChipCard(model, chipId, chipCardMessage),

    ClickedUseAsTest: ({ messageId, text, context }) =>
      openTestDialog(
        modifyFields(model, {
          maybeTestDraft: () =>
            Option.some(startTestDraft(messageId, text, context)),
        }),
      ),

    GotTestDialogMessage: ({ message: dialogMessage }) =>
      foldTestDialog(model, dialogMessage),

    ToggledTestContext: ({ isOpen }) => ({
      model: editTestDraft(draft =>
        modifyFields(draft, { isContextOpen: () => isOpen }),
      )(model),
    }),

    SelectedTestClassifier: ({ maybeClassifier }) => ({
      model: editTestDraft(selectTestClassifier(maybeClassifier))(model),
    }),

    SelectedTestTarget: ({ key }) => ({
      model: editTestDraft(draft =>
        modifyFields(draft, { targetKey: () => key }),
      )(model),
    }),

    ClickedSaveTest: () => saveTest(model),

    CompletedSaveTest: () =>
      settleTestSave(model, draft =>
        Option.match(draft.maybeClassifier, {
          onNone: () => draft.save,
          onSome: classifier => TestSave.Saved({ classifier }),
        }),
      ),

    FailedSaveTest: ({ reason }) =>
      settleTestSave(model, () => TestSave.Failed({ reason })),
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

/** The connection is up: a thread whose store ran dry while it was down asks the phone now, and media that waited for it is downloaded. */
export const informConnected = (model: Model): UpdateReturn =>
  Update.combine(model, [
    askPhoneWhenStoreIsDry,
    informRowsChangedFrom(rowKeysOf(model.thread)),
    requestAwaitingMedia,
  ])

/** Goes to a message of the chat the address names, reading the pages up to it first when it is older than what is loaded. */
export const goToMessage = (model: Model, messageId: string): UpdateReturn =>
  followJump(modifyFields(model, { maybeJumpId: () => Option.some(messageId) }))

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
        requestNewMedia,
      ])
    : { model }

/** Verdicts the worker settled: the ones for this chat's messages are kept. */
export const receiveVerdicts = (
  model: Model,
  verdicts: ReadonlyArray<Verdict>,
): UpdateReturn => {
  const own = Array.filter(verdicts, ({ chatJid }) =>
    Thread.belongs(model.thread, chatJid),
  )

  return Array.isReadonlyArrayEmpty(own)
    ? { model }
    : Update.combine(model, [addVerdicts(own), informRowsChanged])
}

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
  classifiers: ReadonlyArray<Classifier>
  filters: ReadonlyArray<ClassifierFilter.ClassifierFilter>
}>

/** The chips a message's verdicts make, for the classifiers that show in the chat, in the classifiers' order. */
const chipsOf = (
  model: Model,
  classifiers: ReadonlyArray<Classifier>,
  messageId: string,
): ReadonlyArray<Row.Chip> =>
  pipe(
    Record.get(model.verdicts, messageId),
    Option.getOrElse(() => []),
    verdicts =>
      pipe(
        classifiers,
        Array.filter(classifier => classifier.showsInChat),
        Array.map(classifier =>
          pipe(
            Array.findFirst(
              verdicts,
              ({ classifierId }) => classifierId === classifier.id,
            ),
            Option.map((verdict): Row.Chip => ({
              key: chipKeyOf(messageId, classifier.id),
              name: classifier.name,
              question: classifier.question,
              hue: ClassifierColor.answerHue(
                classifier,
                labelOf(verdict.answer),
              ),
              label: labelOf(verdict.answer),
              strength: strengthOf(verdict.answer),
              bars: Array.map(
                distribution(verdict.answer, classifier.kind),
                (bar): Row.ChipBar => ({
                  ...bar,
                  hue: ClassifierColor.answerHue(classifier, bar.label),
                }),
              ),
            })),
          ),
        ),
        Array.getSomes,
      ),
  )

const PERCENT = 100

const percentOf = (probability: number): number =>
  Math.round(probability * PERCENT)

const percent = (probability: number): string => `${percentOf(probability)}%`

const barView = (
  chipKey: string,
  bar: Row.ChipBar,
  index: number,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('li')(bar.label, Tint.attributes(bar.hue, h), [
    Progress.view(
      {
        id: `chip-card-${chipKey}-bar-${index}`,
        value: percentOf(bar.probability),
        max: PERCENT,
        label: [bar.label],
        valueLabel: [percent(bar.probability)],
        indicatorClassName: 'bg-tint',
      },
      h,
    ),
  ])

const barsView = (chip: Row.Chip, h: HtmlBuilder<Message>): Html =>
  h.ul(
    [h.Class('flex list-none flex-col gap-1.5')],
    Array.map(chip.bars, (bar, index) => barView(chip.key, bar, index, h)),
  )

const CHIP_CLASS_NAME =
  'relative inline-block size-1.5 shrink-0 cursor-default rounded-full bg-tint outline-none after:absolute after:-inset-1 focus-visible:ring-2 focus-visible:ring-ring/50'

const chipSummary = (chip: Row.Chip): string =>
  `${chip.name}: ${chip.label} ${percent(chip.strength)}`

const chipView = (
  model: Model,
  chip: Row.Chip,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: `chip-card-${chip.key}`,
    model: chipCardOf(model, chip.key),
    view: HoverCard.view,
    viewInputs: {
      ariaLabel: chipSummary(chip),
      anchor: { placement: 'top', portal: true },
      panelClassName: 'flex flex-col gap-4 pb-3.5',
      className: 'flex',
      toTrigger: ({ attributes }) =>
        h.span([
          ...attributes,
          ...Tint.attributes(chip.hue, h),
          h.DataAttribute('slot', 'verdict-chip'),
          h.Tabindex(0),
          h.Class(CHIP_CLASS_NAME),
        ]),
      toContent: () => [
        h.div(
          [h.Class('flex flex-col gap-1')],
          [
            h.p([h.Class('text-sm font-medium')], [chip.name]),
            h.p([h.Class('text-muted-foreground')], [chip.question]),
          ],
        ),
        barsView(chip, h),
      ],
    },
    toParentMessage: message =>
      Message.GotChipCardMessage({ chipId: chip.key, message }),
  })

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

const matchCountLabel = (
  matchIds: ReadonlyArray<string>,
  maybeMatchId: Option.Option<string>,
): string =>
  Array.match(matchIds, {
    onEmpty: () => 'No matches',
    onNonEmpty: () =>
      pipe(
        maybeMatchId,
        Option.flatMap(matchId =>
          Array.findFirstIndex(matchIds, candidate => candidate === matchId),
        ),
        Option.match({
          onNone: () =>
            matchIds.length === 1 ? '1 match' : `${matchIds.length} matches`,
          onSome: index => `${index + 1} of ${matchIds.length}`,
        }),
      ),
  })

const nextMatchControl = (
  model: Model,
  filters: ReadonlyArray<ClassifierFilter.ClassifierFilter>,
  h: HtmlBuilder<Message>,
): Html => {
  const matchIds = matchIdsOf(model, filters)

  return h.div(
    [h.Class('flex items-center gap-1.5')],
    [
      Button.view(
        {
          variant: 'outline',
          size: 'sm',
          onClick: Message.ClickedNextMatch({ filters }),
          isDisabled: !Array.isReadonlyArrayNonEmpty(matchIds),
          children: [Icon.arrowUp(''), 'Next match'],
        },
        h,
      ),
      h.span(
        [h.Class('text-xs text-muted-foreground tabular-nums')],
        [matchCountLabel(matchIds, model.maybeMatchId)],
      ),
    ],
  )
}

const header = (
  model: Model,
  { chat, directory, classifiers, filters }: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const name = Directory.chatName(directory, chat)
  const applicable = ClassifierFilter.applicableOf(filters, classifiers)
  const maybeControl = Array.isReadonlyArrayNonEmpty(applicable)
    ? Option.some(nextMatchControl(model, applicable, h))
    : Option.none()

  return h.header(
    [h.Class('flex items-center gap-2 border-b border-border px-3 py-2')],
    [
      h.a(
        [
          h.Href(chatListHref()),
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
      Option.getOrElse(maybeControl, () => h.empty),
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
    AskingPhone: () => progressRow('Asking your phone…', h),
    Failed: ({ reason }) => failedRow(reason, h),
    Exhausted: () => h.empty,
  })

const BODY_CLASS_NAME =
  'flex min-h-0 flex-1 items-center justify-center p-6 text-center text-xs/relaxed text-muted-foreground'

const emptyBody = (thread: Thread.Thread, h: HtmlBuilder<Message>): Html =>
  Thread.OlderMessages.match<Html>(thread.older, {
    Unknown: () => h.div([h.Class(BODY_CLASS_NAME)], ['No messages yet.']),
    Available: () => h.div([h.Class(BODY_CLASS_NAME)], ['No messages yet.']),
    StoreDry: () => h.div([h.Class(BODY_CLASS_NAME)], ['No messages yet.']),
    Exhausted: () => h.div([h.Class(BODY_CLASS_NAME)], ['No messages yet.']),
    Loading: () =>
      h.div(
        [h.Class(BODY_CLASS_NAME)],
        [Spinner.view({ label: 'Loading messages' }, h)],
      ),
    AskingPhone: () => h.div([h.Class('min-h-0 flex-1')]),
    Failed: () => h.div([h.Class('min-h-0 flex-1')]),
  })

const contextLineOf = (
  directory: Directory.Directory,
  message: ChatMessage,
): Option.Option<string> =>
  Option.map(textOf(message.content), text => {
    const from = message.isFromMe
      ? YOU
      : Directory.senderName(
          directory,
          Option.getOrElse(message.maybeSender, () => message.chatJid),
          message.maybePushName,
        )

    return `${from}: ${text}`
  })

/** The lines a test case keeps of the thread before `message`: the last `CONTEXT_MESSAGES` with text, oldest first, one per line as `from: text`. */
const contextBefore = (
  model: Model,
  directory: Directory.Directory,
  message: ChatMessage,
): string =>
  pipe(
    Array.findFirstIndex(
      model.thread.messages,
      candidate => idOf(candidate.key) === idOf(message.key),
    ),
    Option.match({
      onNone: () => [],
      onSome: index => Array.take(model.thread.messages, index),
    }),
    Array.map(earlier => contextLineOf(directory, earlier)),
    Array.getSomes,
    Array.takeRight(CONTEXT_MESSAGES),
    Array.join('\n'),
  )

const useAsTestMessageOf = (
  model: Model,
  inputs: ViewInputs,
  message: ChatMessage,
): Option.Option<Message> =>
  isEligible(message) && Array.isReadonlyArrayNonEmpty(inputs.classifiers)
    ? Option.map(textOf(message.content), text =>
        Message.ClickedUseAsTest({
          messageId: idOf(message.key),
          text,
          context: contextBefore(model, inputs.directory, message),
        }),
      )
    : Option.none()

const messageList = (
  model: Model,
  inputs: ViewInputs,
  rows: ReadonlyArray<Thread.ThreadRow>,
  h: HtmlBuilder<Message>,
): Html => {
  const rowInputs: Row.RowInputs<Message> = {
    directory: inputs.directory,
    isGroup: inputs.chat.kind === 'Group',
    media: model.media,
    playback: model.playback,
    toUseAsTestMessage: message => useAsTestMessageOf(model, inputs, message),
    toDownloadMediaMessage: messageId =>
      Message.ClickedDownloadMedia({ messageId }),
    toRetryMediaMessage: messageId => Message.ClickedRetryMedia({ messageId }),
    toFailedShowMediaMessage: (messageId, url) =>
      Message.FailedShowMedia({ messageId, url }),
    toPlayNoteMessage: messageId => Message.ClickedPlayNote({ messageId }),
    toPauseNoteMessage: messageId => Message.ClickedPauseNote({ messageId }),
    toNotePositionMessage: (messageId, positionSeconds) =>
      Message.UpdatedNotePosition({ messageId, positionSeconds }),
    toNotePlayerAttributes: (messageId, url) =>
      notePlayerAttributes(model.playback, messageId, url, h),
    chipsOf: messageId => chipsOf(model, inputs.classifiers, messageId),
    chipView: chip => chipView(model, chip, h),
    isCurrentMatch: messageId => Option.contains(model.maybeMatchId, messageId),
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

/**
 * What makes an element the thread's note player: the id the note Commands
 * find it by, and the Mount that plays it from where `playback` stands. The
 * arguments of a Mount are read once, when its element enters the page.
 */
const notePlayerAttributes = (
  playback: Playback.Playback,
  messageId: string,
  url: string,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Attribute<Message>> => [
  h.Id(NOTE_PLAYER_ID),
  h.OnMount(
    PlayNote({
      messageId,
      url,
      startSeconds: Playback.positionSecondsOf(playback),
      isPlaying: Playback.isPlaying(playback),
    }),
  ),
]

type ActiveAudio = Readonly<{ messageId: string; url: string }>

const isAudio = (message: ChatMessage): boolean =>
  MessageContent.guards.Audio(message.content)

/** The audio the player holds, when its media is ready to play. A video note plays in its own row instead. */
const maybeActiveAudioOf = (model: Model): Option.Option<ActiveAudio> =>
  pipe(
    Playback.maybeActiveId(model.playback),
    Option.filter(messageId =>
      Option.exists(maybeMessageOf(model, messageId), isAudio),
    ),
    Option.flatMap(messageId =>
      Option.map(
        Option.flatMap(maybeMediaOf(model, messageId), maybeUrl),
        url => ({ messageId, url }),
      ),
    ),
  )

/**
 * The thread's one audio element, outside the list so a note plays on while
 * its row scrolls away. It has no controls of its own: the rows draw the
 * player and the element's events drive the Model.
 *
 * NOTE: keyed by the note, so playing another one replaces the element and
 * `PlayNote` runs for it.
 */
const audioPlayer = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(maybeActiveAudioOf(model), {
    onNone: () => h.empty,
    onSome: ({ messageId, url }) =>
      h.keyed('audio')(messageId, [
        ...notePlayerAttributes(model.playback, messageId, url, h),
        h.Src(url),
        h.Preload('auto'),
      ]),
  })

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
              description: isSessionConnected ? undefined : ['Not connected.'],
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

// THE TEST DIALOG

const TEST_QUOTE_CLASS_NAME =
  'border-l-2 border-border pl-3 text-xs/relaxed break-words whitespace-pre-wrap text-muted-foreground'

const TEST_CONTEXT_CLASS_NAME =
  'max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-[0.6875rem] leading-relaxed whitespace-pre-wrap'

const LINK_CLASS_NAME = 'underline underline-offset-3 hover:text-foreground'

const testContextDisclosure = (
  draft: TestDraft,
  h: HtmlBuilder<Message>,
): Html =>
  String.isEmpty(draft.context)
    ? h.empty
    : Disclosure.accordion(
        {
          children: [
            Disclosure.view(
              {
                id: TEST_CONTEXT_ID,
                isOpen: draft.isContextOpen,
                onToggle: isOpen => Message.ToggledTestContext({ isOpen }),
                label: ['Earlier messages'],
                children: [
                  h.pre([h.Class(TEST_CONTEXT_CLASS_NAME)], [draft.context]),
                ],
              },
              h,
            ),
          ],
        },
        h,
      )

const testClassifierSelect = (
  draft: TestDraft,
  classifiers: ReadonlyArray<Classifier>,
  h: HtmlBuilder<Message>,
): Html =>
  Select.view(
    {
      id: TEST_CLASSIFIER_SELECT_ID,
      label: ['Classifier'],
      value: Option.match(draft.maybeClassifier, {
        onNone: () => NO_TEST_CLASSIFIER,
        onSome: classifier => classifier.id,
      }),
      onChange: value =>
        Message.SelectedTestClassifier({
          maybeClassifier: findById(classifiers, value),
        }),
      children: [
        Select.option(
          { value: NO_TEST_CLASSIFIER, children: ['Choose a classifier'] },
          h,
        ),
        ...pipe(
          classifiers,
          Array.sort(byName),
          Array.map(classifier =>
            Select.option(
              { value: classifier.id, children: [classifier.name] },
              h,
            ),
          ),
        ),
      ],
    },
    h,
  )

const testTargetSelect = (
  draft: TestDraft,
  classifier: Classifier,
  h: HtmlBuilder<Message>,
): Html =>
  Select.view(
    {
      id: TEST_TARGET_SELECT_ID,
      label: ['Should answer'],
      value: draft.targetKey,
      onChange: key => Message.SelectedTestTarget({ key }),
      children: Array.map(ClassifierFilter.targetsOf(classifier), target =>
        Select.option(
          {
            value: ClassifierFilter.targetKey(target),
            children: [ClassifierFilter.targetLabel(target)],
          },
          h,
        ),
      ),
    },
    h,
  )

const testSaveFailure = (save: TestSave, h: HtmlBuilder<Message>): Html =>
  TestSave.matchOrElse<Html>(
    save,
    {
      Failed: ({ reason }) =>
        Alert.view(
          {
            variant: 'destructive',
            icon: Icon.triangleAlert(''),
            title: ['The example could not be saved'],
            description: [reason],
          },
          h,
        ),
    },
    () => h.empty,
  )

const testSaveButton = (draft: TestDraft, h: HtmlBuilder<Message>): Html => {
  const isBusy = isSavingTest(draft.save)
  const isDisabled = isBusy || Option.isNone(draft.maybeClassifier)

  return Button.view(
    {
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedSaveTest() }),
      children: isBusy
        ? [Spinner.view({ size: 'sm', label: 'Saving' }, h), 'Saving…']
        : ['Save'],
    },
    h,
  )
}

const testFormBody = (
  draft: TestDraft,
  classifiers: ReadonlyArray<Classifier>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.blockquote([h.Class(TEST_QUOTE_CLASS_NAME)], [draft.text]),
  testContextDisclosure(draft, h),
  testClassifierSelect(draft, classifiers, h),
  Option.match(draft.maybeClassifier, {
    onNone: () => h.empty,
    onSome: classifier => testTargetSelect(draft, classifier, h),
  }),
  testSaveFailure(draft.save, h),
]

const testSavedBody = (
  classifier: Classifier,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.p(
    [],
    [
      'Added to ',
      h.em([], [classifier.name]),
      "'s tests. ",
      h.a(
        [
          h.Href(classifierTestsHref(Option.some(classifier.id))),
          h.Class(LINK_CLASS_NAME),
        ],
        ['Open tests'],
      ),
    ],
  ),
]

const testDialogBody = (
  draft: TestDraft,
  classifiers: ReadonlyArray<Classifier>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  TestSave.matchOrElse<ReadonlyArray<Html>>(
    draft.save,
    { Saved: ({ classifier }) => testSavedBody(classifier, h) },
    () => testFormBody(draft, classifiers, h),
  )

const testDialogActions = (
  draft: TestDraft,
  content: Dialog.Content,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  TestSave.matchOrElse<ReadonlyArray<Html>>(
    draft.save,
    {
      Saved: () => [
        Dialog.closeButton(
          {
            attributes: [...content.closeButton, ...content.initialFocus],
            children: ['Close'],
          },
          h,
        ),
      ],
    },
    () => [
      Dialog.closeButton(
        { attributes: [...content.closeButton], children: ['Cancel'] },
        h,
      ),
      testSaveButton(draft, h),
    ],
  )

const testDialog = (
  model: Model,
  { classifiers }: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(model.maybeTestDraft, {
    onNone: () => h.empty,
    onSome: draft =>
      h.submodel({
        slotId: model.testDialog.id,
        model: model.testDialog,
        view: Dialog.view,
        viewInputs: {
          hasDescription: false,
          toContent: content => [
            Dialog.header(
              {
                children: [
                  Dialog.title(
                    {
                      attributes: content.title,
                      children: ['Use as test example'],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            ...testDialogBody(draft, classifiers, h),
            Dialog.footer(
              { children: testDialogActions(draft, content, h) },
              h,
            ),
          ],
        },
        toParentMessage: message => Message.GotTestDialogMessage({ message }),
      }),
  })

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) => {
    const rows = Thread.rows(model.thread, seconds =>
      dayLabel(seconds, inputs.nowSeconds),
    )
    const hasRows = Array.isReadonlyArrayNonEmpty(rows)

    return h.div(
      [h.Class('flex h-full min-h-0 flex-col')],
      [
        header(model, inputs, h),
        olderStatus(model.thread, hasRows, h),
        hasRows
          ? messageList(model, inputs, rows, h)
          : emptyBody(model.thread, h),
        composer(model, inputs, h),
        audioPlayer(model, h),
        testDialog(model, inputs, h),
      ],
    )
  },
)
