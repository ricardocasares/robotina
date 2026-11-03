import { Array, Context, Effect, Layer, Option, Ref, Schema } from 'effect'
import { Command as FoldkitCommand } from 'foldkit'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { VirtualList } from '@robotina/ui'
import { AuthStore, MessageStore } from '@robotina/whatsapp'
import type { MessageKey, StoredMessage } from '@robotina/whatsapp'

import { decode } from '../../../domain/chatJid'
import type { ChatJid } from '../../../domain/chatJid'
import {
  type ChatMessage,
  MessageContent,
  fromStored,
} from '../../../domain/chatMessage'
import { Link } from '../../../domain/session'
import {
  OlderMessages,
  PAGE_SIZE,
  completeHistory,
} from '../../../domain/thread'
import { ChatStore } from '../../../whatsapp/chatStore'
import { Database } from '../../../whatsapp/database'
import { Session } from '../../../whatsapp/session'
import {
  LoadMessages,
  Message,
  type Model,
  RequestHistory,
  SendState,
  SendText,
  WaitForHistoryAnswer,
  applyStatus,
  boot,
  ensureLoaded,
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
) => Message.CompletedLoadMessages({ chatJid, chatJids, maybeBefore, messages })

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
      ),
    )

    return {
      auth: Context.get(context, AuthStore),
      messages: Context.get(context, MessageStore),
      chats: Context.get(context, ChatStore),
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

  const PHONE_DID_NOT_ANSWER = 'Your phone did not answer. Try again.'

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
