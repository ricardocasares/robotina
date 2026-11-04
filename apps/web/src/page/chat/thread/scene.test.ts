import { Array, Effect, Option, Record, Schema, Stream } from 'effect'
import { Command as FoldkitCommand } from 'foldkit'
import * as Mount from 'foldkit/mount'
import {
  Command,
  Mount as SceneMount,
  all,
  change,
  click,
  expect,
  expectAll,
  expectHandled,
  expectIgnored,
  first,
  focus,
  given,
  keydown,
  last,
  nth,
  role,
  scene,
  selector,
  text,
  type as typeInto,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, expect as expectValue, test } from 'vitest'

import { Animation, Dialog, HoverCard, VirtualList } from '@robotina/ui'

import { FIXTURE_CLASSIFIERS } from '../../../classification/fixture'
import { type Chat, Mute } from '../../../domain/chat'
import { decode } from '../../../domain/chatJid'
import type { ChatJid, ChatKind } from '../../../domain/chatJid'
import {
  type ChatMessage,
  MessageContent,
  idOf,
} from '../../../domain/chatMessage'
import type { DeliveryStatus } from '../../../domain/chatMessage'
import * as ClassifierColor from '../../../domain/classifierColor'
import * as ClassifierFilter from '../../../domain/classifierFilter'
import * as ClassifierTest from '../../../domain/classifierTest'
import type { Contact } from '../../../domain/contact'
import * as Directory from '../../../domain/directory'
import { MediaState } from '../../../domain/mediaState'
import { clock } from '../../../domain/messageTime'
import * as PhoneNumber from '../../../domain/phoneNumber'
import { SessionState } from '../../../domain/session'
import { OlderMessages, ThreadRow } from '../../../domain/thread'
import { Answer, type Verdict } from '../../../domain/verdict'
import {
  DownloadMedia,
  LoadMessages,
  Message,
  type Model,
  PauseNote,
  PlayNote,
  RequestHistory,
  SaveTest,
  SendText,
  WaitForHistoryAnswer,
  init,
  update,
  view,
} from './page'
import { estimatedHeightPx } from './row'

const decodeJid = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const ANA = decodeJid('5491112345678@s.whatsapp.net')
const ANA_LID = decodeJid('1234567890@lid')
const GROUP = decodeJid('1234-5678@g.us')
const PRIYA = decodeJid('5491100000001@s.whatsapp.net')
const BEN = decodeJid('5491100000002@s.whatsapp.net')
const STRANGER = decodeJid('5491100000003@s.whatsapp.net')

const BASE_SECONDS = Date.UTC(2024, 0, 15, 12, 7, 0) / 1000

const MINUTE = 60

const contactOf = (
  jid: ChatJid,
  maybeSavedName: Option.Option<string>,
): Contact => ({
  jid,
  maybeLid: Option.none(),
  maybePhoneNumber: PhoneNumber.fromJid(jid),
  maybeSavedName,
  maybePushName: Option.none(),
  maybeVerifiedName: Option.none(),
})

const chatOf = (
  jid: ChatJid,
  kind: ChatKind,
  maybeName: Option.Option<string> = Option.none(),
): Chat => ({
  jid,
  kind,
  maybeName,
  unreadCount: 0,
  isArchived: false,
  maybePinnedAt: Option.none(),
  mute: Mute.NotMuted(),
  isReadOnly: false,
  maybeLastMessage: Option.none(),
  lastActivityAt: BASE_SECONDS,
  isHistoryComplete: false,
})

const ana = chatOf(ANA, 'Person')

const design = chatOf(GROUP, 'Group', Option.some('Design review'))

const directory = (
  chats: ReadonlyArray<Chat>,
  contacts: ReadonlyArray<Contact>,
  lidToPn: Readonly<Record<string, ChatJid>> = {},
): Directory.Directory => ({
  ...Directory.empty(),
  chats: Record.fromIterableWith(chats, chat => [chat.jid, chat]),
  contacts: Record.fromIterableWith(contacts, contact => [
    contact.jid,
    contact,
  ]),
  lidToPn,
})

const knownDirectory = directory(
  [ana, design],
  [
    contactOf(ANA, Option.some('Ana Souza')),
    contactOf(PRIYA, Option.some('Priya')),
  ],
)

const CONNECTED = SessionState.Connected({
  attempt: 1,
  me: { id: '5491100000000@s.whatsapp.net' },
})

const sceneView = withViewInputs(view, {
  chat: ana,
  directory: knownDirectory,
  session: CONNECTED,
  nowSeconds: BASE_SECONDS,
  classifiers: [],
  filters: [],
})

const theirsIn = (
  chatJid: ChatJid,
  id: string,
  offsetSeconds: number,
  overrides: Partial<ChatMessage> = {},
): ChatMessage => ({
  key: { remoteJid: chatJid, fromMe: false, id },
  chatJid,
  timestamp: BASE_SECONDS + offsetSeconds,
  isFromMe: false,
  maybeSender: Option.some(chatJid),
  maybePushName: Option.none(),
  status: 'Delivered',
  content: MessageContent.Text({ text: id }),
  ...overrides,
})

const theirs = (
  id: string,
  offsetSeconds: number,
  overrides: Partial<ChatMessage> = {},
): ChatMessage => theirsIn(ANA, id, offsetSeconds, overrides)

const mine = (
  id: string,
  offsetSeconds: number,
  status: DeliveryStatus = 'Sent',
  overrides: Partial<ChatMessage> = {},
): ChatMessage =>
  theirs(id, offsetSeconds, {
    key: { remoteJid: ANA, fromMe: true, id },
    isFromMe: true,
    maybeSender: Option.none(),
    status,
    ...overrides,
  })

const textOf = (value: string): MessageContent =>
  MessageContent.Text({ text: value })

const withThread = (
  chatJid: ChatJid,
  messages: ReadonlyArray<ChatMessage>,
  older: OlderMessages,
): Model =>
  modifyFields(init(chatJid), {
    thread: () => ({
      chatJid,
      aliases: [],
      messages,
      older,
      isHistoryComplete: false,
    }),
  })

const open = (
  messages: ReadonlyArray<ChatMessage>,
  older: OlderMessages = OlderMessages.Available(),
): Model => withThread(ANA, messages, older)

const LIST_ID = `chat-thread-${ANA}`

const ObserveVirtualList = Mount.defineStream('ObserveVirtualList', {
  args: { id: Schema.String },
  messages: [VirtualList.Message.ResizedContainer],
  execute: () => Stream.never,
})

const scrolled = VirtualList.Message.CompletedApplyScroll({
  version: 0,
  outcome: { _tag: 'Skipped' },
})

const ApplyScroll = FoldkitCommand.define('ApplyScroll', {
  args: { id: Schema.String },
  messages: [VirtualList.Message.CompletedApplyScroll],
  execute: () => Effect.succeed(scrolled),
})

const measured = (id: string = LIST_ID) =>
  SceneMount.resolve(
    ObserveVirtualList({ id }),
    VirtualList.Message.ResizedContainer({
      containerWidth: 640,
      containerHeight: 20_000,
    }),
  )

const scrolledOnce = Command.resolve(ApplyScroll, scrolled)

const scrolledTwice = Command.resolveAll(
  [ApplyScroll, scrolled],
  [ApplyScroll, scrolled],
)

const composer = role('textbox', { name: 'Message' })
const send = role('button', { name: 'Send' })

describe('the header', () => {
  test('names the chat after its contact and shows its number', () => {
    scene(
      { update, view: sceneView() },
      given(open([theirs('Hello there', 0)])),
      measured(),
      scrolledOnce,
      expect(role('heading', { name: 'Ana Souza' })).toExist(),
      expect(text('+5491112345678')).toExist(),
      expect(role('img', { name: 'Ana Souza' })).toExist(),
      expect(text('AS')).toExist(),
    )
  })

  test('links back to the list', () => {
    scene(
      { update, view: sceneView() },
      given(open([theirs('Hello there', 0)])),
      measured(),
      scrolledOnce,
      expect(role('link', { name: 'Back to chats' })).toHaveAttr(
        'href',
        '/chat',
      ),
    )
  })

  test('finds the number of a chat that is a LID through the directory', () => {
    const lidChat = chatOf(ANA_LID, 'Person')

    scene(
      {
        update,
        view: sceneView({
          chat: lidChat,
          directory: directory(
            [lidChat],
            [contactOf(ANA, Option.some('Ana Souza'))],
            { [ANA_LID]: ANA },
          ),
        }),
      },
      given(withThread(ANA_LID, [], OlderMessages.Exhausted())),
      expect(role('heading', { name: 'Ana Souza' })).toExist(),
      expect(text('+5491112345678')).toExist(),
    )
  })

  test('shows the number once when it is also the name', () => {
    scene(
      {
        update,
        view: sceneView({ directory: directory([ana], []) }),
      },
      given(open([], OlderMessages.Exhausted())),
      expect(role('heading', { name: '+5491112345678' })).toExist(),
      expect(selector('header p')).not.toExist(),
    )
  })

  test('says Group under the name of a group', () => {
    scene(
      { update, view: sceneView({ chat: design }) },
      given(withThread(GROUP, [], OlderMessages.Exhausted())),
      expect(role('heading', { name: 'Design review' })).toExist(),
      expect(text('Group')).toExist(),
      expect(text('+5491112345678')).not.toExist(),
    )
  })

  test('uses an icon instead of initials for a group', () => {
    scene(
      { update, view: sceneView({ chat: design }) },
      given(withThread(GROUP, [], OlderMessages.Exhausted())),
      expect(role('img', { name: 'Design review' })).toExist(),
      expect(text('DR')).not.toExist(),
    )
  })
})

describe('the messages', () => {
  const conversation = open([
    theirs('Hello there', 0),
    mine('Hi, how are you?', 2 * MINUTE, 'Read'),
    theirs('Fine, thanks', 4 * MINUTE),
  ])

  test('are bubbles under the day they were sent', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      expect(text('Today')).toExist(),
      expect(text('Hello there')).toExist(),
      expect(text('Hi, how are you?')).toExist(),
      expect(text('Fine, thanks')).toExist(),
      expect(text(clock(BASE_SECONDS))).toExist(),
      expect(text(clock(BASE_SECONDS + 2 * MINUTE))).toExist(),
      expect(text(clock(BASE_SECONDS + 4 * MINUTE))).toExist(),
    )
  })

  test('are labelled for the list with the name of the chat', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      expect(role('list', { name: 'Messages with Ana Souza' })).toExist(),
    )
  })

  test('mine carry their delivery status and are announced as yours', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      expect(text('Delivery status: Read')).toExist(),
      expect(text('You')).toExist(),
    )
  })

  test('theirs carry no delivery status', () => {
    scene(
      { update, view: sceneView() },
      given(open([theirs('Hello there', 0), theirs('Fine, thanks', 60)])),
      measured(),
      scrolledOnce,
      expect(text(/Delivery status/)).not.toExist(),
      expect(text('You')).not.toExist(),
    )
  })

  test('tell every delivery status apart', () => {
    scene(
      { update, view: sceneView() },
      given(
        open([
          mine('a', 0, 'Pending'),
          mine('b', 2 * MINUTE, 'Sent'),
          mine('c', 4 * MINUTE, 'Delivered'),
          mine('d', 6 * MINUTE, 'Read'),
          mine('e', 8 * MINUTE, 'Played'),
          mine('f', 10 * MINUTE, 'Error'),
        ]),
      ),
      measured(),
      scrolledOnce,
      expect(text('Delivery status: Sending')).toExist(),
      expect(text('Delivery status: Sent')).toExist(),
      expect(text('Delivery status: Delivered')).toExist(),
      expect(text('Delivery status: Read')).toExist(),
      expect(text('Delivery status: Played')).toExist(),
      expect(text('Delivery status: Failed')).toExist(),
    )
  })

  test('start a new day with a separator', () => {
    const DAYS = 2 * 86_400

    scene(
      { update, view: sceneView({ nowSeconds: BASE_SECONDS + DAYS }) },
      given(open([theirs('Old news', 0), theirs('Fresh news', DAYS)])),
      measured(),
      scrolledOnce,
      expect(text('Today')).toExist(),
      expectAll(all.role('separator')).toHaveCount(0),
      expect(text('Old news')).toExist(),
      expect(text('Fresh news')).toExist(),
    )
  })

  test('show the name of the sender above theirs in a group, and only there', () => {
    const inGroup = (
      id: string,
      sender: ChatJid,
      offsetSeconds: number,
      maybePushName: Option.Option<string> = Option.none(),
    ) =>
      theirsIn(GROUP, id, offsetSeconds, {
        maybeSender: Option.some(sender),
        maybePushName,
      })

    scene(
      { update, view: sceneView({ chat: design }) },
      given(
        withThread(
          GROUP,
          [
            inGroup('Anyone for lunch?', PRIYA, 0),
            inGroup('Me', BEN, 2 * MINUTE, Option.some('Ben')),
            inGroup('Count me in', STRANGER, 4 * MINUTE),
          ],
          OlderMessages.Available(),
        ),
      ),
      measured(`chat-thread-${GROUP}`),
      scrolledOnce,
      expect(text('Priya')).toExist(),
      expect(text('Ben')).toExist(),
      expect(text('+5491100000003')).toExist(),
      expectAll(all.selector('p.text-brand')).toHaveCount(3),
    )
  })

  test('do not name the sender in a one-to-one chat', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      expect(selector('p.text-brand')).not.toExist(),
    )
  })

  test('show documents as a line of text, and dim what is gone or unsupported', () => {
    scene(
      { update, view: sceneView() },
      given(
        open([
          theirs('c', 4 * MINUTE, {
            content: MessageContent.Document({
              maybeFileName: Option.some('plan.pdf'),
            }),
          }),
          theirs('f', 10 * MINUTE, { content: MessageContent.Deleted() }),
          theirs('g', 12 * MINUTE, {
            content: MessageContent.Unsupported({ kind: 'poll' }),
          }),
        ]),
      ),
      measured(),
      scrolledOnce,
      expect(text('Document · plan.pdf')).toExist(),
      expect(text('This message was deleted')).toHaveClass('italic'),
      expect(text('Unsupported message')).toHaveClass('italic'),
    )
  })

  test('show a system message as a note and leave reactions out', () => {
    scene(
      { update, view: sceneView() },
      given(
        open([
          theirs('a', 0),
          theirs('b', 2 * MINUTE, {
            content: MessageContent.System({ stubType: 1, parameters: [] }),
          }),
          theirs('c', 4 * MINUTE, {
            content: MessageContent.Reaction({
              emoji: '👍',
              targetKey: { remoteJid: ANA, fromMe: false, id: 'a' },
            }),
          }),
        ]),
      ),
      measured(),
      scrolledOnce,
      expect(text('System message')).toExist(),
      expect(text('Reacted 👍')).not.toExist(),
    )
  })

  test('keep the line breaks a message was written with', () => {
    scene(
      { update, view: sceneView() },
      given(open([theirs('a', 0, { content: textOf('Line one\nLine two') })])),
      measured(),
      scrolledOnce,
      expect(text('Line one\nLine two')).toHaveClass('whitespace-pre-wrap'),
    )
  })
})

describe('older messages', () => {
  const messages = [theirs('Hello there', 0), theirs('Fine, thanks', 60)]

  test('say nothing while more are available or nothing is known', () => {
    scene(
      { update, view: sceneView() },
      given(open(messages, OlderMessages.Available())),
      measured(),
      scrolledOnce,
      expect(text('Loading older messages…')).not.toExist(),
      expect(text('Start of the conversation')).not.toExist(),
      expect(role('button', { name: 'Try again' })).not.toExist(),
    )
  })

  test('show a spinner while a page is read from the store', () => {
    scene(
      { update, view: sceneView() },
      given(open(messages, OlderMessages.Loading())),
      measured(),
      scrolledOnce,
      expect(text('Loading older messages…')).toExist(),
      expect(role('status', { name: 'Loading older messages…' })).toExist(),
    )
  })

  test('say the phone is being asked', () => {
    scene(
      { update, view: sceneView() },
      given(
        open(messages, OlderMessages.AskingPhone({ before: BASE_SECONDS })),
      ),
      measured(),
      scrolledOnce,
      expect(text('Asking your phone…')).toExist(),
    )
  })

  test('mark the beginning of the conversation in the list once there are no more', () => {
    scene(
      { update, view: sceneView() },
      given(open(messages, OlderMessages.Exhausted())),
      measured(),
      scrolledOnce,
      expect(
        within(
          role('list', { name: 'Messages with Ana Souza' }),
          text('Start of the conversation'),
        ),
      ).toExist(),
    )
  })

  test('show why reading failed, and Try again reads the page once more', () => {
    scene(
      { update, view: sceneView() },
      given(open(messages, OlderMessages.Failed({ reason: 'Not connected' }))),
      measured(),
      scrolledOnce,
      expect(text('Not connected')).toExist(),
      click(role('button', { name: 'Try again' })),
      Command.expectHas(
        LoadMessages({
          chatJid: ANA,
          chatJids: [ANA],
          maybeBefore: Option.some(BASE_SECONDS),
        }),
      ),
      expect(text('Not connected')).not.toExist(),
      expect(text('Loading older messages…')).toExist(),
      Command.resolve(
        LoadMessages,
        Message.CompletedLoadMessages({
          chatJid: ANA,
          chatJids: [ANA],
          maybeBefore: Option.some(BASE_SECONDS),
          messages: [],
          verdicts: [],
        }),
      ),
      Command.resolve(
        RequestHistory,
        Message.CompletedRequestHistory({
          chatJid: ANA,
          before: BASE_SECONDS,
        }),
      ),
      expect(text('Asking your phone…')).toExist(),
      Command.resolve(
        WaitForHistoryAnswer,
        Message.CompletedWaitForHistoryAnswer({ chatJid: ANA, before: -1 }),
      ),
    )
  })
})

describe('a thread without messages', () => {
  test('invites you to say hello once the store and the phone have nothing', () => {
    scene(
      { update, view: sceneView() },
      given(open([], OlderMessages.Exhausted())),
      expect(text('No messages yet.')).toExist(),
      expect(role('list')).not.toExist(),
    )
  })

  test('shows a spinner while the first page is on its way', () => {
    scene(
      { update, view: sceneView() },
      given(open([], OlderMessages.Loading())),
      expect(role('status', { name: 'Loading messages' })).toExist(),
      expect(text('No messages yet.')).not.toExist(),
    )
  })

  test('still has its composer', () => {
    scene(
      { update, view: sceneView() },
      given(open([], OlderMessages.Exhausted())),
      expect(composer).toExist(),
    )
  })
})

describe('the composer', () => {
  const conversation = open([theirs('Hello there', 0)])

  test('is disabled with a reason while the browser is not connected', () => {
    scene(
      {
        update,
        view: sceneView({ session: SessionState.Connecting({ attempt: 1 }) }),
      },
      given(conversation),
      measured(),
      scrolledOnce,
      expect(composer).toBeDisabled(),
      expect(send).toBeDisabled(),
      expect(text('Not connected.')).toExist(),
    )
  })

  test('is ready when the browser is connected', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      expect(composer).toBeEnabled(),
      expect(composer).toHaveAttr('placeholder', 'Type a message'),
      expect(send).toBeDisabled(),
      expect(text('Not connected.')).not.toExist(),
    )
  })

  test('enables Send once there is something to send, and only then', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      typeInto(composer, '   '),
      expect(send).toBeDisabled(),
      typeInto(composer, 'On my way'),
      expect(composer).toHaveValue('On my way'),
      expect(send).toBeEnabled(),
    )
  })

  test('Enter sends the message and clears the field, and the message lands in the thread', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      typeInto(composer, 'On my way'),
      keydown(composer, 'Enter'),
      expectHandled(),
      Command.expectHas(SendText({ chatJid: ANA, text: 'On my way' })),
      expect(composer).toHaveValue(''),
      expect(send).toBeDisabled(),
      Command.resolve(
        SendText,
        Message.SucceededSendText({
          message: mine('On my way', 10 * MINUTE, 'Pending'),
        }),
      ),
      scrolledTwice,
      expect(text('On my way')).toExist(),
      expect(text('Delivery status: Sending')).toExist(),
    )
  })

  test('Shift and Enter break the line instead of sending', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      typeInto(composer, 'First line'),
      keydown(composer, 'Enter', { shiftKey: true }),
      expectIgnored(),
      expect(composer).toHaveValue('First line'),
      Command.expectNone(),
    )
  })

  test('the Send button sends the message too', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      typeInto(composer, '  Running late  '),
      click(send),
      Command.expectHas(SendText({ chatJid: ANA, text: 'Running late' })),
      Command.resolve(
        SendText,
        Message.SucceededSendText({
          message: mine('Running late', 10 * MINUTE),
        }),
      ),
      scrolledTwice,
      expect(text('Running late')).toExist(),
      expect(composer).toHaveValue(''),
    )
  })

  test('shows why a message did not go and brings its text back', () => {
    scene(
      { update, view: sceneView() },
      given(conversation),
      measured(),
      scrolledOnce,
      typeInto(composer, 'On my way'),
      click(send),
      Command.resolve(
        SendText,
        Message.FailedSendText({ text: 'On my way', reason: 'Not connected' }),
      ),
      expect(text('Not connected')).toExist(),
      expect(composer).toHaveValue('On my way'),
      expect(send).toBeEnabled(),
      click(send),
      Command.expectHas(SendText({ chatJid: ANA, text: 'On my way' })),
      expect(text('Not connected')).not.toExist(),
      Command.resolve(
        SendText,
        Message.SucceededSendText({
          message: mine('On my way', 10 * MINUTE),
        }),
      ),
      scrolledTwice,
    )
  })
})

describe('media', () => {
  const photo = theirs('a', 0, {
    content: MessageContent.Image({
      maybeCaption: Option.some('The venue'),
      maybeSize: Option.some({ width: 1600, height: 1200 }),
      maybeThumbnail: Option.none(),
    }),
  })

  const sticker = mine('s', MINUTE, 'Read', {
    content: MessageContent.Sticker(),
  })

  const note = theirs('n', 2 * MINUTE, {
    content: MessageContent.Audio({
      isVoiceNote: true,
      maybeSeconds: Option.some(12),
      waveform: [0, 40, 100, 60, 20],
    }),
  })

  const video = theirs('v', 3 * MINUTE, {
    content: MessageContent.Video({
      maybeCaption: Option.some('The match'),
      isGif: false,
      isVideoNote: false,
      maybeSize: Option.some({ width: 1280, height: 720 }),
      maybeSeconds: Option.some(42),
      maybeThumbnail: Option.none(),
    }),
  })

  const gif = theirs('g', 4 * MINUTE, {
    content: MessageContent.Video({
      maybeCaption: Option.none(),
      isGif: true,
      isVideoNote: false,
      maybeSize: Option.some({ width: 480, height: 270 }),
      maybeSeconds: Option.some(3),
      maybeThumbnail: Option.none(),
    }),
  })

  const THUMBNAIL = 'data:image/jpeg;base64,/9j/4A=='

  const thumbnail = selector(`img[src="${THUMBNAIL}"]`)

  const photoWithThumbnail = modifyFields(photo, {
    content: () =>
      MessageContent.Image({
        maybeCaption: Option.some('The venue'),
        maybeSize: Option.some({ width: 1600, height: 1200 }),
        maybeThumbnail: Option.some(THUMBNAIL),
      }),
  })

  const videoWithThumbnail = modifyFields(video, {
    content: () =>
      MessageContent.Video({
        maybeCaption: Option.some('The match'),
        isGif: false,
        isVideoNote: false,
        maybeSize: Option.some({ width: 1280, height: 720 }),
        maybeSeconds: Option.some(42),
        maybeThumbnail: Option.some(THUMBNAIL),
      }),
  })

  const videoNote = theirs('vn', 5 * MINUTE, {
    content: MessageContent.Video({
      maybeCaption: Option.none(),
      isGif: false,
      isVideoNote: true,
      maybeSize: Option.some({ width: 480, height: 480 }),
      maybeSeconds: Option.some(8),
      maybeThumbnail: Option.some(THUMBNAIL),
    }),
  })

  const openWithMedia = (
    messages: ReadonlyArray<ChatMessage>,
    media: Readonly<Record<string, MediaState>>,
  ): Model => modifyFields(open(messages), { media: () => media })

  test('a photo shows from its URL with its caption, in a box of the size its message gives', () => {
    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([photo], {
          'them-a': MediaState.Ready({ url: 'blob:photo' }),
        }),
      ),
      measured(),
      scrolledOnce,
      expect(role('img', { name: 'The venue' })).toHaveAttr(
        'src',
        'blob:photo',
      ),
      expect(selector('a[href="blob:photo"]')).toHaveAttr('target', '_blank'),
      expect(selector('div[aria-busy]')).toHaveStyle('width', '260px'),
      expect(text('The venue')).toExist(),
    )
  })

  test('a photo on its way is a placeholder that says so', () => {
    scene(
      { update, view: sceneView() },
      given(openWithMedia([photo], { 'them-a': MediaState.Loading() })),
      measured(),
      scrolledOnce,
      expect(text('Loading photo')).toExist(),
      expect(role('img', { name: 'The venue' })).not.toExist(),
    )
  })

  test('a photo that could not be downloaded says why, and Try again downloads it once more', () => {
    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([photo], {
          'them-a': MediaState.Failed({ reason: 'No longer on your phone' }),
        }),
      ),
      measured(),
      scrolledOnce,
      expect(text('No longer on your phone')).toExist(),
      click(role('button', { name: 'Try again' })),
      Command.resolve(
        DownloadMedia,
        Message.SucceededDownloadMedia({
          messageId: 'them-a',
          url: 'blob:again',
        }),
      ),
      expect(role('img', { name: 'The venue' })).toHaveAttr(
        'src',
        'blob:again',
      ),
    )
  })

  test('a photo on its way shows the sender’s thumbnail behind a spinner, and says why on it when it fails', () => {
    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([photoWithThumbnail], { 'them-a': MediaState.Loading() }),
      ),
      measured(),
      scrolledOnce,
      expect(thumbnail).toExist(),
      expect(role('status', { name: 'Loading photo' })).toExist(),
      expect(role('img', { name: 'The venue' })).not.toExist(),
    )

    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([photoWithThumbnail], {
          'them-a': MediaState.Failed({ reason: 'No longer on your phone' }),
        }),
      ),
      measured(),
      scrolledOnce,
      expect(thumbnail).toExist(),
      expect(text('No longer on your phone')).toExist(),
      expect(role('button', { name: 'Try again' })).toExist(),
    )
  })

  test('a video not downloaded yet shows the sender’s thumbnail under the Download button, until it arrives', () => {
    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([videoWithThumbnail], {
          'them-v': MediaState.NotDownloaded(),
        }),
      ),
      measured(),
      scrolledOnce,
      expect(thumbnail).toExist(),
      expect(text('0:42')).toExist(),
      click(role('button', { name: 'Download the video' })),
      Command.resolve(
        DownloadMedia,
        Message.SucceededDownloadMedia({ messageId: 'them-v', url: 'blob:v' }),
      ),
      expect(thumbnail).not.toExist(),
      expect(selector('video[aria-label="The match"]')).toHaveAttr(
        'src',
        'blob:v',
      ),
    )
  })

  test('a video note is a circle that downloads on request, then plays and pauses in place', () => {
    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([videoNote], { 'them-vn': MediaState.NotDownloaded() }),
      ),
      measured(),
      scrolledOnce,
      expect(selector('div[aria-busy]')).toHaveClass('rounded-full'),
      expect(selector('div[aria-busy]')).toHaveStyle('width', '224px'),
      expect(thumbnail).toExist(),
      expect(text('0:08')).toExist(),
      click(role('button', { name: 'Download the video message' })),
      Command.resolve(
        DownloadMedia,
        Message.SucceededDownloadMedia({
          messageId: 'them-vn',
          url: 'blob:vn',
        }),
      ),
      expect(selector('video')).toHaveAttr('src', 'blob:vn'),
      expect(selector('video')).not.toHaveAttr('controls'),
      click(role('button', { name: 'Play the video message' })),
      SceneMount.resolve(
        PlayNote({
          messageId: 'them-vn',
          url: 'blob:vn',
          startSeconds: 0,
          isPlaying: true,
        }),
        Message.StartedNotePlayback({ messageId: 'them-vn' }),
      ),
      expect(selector('#chat-note-player')).toHaveAttr('src', 'blob:vn'),
      expect(selector('audio')).not.toExist(),
      expect(text('0:00')).toExist(),
      click(role('button', { name: 'Pause the video message' })),
      Command.resolve(PauseNote, Message.CompletedPauseNote()),
    )
  })

  test('media waiting for the connection says so', () => {
    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([photo], { 'them-a': MediaState.AwaitingConnection() }),
      ),
      measured(),
      scrolledOnce,
      expect(text('Waiting for connection')).toExist(),
    )
  })

  test('a sticker stands on its own, with the clock and ticks under it', () => {
    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([sticker], {
          'me-s': MediaState.Ready({ url: 'blob:sticker' }),
        }),
      ),
      measured(),
      scrolledOnce,
      expect(role('img', { name: 'Sticker' })).toHaveAttr(
        'src',
        'blob:sticker',
      ),
      expect(text('Delivery status: Read')).toExist(),
    )
  })

  test('a voice message shows its length, plays from its button and can be paused', () => {
    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([note], {
          'them-n': MediaState.Ready({ url: 'blob:note' }),
        }),
      ),
      measured(),
      scrolledOnce,
      expect(text('0:12')).toExist(),
      expect(
        role('slider', { name: 'Position in the voice message' }),
      ).toHaveAttr('max', '12'),
      click(role('button', { name: 'Play the voice message' })),
      SceneMount.resolve(
        PlayNote({
          messageId: 'them-n',
          url: 'blob:note',
          startSeconds: 0,
          isPlaying: true,
        }),
        Message.StartedNotePlayback({ messageId: 'them-n' }),
      ),
      expect(text('0:00')).toExist(),
      click(role('button', { name: 'Pause the voice message' })),
      Command.resolve(PauseNote, Message.CompletedPauseNote()),
    )
  })

  test('a video not downloaded yet shows its length, and Download brings it with the browser’s controls', () => {
    scene(
      { update, view: sceneView() },
      given(openWithMedia([video], { 'them-v': MediaState.NotDownloaded() })),
      measured(),
      scrolledOnce,
      expect(text('0:42')).toExist(),
      expect(selector('div[aria-busy]')).toHaveStyle('width', '260px'),
      expect(selector('video')).not.toExist(),
      click(role('button', { name: 'Download the video' })),
      expect(text('Loading video')).toExist(),
      Command.resolve(
        DownloadMedia,
        Message.SucceededDownloadMedia({ messageId: 'them-v', url: 'blob:v' }),
      ),
      expect(selector('video[aria-label="The match"]')).toHaveAttr(
        'src',
        'blob:v',
      ),
      expect(selector('video')).toHaveHandler('error'),
      expect(text('0:42')).not.toExist(),
      expect(text('The match')).toExist(),
    )
  })

  test('a GIF on its way is a placeholder marked GIF', () => {
    scene(
      { update, view: sceneView() },
      given(openWithMedia([gif], { 'them-g': MediaState.Loading() })),
      measured(),
      scrolledOnce,
      expect(text('Loading GIF')).toExist(),
      expect(text('GIF')).toExist(),
      expect(selector('video')).not.toExist(),
    )
  })

  test('a downloaded GIF plays from its URL', () => {
    scene(
      { update, view: sceneView() },
      given(
        openWithMedia([gif], { 'them-g': MediaState.Ready({ url: 'blob:g' }) }),
      ),
      measured(),
      scrolledOnce,
      expect(selector('video[aria-label="GIF"]')).toHaveAttr('src', 'blob:g'),
      expect(text('GIF')).not.toExist(),
    )
  })

  test('a voice message still on its way cannot be played yet', () => {
    scene(
      { update, view: sceneView() },
      given(openWithMedia([note], { 'them-n': MediaState.Loading() })),
      measured(),
      scrolledOnce,
      expect(
        role('slider', { name: 'Position in the voice message' }),
      ).toBeDisabled(),
      expect(role('status', { name: 'Loading the voice message' })).toExist(),
    )
  })
})

describe('the verdict filter', () => {
  const area = Option.getOrThrow(
    Array.findFirst(FIXTURE_CLASSIFIERS, ({ id }) => id === 'area'),
  )

  const ventas = ClassifierFilter.ofAnswer(area.id, 'ventas')

  const verdictFor = (message: ChatMessage, probability: number): Verdict => ({
    chatJid: ANA,
    messageId: idOf(message.key),
    timestamp: message.timestamp,
    classifierId: area.id,
    version: area.version,
    modelId: 'test-model',
    answer: Answer.Choice({
      label: 'ventas',
      probabilities: {
        contabilidad: (1 - probability) / 2,
        soporte: (1 - probability) / 2,
        ventas: probability,
      },
      confidence: probability,
    }),
    decidedAt: BASE_SECONDS,
  })

  const first = theirs('Lo quiero comprar', 0)
  const second = theirs('Gracias', MINUTE)
  const third = theirs('Cuanto cuesta', 2 * MINUTE)

  const withVerdicts = modifyFields(open([first, second, third]), {
    verdicts: () => ({
      [idOf(first.key)]: [verdictFor(first, 0.9)],
      [idOf(second.key)]: [verdictFor(second, 0.2)],
      [idOf(third.key)]: [verdictFor(third, 0.7)],
    }),
  })

  const filtered = {
    classifiers: FIXTURE_CLASSIFIERS,
    filters: [ventas],
  }

  const nextMatch = role('button', { name: 'Next match' })

  test('offers Next match and counts the matches', () => {
    scene(
      { update, view: sceneView(filtered) },
      given(withVerdicts),
      measured(),
      scrolledOnce,
      expect(nextMatch).toExist(),
      expect(text('2 matches')).toExist(),
      expect(selector('[data-current-match]')).not.toExist(),
    )
  })

  test('marks the newest match and says where it stands', () => {
    scene(
      { update, view: sceneView(filtered) },
      given(withVerdicts),
      measured(),
      scrolledOnce,
      click(nextMatch),
      scrolledOnce,
      expect(selector('[data-current-match]')).toExist(),
      expect(
        within(selector('[data-current-match]'), text('Cuanto cuesta')),
      ).toExist(),
      expect(text('1 of 2')).toExist(),
      click(nextMatch),
      scrolledOnce,
      expect(
        within(selector('[data-current-match]'), text('Lo quiero comprar')),
      ).toExist(),
      expect(text('2 of 2')).toExist(),
    )
  })

  test('says so when nothing matches, and disables the button', () => {
    scene(
      { update, view: sceneView(filtered) },
      given(open([second])),
      measured(),
      scrolledOnce,
      expect(text('No matches')).toExist(),
      expect(nextMatch).toHaveAttr('data-disabled', ''),
    )
  })

  test('has no Next match without a filter', () => {
    scene(
      { update, view: sceneView({ classifiers: FIXTURE_CLASSIFIERS }) },
      given(withVerdicts),
      measured(),
      scrolledOnce,
      expect(nextMatch).not.toExist(),
    )
  })

  test('has no Next match when the classifier of the filter is gone', () => {
    scene(
      { update, view: sceneView({ filters: [ventas] }) },
      given(withVerdicts),
      measured(),
      scrolledOnce,
      expect(nextMatch).not.toExist(),
    )
  })
})

describe('the chips', () => {
  const area = Option.getOrThrow(
    Array.findFirst(FIXTURE_CLASSIFIERS, ({ id }) => id === 'area'),
  )

  const incoming = theirs('Lo quiero comprar', 0)

  const verdict: Verdict = {
    chatJid: ANA,
    messageId: idOf(incoming.key),
    timestamp: incoming.timestamp,
    classifierId: area.id,
    version: area.version,
    modelId: 'test-model',
    answer: Answer.Choice({
      label: 'ventas',
      probabilities: { contabilidad: 0.05, soporte: 0.15, ventas: 0.8 },
      confidence: 0.8,
    }),
    decidedAt: BASE_SECONDS,
  }

  const withVerdict = modifyFields(open([incoming]), {
    verdicts: () => ({ [idOf(incoming.key)]: [verdict] }),
  })

  const withVerdictFor = (label: 'soporte' | 'ventas') =>
    modifyFields(open([incoming]), {
      verdicts: () => ({
        [idOf(incoming.key)]: [
          {
            ...verdict,
            answer: Answer.Choice({
              label,
              probabilities: { contabilidad: 0.05, soporte: 0.15, ventas: 0.8 },
              confidence: 0.8,
            }),
          },
        ],
      }),
    })

  const classified = { classifiers: FIXTURE_CLASSIFIERS }

  const hueOfAnswer = (label: string): number =>
    ClassifierColor.answerHue(area, label)

  const chip = selector('[data-slot="verdict-chip"]')

  const footer = selector('span.justify-end')

  test('show the verdict as a ring with no text, named for the hover card trigger and without a title', () => {
    scene(
      { update, view: sceneView(classified) },
      given(withVerdict),
      measured(),
      scrolledOnce,
      expectAll(all.selector('[data-slot="verdict-chip"]')).toHaveCount(1),
      expect(chip).toHaveAttr('aria-label', 'Área: ventas 80%'),
      expect(role('group', { name: 'Classification' })).toExist(),
      expect(chip).toHaveText(''),
      expect(text('ventas 80%')).not.toExist(),
      expect(text('Área: ventas 80%')).not.toExist(),
      expect(selector('[title]')).not.toExist(),
      expect(text(area.question)).not.toExist(),
    )
  })

  test('sit in the footer with the time, not on a line of their own', () => {
    scene(
      { update, view: sceneView(classified) },
      given(withVerdict),
      measured(),
      scrolledOnce,
      expect(within(footer, chip)).toExist(),
      expect(within(footer, text(clock(BASE_SECONDS)))).toExist(),
    )
  })

  test('are a dot in the hue of their answer', () => {
    scene(
      { update, view: sceneView(classified) },
      given(withVerdict),
      measured(),
      scrolledOnce,
      expect(chip).toHaveAttr('data-tint', ''),
      expect(chip).toHaveStyle('--tint-hue', `${hueOfAnswer('ventas')}`),
      expect(chip).toHaveClass('bg-tint'),
      expect(chip).toHaveText(''),
    )
  })

  test('are a small round dot', () => {
    scene(
      { update, view: sceneView(classified) },
      given(withVerdict),
      measured(),
      scrolledOnce,
      expect(chip).toHaveClass('size-1.5'),
      expect(chip).toHaveClass('rounded-full'),
    )
  })

  test('tell two answers of two different classifiers apart by their hue', () => {
    const urgent = Option.getOrThrow(
      Array.findFirst(FIXTURE_CLASSIFIERS, ({ id }) => id === 'urgent'),
    )
    const urgentVerdict: Verdict = {
      ...verdict,
      classifierId: urgent.id,
      version: urgent.version,
      answer: Answer.YesNo({ probability: 0.9 }),
    }
    const chipAt = (position: number) =>
      nth(all.selector('[data-slot="verdict-chip"]'), position)
    const both = modifyFields(open([incoming]), {
      verdicts: () => ({ [idOf(incoming.key)]: [verdict, urgentVerdict] }),
    })
    const areaHue = ClassifierColor.answerHue(area, 'ventas')
    const urgentHue = ClassifierColor.answerHue(urgent, 'yes')

    expectValue(areaHue).not.toBe(urgentHue)

    scene(
      { update, view: sceneView(classified) },
      given(both),
      measured(),
      scrolledOnce,
      expectAll(all.selector('[data-slot="verdict-chip"]')).toHaveCount(2),
      expect(chipAt(0)).toHaveStyle('--tint-hue', `${areaHue}`),
      expect(chipAt(1)).toHaveStyle('--tint-hue', `${urgentHue}`),
    )
  })

  test('tell two answers of the same classifier apart by their hue', () => {
    expectValue(hueOfAnswer('ventas')).not.toBe(hueOfAnswer('soporte'))

    scene(
      { update, view: sceneView(classified) },
      given(withVerdictFor('soporte')),
      measured(),
      scrolledOnce,
      expect(chip).toHaveAttr('aria-label', 'Área: soporte 15%'),
      expect(chip).toHaveStyle('--tint-hue', `${hueOfAnswer('soporte')}`),
    )
  })

  const openedCard = [
    focus(chip),
    SceneMount.resolve(
      HoverCard.AnchorHoverCard,
      HoverCard.Message.CompletedAnchorHoverCard(),
    ),
    Command.resolveAll(
      [
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ],
      [
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 1 }),
      ],
    ),
  ] as const

  test('open a hover card titled with the name above the question in muted text', () => {
    scene(
      { update, view: sceneView(classified) },
      given(withVerdict),
      measured(),
      scrolledOnce,
      ...openedCard,
      expect(chip).toHaveAttr('data-open', ''),
      expect(text(area.name)).toHaveClass('font-medium'),
      expect(text(area.question)).toHaveClass('text-muted-foreground'),
    )
  })

  test('draw a bar of each answer in its colour in the hover card', () => {
    const barOf = (position: number) =>
      nth(all.selector('li[data-tint]'), position)

    scene(
      { update, view: sceneView(classified) },
      given(withVerdict),
      measured(),
      scrolledOnce,
      ...openedCard,
      expect(barOf(0)).toHaveStyle(
        '--tint-hue',
        `${hueOfAnswer('contabilidad')}`,
      ),
      expect(barOf(1)).toHaveStyle('--tint-hue', `${hueOfAnswer('soporte')}`),
      expect(barOf(2)).toHaveStyle('--tint-hue', `${hueOfAnswer('ventas')}`),
      expect(within(barOf(0), role('progressbar'))).toHaveAttr(
        'aria-valuenow',
        '5',
      ),
      expect(within(barOf(2), role('progressbar'))).toHaveAttr(
        'aria-valuenow',
        '80',
      ),
      expect(
        within(barOf(2), selector('[role="progressbar"] div')),
      ).toHaveClass('bg-tint'),
      expect(within(barOf(0), text('contabilidad'))).toExist(),
      expect(within(barOf(0), text('5%'))).toExist(),
      expect(within(barOf(2), text('ventas'))).toExist(),
      expect(within(barOf(2), text('80%'))).toExist(),
    )
  })

  test('stay out of sight until the bubble is hovered, one has focus or its hover card is open', () => {
    scene(
      { update, view: sceneView(classified) },
      given(withVerdict),
      measured(),
      scrolledOnce,
      expect(selector('[aria-label="Classification"]')).toHaveClass(
        'opacity-0',
      ),
      expect(selector('[aria-label="Classification"]')).toHaveClass(
        'group-hover/bubble:opacity-100',
      ),
      expect(selector('[aria-label="Classification"]')).toHaveClass(
        'has-data-open:opacity-100',
      ),
      expect(selector('[aria-label="Classification"]')).toHaveClass(
        'focus-within:opacity-100',
      ),
    )
  })

  test('add nothing to the height a message is estimated at', () => {
    const withoutVerdict = theirs('Lo quiero comprar', 0)

    expectValue(
      estimatedHeightPx(ThreadRow.Message({ message: incoming })),
    ).toBe(estimatedHeightPx(ThreadRow.Message({ message: withoutVerdict })))
    expectValue(estimatedHeightPx.length).toBe(1)
  })
})

describe('using a message as a test example', () => {
  const area = Option.getOrThrow(
    Array.findFirst(FIXTURE_CLASSIFIERS, ({ id }) => id === 'area'),
  )

  const greeting = theirs('Hola', 0)
  const reply = mine('Buenas', MINUTE)
  const request = theirs('Quiero un presupuesto', 2 * MINUTE)

  const conversation = open([greeting, reply, request])

  const classified = { classifiers: FIXTURE_CLASSIFIERS }

  const useAsTest = role('button', { name: 'Use as test example' })

  const CONTEXT = 'Ana Souza: Hola\nYou: Buenas'

  const shown = Command.resolve(
    Dialog.ShowDialog,
    Dialog.Message.SucceededShowDialog(),
  )

  const acquired = SceneMount.resolve(
    Dialog.AcquireResources,
    Dialog.Message.SucceededAcquireResources(),
  )

  const painted = Command.resolveAll(
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
  )

  const settled = Command.resolve(
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation: 1 }),
  )

  const animated = Command.resolveAll(
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
    [
      Animation.WaitForAnimationSettled,
      Animation.Message.EndedAnimation({ generation: 1 }),
    ],
  )

  const showTestDialog = Dialog.ShowDialog({
    id: 'chat-test-dialog',
    focusSelector: '[data-foldkit-dialog-initial-focus]',
  })

  const withDialog = update(
    conversation,
    Message.ClickedUseAsTest({
      messageId: idOf(request.key),
      text: 'Quiero un presupuesto',
      context: CONTEXT,
    }),
  ).model

  const classifierSelect = role('combobox', { name: 'Classifier' })
  const targetSelect = role('combobox', { name: 'Should answer' })
  const save = role('button', { name: 'Save' })

  describe('the button', () => {
    test('is on every incoming message when there are classifiers, and not on an own one', () => {
      scene(
        { update, view: sceneView(classified) },
        given(conversation),
        measured(),
        scrolledOnce,
        expectAll(
          all.role('button', { name: 'Use as test example' }),
        ).toHaveCount(2),
      )
    })

    test('is absent without classifiers', () => {
      scene(
        { update, view: sceneView() },
        given(conversation),
        measured(),
        scrolledOnce,
        expect(useAsTest).not.toExist(),
      )
    })

    test('shows on hover and focus only, from the bubble', () => {
      scene(
        { update, view: sceneView(classified) },
        given(open([request])),
        measured(),
        scrolledOnce,
        expect(useAsTest).toHaveClass('opacity-0'),
        expect(useAsTest).toHaveClass('group-hover/bubble:opacity-100'),
        expect(useAsTest).toHaveClass('focus-visible:opacity-100'),
      )
    })

    test('is not on a message without text', () => {
      scene(
        { update, view: sceneView(classified) },
        given(
          open([
            theirs('', 0, {
              content: MessageContent.Image({
                maybeCaption: Option.none(),
                maybeSize: Option.none(),
                maybeThumbnail: Option.none(),
              }),
            }),
          ]),
        ),
        measured(),
        scrolledOnce,
        expect(useAsTest).not.toExist(),
      )
    })

    test('opens the dialog with the text of the message', () => {
      scene(
        { update, view: sceneView(classified) },
        given(conversation),
        measured(),
        scrolledOnce,
        click(last(all.role('button', { name: 'Use as test example' }))),
        Command.expectHas(showTestDialog),
        shown,
        acquired,
        painted,
        settled,
        expect(role('heading', { name: 'Use as test example' })).toExist(),
        expect(
          within(selector('blockquote'), text('Quiero un presupuesto')),
        ).toExist(),
      )
    })

    test('hands the dialog the lines before the message as its context', () => {
      scene(
        { update, view: sceneView(classified) },
        given(conversation),
        measured(),
        scrolledOnce,
        click(last(all.role('button', { name: 'Use as test example' }))),
        shown,
        acquired,
        painted,
        settled,
        expect(selector('pre')).toHaveText(CONTEXT),
      )
    })

    test('hands the first message an empty context, so no earlier messages are offered', () => {
      scene(
        { update, view: sceneView(classified) },
        given(conversation),
        measured(),
        scrolledOnce,
        click(first(all.role('button', { name: 'Use as test example' }))),
        shown,
        acquired,
        painted,
        settled,
        expect(selector('blockquote')).toHaveText('Hola'),
        expect(text('Earlier messages')).not.toExist(),
        expect(selector('pre')).not.toExist(),
      )
    })
  })

  describe('the dialog', () => {
    test('quotes the message and offers the earlier messages', () => {
      scene(
        { update, view: sceneView(classified) },
        given(withDialog),
        measured(),
        scrolledOnce,
        acquired,
        animated,
        expect(role('heading', { name: 'Use as test example' })).toExist(),
        expect(selector('blockquote')).toHaveText('Quiero un presupuesto'),
        expect(text('Earlier messages')).toExist(),
        expect(selector('pre')).toHaveText(CONTEXT),
      )
    })

    test('offers the classifiers by name and no answer before one is chosen', () => {
      scene(
        { update, view: sceneView(classified) },
        given(withDialog),
        measured(),
        scrolledOnce,
        acquired,
        animated,
        expect(classifierSelect).toHaveValue(''),
        expect(within(classifierSelect, text('Choose a classifier'))).toExist(),
        expect(within(classifierSelect, text('Área'))).toExist(),
        expect(within(classifierSelect, text('Urgente'))).toExist(),
        expect(targetSelect).not.toExist(),
        expect(save).toBeDisabled(),
        expect(role('button', { name: 'Cancel' })).toExist(),
      )
    })

    test('offers the answers of the chosen classifier, on its first', () => {
      scene(
        { update, view: sceneView(classified) },
        given(withDialog),
        measured(),
        scrolledOnce,
        acquired,
        animated,
        change(classifierSelect, area.id),
        expectHandled(),
        expect(classifierSelect).toHaveValue(area.id),
        expect(targetSelect).toHaveValue('label:contabilidad'),
        expect(within(targetSelect, text('ventas'))).toExist(),
        expect(save).toBeEnabled(),
      )
    })

    test('changes the answer', () => {
      scene(
        { update, view: sceneView(classified) },
        given(withDialog),
        measured(),
        scrolledOnce,
        acquired,
        animated,
        change(classifierSelect, area.id),
        change(targetSelect, 'label:ventas'),
        expect(targetSelect).toHaveValue('label:ventas'),
      )
    })

    test('hides the answers again when no classifier is chosen', () => {
      scene(
        { update, view: sceneView(classified) },
        given(withDialog),
        measured(),
        scrolledOnce,
        acquired,
        animated,
        change(classifierSelect, area.id),
        change(classifierSelect, ''),
        expect(targetSelect).not.toExist(),
        expect(save).toBeDisabled(),
      )
    })

    test('saves the case and then links to the classifier tests', () => {
      const saved = ClassifierTest.make({
        id: 'test-1',
        classifierId: area.id,
        text: 'Quiero un presupuesto',
        context: CONTEXT,
        expected: ClassifierFilter.Target.Label({ label: 'ventas' }),
        source: 'FromChat',
        createdAt: BASE_SECONDS,
      })

      scene(
        { update, view: sceneView(classified) },
        given(withDialog),
        measured(),
        scrolledOnce,
        acquired,
        animated,
        change(classifierSelect, area.id),
        change(targetSelect, 'label:ventas'),
        click(save),
        expectHandled(),
        Command.expectHas(
          SaveTest({
            classifier: area,
            draft: {
              messageId: idOf(request.key),
              text: 'Quiero un presupuesto',
              context: CONTEXT,
              maybeClassifier: Option.some(area),
              targetKey: 'label:ventas',
              save: { _tag: 'Idle' },
              isContextOpen: false,
            },
          }),
        ),
        expect(role('button', { name: 'Saving…' })).toBeDisabled(),
        Command.resolve(SaveTest, Message.CompletedSaveTest({ test: saved })),
        expect(last(all.selector('dialog p'))).toContainText(
          "Added to Área's tests.",
        ),
        expect(role('link', { name: 'Open tests' })).toHaveAttr(
          'href',
          '/classifiers/tests?classifier=area',
        ),
        expect(save).not.toExist(),
        expect(role('button', { name: 'Cancel' })).not.toExist(),
        expectAll(all.role('button', { name: 'Close' })).toHaveCount(2),
      )
    })

    test('says why the case could not be saved and lets the person try again', () => {
      scene(
        { update, view: sceneView(classified) },
        given(withDialog),
        measured(),
        scrolledOnce,
        acquired,
        animated,
        change(classifierSelect, area.id),
        click(save),
        Command.resolve(
          SaveTest,
          Message.FailedSaveTest({ reason: 'disk full' }),
        ),
        expect(role('alert')).toExist(),
        expect(text('disk full')).toExist(),
        expect(save).toBeEnabled(),
      )
    })
  })
})
