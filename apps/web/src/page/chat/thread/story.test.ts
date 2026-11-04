import {
  Array,
  Context,
  Effect,
  Layer,
  Option,
  Ref,
  Schema,
  Stream,
  SubscriptionRef,
  pipe,
} from 'effect'
import { Command as FoldkitCommand } from 'foldkit'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { HoverIntent } from '@foldkit/ui'
import { Animation, Dialog, HoverCard, VirtualList } from '@robotina/ui'
import {
  AuthStore,
  ConnectionState,
  MediaError,
  MessageStore,
  Proto,
  SendError,
} from '@robotina/whatsapp'
import type {
  MessageKey,
  StoredMessage,
  WhatsAppClient,
} from '@robotina/whatsapp'

import { FIXTURE_CLASSIFIERS } from '../../../classification/fixture'
import { ClassificationStore } from '../../../classification/store'
import { decode } from '../../../domain/chatJid'
import type { ChatJid } from '../../../domain/chatJid'
import {
  type ChatMessage,
  MessageContent,
  fromStored,
  idOf,
} from '../../../domain/chatMessage'
import * as ClassifierFilter from '../../../domain/classifierFilter'
import * as ClassifierTest from '../../../domain/classifierTest'
import { MediaState } from '../../../domain/mediaState'
import { Playback } from '../../../domain/playback'
import { Link } from '../../../domain/session'
import {
  OlderMessages,
  PAGE_SIZE,
  completeHistory,
} from '../../../domain/thread'
import { Answer, type Verdict } from '../../../domain/verdict'
import { SettingsStore } from '../../../settings/store'
import { ChatStore } from '../../../whatsapp/chatStore'
import { Database } from '../../../whatsapp/database'
import { type Download, MediaCache } from '../../../whatsapp/mediaCache'
import { Session } from '../../../whatsapp/session'
import {
  DownloadMedia,
  FindMedia,
  LoadMessages,
  Message,
  type Model,
  PauseNote,
  RequestHistory,
  ResumeNote,
  SaveTest,
  SeekNote,
  SendState,
  SendText,
  TestSave,
  WaitForHistoryAnswer,
  applyStatus,
  boot,
  ensureLoaded,
  goToMessage,
  informConnected,
  informHistoryComplete,
  init,
  receiveHistoryChunk,
  receiveMessages,
  update,
} from './page'

const CHAT = Option.getOrThrow(decode('5491112345678@s.whatsapp.net'))
const OTHER_CHAT = Option.getOrThrow(decode('5491198765432@s.whatsapp.net'))

const BASE_SECONDS = Date.UTC(2024, 0, 15, 12, 7, 0) / 1000

const messageIn = (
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

const theirs = (id: string, offsetSeconds: number): ChatMessage =>
  messageIn(CHAT, id, offsetSeconds)

const mine = (id: string, offsetSeconds: number): ChatMessage =>
  messageIn(CHAT, id, offsetSeconds, {
    key: { remoteJid: CHAT, fromMe: true, id },
    isFromMe: true,
    maybeSender: Option.none(),
    status: 'Sent',
  })

/** A page as the store lists it: newest first. */
const pageOf = (
  idPrefix: string,
  newestOffsetSeconds: number,
  count: number,
): ReadonlyArray<ChatMessage> =>
  Array.makeBy(count, index =>
    theirs(`${idPrefix}${index}`, newestOffsetSeconds - index),
  )

const withThread = (
  messages: ReadonlyArray<ChatMessage>,
  older: OlderMessages,
): Model =>
  modifyFields(init(CHAT), {
    thread: () => ({
      chatJid: CHAT,
      aliases: [],
      messages,
      older,
      isHistoryComplete: false,
    }),
  })

/** Fifty messages, the oldest at `BASE_SECONDS`. */
const loadedPage = Array.reverse(pageOf('m', PAGE_SIZE - 1, PAGE_SIZE))

const oldestLoaded = Option.getOrThrow(Array.head(loadedPage))

const withLoadedPage = (older: OlderMessages): Model =>
  withThread(loadedPage, older)

const scrolled = VirtualList.Message.CompletedApplyScroll({
  version: 0,
  outcome: { _tag: 'Skipped' },
})

const ApplyScroll = FoldkitCommand.define('ApplyScroll', {
  args: { id: Schema.String },
  messages: [VirtualList.Message.CompletedApplyScroll],
  execute: () => Effect.succeed(scrolled),
})

const scrolledOnce = Command.resolve(ApplyScroll, scrolled)

const scrolledTwice = Command.resolveAll(
  [ApplyScroll, scrolled],
  [ApplyScroll, scrolled],
)

const scrollTo = (scrollTop: number) =>
  message(
    Message.GotListMessage({
      message: VirtualList.Message.ObservedContainerScroll({
        scrollTop,
        scrollHeight: 4_000,
        containerHeight: 600,
        anchor: { _tag: 'None' },
      }),
    }),
  )

const completedLoad = (
  messages: ReadonlyArray<ChatMessage>,
  maybeBefore: Option.Option<number>,
  chatJid: ChatJid = CHAT,
  chatJids: ReadonlyArray<ChatJid> = [chatJid],
) =>
  Message.CompletedLoadMessages({
    chatJid,
    chatJids,
    maybeBefore,
    messages,
    verdicts: [],
  })

const olderOf = (current: Model): OlderMessages => current.thread.older

const idsOf = (current: Model): ReadonlyArray<string> =>
  Array.map(current.thread.messages, ({ key }) => key.id)

const NOT_CONNECTED = 'Not connected'

/** The end of a wait for a request the thread no longer makes, which changes nothing. */
const staleWait = Message.CompletedWaitForHistoryAnswer({
  chatJid: CHAT,
  before: -1,
})

describe('boot', () => {
  test('issues the Command for the first page and marks the thread as loading', () => {
    const { model: booted, commands = [] } = boot(CHAT)

    expect(booted.thread).toEqual({
      chatJid: CHAT,
      aliases: [],
      messages: [],
      older: OlderMessages.Loading(),
      isHistoryComplete: false,
    })
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({
      name: 'LoadMessages',
      args: { chatJid: CHAT, maybeBefore: Option.none() },
    })
  })

  test('a thread of a chat the phone holds nothing older of starts out knowing it', () => {
    expect(boot(CHAT).model.thread.isHistoryComplete).toBe(false)
    expect(boot(CHAT, [], true).model.thread.isHistoryComplete).toBe(true)
  })

  test('gives the list an id of the chat', () => {
    expect(boot(CHAT).model.list.id).toBe(`chat-thread-${CHAT}`)
    expect(boot(OTHER_CHAT).model.list.id).toBe(`chat-thread-${OTHER_CHAT}`)
  })
})

describe('the first page', () => {
  test('a full page puts the messages oldest first and leaves more available', () => {
    story(
      update,
      given(boot(CHAT).model),
      Command.expectNone(),
      message(completedLoad(pageOf('m', 49, PAGE_SIZE), Option.none())),
      Command.expectHas(ApplyScroll),
      model(current => {
        expect(current.thread.messages).toHaveLength(PAGE_SIZE)
        expect(idsOf(current)[0]).toBe('m49')
        expect(idsOf(current)[PAGE_SIZE - 1]).toBe('m0')
        expect(olderOf(current)).toEqual(OlderMessages.Available())
      }),
      scrolledOnce,
    )
  })

  test('a short page that has messages asks the phone for older ones', () => {
    const page = [theirs('b', 10), theirs('a', 0)]

    story(
      update,
      given(boot(CHAT).model),
      message(completedLoad(page, Option.none())),
      model(current => {
        expect(idsOf(current)).toEqual(['a', 'b'])
        expect(olderOf(current)).toEqual(
          OlderMessages.AskingPhone({ before: BASE_SECONDS }),
        )
      }),
      Command.expectHas(
        RequestHistory({
          chatJid: CHAT,
          oldestKey: theirs('a', 0).key,
          before: BASE_SECONDS,
        }),
      ),
      scrolledOnce,
      Command.resolve(
        RequestHistory,
        Message.CompletedRequestHistory({
          chatJid: CHAT,
          before: BASE_SECONDS,
        }),
      ),
      model(current => {
        expect(olderOf(current)).toEqual(
          OlderMessages.AskingPhone({ before: BASE_SECONDS }),
        )
      }),
      Command.expectExact(
        WaitForHistoryAnswer({ chatJid: CHAT, before: BASE_SECONDS }),
      ),
      Command.resolve(WaitForHistoryAnswer, staleWait),
    )
  })

  test('an empty page has no message to ask the phone from, so the thread is exhausted', () => {
    story(
      update,
      given(boot(CHAT).model),
      message(completedLoad([], Option.none())),
      model(current => {
        expect(current.thread.messages).toEqual([])
        expect(olderOf(current)).toEqual(OlderMessages.Exhausted())
      }),
      Command.expectNone(),
    )
  })

  test('keeps a live message that arrived while the first page was on its way', () => {
    const live = theirs('live', 100)
    const { model: withLive, commands: liveCommands = [] } = receiveMessages(
      boot(CHAT).model,
      [live],
    )

    expect(liveCommands).toHaveLength(1)

    story(
      update,
      given(withLive),
      message(completedLoad(pageOf('m', 49, PAGE_SIZE), Option.none())),
      model(current => {
        expect(current.thread.messages).toHaveLength(PAGE_SIZE + 1)
        expect(idsOf(current)[PAGE_SIZE]).toBe('live')
      }),
      scrolledOnce,
    )
  })
})

describe('scrolling up', () => {
  test('near the top reads the page before the oldest message and marks the thread as loading', () => {
    story(
      update,
      given(withLoadedPage(OlderMessages.Available())),
      scrollTo(40),
      Command.expectHas(
        LoadMessages({
          chatJid: CHAT,
          chatJids: [CHAT],
          maybeBefore: Option.some(oldestLoaded.timestamp),
        }),
      ),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Loading())
      }),
      Command.resolve(
        LoadMessages,
        completedLoad(
          pageOf('older', -1, PAGE_SIZE),
          Option.some(oldestLoaded.timestamp),
        ),
      ),
      model(current => {
        expect(current.thread.messages).toHaveLength(2 * PAGE_SIZE)
        expect(idsOf(current)[0]).toBe(`older${PAGE_SIZE - 1}`)
        expect(olderOf(current)).toEqual(OlderMessages.Available())
      }),
      scrolledOnce,
    )
  })

  test('also loads while nothing has told the thread about older messages', () => {
    story(
      update,
      given(withLoadedPage(OlderMessages.Unknown())),
      scrollTo(0),
      Command.expectHas(LoadMessages),
      Command.resolve(
        LoadMessages,
        completedLoad(
          pageOf('older', -1, PAGE_SIZE),
          Option.some(oldestLoaded.timestamp),
        ),
      ),
      scrolledOnce,
    )
  })

  test('far from the top reads nothing', () => {
    story(
      update,
      given(withLoadedPage(OlderMessages.Available())),
      scrollTo(120),
      Command.expectNone(),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Available())
      }),
    )
  })

  test('reads nothing while a page is already on its way', () => {
    story(
      update,
      given(withLoadedPage(OlderMessages.Loading())),
      scrollTo(0),
      Command.expectNone(),
    )
  })

  test('reads nothing once the thread is exhausted or waiting for the phone', () => {
    story(
      update,
      given(withLoadedPage(OlderMessages.Exhausted())),
      scrollTo(0),
      Command.expectNone(),
    )
    story(
      update,
      given(withLoadedPage(OlderMessages.AskingPhone({ before: 5 }))),
      scrollTo(0),
      Command.expectNone(),
    )
  })

  test('reads nothing for a thread without messages', () => {
    story(
      update,
      given(withThread([], OlderMessages.Available())),
      scrollTo(0),
      Command.expectNone(),
    )
  })

  test('does not read for a list message that is not a scroll', () => {
    story(
      update,
      given(withLoadedPage(OlderMessages.Available())),
      message(
        Message.GotListMessage({
          message: VirtualList.Message.ResizedContainer({
            containerWidth: 640,
            containerHeight: 600,
          }),
        }),
      ),
      Command.expectExact(ApplyScroll),
      scrolledOnce,
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Available())
      }),
    )
  })
})

describe('asking the phone', () => {
  const askingPhone = withThread(
    [theirs('b', 10), theirs('c', 20)],
    OlderMessages.AskingPhone({ before: BASE_SECONDS + 10 }),
  )

  test('a short older page asks the phone from the oldest loaded message', () => {
    story(
      update,
      given(withLoadedPage(OlderMessages.Loading())),
      message(
        completedLoad([theirs('a', -1)], Option.some(oldestLoaded.timestamp)),
      ),
      model(current => {
        expect(olderOf(current)).toEqual(
          OlderMessages.AskingPhone({ before: BASE_SECONDS - 1 }),
        )
      }),
      Command.expectHas(
        RequestHistory({
          chatJid: CHAT,
          oldestKey: theirs('a', -1).key,
          before: BASE_SECONDS - 1,
        }),
      ),
      scrolledOnce,
      Command.resolve(
        RequestHistory,
        Message.CompletedRequestHistory({
          chatJid: CHAT,
          before: BASE_SECONDS - 1,
        }),
      ),
      Command.expectExact(
        WaitForHistoryAnswer({ chatJid: CHAT, before: BASE_SECONDS - 1 }),
      ),
      Command.resolve(WaitForHistoryAnswer, staleWait),
    )
  })

  test('the phone is asked from the oldest bubble, not from protocol traffic older than it', () => {
    const keyRequest = messageIn(CHAT, 'peer-request', -5, {
      content: MessageContent.Unsupported({ kind: 'protocolMessage' }),
    })

    story(
      update,
      given(withLoadedPage(OlderMessages.Loading())),
      message(
        completedLoad(
          [theirs('a', -1), keyRequest],
          Option.some(oldestLoaded.timestamp),
        ),
      ),
      model(current => {
        expect(olderOf(current)).toEqual(
          OlderMessages.AskingPhone({ before: BASE_SECONDS - 1 }),
        )
      }),
      Command.expectHas(
        RequestHistory({
          chatJid: CHAT,
          oldestKey: theirs('a', -1).key,
          before: BASE_SECONDS - 1,
        }),
      ),
      scrolledOnce,
      Command.resolve(
        RequestHistory,
        Message.CompletedRequestHistory({
          chatJid: CHAT,
          before: BASE_SECONDS - 1,
        }),
      ),
      Command.resolve(WaitForHistoryAnswer, staleWait),
    )
  })

  test('a thread of protocol traffic alone has nothing to ask the phone from', () => {
    const keyRequest = messageIn(CHAT, 'peer-request', 0, {
      content: MessageContent.Unsupported({ kind: 'protocolMessage' }),
    })

    story(
      update,
      given(withThread([], OlderMessages.Loading())),
      message(completedLoad([keyRequest], Option.none())),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Exhausted())
      }),
      // No RequestHistory, and no scroll: the list has no rows to change.
      Command.expectNone(),
    )
  })

  test('a history chunk that names the chat reads the store again from the same point', () => {
    const { model: unchanged, commands = [] } = receiveHistoryChunk(
      askingPhone,
      [OTHER_CHAT, CHAT],
      true,
    )

    expect(unchanged).toEqual(askingPhone)
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({
      name: 'LoadMessages',
      args: {
        chatJid: CHAT,
        maybeBefore: Option.some(BASE_SECONDS + 10),
      },
    })
  })

  test('a history chunk about other chats changes nothing', () => {
    expect(receiveHistoryChunk(askingPhone, [OTHER_CHAT], true)).toEqual({
      model: askingPhone,
    })
    expect(receiveHistoryChunk(askingPhone, [], false)).toEqual({
      model: askingPhone,
    })
  })

  test('a history chunk changes nothing unless the thread is waiting for the phone', () => {
    const states = [
      OlderMessages.Unknown(),
      OlderMessages.Available(),
      OlderMessages.Loading(),
      OlderMessages.Exhausted(),
      OlderMessages.Failed({ reason: 'Nope' }),
    ]

    Array.forEach(states, older => {
      const waiting = withThread([theirs('b', 10)], older)

      expect(receiveHistoryChunk(waiting, [CHAT], true)).toEqual({
        model: waiting,
      })
    })
  })

  test('a reload that brings older messages leaves more available', () => {
    story(
      update,
      given(askingPhone),
      message(
        completedLoad(
          [theirs('c', 20), theirs('b', 10), theirs('a', 0)],
          Option.some(BASE_SECONDS + 10),
        ),
      ),
      model(current => {
        expect(idsOf(current)).toEqual(['a', 'b', 'c'])
        expect(olderOf(current)).toEqual(OlderMessages.Available())
      }),
      scrolledOnce,
    )
  })

  test('a reload that brings nothing new sets the thread to exhausted', () => {
    story(
      update,
      given(askingPhone),
      message(completedLoad([theirs('b', 10)], Option.some(BASE_SECONDS + 10))),
      model(current => {
        expect(idsOf(current)).toEqual(['b', 'c'])
        expect(olderOf(current)).toEqual(OlderMessages.Exhausted())
      }),
      // The list's scroll is the only Command: the beginning row now leads it.
      scrolledOnce,
    )
  })
})

describe('a page nobody is waiting for', () => {
  const unchanged = (before: Model, incoming: Message) => {
    story(
      update,
      given(before),
      message(incoming),
      model(current => {
        expect(current).toEqual(before)
      }),
      Command.expectNone(),
    )
  }

  test('is ignored when it is of another chat', () => {
    unchanged(
      withLoadedPage(OlderMessages.Loading()),
      completedLoad(
        [messageIn(OTHER_CHAT, 'x', -1)],
        Option.some(oldestLoaded.timestamp),
        OTHER_CHAT,
      ),
    )
  })

  test('is ignored when no page was asked for', () => {
    const page = completedLoad(
      [theirs('older', -1)],
      Option.some(oldestLoaded.timestamp),
    )

    unchanged(withLoadedPage(OlderMessages.Available()), page)
    unchanged(withLoadedPage(OlderMessages.Exhausted()), page)
    unchanged(withLoadedPage(OlderMessages.Failed({ reason: 'Nope' })), page)
  })

  test('is ignored when it answers another point than the phone was asked from', () => {
    unchanged(
      withThread(
        [theirs('b', 10)],
        OlderMessages.AskingPhone({ before: BASE_SECONDS + 10 }),
      ),
      completedLoad([theirs('a', 0)], Option.some(BASE_SECONDS + 50)),
    )
    unchanged(
      withThread(
        [theirs('b', 10)],
        OlderMessages.AskingPhone({ before: BASE_SECONDS + 10 }),
      ),
      completedLoad([theirs('a', 0)], Option.none()),
    )
  })

  test('is ignored when it is a first page for a thread that already has one', () => {
    unchanged(
      withThread([theirs('b', 10)], OlderMessages.Available()),
      completedLoad([theirs('a', 0)], Option.none()),
    )
  })

  test('a failure of another chat, or of nothing in flight, changes nothing', () => {
    unchanged(
      withLoadedPage(OlderMessages.Loading()),
      Message.FailedLoadMessages({
        chatJid: OTHER_CHAT,
        chatJids: [OTHER_CHAT],
        reason: 'Nope',
      }),
    )
    unchanged(
      withLoadedPage(OlderMessages.Available()),
      Message.FailedLoadMessages({
        chatJid: CHAT,
        chatJids: [CHAT],
        reason: 'Nope',
      }),
    )
    unchanged(
      withLoadedPage(OlderMessages.Loading()),
      Message.FailedRequestHistory({ chatJid: CHAT, reason: 'Nope' }),
    )
  })
})

describe('failures', () => {
  test('a failed read fails the thread, and Try again reads the same page once more', () => {
    story(
      update,
      given(withLoadedPage(OlderMessages.Loading())),
      message(
        Message.FailedLoadMessages({
          chatJid: CHAT,
          chatJids: [CHAT],
          reason: 'The messages could not be read: disk',
        }),
      ),
      model(current => {
        expect(olderOf(current)).toEqual(
          OlderMessages.Failed({
            reason: 'The messages could not be read: disk',
          }),
        )
      }),
      Command.expectNone(),
      message(Message.ClickedRetryOlder()),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Loading())
      }),
      Command.resolve(
        LoadMessages,
        completedLoad(
          pageOf('older', -1, PAGE_SIZE),
          Option.some(oldestLoaded.timestamp),
        ),
      ),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Available())
      }),
      scrolledOnce,
    )
  })

  test('a failed first page can be tried again from the start', () => {
    story(
      update,
      given(boot(CHAT).model),
      message(
        Message.FailedLoadMessages({
          chatJid: CHAT,
          chatJids: [CHAT],
          reason: 'Nope',
        }),
      ),
      message(Message.ClickedRetryOlder()),
      Command.expectHas(
        LoadMessages({
          chatJid: CHAT,
          chatJids: [CHAT],
          maybeBefore: Option.none(),
        }),
      ),
      Command.resolve(LoadMessages, completedLoad([], Option.none())),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Exhausted())
      }),
    )
  })

  test('a failed request to the phone fails the thread', () => {
    story(
      update,
      given(
        withThread(
          [theirs('a', 0)],
          OlderMessages.AskingPhone({ before: BASE_SECONDS }),
        ),
      ),
      message(
        Message.FailedRequestHistory({
          chatJid: CHAT,
          reason: 'The oldest message is no longer stored',
        }),
      ),
      model(current => {
        expect(olderOf(current)).toEqual(
          OlderMessages.Failed({
            reason: 'The oldest message is no longer stored',
          }),
        )
      }),
    )
  })

  test('Try again does nothing unless the thread has failed', () => {
    story(
      update,
      given(withLoadedPage(OlderMessages.Available())),
      message(Message.ClickedRetryOlder()),
      Command.expectNone(),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Available())
      }),
    )
  })
})

describe('live messages', () => {
  const available = withThread(
    [theirs('a', 0), theirs('b', 10)],
    OlderMessages.Available(),
  )

  test('appends the messages of this chat and tells the list', () => {
    const { model: next, commands = [] } = receiveMessages(available, [
      theirs('c', 20),
      messageIn(OTHER_CHAT, 'z', 30),
    ])

    expect(idsOf(next)).toEqual(['a', 'b', 'c'])
    expect(olderOf(next)).toEqual(OlderMessages.Available())
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({ name: 'ApplyScroll' })
  })

  test('leaves everything as it was when no message is of this chat', () => {
    expect(
      receiveMessages(available, [messageIn(OTHER_CHAT, 'z', 30)]),
    ).toEqual({ model: available })
    expect(receiveMessages(available, [])).toEqual({ model: available })
  })

  test('does not add a message it already has', () => {
    const { model: next } = receiveMessages(available, [theirs('b', 10)])

    expect(idsOf(next)).toEqual(['a', 'b'])
  })

  test('applies a delivery status to the message it names', () => {
    const sent = withThread(
      [mine('a', 0), mine('b', 10)],
      OlderMessages.Available(),
    )

    const { model: next, commands } = applyStatus(
      sent,
      { remoteJid: CHAT, fromMe: true, id: 'b' },
      'Read',
    )

    expect(Array.map(next.thread.messages, ({ status }) => status)).toEqual([
      'Sent',
      'Read',
    ])
    expect(commands).toBeUndefined()
  })
})

describe('the composer', () => {
  const openThread = withThread([theirs('a', 0)], OlderMessages.Available())

  const typed = (text: string) => message(Message.UpdatedDraft({ value: text }))

  test('keeps what is typed', () => {
    story(
      update,
      given(openThread),
      typed('Hello'),
      model(current => {
        expect(current.draft).toBe('Hello')
      }),
    )
  })

  test.each([
    ['Enter', Message.PressedComposerEnter()],
    ['the send button', Message.ClickedSend()],
  ])('%s sends the trimmed draft, clearing it', (_, sendMessage) => {
    story(
      update,
      given(openThread),
      typed('  Hello there  \n'),
      message(sendMessage),
      model(current => {
        expect(current.draft).toBe('')
        expect(current.send).toEqual(SendState.Sending())
      }),
      Command.expectHas(SendText({ chatJid: CHAT, text: 'Hello there' })),
      Command.resolve(
        SendText,
        Message.SucceededSendText({ message: mine('sent', 100) }),
      ),
      scrolledTwice,
    )
  })

  test('shows the sent message at the end and is ready for the next one', () => {
    story(
      update,
      given(openThread),
      typed('Hello there'),
      message(Message.ClickedSend()),
      Command.resolve(
        SendText,
        Message.SucceededSendText({ message: mine('sent', 100) }),
      ),
      model(current => {
        expect(idsOf(current)).toEqual(['a', 'sent'])
        expect(current.send).toEqual(SendState.Idle())
        expect(current.draft).toBe('')
      }),
      scrolledTwice,
    )
  })

  test('sends nothing for an empty or blank draft', () => {
    story(
      update,
      given(openThread),
      message(Message.PressedComposerEnter()),
      Command.expectNone(),
      typed('   \n '),
      message(Message.ClickedSend()),
      Command.expectNone(),
      model(current => {
        expect(current.draft).toBe('   \n ')
        expect(current.send).toEqual(SendState.Idle())
      }),
    )
  })

  test('sends nothing while another message is on its way', () => {
    story(
      update,
      given(
        modifyFields(openThread, {
          draft: () => 'Second',
          send: () => SendState.Sending(),
        }),
      ),
      message(Message.PressedComposerEnter()),
      message(Message.ClickedSend()),
      Command.expectNone(),
      model(current => {
        expect(current.draft).toBe('Second')
        expect(current.send).toEqual(SendState.Sending())
      }),
    )
  })

  test('a failed send shows the reason and puts the text back', () => {
    story(
      update,
      given(openThread),
      typed('Hello there'),
      message(Message.ClickedSend()),
      Command.resolve(
        SendText,
        Message.FailedSendText({ text: 'Hello there', reason: NOT_CONNECTED }),
      ),
      model(current => {
        expect(current.draft).toBe('Hello there')
        expect(current.send).toEqual(
          SendState.Failed({ reason: NOT_CONNECTED }),
        )
        expect(idsOf(current)).toEqual(['a'])
      }),
    )
  })

  test('a failed send keeps what was typed in the meantime, after the text that failed', () => {
    story(
      update,
      given(
        modifyFields(openThread, {
          draft: () => 'Second',
          send: () => SendState.Sending(),
        }),
      ),
      message(Message.FailedSendText({ text: 'First', reason: NOT_CONNECTED })),
      model(current => {
        expect(current.draft).toBe('First\nSecond')
        expect(current.send).toEqual(
          SendState.Failed({ reason: NOT_CONNECTED }),
        )
      }),
    )
  })

  test('the text can be sent again after a failure', () => {
    story(
      update,
      given(openThread),
      typed('Hello there'),
      message(Message.ClickedSend()),
      Command.resolve(
        SendText,
        Message.FailedSendText({ text: 'Hello there', reason: NOT_CONNECTED }),
      ),
      message(Message.PressedComposerEnter()),
      Command.expectHas(SendText({ chatJid: CHAT, text: 'Hello there' })),
      model(current => {
        expect(current.send).toEqual(SendState.Sending())
      }),
      Command.resolve(
        SendText,
        Message.SucceededSendText({ message: mine('sent', 100) }),
      ),
      model(current => {
        expect(current.send).toEqual(SendState.Idle())
      }),
      scrolledTwice,
    )
  })
})

describe('Commands', () => {
  const makeDatabase = Effect.gen(function* () {
    const context = yield* Layer.build(
      Layer.mergeAll(
        AuthStore.layerMemory,
        MessageStore.layerMemory,
        ChatStore.layerMemory,
        ClassificationStore.layerMemory,
        SettingsStore.layerMemory,
      ),
    )

    return {
      auth: Context.get(context, AuthStore),
      messages: Context.get(context, MessageStore),
      chats: Context.get(context, ChatStore),
      classification: Context.get(context, ClassificationStore),
      settings: Context.get(context, SettingsStore),
      link: Link.Unlinked(),
    }
  })

  const stored = (key: MessageKey, timestamp: number): StoredMessage => ({
    key,
    timestamp,
    status: 0,
  })

  type ListOptions = Readonly<{ limit?: number; before?: number }>

  const loadRecordingLists = (maybeBefore: Option.Option<number>) =>
    Effect.gen(function* () {
      const database = yield* makeDatabase
      const calls = Ref.makeUnsafe<ReadonlyArray<ListOptions | undefined>>([])
      const messages = {
        ...database.messages,
        list: (chatJid: string, options?: ListOptions) =>
          Ref.update(calls, current => [...current, options]).pipe(
            Effect.andThen(database.messages.list(chatJid, options)),
          ),
      }
      const result = yield* LoadMessages({
        chatJid: CHAT,
        chatJids: [CHAT],
        maybeBefore,
      }).effect.pipe(
        Effect.provideService(
          Database._tag,
          Ref.makeUnsafe(Option.some({ ...database, messages })),
        ),
      )

      return { result, calls: yield* Ref.get(calls) }
    }).pipe(Effect.scoped)

  test('LoadMessages reads the first page without a bound', async () => {
    const { result, calls } = await Effect.runPromise(
      loadRecordingLists(Option.none()),
    )

    expect(calls).toEqual([{ limit: PAGE_SIZE }])
    expect(result).toEqual(completedLoad([], Option.none()))
  })

  test('LoadMessages bounds the page one second after the oldest loaded message, so a full page cannot hide the rest of its second', async () => {
    const { calls } = await Effect.runPromise(
      loadRecordingLists(Option.some(BASE_SECONDS)),
    )

    expect(calls).toEqual([{ limit: PAGE_SIZE, before: BASE_SECONDS + 1 }])
  })

  test('LoadMessages answers with the messages of the chat up to the bound second, decoded', async () => {
    const inChat = stored(
      { remoteJid: CHAT, fromMe: false, id: 'a' },
      BASE_SECONDS,
    )

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.messages.upsert([
          inChat,
          stored(
            { remoteJid: CHAT, fromMe: false, id: 'b' },
            BASE_SECONDS + 60,
          ),
          stored(
            { remoteJid: OTHER_CHAT, fromMe: false, id: 'z' },
            BASE_SECONDS,
          ),
        ])

        return yield* LoadMessages({
          chatJid: CHAT,
          chatJids: [CHAT],
          maybeBefore: Option.some(BASE_SECONDS),
        }).effect.pipe(
          Effect.provideService(
            Database._tag,
            Ref.makeUnsafe(Option.some(database)),
          ),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      completedLoad(
        Array.getSomes(Array.map([inChat], fromStored)),
        Option.some(BASE_SECONDS),
      ),
    )
  })

  test('LoadMessages says the chats are not open yet without a database', async () => {
    const result = await Effect.runPromise(
      LoadMessages({
        chatJid: CHAT,
        chatJids: [CHAT],
        maybeBefore: Option.none(),
      }).effect.pipe(
        Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
      ),
    )

    expect(result).toEqual(
      Message.FailedLoadMessages({
        chatJid: CHAT,
        chatJids: [CHAT],
        reason: 'The chats are not open yet',
      }),
    )
  })

  test('RequestHistory fails when the store no longer holds the oldest message', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* RequestHistory({
          chatJid: CHAT,
          oldestKey: { remoteJid: CHAT, fromMe: false, id: 'gone' },
          before: BASE_SECONDS,
        }).effect.pipe(
          Effect.provideService(
            Database._tag,
            Ref.makeUnsafe(Option.some(database)),
          ),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedRequestHistory({
        chatJid: CHAT,
        reason: 'The oldest message is no longer stored',
      }),
    )
  })

  test('RequestHistory says it is not connected when the oldest message is there but the session is not', async () => {
    const key = { remoteJid: CHAT, fromMe: false, id: 'a' }

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.messages.upsert([stored(key, BASE_SECONDS)])

        return yield* RequestHistory({
          chatJid: CHAT,
          oldestKey: key,
          before: BASE_SECONDS,
        }).effect.pipe(
          Effect.provideService(
            Database._tag,
            Ref.makeUnsafe(Option.some(database)),
          ),
          Effect.provideService(Session._tag, Ref.makeUnsafe(Option.none())),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedRequestHistory({ chatJid: CHAT, reason: NOT_CONNECTED }),
    )
  })

  test('SendText says it is not connected without a session, and hands the text back', async () => {
    const result = await Effect.runPromise(
      SendText({ chatJid: CHAT, text: 'Hello there' }).effect.pipe(
        Effect.provideService(Session._tag, Ref.makeUnsafe(Option.none())),
      ),
    )

    expect(result).toEqual(
      Message.FailedSendText({ text: 'Hello there', reason: NOT_CONNECTED }),
    )
  })
})

describe("the phone's answer", () => {
  const askingPhone = withThread(
    [theirs('b', 10), theirs('c', 20)],
    OlderMessages.AskingPhone({ before: BASE_SECONDS + 10 }),
  )

  const PHONE_DID_NOT_ANSWER = 'Your phone did not answer.'

  test('a chunk the phone did not send on demand changes nothing', () => {
    expect(receiveHistoryChunk(askingPhone, [CHAT], false)).toEqual({
      model: askingPhone,
    })
  })

  test('the word that the phone holds nothing older is kept, and changes nothing else', () => {
    expect(informHistoryComplete(askingPhone)).toEqual({
      model: modifyFields(askingPhone, { thread: completeHistory }),
    })
  })

  test('once the phone sent the last it holds, a dry store is the start of the chat', () => {
    story(
      update,
      given(
        modifyFields(withLoadedPage(OlderMessages.Loading()), {
          thread: completeHistory,
        }),
      ),
      message(completedLoad([], Option.some(oldestLoaded.timestamp))),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Exhausted())
      }),
      // No RequestHistory: asked again, the phone stays silent. The list
      // scrolls for the beginning row that now leads it.
      scrolledOnce,
    )
  })

  test('a sent request starts the wait, and silence fails the thread', () => {
    story(
      update,
      given(askingPhone),
      message(
        Message.CompletedRequestHistory({
          chatJid: CHAT,
          before: BASE_SECONDS + 10,
        }),
      ),
      Command.expectExact(
        WaitForHistoryAnswer({ chatJid: CHAT, before: BASE_SECONDS + 10 }),
      ),
      Command.resolve(
        WaitForHistoryAnswer,
        Message.CompletedWaitForHistoryAnswer({
          chatJid: CHAT,
          before: BASE_SECONDS + 10,
        }),
      ),
      model(current => {
        expect(olderOf(current)).toEqual(
          OlderMessages.Failed({ reason: PHONE_DID_NOT_ANSWER }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('a wait that ends after the answer came changes nothing', () => {
    const answered = withThread(
      [theirs('a', 0), theirs('b', 10), theirs('c', 20)],
      OlderMessages.Available(),
    )

    story(
      update,
      given(answered),
      message(
        Message.CompletedWaitForHistoryAnswer({
          chatJid: CHAT,
          before: BASE_SECONDS + 10,
        }),
      ),
      model(current => {
        expect(current).toEqual(answered)
      }),
      Command.expectNone(),
    )
  })

  test('a request confirmation for another range starts no wait', () => {
    story(
      update,
      given(askingPhone),
      message(
        Message.CompletedRequestHistory({
          chatJid: CHAT,
          before: BASE_SECONDS,
        }),
      ),
      model(current => {
        expect(current).toEqual(askingPhone)
      }),
      Command.expectNone(),
    )
  })
})

describe('a chat with more than one address', () => {
  const LID = Option.getOrThrow(decode('98765432109876@lid'))

  test('boot reads the first page under every address', () => {
    const { model: booted, commands = [] } = boot(CHAT, [LID])

    expect(booted.thread.aliases).toEqual([LID])
    expect(commands[0]).toMatchObject({
      name: 'LoadMessages',
      args: {
        chatJid: CHAT,
        chatJids: [CHAT, LID],
        maybeBefore: Option.none(),
      },
    })
  })

  test('a first page read before the thread learned an alias is dropped for the one read under every address', () => {
    const fullPage = pageOf('m', 0, PAGE_SIZE)

    story(
      update,
      given(boot(CHAT, [LID]).model),
      // The page asked for before the directory named the LID answers
      // first: it found nothing under the phone number alone.
      message(completedLoad([], Option.none(), CHAT, [CHAT])),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.Loading())
        expect(current.thread.messages).toEqual([])
      }),
      Command.expectNone(),
      message(completedLoad(fullPage, Option.none(), CHAT, [CHAT, LID])),
      model(current => {
        expect(current.thread.messages).toHaveLength(PAGE_SIZE)
        expect(olderOf(current)).toEqual(OlderMessages.Available())
      }),
      scrolledOnce,
    )
  })

  test('a failure of a read under other addresses changes nothing', () => {
    const booted = boot(CHAT, [LID]).model

    story(
      update,
      given(booted),
      message(
        Message.FailedLoadMessages({
          chatJid: CHAT,
          chatJids: [CHAT],
          reason: 'Nope',
        }),
      ),
      model(current => {
        expect(current).toEqual(booted)
      }),
      Command.expectNone(),
    )
  })

  test('a live message under an alias is appended', () => {
    const open = modifyFields(
      withThread([theirs('a', 0)], OlderMessages.Available()),
      { thread: thread => ({ ...thread, aliases: [LID] }) },
    )
    const underAlias = messageIn(LID, 'b', 10)

    expect(idsOf(receiveMessages(open, [underAlias]).model)).toEqual(['a', 'b'])
  })

  test('a history chunk naming an alias reads the store again', () => {
    const asking = modifyFields(
      withThread([theirs('b', 10)], OlderMessages.AskingPhone({ before: 5 })),
      { thread: thread => ({ ...thread, aliases: [LID] }) },
    )
    const { commands = [] } = receiveHistoryChunk(asking, [LID], true)

    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({
      name: 'LoadMessages',
      args: {
        chatJid: CHAT,
        chatJids: [CHAT, LID],
        maybeBefore: Option.some(5),
      },
    })
  })
})

describe('ensureLoaded', () => {
  test('reads the first page of a thread opened before the store was ready', () => {
    const { model: loading, commands = [] } = ensureLoaded(init(CHAT))

    expect(olderOf(loading)).toEqual(OlderMessages.Loading())
    expect(commands[0]).toMatchObject({ name: 'LoadMessages' })
  })

  test('leaves a thread that already read something alone', () => {
    const loaded = withLoadedPage(OlderMessages.Available())

    expect(ensureLoaded(loaded)).toEqual({ model: loaded })
    expect(ensureLoaded(boot(CHAT).model)).toEqual({ model: boot(CHAT).model })
  })
})

describe('asking the phone while the connection is down', () => {
  const asking = withLoadedPage(
    OlderMessages.AskingPhone({ before: BASE_SECONDS }),
  )

  test('a request refused for want of a connection leaves the store dry', () => {
    story(
      update,
      given(asking),
      message(
        Message.FailedRequestHistory({ chatJid: CHAT, reason: NOT_CONNECTED }),
      ),
      model(current => {
        expect(olderOf(current)).toEqual(OlderMessages.StoreDry())
      }),
      Command.expectNone(),
    )
  })

  test('once connected, a dry thread asks the phone from its oldest message', () => {
    const { model: next, commands = [] } = informConnected(
      withLoadedPage(OlderMessages.StoreDry()),
    )

    expect(olderOf(next)).toEqual(
      OlderMessages.AskingPhone({ before: oldestLoaded.timestamp }),
    )
    expect(commands[0]).toMatchObject({
      name: 'RequestHistory',
      args: { chatJid: CHAT, oldestKey: oldestLoaded.key },
    })
  })

  test('once connected, a thread that is not dry is left alone', () => {
    const available = withLoadedPage(OlderMessages.Available())
    const { model: next, commands = [] } = informConnected(available)

    expect(next).toEqual(available)
    expect(commands).toEqual([])
  })
})

describe('media', () => {
  const photo = (id: string, offsetSeconds: number): ChatMessage =>
    messageIn(CHAT, id, offsetSeconds, {
      content: MessageContent.Image({
        maybeCaption: Option.none(),
        maybeSize: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    })

  const note = (id: string, offsetSeconds: number): ChatMessage =>
    messageIn(CHAT, id, offsetSeconds, {
      content: MessageContent.Audio({
        isVoiceNote: true,
        maybeSeconds: Option.some(12),
        waveform: [],
      }),
    })

  const sticker = (id: string, offsetSeconds: number): ChatMessage =>
    modifyFields(mine(id, offsetSeconds), {
      content: () => MessageContent.Sticker(),
    })

  const clip = (id: string, offsetSeconds: number, isGif: boolean) =>
    messageIn(CHAT, id, offsetSeconds, {
      content: MessageContent.Video({
        maybeCaption: Option.none(),
        isGif,
        isVideoNote: false,
        maybeSize: Option.some({ width: 1280, height: 720 }),
        maybeSeconds: Option.some(9),
        maybeThumbnail: Option.none(),
      }),
    })

  const video = (id: string, offsetSeconds: number): ChatMessage =>
    clip(id, offsetSeconds, false)

  const gif = (id: string, offsetSeconds: number): ChatMessage =>
    clip(id, offsetSeconds, true)

  const find = (message: ChatMessage) =>
    FindMedia({
      messageId: `${message.key.fromMe ? 'me' : 'them'}-${message.key.id}`,
      key: message.key,
    })

  const download = (
    message: ChatMessage,
    maybeBrokenUrl = Option.none<string>(),
  ) =>
    DownloadMedia({
      messageId: `${message.key.fromMe ? 'me' : 'them'}-${message.key.id}`,
      key: message.key,
      maybeBrokenUrl,
    })

  const callsOf = (
    commands: ReadonlyArray<Readonly<{ name: string; args?: unknown }>> = [],
  ) =>
    pipe(
      commands,
      Array.filter(({ name }) => name === 'DownloadMedia'),
      Array.map(({ name, args }) => ({ name, args })),
    )

  const callOf = (
    message: ChatMessage,
    maybeBrokenUrl = Option.none<string>(),
  ) => {
    const { name, args } = download(message, maybeBrokenUrl)
    return { name, args }
  }

  const withMedia = (
    messages: ReadonlyArray<ChatMessage>,
    media: Readonly<Record<string, MediaState>>,
    playback: Playback = Playback.Idle(),
  ): Model =>
    modifyFields(withThread(messages, OlderMessages.Available()), {
      media: () => media,
      playback: () => playback,
    })

  const READY_NOTE = { 'them-n': MediaState.Ready({ url: 'blob:note' }) }

  test('a page downloads the media of its photos, stickers and audio, newest first, and nothing for text', () => {
    const page = [
      note('n', 30),
      theirs('t', 20),
      sticker('s', 10),
      photo('p', 0),
    ]

    story(
      update,
      given(boot(CHAT).model),
      message(completedLoad(page, Option.none())),
      model(current => {
        expect(current.media).toEqual({
          'them-n': MediaState.Loading(),
          'me-s': MediaState.Loading(),
          'them-p': MediaState.Loading(),
        })
      }),
      Command.expectHas(
        download(note('n', 30)),
        download(sticker('s', 10)),
        download(photo('p', 0)),
      ),
      Command.resolveAll(
        [
          DownloadMedia,
          Message.SucceededDownloadMedia({
            messageId: 'them-n',
            url: 'blob:n',
          }),
        ],
        [
          DownloadMedia,
          Message.SucceededDownloadMedia({ messageId: 'me-s', url: 'blob:s' }),
        ],
        [
          DownloadMedia,
          Message.FailedDownloadMedia({
            messageId: 'them-p',
            reason: 'No longer on your phone',
          }),
        ],
      ),
      model(current => {
        expect(current.media).toEqual({
          'them-n': MediaState.Ready({ url: 'blob:n' }),
          'me-s': MediaState.Ready({ url: 'blob:s' }),
          'them-p': MediaState.Failed({ reason: 'No longer on your phone' }),
        })
      }),
      Command.resolve(
        RequestHistory,
        Message.CompletedRequestHistory({ chatJid: CHAT, before: -1 }),
      ),
      scrolledOnce,
    )
  })

  test('a page downloads its GIFs, and only looks for its videos among the media the browser holds', () => {
    story(
      update,
      given(boot(CHAT).model),
      message(completedLoad([video('v', 10), gif('g', 0)], Option.none())),
      model(current => {
        expect(current.media).toEqual({
          'them-v': MediaState.Loading(),
          'them-g': MediaState.Loading(),
        })
      }),
      Command.expectHas(find(video('v', 10)), download(gif('g', 0))),
      Command.resolveAll(
        [
          FindMedia,
          Message.CompletedFindMedia({
            messageId: 'them-v',
            maybeUrl: Option.none(),
          }),
        ],
        [
          DownloadMedia,
          Message.SucceededDownloadMedia({
            messageId: 'them-g',
            url: 'blob:g',
          }),
        ],
      ),
      model(current => {
        expect(current.media).toEqual({
          'them-v': MediaState.NotDownloaded(),
          'them-g': MediaState.Ready({ url: 'blob:g' }),
        })
      }),
      Command.resolve(
        RequestHistory,
        Message.CompletedRequestHistory({ chatJid: CHAT, before: -1 }),
      ),
      scrolledOnce,
    )
  })

  test('a video the browser holds is ready at once', () => {
    story(
      update,
      given(withMedia([video('v', 0)], { 'them-v': MediaState.Loading() })),
      message(
        Message.CompletedFindMedia({
          messageId: 'them-v',
          maybeUrl: Option.some('blob:v'),
        }),
      ),
      model(current => {
        expect(current.media).toEqual({
          'them-v': MediaState.Ready({ url: 'blob:v' }),
        })
      }),
    )
  })

  test('Download fetches a video not downloaded yet, and does nothing for media in any other state', () => {
    story(
      update,
      given(
        withMedia([video('v', 0)], { 'them-v': MediaState.NotDownloaded() }),
      ),
      message(Message.ClickedDownloadMedia({ messageId: 'them-v' })),
      model(current => {
        expect(current.media).toEqual({ 'them-v': MediaState.Loading() })
      }),
      Command.expectExact(download(video('v', 0))),
      Command.resolve(
        DownloadMedia,
        Message.SucceededDownloadMedia({ messageId: 'them-v', url: 'blob:v' }),
      ),
      message(Message.ClickedDownloadMedia({ messageId: 'them-v' })),
      Command.expectNone(),
      model(current => {
        expect(current.media).toEqual({
          'them-v': MediaState.Ready({ url: 'blob:v' }),
        })
      }),
    )
  })

  test('a video waiting to be asked for is not downloaded when the connection comes up', () => {
    const informConnected_ = informConnected(
      withMedia([video('v', 0)], { 'them-v': MediaState.NotDownloaded() }),
    )

    expect(informConnected_.model.media).toEqual({
      'them-v': MediaState.NotDownloaded(),
    })
    expect(callsOf(informConnected_.commands)).toEqual([])
  })

  test('a live photo is downloaded as it arrives', () => {
    const live = photo('live', 100)
    const receiveMessages_ = receiveMessages(
      withLoadedPage(OlderMessages.Available()),
      [live],
    )

    expect(receiveMessages_.model.media).toEqual({
      'them-live': MediaState.Loading(),
    })
    expect(callsOf(receiveMessages_.commands)).toEqual([callOf(live)])
  })

  test('media already asked for is not asked for again', () => {
    const current = withMedia([photo('p', 0)], {
      'them-p': MediaState.Ready({ url: 'blob:p' }),
    })
    const receiveMessages_ = receiveMessages(current, [photo('q', 10)])

    expect(receiveMessages_.model.media).toEqual({
      'them-p': MediaState.Ready({ url: 'blob:p' }),
      'them-q': MediaState.Loading(),
    })
    expect(callsOf(receiveMessages_.commands)).toEqual([callOf(photo('q', 10))])
  })

  test('media that could not be downloaded for want of a connection waits for it, and is downloaded once connected', () => {
    story(
      update,
      given(withMedia([photo('p', 0)], { 'them-p': MediaState.Loading() })),
      message(
        Message.FailedDownloadMedia({
          messageId: 'them-p',
          reason: NOT_CONNECTED,
        }),
      ),
      model(current => {
        expect(current.media).toEqual({
          'them-p': MediaState.AwaitingConnection(),
        })
      }),
    )

    const informConnected_ = informConnected(
      withMedia([photo('p', 0)], { 'them-p': MediaState.AwaitingConnection() }),
    )

    expect(informConnected_.model.media).toEqual({
      'them-p': MediaState.Loading(),
    })
    expect(callsOf(informConnected_.commands)).toEqual([callOf(photo('p', 0))])
  })

  test('a result for media the thread is not loading changes nothing', () => {
    const current = withMedia([photo('p', 0)], {
      'them-p': MediaState.Ready({ url: 'blob:p' }),
    })

    story(
      update,
      given(current),
      message(
        Message.SucceededDownloadMedia({
          messageId: 'them-p',
          url: 'blob:late',
        }),
      ),
      message(
        Message.FailedDownloadMedia({ messageId: 'them-p', reason: 'x' }),
      ),
      message(
        Message.SucceededDownloadMedia({
          messageId: 'them-unknown',
          url: 'blob:u',
        }),
      ),
      model(after => {
        expect(after.media).toEqual(current.media)
      }),
    )
  })

  test('Try again downloads failed media once more, and does nothing for media that did not fail', () => {
    story(
      update,
      given(
        withMedia([photo('p', 0)], {
          'them-p': MediaState.Failed({ reason: 'x' }),
        }),
      ),
      message(Message.ClickedRetryMedia({ messageId: 'them-p' })),
      model(current => {
        expect(current.media).toEqual({ 'them-p': MediaState.Loading() })
      }),
      Command.expectExact(download(photo('p', 0))),
      Command.resolve(
        DownloadMedia,
        Message.SucceededDownloadMedia({ messageId: 'them-p', url: 'blob:p' }),
      ),
      message(Message.ClickedRetryMedia({ messageId: 'them-p' })),
      Command.expectNone(),
    )
  })

  test('media the page could not show from its URL is downloaded again, naming that URL; an error about an older URL changes nothing', () => {
    story(
      update,
      given(
        withMedia([photo('p', 0)], {
          'them-p': MediaState.Ready({ url: 'blob:p' }),
        }),
      ),
      message(
        Message.FailedShowMedia({ messageId: 'them-p', url: 'blob:older' }),
      ),
      Command.expectNone(),
      message(Message.FailedShowMedia({ messageId: 'them-p', url: 'blob:p' })),
      model(current => {
        expect(current.media).toEqual({ 'them-p': MediaState.Loading() })
      }),
      Command.expectExact(download(photo('p', 0), Option.some('blob:p'))),
      Command.resolve(
        DownloadMedia,
        Message.FailedDownloadMedia({
          messageId: 'them-p',
          reason: 'Cannot be shown here',
        }),
      ),
      model(current => {
        expect(current.media).toEqual({
          'them-p': MediaState.Failed({ reason: 'Cannot be shown here' }),
        })
      }),
    )
  })

  describe('playing audio', () => {
    test('Play starts a ready note from the beginning, and the element moves it from there', () => {
      story(
        update,
        given(withMedia([note('n', 0)], READY_NOTE)),
        message(Message.ClickedPlayNote({ messageId: 'them-n' })),
        model(current => {
          expect(current.playback).toEqual(
            Playback.Starting({ messageId: 'them-n', startSeconds: 0 }),
          )
        }),
        Command.expectNone(),
        message(Message.StartedNotePlayback({ messageId: 'them-n' })),
        message(
          Message.ProgressedNotePlayback({
            messageId: 'them-n',
            positionSeconds: 2,
            maybeDurationSeconds: Option.some(12.4),
          }),
        ),
        model(current => {
          expect(current.playback).toEqual(
            Playback.Playing({
              messageId: 'them-n',
              positionSeconds: 2,
              maybeDurationSeconds: Option.some(12.4),
            }),
          )
        }),
        message(Message.ClickedPauseNote({ messageId: 'them-n' })),
        Command.expectExact(PauseNote()),
        Command.resolve(PauseNote, Message.CompletedPauseNote()),
        message(
          Message.PausedNotePlayback({
            messageId: 'them-n',
            positionSeconds: 2.5,
          }),
        ),
        model(current => {
          expect(current.playback).toEqual(
            Playback.Paused({
              messageId: 'them-n',
              positionSeconds: 2.5,
              maybeDurationSeconds: Option.some(12.4),
            }),
          )
        }),
        message(Message.ClickedPlayNote({ messageId: 'them-n' })),
        Command.expectExact(ResumeNote()),
        Command.resolve(ResumeNote, Message.CompletedResumeNote()),
        message(Message.EndedNotePlayback({ messageId: 'them-n' })),
        model(current => {
          expect(current.playback).toEqual(
            Playback.Paused({
              messageId: 'them-n',
              positionSeconds: 0,
              maybeDurationSeconds: Option.some(12.4),
            }),
          )
        }),
      )
    })

    test('Play on another note replaces the one before it', () => {
      story(
        update,
        given(
          withMedia(
            [note('n', 0), note('m', 10)],
            { ...READY_NOTE, 'them-m': MediaState.Ready({ url: 'blob:m' }) },
            Playback.Playing({
              messageId: 'them-n',
              positionSeconds: 4,
              maybeDurationSeconds: Option.none(),
            }),
          ),
        ),
        message(Message.ClickedPlayNote({ messageId: 'them-m' })),
        model(current => {
          expect(current.playback).toEqual(
            Playback.Starting({ messageId: 'them-m', startSeconds: 0 }),
          )
        }),
        Command.expectNone(),
      )
    })

    test('a note that is not ready does not play', () => {
      story(
        update,
        given(withMedia([note('n', 0)], { 'them-n': MediaState.Loading() })),
        message(Message.ClickedPlayNote({ messageId: 'them-n' })),
        message(
          Message.UpdatedNotePosition({
            messageId: 'them-n',
            positionSeconds: 3,
          }),
        ),
        model(current => {
          expect(current.playback).toEqual(Playback.Idle())
        }),
        Command.expectNone(),
      )
    })

    test('moving the position seeks the note that is on, and starts another from there', () => {
      story(
        update,
        given(
          withMedia(
            [note('n', 0)],
            READY_NOTE,
            Playback.Paused({
              messageId: 'them-n',
              positionSeconds: 1,
              maybeDurationSeconds: Option.some(12),
            }),
          ),
        ),
        message(
          Message.UpdatedNotePosition({
            messageId: 'them-n',
            positionSeconds: 6,
          }),
        ),
        model(current => {
          expect(current.playback).toEqual(
            Playback.Paused({
              messageId: 'them-n',
              positionSeconds: 6,
              maybeDurationSeconds: Option.some(12),
            }),
          )
        }),
        Command.expectExact(SeekNote({ positionSeconds: 6 })),
        Command.resolve(SeekNote, Message.CompletedSeekNote()),
      )

      story(
        update,
        given(withMedia([note('n', 0)], READY_NOTE)),
        message(
          Message.UpdatedNotePosition({
            messageId: 'them-n',
            positionSeconds: 6,
          }),
        ),
        model(current => {
          expect(current.playback).toEqual(
            Playback.Starting({ messageId: 'them-n', startSeconds: 6 }),
          )
        }),
        Command.expectNone(),
      )
    })

    test('a play the browser refuses leaves the player idle', () => {
      story(
        update,
        given(
          withMedia(
            [note('n', 0)],
            READY_NOTE,
            Playback.Starting({ messageId: 'them-n', startSeconds: 0 }),
          ),
        ),
        message(
          Message.FailedNotePlayback({
            messageId: 'them-n',
            reason: 'refused',
          }),
        ),
        model(current => {
          expect(current.playback).toEqual(Playback.Idle())
          expect(current.media).toEqual(READY_NOTE)
        }),
      )
    })

    test('a note the element cannot play stops and is downloaded again', () => {
      story(
        update,
        given(
          withMedia(
            [note('n', 0)],
            READY_NOTE,
            Playback.Starting({ messageId: 'them-n', startSeconds: 0 }),
          ),
        ),
        message(
          Message.FailedShowMedia({ messageId: 'them-n', url: 'blob:note' }),
        ),
        model(current => {
          expect(current.playback).toEqual(Playback.Idle())
          expect(current.media).toEqual({ 'them-n': MediaState.Loading() })
        }),
        Command.expectExact(download(note('n', 0), Option.some('blob:note'))),
        Command.resolve(
          DownloadMedia,
          Message.SucceededDownloadMedia({
            messageId: 'them-n',
            url: 'blob:fresh',
          }),
        ),
      )
    })
  })
})

describe('DownloadMedia', () => {
  const makeDatabase = Effect.gen(function* () {
    const context = yield* Layer.build(
      Layer.mergeAll(
        AuthStore.layerMemory,
        MessageStore.layerMemory,
        ChatStore.layerMemory,
        ClassificationStore.layerMemory,
        SettingsStore.layerMemory,
      ),
    )

    return {
      auth: Context.get(context, AuthStore),
      messages: Context.get(context, MessageStore),
      chats: Context.get(context, ChatStore),
      classification: Context.get(context, ClassificationStore),
      settings: Context.get(context, SettingsStore),
      link: Link.Unlinked(),
    }
  })

  const key: MessageKey = { remoteJid: CHAT, fromMe: false, id: 'P' }

  const storedOf = (message: Proto.Message): StoredMessage => ({
    key,
    timestamp: BASE_SECONDS,
    status: 0,
    message: Proto.Message.encode(message),
  })

  const MEDIA_KEY = new Uint8Array(32).fill(7)

  const PHOTO = storedOf({
    imageMessage: {
      mimetype: 'image/png',
      mediaKey: MEDIA_KEY,
      directPath: '/v/photo',
    },
  })

  const unused = () => Effect.die('unused')

  const clientDownloading = (
    downloadMedia: WhatsAppClient['Service']['downloadMedia'],
  ): WhatsAppClient['Service'] => ({
    events: Stream.empty,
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
    downloadMedia,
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

  const run = (
    stored: ReadonlyArray<StoredMessage>,
    maybeClient: Option.Option<WhatsAppClient['Service']>,
    maybeBrokenUrl: Option.Option<string> = Option.none(),
  ) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.messages.upsert(stored)

        return yield* DownloadMedia({
          messageId: 'them-P',
          key,
          maybeBrokenUrl,
        }).effect.pipe(
          Effect.provideService(
            Database._tag,
            Ref.makeUnsafe(Option.some(database)),
          ),
          Effect.provideService(
            Session._tag,
            Ref.makeUnsafe(
              Option.map(maybeClient, client => ({
                client,
                snapshot: { _tag: 'Closed' as const },
              })),
            ),
          ),
          Effect.provide(MediaCache.layer),
        )
      }).pipe(Effect.scoped),
    )

  test('downloads the media through the session and answers with a URL to show it from', async () => {
    const result = await run(
      [PHOTO],
      Option.some(
        clientDownloading(() => Effect.succeed(new Uint8Array([1, 2, 3]))),
      ),
    )

    expect(result).toMatchObject({
      _tag: 'SucceededDownloadMedia',
      messageId: 'them-P',
      url: expect.stringMatching(/^blob:/),
    })
  })

  test('says it is not connected when the media is not held and there is no session', async () => {
    expect(await run([PHOTO], Option.none())).toEqual(
      Message.FailedDownloadMedia({
        messageId: 'them-P',
        reason: NOT_CONNECTED,
      }),
    )
  })

  test('says the media is not available when the message is not stored, or carries no key to decrypt it with', async () => {
    const client = Option.some(clientDownloading(unused))
    const withoutKey = storedOf({ imageMessage: { mimetype: 'image/png' } })

    expect(await run([], client)).toEqual(
      Message.FailedDownloadMedia({
        messageId: 'them-P',
        reason: 'Not available',
      }),
    )
    expect(await run([withoutKey], client)).toEqual(
      Message.FailedDownloadMedia({
        messageId: 'them-P',
        reason: 'Not available',
      }),
    )
  })

  test('does not download an animated sticker the browser cannot show', async () => {
    const lottie = storedOf({
      stickerMessage: { mimetype: 'application/was', mediaKey: MEDIA_KEY },
    })

    expect(await run([lottie], Option.some(clientDownloading(unused)))).toEqual(
      Message.FailedDownloadMedia({
        messageId: 'them-P',
        reason: 'Cannot be shown here',
      }),
    )
  })

  test('does not download a video the browser cannot play', async () => {
    const clip = storedOf({
      videoMessage: { mimetype: 'video/x-unplayable', mediaKey: MEDIA_KEY },
    })

    expect(await run([clip], Option.some(clientDownloading(unused)))).toEqual(
      Message.FailedDownloadMedia({
        messageId: 'them-P',
        reason: 'Cannot be played',
      }),
    )
  })

  test('says the phone no longer has media the CDN dropped and the phone could not upload again', async () => {
    const expired = clientDownloading(() =>
      Effect.fail(
        new SendError({
          reason: 'Media',
          detail: 'expired',
          cause: new MediaError({ reason: 'Expired', message: 'gone' }),
        }),
      ),
    )

    expect(await run([PHOTO], Option.some(expired))).toEqual(
      Message.FailedDownloadMedia({
        messageId: 'them-P',
        reason: 'No longer on your phone',
      }),
    )
  })

  test('says the phone did not answer when a re-upload request goes unanswered, and that it could not download otherwise', async () => {
    const unanswered = clientDownloading(() =>
      Effect.fail(new SendError({ reason: 'Connection', detail: 'no answer' })),
    )
    const failed = clientDownloading(() =>
      Effect.fail(new SendError({ reason: 'Media', detail: 'mac' })),
    )

    expect(await run([PHOTO], Option.some(unanswered))).toEqual(
      Message.FailedDownloadMedia({
        messageId: 'them-P',
        reason: 'Your phone did not answer',
      }),
    )
    expect(await run([PHOTO], Option.some(failed))).toEqual(
      Message.FailedDownloadMedia({
        messageId: 'them-P',
        reason: 'Could not download',
      }),
    )
  })

  test('a broken URL the cache did not make is replaced by a fresh one', async () => {
    const result = await run(
      [PHOTO],
      Option.some(clientDownloading(() => Effect.succeed(new Uint8Array([1])))),
      Option.some('blob:from-an-earlier-page'),
    )

    expect(result).toMatchObject({ _tag: 'SucceededDownloadMedia' })
  })
})

describe('FindMedia', () => {
  const key: MessageKey = { remoteJid: CHAT, fromMe: false, id: 'V' }

  const VIDEO: Download = {
    bytes: new Uint8Array([1, 2]),
    mimetype: 'video/mp4',
  }

  const findIn = (cache: MediaCache['Service']) =>
    FindMedia({ messageId: 'them-V', key }).effect.pipe(
      Effect.provideService(MediaCache, cache),
    )

  test('answers with the URL of media the browser holds, and with nothing for media it does not, without downloading', async () => {
    const { before, held, after } = await Effect.runPromise(
      Effect.gen(function* () {
        const cache = yield* MediaCache
        const before = yield* findIn(cache)
        const held = yield* cache.resolve(key, Effect.succeed(VIDEO))
        const after = yield* findIn(cache)

        return { before, held, after }
      }).pipe(Effect.provide(MediaCache.layer)),
    )

    expect(before).toEqual(
      Message.CompletedFindMedia({
        messageId: 'them-V',
        maybeUrl: Option.none(),
      }),
    )
    expect(after).toEqual(
      Message.CompletedFindMedia({
        messageId: 'them-V',
        maybeUrl: Option.some(held),
      }),
    )
  })
})

describe('next match', () => {
  const area = Option.getOrThrow(
    Array.findFirst(FIXTURE_CLASSIFIERS, ({ id }) => id === 'area'),
  )

  const ventas = ClassifierFilter.ofAnswer(area.id, 'ventas')

  const nothing = ClassifierFilter.ofAnswer(area.id, 'soporte')

  const verdictFor = (message: ChatMessage, probability: number): Verdict => ({
    chatJid: CHAT,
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

  const messages = Array.makeBy(5, index => theirs(`m${index + 1}`, index * 60))

  const PROBABILITIES = [0.9, 0.2, 0.7, 0.1, 0.8]

  const withVerdicts = modifyFields(
    withThread(messages, OlderMessages.Exhausted()),
    {
      verdicts: () =>
        Object.fromEntries(
          Array.zipWith(messages, PROBABILITIES, (message, probability) => [
            idOf(message.key),
            [verdictFor(message, probability)],
          ]),
        ),
    },
  )

  const clickNext = message(Message.ClickedNextMatch({ filters: [ventas] }))

  const wentTo = (id: string) =>
    model((current: Model) => {
      expect(current.maybeMatchId).toEqual(Option.some(`them-${id}`))
    })

  test('goes to the newest match first and scrolls the list to it', () => {
    story(
      update,
      given(withVerdicts),
      clickNext,
      wentTo('m5'),
      Command.expectHas(ApplyScroll),
      scrolledOnce,
    )
  })

  test('steps back through the matches, wrapping to the newest after the oldest', () => {
    story(
      update,
      given(withVerdicts),
      clickNext,
      wentTo('m5'),
      scrolledOnce,
      clickNext,
      wentTo('m3'),
      scrolledOnce,
      clickNext,
      wentTo('m1'),
      scrolledOnce,
      clickNext,
      wentTo('m5'),
      scrolledOnce,
    )
  })

  test('does nothing when no message matches', () => {
    story(
      update,
      given(withVerdicts),
      message(Message.ClickedNextMatch({ filters: [nothing] })),
      Command.expectNone(),
      model(current => {
        expect(current.maybeMatchId).toEqual(Option.none())
      }),
    )
  })

  test('starts again at the newest when the current match no longer matches', () => {
    story(
      update,
      given(
        modifyFields(withVerdicts, {
          maybeMatchId: () => Option.some('them-m2'),
        }),
      ),
      clickNext,
      wentTo('m5'),
      scrolledOnce,
    )
  })

  test('leaves out the messages of mine', () => {
    const own = mine('m6', 6 * 60)

    story(
      update,
      given(
        modifyFields(
          withThread([...messages, own], OlderMessages.Exhausted()),
          {
            verdicts: () => ({
              ...withVerdicts.verdicts,
              [idOf(own.key)]: [verdictFor(own, 0.99)],
            }),
          },
        ),
      ),
      clickNext,
      wentTo('m5'),
      scrolledOnce,
    )
  })

  describe('the hover cards of the chips', () => {
    const KEY = 'them-m1/area'

    const focusedChip = (chipId: string) =>
      message(
        Message.GotChipCardMessage({
          chipId,
          message: HoverCard.Message.GotHoverIntentMessage({
            message: HoverIntent.Message.FocusedTrigger(),
          }),
        }),
      )

    const settled = Command.resolveAll(
      [
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ],
      [
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 1 }),
      ],
    )

    test('are made on first use under the chip key', () => {
      story(
        update,
        given(withVerdicts),
        model(current => {
          expect(current.chipCards).toEqual({})
        }),
        focusedChip(KEY),
        settled,
        model(current => {
          expect(Object.keys(current.chipCards)).toEqual([KEY])
          expect(current.chipCards[KEY]?.id).toBe(`chip-card-${KEY}`)
          expect(current.chipCards[KEY]?.hoverIntent.isOpen).toBe(true)
        }),
      )
    })

    test('are kept apart for the chips of two classifiers, whatever their answers', () => {
      const OTHER_KEY = 'them-m1/urgent'

      story(
        update,
        given(withVerdicts),
        focusedChip(KEY),
        settled,
        model(current => {
          expect(Object.keys(current.chipCards)).toEqual([KEY])
        }),
        focusedChip(OTHER_KEY),
        settled,
        model(current => {
          expect(Object.keys(current.chipCards)).toEqual([KEY, OTHER_KEY])
          expect(current.chipCards[KEY]?.id).not.toBe(
            current.chipCards[OTHER_KEY]?.id,
          )
        }),
      )
    })
  })
})

describe('going to a message the address names', () => {
  const completedPage = (
    maybeBefore: Option.Option<number>,
    messages: ReadonlyArray<ChatMessage>,
  ) =>
    Message.CompletedLoadMessages({
      chatJid: CHAT,
      chatJids: [CHAT],
      maybeBefore,
      messages,
      verdicts: [],
    })

  const listMessage = (message_: VirtualList.Message) =>
    message(Message.GotListMessage({ message: message_ }))

  const measured = listMessage(
    VirtualList.Message.ResizedContainer({
      containerWidth: 400,
      containerHeight: 600,
    }),
  )

  const readerScrolled = listMessage(
    VirtualList.Message.ObservedContainerScroll({
      scrollTop: 1000,
      scrollHeight: 2000,
      containerHeight: 600,
      anchor: { _tag: 'None' },
    }),
  )

  const scrollFinished = (
    version: number,
    outcome: 'Applied' | 'Skipped' = 'Applied',
  ) =>
    listMessage(
      VirtualList.Message.CompletedApplyScroll({
        version,
        outcome:
          outcome === 'Applied'
            ? {
                _tag: 'Applied',
                scrollTop: 500,
                scrollHeight: 2000,
                containerHeight: 600,
                anchor: { _tag: 'None' },
              }
            : { _tag: 'Skipped' },
      }),
    )

  const measuredThread = (
    messages: ReadonlyArray<ChatMessage>,
    older: OlderMessages,
  ): Model =>
    modifyFields(withThread(messages, older), {
      list: list =>
        VirtualList.update(
          list,
          VirtualList.Message.ResizedContainer({
            containerWidth: 400,
            containerHeight: 600,
          }),
        ).model,
    })

  const scrollingTo = (messageId: string) =>
    model((current: Model) => {
      expect(current.maybeMatchId).toEqual(Option.some(messageId))
      expect(current.maybeJumpId).toEqual(Option.some(messageId))
      expect(current.list.pendingScroll).toMatchObject({
        _tag: 'Pending',
        request: { target: { _tag: 'Key', key: messageId } },
      })
    })

  const jumpEnded = model((current: Model) => {
    expect(current.maybeJumpId).toEqual(Option.none())
  })

  test('scrolls to a message that is already loaded and marks it, and is done when the list is', () => {
    const start = measuredThread(
      [theirs('a', 0), theirs('b', 60)],
      OlderMessages.Available(),
    )
    const jumped = goToMessage(start, 'them-a')

    expect(jumped.commands?.map(({ name }) => name)).toEqual(['ApplyScroll'])
    expect(jumped.model.thread.older).toEqual(OlderMessages.Available())

    story(
      update,
      given(jumped.model),
      scrollingTo('them-a'),
      scrollFinished(jumped.model.list.pendingScrollVersion),
      jumpEnded,
      model(current => {
        expect(current.maybeMatchId).toEqual(Option.some('them-a'))
        expect(current.list.pendingScroll).toEqual({ _tag: 'Idle' })
      }),
    )
  })

  test('asks again when a scroll event still on its way cancels the scroll', () => {
    const start = measuredThread(
      [theirs('a', 0), theirs('b', 60)],
      OlderMessages.Available(),
    )
    const jumped = goToMessage(start, 'them-a')

    story(
      update,
      given(jumped.model),
      readerScrolled,
      scrollingTo('them-a'),
      Command.expectHas(ApplyScroll),
      scrolledOnce,
      model(current => {
        expect(current.list.pendingScrollVersion).toBe(
          jumped.model.list.pendingScrollVersion + 2,
        )
      }),
    )
  })

  test('ignores the end of a scroll it no longer waits for', () => {
    const start = measuredThread(
      [theirs('a', 0), theirs('b', 60)],
      OlderMessages.Available(),
    )
    const jumped = goToMessage(start, 'them-a')

    story(
      update,
      given(jumped.model),
      scrollFinished(jumped.model.list.pendingScrollVersion - 1),
      scrollingTo('them-a'),
      Command.expectNone(),
    )
  })

  test('gives up on a scroll the list skips, rather than asking for ever', () => {
    const start = measuredThread(
      [theirs('a', 0), theirs('b', 60)],
      OlderMessages.Available(),
    )
    const jumped = goToMessage(start, 'them-a')

    story(
      update,
      given(jumped.model),
      scrollFinished(jumped.model.list.pendingScrollVersion, 'Skipped'),
      jumpEnded,
      Command.expectNone(),
    )
  })

  test('reads page after page until the message is loaded, then goes to it', () => {
    const newest = pageOf('new', 10_000, PAGE_SIZE)
    const middle = pageOf('mid', 5_000, PAGE_SIZE)
    const oldest = pageOf('old', 1_000, 3)
    const start = modifyFields(measuredThread([], OlderMessages.Available()), {
      thread: completeHistory,
    })

    story(
      update,
      given(goToMessage(start, 'them-old1').model),
      message(completedPage(Option.none(), newest)),
      model(current => {
        expect(current.maybeMatchId).toEqual(Option.none())
        expect(current.maybeJumpId).toEqual(Option.some('them-old1'))
        expect(current.thread.older).toEqual(OlderMessages.Loading())
      }),
      Command.expectHas(LoadMessages),
      Command.resolve(
        LoadMessages,
        completedPage(
          Option.some(BASE_SECONDS + 10_000 - (PAGE_SIZE - 1)),
          middle,
        ),
      ),
      model(current => {
        expect(current.maybeJumpId).toEqual(Option.some('them-old1'))
        expect(current.thread.older).toEqual(OlderMessages.Loading())
      }),
      Command.resolve(
        LoadMessages,
        completedPage(
          Option.some(BASE_SECONDS + 5_000 - (PAGE_SIZE - 1)),
          oldest,
        ),
      ),
      scrollingTo('them-old1'),
      Command.resolveAll(
        [ApplyScroll, scrolled],
        [ApplyScroll, scrolled],
        [ApplyScroll, scrolled],
        [ApplyScroll, scrolled],
      ),
    )
  })

  test('waits for the first page of a thread the store has not read yet', () => {
    const start = goToMessage(init(CHAT, [], true), 'them-a')

    expect(start.model.maybeJumpId).toEqual(Option.some('them-a'))
    expect(start.commands ?? []).toEqual([])

    const loading = ensureLoaded(start.model)

    expect(loading.commands?.map(({ name }) => name)).toEqual(['LoadMessages'])
    story(
      update,
      given(loading.model),
      message(completedPage(Option.none(), [theirs('a', 0)])),
      model(current => {
        expect(current.maybeJumpId).toEqual(Option.some('them-a'))
        expect(current.maybeMatchId).toEqual(Option.none())
      }),
      Command.expectHas(ApplyScroll),
      scrolledOnce,
    )
  })

  test('waits for the list to measure itself: a scroll asked before then is lost', () => {
    const start = goToMessage(boot(CHAT, [], true).model, 'them-a')

    story(
      update,
      given(start.model),
      message(completedPage(Option.none(), [theirs('a', 0)])),
      model(current => {
        expect(current.maybeMatchId).toEqual(Option.none())
        expect(current.maybeJumpId).toEqual(Option.some('them-a'))
      }),
      scrolledOnce,
      measured,
      scrollingTo('them-a'),
      Command.resolveAll([ApplyScroll, scrolled], [ApplyScroll, scrolled]),
    )
  })

  test('gives up without asking the phone when the store holds no more', () => {
    const start = goToMessage(boot(CHAT, [], true).model, 'them-gone')

    story(
      update,
      given(start.model),
      message(completedPage(Option.none(), [theirs('a', 0)])),
      model(current => {
        expect(current.maybeJumpId).toEqual(Option.none())
        expect(current.maybeMatchId).toEqual(Option.none())
        expect(current.thread.older).toEqual(OlderMessages.Exhausted())
      }),
      Command.expectHas(ApplyScroll),
      scrolledOnce,
    )
  })

  test('moves on to the next message the address names', () => {
    const start = measuredThread(
      [theirs('a', 0), theirs('b', 60)],
      OlderMessages.Available(),
    )
    const first = goToMessage(start, 'them-a')
    const second = goToMessage(first.model, 'them-b')

    expect(second.model.maybeMatchId).toEqual(Option.some('them-b'))
    expect(second.model.maybeJumpId).toEqual(Option.some('them-b'))
  })
})

describe('using a message as a test example', () => {
  const [area, urgent] = FIXTURE_CLASSIFIERS
  const classifier = Option.getOrThrow(Option.fromNullishOr(area))
  const yesNo = Option.getOrThrow(Option.fromNullishOr(urgent))

  const TEXT = 'Quiero un presupuesto'

  const CONTEXT = 'You: Hola\nAna: ¿En qué te ayudo?'

  const clickUseAsTest = message(
    Message.ClickedUseAsTest({
      messageId: 'them-m1',
      text: TEXT,
      context: CONTEXT,
    }),
  )

  const showTestDialog = Dialog.ShowDialog({
    id: 'chat-test-dialog',
    focusSelector: '[data-foldkit-dialog-initial-focus]',
  })

  const settledOpening = Command.resolveAll(
    [Dialog.ShowDialog, Dialog.Message.SucceededShowDialog()],
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
    [
      Animation.WaitForAnimationSettled,
      Animation.Message.EndedAnimation({ generation: 1 }),
    ],
  )

  const settledClosing = Command.resolveAll(
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 2 }),
    ],
    [
      Animation.WaitForAnimationSettled,
      Animation.Message.EndedAnimation({ generation: 2 }),
    ],
    [Dialog.CloseDialog, Dialog.Message.CompletedCloseDialog()],
  )

  const toDialog = (dialogMessage: Dialog.Message): Message =>
    Message.GotTestDialogMessage({ message: dialogMessage })

  const opened = (): Model =>
    update(
      init(CHAT),
      Message.ClickedUseAsTest({
        messageId: 'them-m1',
        text: TEXT,
        context: CONTEXT,
      }),
    ).model

  const choosing = (): Model =>
    update(
      opened(),
      Message.SelectedTestClassifier({
        maybeClassifier: Option.some(classifier),
      }),
    ).model

  const draftOf = (current: Model) => Option.getOrThrow(current.maybeTestDraft)

  test('starts without a draft and with the dialog closed', () => {
    const initial = init(CHAT)

    expect(initial.maybeTestDraft).toEqual(Option.none())
    expect(initial.testDialog.id).toBe('chat-test-dialog')
    expect(initial.testDialog.isOpen).toBe(false)
  })

  test('ClickedUseAsTest opens the dialog on a draft of the message with nothing chosen', () => {
    story(
      update,
      given(init(CHAT)),
      clickUseAsTest,
      model(current => {
        expect(current.testDialog.isOpen).toBe(true)
        expect(current.maybeTestDraft).toEqual(
          Option.some({
            messageId: 'them-m1',
            text: TEXT,
            context: CONTEXT,
            maybeClassifier: Option.none(),
            targetKey: '',
            save: TestSave.Idle(),
            isContextOpen: false,
          }),
        )
      }),
      Command.expectHas(showTestDialog),
      settledOpening,
    )
  })

  test('SelectedTestClassifier picks the classifier and its first answer', () => {
    story(
      update,
      given(opened()),
      message(
        Message.SelectedTestClassifier({
          maybeClassifier: Option.some(classifier),
        }),
      ),
      model(current => {
        expect(draftOf(current).maybeClassifier).toEqual(
          Option.some(classifier),
        )
        expect(draftOf(current).targetKey).toBe('label:contabilidad')
      }),
      Command.expectNone(),
    )
  })

  test('SelectedTestClassifier takes the first answer of a yes or no question', () => {
    story(
      update,
      given(opened()),
      message(
        Message.SelectedTestClassifier({ maybeClassifier: Option.some(yesNo) }),
      ),
      model(current => {
        expect(draftOf(current).targetKey).toBe('label:yes')
      }),
    )
  })

  test('SelectedTestClassifier with none clears the classifier and the answer', () => {
    story(
      update,
      given(choosing()),
      message(
        Message.SelectedTestClassifier({ maybeClassifier: Option.none() }),
      ),
      model(current => {
        expect(draftOf(current).maybeClassifier).toEqual(Option.none())
        expect(draftOf(current).targetKey).toBe('')
      }),
    )
  })

  test('SelectedTestTarget picks another answer', () => {
    story(
      update,
      given(choosing()),
      message(Message.SelectedTestTarget({ key: 'label:ventas' })),
      model(current => {
        expect(draftOf(current).targetKey).toBe('label:ventas')
        expect(draftOf(current).maybeClassifier).toEqual(
          Option.some(classifier),
        )
      }),
    )
  })

  test('ToggledTestContext opens and closes the earlier messages', () => {
    story(
      update,
      given(opened()),
      message(Message.ToggledTestContext({ isOpen: true })),
      model(current => {
        expect(draftOf(current).isContextOpen).toBe(true)
      }),
      message(Message.ToggledTestContext({ isOpen: false })),
      model(current => {
        expect(draftOf(current).isContextOpen).toBe(false)
      }),
    )
  })

  test('ClickedSaveTest without a classifier does nothing', () => {
    story(
      update,
      given(opened()),
      message(Message.ClickedSaveTest()),
      model(current => {
        expect(draftOf(current).save).toEqual(TestSave.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('ClickedSaveTest without a draft does nothing', () => {
    story(
      update,
      given(init(CHAT)),
      message(Message.ClickedSaveTest()),
      Command.expectNone(),
    )
  })

  test('ClickedSaveTest with a classifier starts saving and issues SaveTest', () => {
    const chosen = choosing()

    story(
      update,
      given(chosen),
      message(Message.ClickedSaveTest()),
      model(current => {
        expect(draftOf(current).save).toEqual(TestSave.Saving())
      }),
      Command.expectHas(SaveTest({ classifier, draft: draftOf(chosen) })),
      Command.resolve(
        SaveTest,
        Message.FailedSaveTest({ reason: 'disk full' }),
      ),
    )
  })

  test('ClickedSaveTest while saving does nothing more', () => {
    story(
      update,
      given(
        modifyFields(choosing(), {
          maybeTestDraft: draft =>
            Option.map(draft, current =>
              modifyFields(current, { save: () => TestSave.Saving() }),
            ),
        }),
      ),
      message(Message.ClickedSaveTest()),
      Command.expectNone(),
    )
  })

  test('ClickedSaveTest without an answer chosen does nothing', () => {
    story(
      update,
      given(
        modifyFields(choosing(), {
          maybeTestDraft: draft =>
            Option.map(draft, current =>
              modifyFields(current, { targetKey: () => '' }),
            ),
        }),
      ),
      message(Message.ClickedSaveTest()),
      Command.expectNone(),
    )
  })

  const savedTest = ClassifierTest.make({
    id: 'test-1',
    classifierId: classifier.id,
    text: TEXT,
    context: CONTEXT,
    expected: ClassifierFilter.Target.Label({ label: 'contabilidad' }),
    source: 'FromChat',
    createdAt: BASE_SECONDS,
  })

  test('CompletedSaveTest marks the draft saved under its classifier', () => {
    story(
      update,
      given(choosing()),
      message(Message.ClickedSaveTest()),
      Command.resolve(SaveTest, Message.CompletedSaveTest({ test: savedTest })),
      model(current => {
        expect(draftOf(current).save).toEqual(TestSave.Saved({ classifier }))
      }),
    )
  })

  test('FailedSaveTest says why and lets the person try again', () => {
    story(
      update,
      given(choosing()),
      message(Message.ClickedSaveTest()),
      Command.resolve(
        SaveTest,
        Message.FailedSaveTest({ reason: 'disk full' }),
      ),
      model(current => {
        expect(draftOf(current).save).toEqual(
          TestSave.Failed({ reason: 'disk full' }),
        )
      }),
      message(Message.ClickedSaveTest()),
      model(current => {
        expect(draftOf(current).save).toEqual(TestSave.Saving())
      }),
      Command.resolve(
        SaveTest,
        Message.FailedSaveTest({ reason: 'disk full' }),
      ),
    )
  })

  test('a result with no draft open changes nothing', () => {
    story(
      update,
      given(init(CHAT)),
      message(Message.CompletedSaveTest({ test: savedTest })),
      message(Message.FailedSaveTest({ reason: 'disk full' })),
      model(current => {
        expect(current.maybeTestDraft).toEqual(Option.none())
      }),
      Command.expectNone(),
    )
  })

  test('closing the dialog clears the draft', () => {
    story(
      update,
      given(choosing()),
      message(toDialog(Dialog.Message.RequestedClose())),
      model(current => {
        expect(current.testDialog.isOpen).toBe(false)
        expect(current.maybeTestDraft).toEqual(Option.none())
      }),
      settledClosing,
    )
  })

  describe('SaveTest', () => {
    const makeDatabase = Effect.gen(function* () {
      const context = yield* Layer.build(
        Layer.mergeAll(
          AuthStore.layerMemory,
          MessageStore.layerMemory,
          ChatStore.layerMemory,
          ClassificationStore.layerMemory,
          SettingsStore.layerMemory,
        ),
      )

      return {
        auth: Context.get(context, AuthStore),
        messages: Context.get(context, MessageStore),
        chats: Context.get(context, ChatStore),
        classification: Context.get(context, ClassificationStore),
        settings: Context.get(context, SettingsStore),
        link: Link.Unlinked(),
      }
    })

    const draft = (targetKey: string) =>
      modifyFields(draftOf(choosing()), { targetKey: () => targetKey })

    test('stores the message and its context as a case taken from the chat', async () => {
      const { result, tests } = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          const outcome = yield* SaveTest({
            classifier,
            draft: draft('label:ventas'),
          }).effect.pipe(
            Effect.provideService(
              Database._tag,
              Ref.makeUnsafe(Option.some(database)),
            ),
          )

          return {
            result: outcome,
            tests: yield* database.classification.tests,
          }
        }).pipe(Effect.scoped),
      )

      expect(tests).toHaveLength(1)
      expect(result).toEqual(Message.CompletedSaveTest({ test: tests[0]! }))
      expect(tests[0]).toMatchObject({
        classifierId: 'area',
        text: TEXT,
        context: CONTEXT,
        expected: ClassifierFilter.Target.Label({ label: 'ventas' }),
        source: 'FromChat',
        maybeOutcome: Option.none(),
      })
      expect(tests[0]?.id).toMatch(/\S+/)
      expect(Number.isInteger(tests[0]?.createdAt)).toBe(true)
    })

    test('fails when the answer is not one the classifier offers', async () => {
      const { result, tests } = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          const outcome = yield* SaveTest({
            classifier,
            draft: draft('label:nope'),
          }).effect.pipe(
            Effect.provideService(
              Database._tag,
              Ref.makeUnsafe(Option.some(database)),
            ),
          )

          return {
            result: outcome,
            tests: yield* database.classification.tests,
          }
        }).pipe(Effect.scoped),
      )

      expect(result._tag).toBe('FailedSaveTest')
      expect(tests).toEqual([])
    })

    test('says the chats are not open yet without a database', async () => {
      const result = await Effect.runPromise(
        SaveTest({ classifier, draft: draft('label:ventas') }).effect.pipe(
          Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
        ),
      )

      expect(result).toEqual(
        Message.FailedSaveTest({ reason: 'The chats are not open yet' }),
      )
    })
  })
})
