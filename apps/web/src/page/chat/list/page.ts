import {
  Array,
  Effect,
  Match,
  Option,
  Record,
  Schema,
  String,
  pipe,
} from 'effect'
import { Command, Dom, Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import {
  Avatar,
  Badge,
  Button,
  Empty,
  Icon,
  InputGroup,
  Item,
  Progress,
  Toggle,
  VirtualList,
  cn,
} from '@robotina/ui'

import * as Chat from '../../../domain/chat'
import * as ChatFilter from '../../../domain/chatFilter'
import type { ChatJid } from '../../../domain/chatJid'
import * as ChatMessage from '../../../domain/chatMessage'
import * as Directory from '../../../domain/directory'
import * as MessageTime from '../../../domain/messageTime'
import { chatThreadRouter } from '../../../route'

/**
 * The chat list: the column WhatsApp Web shows on the left. A search field,
 * the filter chips, and one row per chat, newest activity first with the
 * pinned ones on top. A row is a link to the chat's address, so which chat
 * is open lives in the URL.
 */

// MODEL

export const Model = Schema.Struct({
  query: Schema.String,
  filter: ChatFilter.ChatFilter,
})
export type Model = typeof Model.Type

export const init = (): Model => ({ query: '', filter: 'All' })

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedQuery: { value: Schema.String },
  ClickedClearQuery: {},
  SelectedFilter: { filter: ChatFilter.ChatFilter },
  CompletedFocusSearch: {},
})
export type Message = typeof Message.Type

// COMMAND

const SEARCH_INPUT_ID = 'chat-list-search'

const SYNC_PROGRESS_ID = 'chat-list-sync'

export const FocusSearch = Command.define('FocusSearch', {
  messages: [Message.CompletedFocusSearch],
  execute: Dom.focus(`#${SEARCH_INPUT_ID}`).pipe(
    Effect.ignore,
    Effect.as(Message.CompletedFocusSearch()),
  ),
})

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedQuery: ({ value }) => ({
      model: modifyFields(model, { query: () => value }),
    }),

    ClickedClearQuery: () => ({
      model: modifyFields(model, { query: () => '' }),
      commands: [FocusSearch()],
    }),

    SelectedFilter: ({ filter }) => ({
      model: modifyFields(model, { filter: () => filter }),
    }),

    CompletedFocusSearch: () => ({ model }),
  })

/** Moves the keyboard focus into the search field. */
export const focusSearch = (model: Model): Update.Return<Model, Message> => ({
  model,
  commands: [FocusSearch()],
})

// VIEW

export type ViewInputs = Readonly<{
  directory: Directory.Directory
  maybeSelectedJid: Option.Option<ChatJid>
  nowSeconds: number
  maybeSyncProgress: Option.Option<number>
}>

const WHITESPACE = /\s+/

const LETTER = /\p{L}/u

const maybePreviewOf = (chat: Chat.Chat): Option.Option<string> =>
  Option.map(chat.maybeLastMessage, last =>
    ChatMessage.previewText(last.content),
  )

const visibleChats = (
  model: Model,
  directory: Directory.Directory,
): ReadonlyArray<Chat.Chat> =>
  pipe(
    Directory.sortedChats(directory),
    Array.filter(
      chat =>
        ChatFilter.matches(model.filter, chat) &&
        ChatFilter.matchesQuery(
          model.query,
          Directory.chatName(directory, chat),
          maybePreviewOf(chat),
        ),
    ),
  )

const firstLetter = (word: string): Option.Option<string> =>
  pipe(word, String.match(LETTER), Option.flatMap(Array.head))

const initialsOf = (name: string): string =>
  pipe(
    name,
    String.split(WHITESPACE),
    Array.map(firstLetter),
    Array.getSomes,
    Array.take(2),
    Array.join(''),
    String.toUpperCase,
  )

const avatarFallback = (
  kind: Chat.Chat['kind'],
  name: string,
): ReadonlyArray<Html | string> =>
  Match.value(kind).pipe(
    Match.withReturnType<ReadonlyArray<Html | string>>(),
    Match.when('Group', () => [Icon.users('size-4')]),
    Match.whenOr('Broadcast', 'Newsletter', () => [
      Icon.messageSquare('size-4'),
    ]),
    Match.whenOr('Person', 'Bot', () => {
      const initials = initialsOf(name)

      return String.isEmpty(initials) ? [Icon.user('size-4')] : [initials]
    }),
    Match.exhaustive,
  )

const avatarOf = (
  chat: Chat.Chat,
  name: string,
  h: HtmlBuilder<Message>,
): Html =>
  Avatar.view(
    {
      alt: name,
      maybeSrc: Option.none(),
      fallback: avatarFallback(chat.kind, name),
    },
    h,
  )

const statusLabel = (status: ChatMessage.DeliveryStatus): string =>
  Match.value(status).pipe(
    Match.withReturnType<string>(),
    Match.when('Error', () => 'Not sent'),
    Match.when('Pending', () => 'Sending'),
    Match.when('Sent', () => 'Sent'),
    Match.when('Delivered', () => 'Delivered'),
    Match.when('Read', () => 'Read'),
    Match.when('Played', () => 'Played'),
    Match.exhaustive,
  )

const statusIcon = (status: ChatMessage.DeliveryStatus): Html =>
  Match.value(status).pipe(
    Match.withReturnType<Html>(),
    Match.whenOr('Sent', 'Pending', () => Icon.check('size-3.5')),
    Match.when('Delivered', () => Icon.checkCheck('size-3.5')),
    Match.whenOr('Read', 'Played', () =>
      Icon.checkCheck('size-3.5 text-brand'),
    ),
    Match.when('Error', () => Icon.circleX('size-3.5 text-destructive')),
    Match.exhaustive,
  )

const statusTicks = (
  status: ChatMessage.DeliveryStatus,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [h.Class('mr-1 inline-flex items-center align-text-bottom')],
    [statusIcon(status), h.span([h.Class('sr-only')], [statusLabel(status)])],
  )

const previewPrefix = (
  directory: Directory.Directory,
  chat: Chat.Chat,
  last: Chat.LastMessage,
): string => {
  if (last.isFromMe) {
    return 'You: '
  }

  return chat.kind === 'Group'
    ? Option.match(last.maybeSender, {
        onNone: () => '',
        onSome: sender =>
          `${Directory.senderName(directory, sender, Option.none())}: `,
      })
    : ''
}

const previewLine = (
  directory: Directory.Directory,
  chat: Chat.Chat,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html | string> =>
  Option.match(chat.maybeLastMessage, {
    onNone: () => ['No messages yet'],
    onSome: last => [
      ...(last.isFromMe ? [statusTicks(last.status, h)] : []),
      `${previewPrefix(directory, chat, last)}${ChatMessage.previewText(last.content)}`,
    ],
  })

const timeLabel = (
  chat: Chat.Chat,
  nowSeconds: number,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(chat.maybeLastMessage, {
    onNone: () => h.empty,
    onSome: last =>
      h.span(
        [
          h.Class(
            cn(
              'text-[0.625rem] tabular-nums',
              chat.unreadCount > 0 ? 'text-brand' : 'text-muted-foreground',
            ),
          ),
        ],
        [MessageTime.listLabel(last.timestamp, nowSeconds)],
      ),
  })

const unreadBadge = (
  chat: Chat.Chat,
  isMuted: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  Badge.view(
    {
      variant: isMuted ? 'secondary' : 'default',
      children: [
        `${chat.unreadCount}`,
        h.span([h.Class('sr-only')], [' unread']),
      ],
    },
    h,
  )

const indicator = (icon: Html, label: string, h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.Class('inline-flex items-center')],
    [icon, h.span([h.Class('sr-only')], [label])],
  )

const indicatorLine = (
  chat: Chat.Chat,
  nowSeconds: number,
  h: HtmlBuilder<Message>,
): Html => {
  const isMuted = Chat.isMuted(chat.mute, nowSeconds)

  const indicators = [
    ...(Chat.isPinned(chat)
      ? [indicator(Icon.pin('size-3 text-muted-foreground'), 'Pinned', h)]
      : []),
    ...(isMuted
      ? [indicator(Icon.bellOff('size-3 text-muted-foreground'), 'Muted', h)]
      : []),
    ...(chat.unreadCount > 0 ? [unreadBadge(chat, isMuted, h)] : []),
  ]

  return Array.match(indicators, {
    onEmpty: () => h.empty,
    onNonEmpty: items => h.span([h.Class('flex items-center gap-1')], items),
  })
}

const chatRow = (
  chat: Chat.Chat,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const name = Directory.chatName(inputs.directory, chat)
  const isSelected = Option.exists(
    inputs.maybeSelectedJid,
    selectedJid => selectedJid === chat.jid,
  )
  const hasUnread = chat.unreadCount > 0

  return h.keyed('div')(
    chat.jid,
    [h.Role('listitem'), h.Class('shrink-0')],
    [
      Item.view(
        {
          href: chatThreadRouter({ jid: chat.jid }),
          size: 'sm',
          className: 'flex-nowrap data-selected:bg-muted',
          attributes: isSelected
            ? [h.AriaCurrent('page'), h.DataAttribute('selected', '')]
            : [],
          children: [
            Item.media({ children: [avatarOf(chat, name, h)] }, h),
            Item.content(
              {
                className: 'min-w-0',
                children: [
                  Item.title(
                    {
                      className: cn(
                        'max-w-full',
                        hasUnread ? 'font-semibold' : undefined,
                      ),
                      children: [h.span([h.Class('min-w-0 truncate')], [name])],
                    },
                    h,
                  ),
                  Item.description(
                    {
                      className: 'line-clamp-1',
                      children: previewLine(inputs.directory, chat, h),
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            Item.actions(
              {
                className: 'shrink-0 flex-col items-end gap-1',
                children: [
                  timeLabel(chat, inputs.nowSeconds, h),
                  indicatorLine(chat, inputs.nowSeconds, h),
                ],
              },
              h,
            ),
          ],
        },
        h,
      ),
    ],
  )
}

const chatRows = (
  chats: ReadonlyArray<Chat.Chat>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.Role('list'),
      h.AriaLabel('Chats'),
      h.Class(
        VirtualList.className({
          className:
            'flex min-h-0 flex-1 flex-col gap-0.5 rounded-none p-1 ring-0',
        }),
      ),
    ],
    Array.map(chats, chat => chatRow(chat, inputs, h)),
  )

const clearSearchButton = (model: Model, h: HtmlBuilder<Message>): Html =>
  String.isEmpty(model.query)
    ? h.empty
    : Empty.content(
        {
          children: [
            Button.view(
              {
                variant: 'link',
                onClick: Message.ClickedClearQuery(),
                children: ['Clear search'],
              },
              h,
            ),
          ],
        },
        h,
      )

const noMatchesState = (model: Model, h: HtmlBuilder<Message>): Html =>
  Empty.view(
    {
      children: [
        Empty.header(
          {
            children: [
              Empty.media({ variant: 'icon', children: [Icon.search('')] }, h),
              Empty.title({ children: ['No chats match'] }, h),
              Empty.description(
                { children: ['Try another filter or search.'] },
                h,
              ),
            ],
          },
          h,
        ),
        clearSearchButton(model, h),
      ],
    },
    h,
  )

const emptyDirectoryState = (h: HtmlBuilder<Message>): Html =>
  Empty.view(
    {
      children: [
        Empty.header(
          {
            children: [
              Empty.media(
                { variant: 'icon', children: [Icon.messageCircle('')] },
                h,
              ),
              Empty.title({ children: ['Your chats will appear here'] }, h),
              Empty.description(
                {
                  children: [
                    'Once your phone has sent them. This can take a minute after linking.',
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
  )

const emptyState = (
  model: Model,
  directory: Directory.Directory,
  h: HtmlBuilder<Message>,
): Html =>
  Record.isEmptyReadonlyRecord(directory.chats)
    ? emptyDirectoryState(h)
    : noMatchesState(model, h)

const chatBody = (
  model: Model,
  chats: ReadonlyArray<Chat.Chat>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(chats, {
    onEmpty: () => emptyState(model, inputs.directory, h),
    onNonEmpty: rows => chatRows(rows, inputs, h),
  })

const header = (chatCount: number, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-baseline gap-2')],
    [
      h.h2([h.Class('text-sm font-medium')], ['Chats']),
      h.span(
        [h.Class('text-xs text-muted-foreground tabular-nums')],
        [`${chatCount}`, h.span([h.Class('sr-only')], [' chats'])],
      ),
    ],
  )

const clearQueryAddon = (query: string, h: HtmlBuilder<Message>) =>
  String.isEmpty(query)
    ? {}
    : {
        inlineEnd: [
          InputGroup.button(
            {
              size: 'icon-xs',
              onClick: Message.ClickedClearQuery(),
              attributes: [h.AriaLabel('Clear the search')],
              children: [Icon.x('')],
            },
            h,
          ),
        ],
      }

const searchField = (model: Model, h: HtmlBuilder<Message>): Html =>
  InputGroup.view(
    {
      id: SEARCH_INPUT_ID,
      type: 'search',
      value: model.query,
      onInput: value => Message.UpdatedQuery({ value }),
      placeholder: 'Search chats',
      label: [h.span([h.Class('sr-only')], ['Search chats'])],
      className: 'gap-0',
      inputClassName: '[&::-webkit-search-cancel-button]:appearance-none',
      inlineStart: [Icon.search('')],
      ...clearQueryAddon(model.query, h),
    },
    h,
  )

const filterChips = (model: Model, h: HtmlBuilder<Message>): Html =>
  Toggle.group(
    {
      ariaLabel: 'Filter chats',
      spacing: 1,
      variant: 'outline',
      size: 'sm',
      className: 'flex-wrap',
      children: Array.map(ChatFilter.CHAT_FILTERS, filter =>
        Toggle.view(
          {
            isPressed: model.filter === filter,
            onToggle: () => Message.SelectedFilter({ filter }),
            variant: 'outline',
            size: 'sm',
            children: [ChatFilter.label(filter)],
          },
          h,
        ),
      ),
    },
    h,
  )

const syncProgress = (
  maybeSyncProgress: Option.Option<number>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeSyncProgress, {
    onNone: () => h.empty,
    onSome: percentage =>
      Progress.view(
        {
          id: SYNC_PROGRESS_ID,
          value: percentage,
          max: 100,
          label: ['Syncing your chats'],
          valueLabel: [`${percentage}%`],
        },
        h,
      ),
  })

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) => {
    const chats = visibleChats(model, inputs.directory)

    return h.div(
      [h.Class('flex h-full min-h-0 flex-col')],
      [
        h.div(
          [h.Class('flex flex-col gap-3 p-3')],
          [
            header(chats.length, h),
            searchField(model, h),
            filterChips(model, h),
            syncProgress(inputs.maybeSyncProgress, h),
          ],
        ),
        chatBody(model, chats, inputs, h),
      ],
    )
  },
)
