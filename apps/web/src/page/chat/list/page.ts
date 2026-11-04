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
import { Command, Dom, Submodel, Subscription, Update } from 'foldkit'
import { type Html, type HtmlBuilder, inertHtml as ih } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import {
  Alert,
  Avatar,
  Badge,
  Button,
  Empty,
  Icon,
  InputGroup,
  Item,
  Menu,
  Popover,
  Progress,
  Slider,
  Spinner,
  Tint,
  Toggle,
  VirtualList,
  cn,
} from '@robotina/ui'

import * as Chat from '../../../domain/chat'
import * as ChatFilter from '../../../domain/chatFilter'
import type { ChatJid } from '../../../domain/chatJid'
import * as ChatMessage from '../../../domain/chatMessage'
import {
  Classifier,
  ClassifierId,
  Kind,
  byName,
} from '../../../domain/classifier'
import * as ClassifierColor from '../../../domain/classifierColor'
import * as ClassifierFilter from '../../../domain/classifierFilter'
import * as Directory from '../../../domain/directory'
import * as MessageSearch from '../../../domain/messageSearch'
import * as MessageTime from '../../../domain/messageTime'
import * as Verdict from '../../../domain/verdict'
import * as EmptyState from '../../../layout/emptyState'
import { chatThreadHref } from '../../../route'

/**
 * The chat list: the column WhatsApp Web shows on the left. A search field,
 * the filter chips, a bar with a filter for each classifier, and one row per
 * chat, newest activity first with the pinned ones on top. A row is a link to
 * the chat's address, so which chat is open lives in the URL.
 *
 * A list or a scale filters from a panel: its answers under its name, then a
 * slider for how sure it has to be. The panel is a `Popover` drawn like a menu,
 * because a `Menu` keeps the arrow keys and the focus for its items.
 *
 * A query or a classifier filter turns the list into results: the chats the
 * query names, then one row per matching message of the whole store, newest
 * first, each a link to that message. The chat area runs the search and hands
 * the results back through `receiveResults`.
 */

// MODEL

export const Model = Schema.Struct({
  query: Schema.String,
  filter: ChatFilter.ChatFilter,
  classifierFilters: Schema.Array(ClassifierFilter.ClassifierFilter),
  answerPanels: Schema.Record(ClassifierId, Popover.Model), // made on first use
  confidenceSlider: Slider.Model, // one for every panel: only one is open at a time
  maybeConfidenceClassifierId: Schema.Option(ClassifierId), // whose panel opened last: what the slider changes
  results: MessageSearch.Results,
  limit: Schema.Int, // how many hits the list asks for
})
export type Model = typeof Model.Type

const CONFIDENCE_STEP = 0.01

export const init = (): Model => ({
  query: '',
  filter: 'All',
  classifierFilters: [],
  answerPanels: {},
  confidenceSlider: Slider.init({
    id: 'chat-list-confidence',
    min: 0,
    max: 1,
    step: CONFIDENCE_STEP,
  }),
  maybeConfidenceClassifierId: Option.none(),
  results: MessageSearch.Results.Searching(),
  limit: MessageSearch.PAGE_SIZE,
})

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedQuery: { value: Schema.String },
  ClickedClearQuery: {},
  SelectedFilter: { filter: ChatFilter.ChatFilter },
  GotAnswerPanelMessage: {
    classifierId: ClassifierId,
    message: Popover.Message,
  },
  GotConfidenceSliderMessage: { message: Slider.Message },
  ClickedAnswer: { classifierId: ClassifierId, answer: Schema.String },
  ClickedClearClassifierFilter: { classifierId: ClassifierId },
  ToggledYesNoFilter: { classifierId: ClassifierId, isPressed: Schema.Boolean },
  ClickedShowMore: {},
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

const CLEAR_LABEL = 'Clear'

const answerPanelOf = (
  model: Model,
  classifierId: ClassifierId,
): Popover.Model =>
  Option.getOrElse(Record.get(model.answerPanels, classifierId), () =>
    Popover.init({
      id: `chat-list-answer-panel-${classifierId}`,
      isAnimated: true,
    }),
  )

const withAnswerPanel = (
  model: Model,
  classifierId: ClassifierId,
  nextAnswerPanel: Popover.Model,
): Model =>
  modifyFields(model, {
    answerPanels: answerPanels =>
      Record.set(answerPanels, classifierId, nextAnswerPanel),
  })

const foldAnswerPanelOutMessage = (classifierId: ClassifierId) =>
  Popover.OutMessage.match<Update.Step<Model, Message>>({
    Opened: () => stepModel => ({
      model: modifyFields(stepModel, {
        maybeConfidenceClassifierId: () => Option.some(classifierId),
      }),
    }),
    Closed: () => stepModel => ({ model: stepModel }),
  })

const foldAnswerPanel = Update.foldChildAt({
  update: Popover.update,
  readAt: (model: Model, classifierId: ClassifierId) =>
    Option.some(answerPanelOf(model, classifierId)),
  writeAt: withAnswerPanel,
  toParentMessage: (classifierId, message): Message =>
    Message.GotAnswerPanelMessage({ classifierId, message }),
  foldOutMessage: foldAnswerPanelOutMessage,
})

const foldAnswerPanelClose = (classifierId: ClassifierId) =>
  Update.foldChildStep({
    update: Popover.close,
    read: (model: Model) => Option.some(answerPanelOf(model, classifierId)),
    write: (model, nextAnswerPanel) =>
      withAnswerPanel(model, classifierId, nextAnswerPanel),
    toParentMessage: (message): Message =>
      Message.GotAnswerPanelMessage({ classifierId, message }),
    foldOutMessage: foldAnswerPanelOutMessage(classifierId),
  })

const foldConfidenceSliderOutMessage = Slider.OutMessage.match<
  Update.Step<Model, Message>
>({
  ChangedValue:
    ({ value }) =>
    stepModel => ({
      model: Option.match(stepModel.maybeConfidenceClassifierId, {
        onNone: () => stepModel,
        onSome: classifierId =>
          modifyFields(stepModel, {
            classifierFilters: filters =>
              ClassifierFilter.withMinConfidence(filters, classifierId, value),
            limit: () => MessageSearch.PAGE_SIZE,
          }),
      }),
    }),
})

const foldConfidenceSlider = Update.foldChild({
  update: Slider.update,
  read: (model: Model) => Option.some(model.confidenceSlider),
  write: (model, nextConfidenceSlider) =>
    modifyFields(model, { confidenceSlider: () => nextConfidenceSlider }),
  toParentMessage: message => Message.GotConfidenceSliderMessage({ message }),
  foldOutMessage: foldConfidenceSliderOutMessage,
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedQuery: ({ value }) => ({
      model: modifyFields(model, {
        query: () => value,
        limit: () => MessageSearch.PAGE_SIZE,
      }),
    }),

    ClickedClearQuery: () => ({
      model: modifyFields(model, {
        query: () => '',
        limit: () => MessageSearch.PAGE_SIZE,
      }),
      commands: [FocusSearch()],
    }),

    SelectedFilter: ({ filter }) => ({
      model: modifyFields(model, {
        filter: () => filter,
        limit: () => MessageSearch.PAGE_SIZE,
      }),
    }),

    GotAnswerPanelMessage: ({ classifierId, message: answerPanelMessage }) =>
      foldAnswerPanel(model, classifierId, answerPanelMessage),

    GotConfidenceSliderMessage: ({ message: confidenceSliderMessage }) =>
      foldConfidenceSlider(model, confidenceSliderMessage),

    ClickedAnswer: ({ classifierId, answer }) => ({
      model: modifyFields(model, {
        classifierFilters: filters =>
          Option.contains(
            ClassifierFilter.maybeAnswerOf(filters, classifierId),
            answer,
          )
            ? ClassifierFilter.withoutAnswer(filters, classifierId)
            : ClassifierFilter.withAnswer(filters, classifierId, answer),
        limit: () => MessageSearch.PAGE_SIZE,
      }),
    }),

    ClickedClearClassifierFilter: ({ classifierId }) =>
      foldAnswerPanelClose(classifierId)(
        modifyFields(model, {
          classifierFilters: filters =>
            ClassifierFilter.without(filters, classifierId),
          limit: () => MessageSearch.PAGE_SIZE,
        }),
      ),

    ToggledYesNoFilter: ({ classifierId, isPressed }) => ({
      model: modifyFields(model, {
        classifierFilters: filters =>
          isPressed
            ? ClassifierFilter.withAnswer(
                filters,
                classifierId,
                ClassifierFilter.YES,
              )
            : ClassifierFilter.without(filters, classifierId),
        limit: () => MessageSearch.PAGE_SIZE,
      }),
    }),

    ClickedShowMore: () => ({
      model: modifyFields(model, {
        limit: limit => limit + MessageSearch.PAGE_SIZE,
      }),
    }),

    CompletedFocusSearch: () => ({ model }),
  })

/** Moves the keyboard focus into the search field. */
export const focusSearch = (model: Model): Update.Return<Model, Message> => ({
  model,
  commands: [FocusSearch()],
})

/** Filters the list to a classifier's answer, in place of any other filter: the chat area applies the one the address names. */
export const applyClassifierFilter = (
  model: Model,
  classifier: Classifier,
  target: ClassifierFilter.Target,
): Model =>
  modifyFields(model, {
    classifierFilters: () => [
      ClassifierFilter.ofAnswer(
        classifier.id,
        ClassifierFilter.targetAnswer(target),
      ),
    ],
    limit: () => MessageSearch.PAGE_SIZE,
  })

/** What the list wants searched: the chat area runs it and hands back the results. */
export const searchRequestOf = (
  model: Model,
  classifiers: ReadonlyArray<Classifier>,
): MessageSearch.Request => ({
  maybeCriteria: MessageSearch.criteriaOf(
    model.query,
    model.filter,
    ClassifierFilter.applicableOf(model.classifierFilters, classifiers),
  ),
  limit: model.limit,
})

/** What the last search found. */
export const receiveResults = (
  model: Model,
  results: MessageSearch.Results,
): Model => modifyFields(model, { results: () => results })

// SUBSCRIPTION

export const subscriptions = Subscription.lift({
  'confidence-pointer': Slider.subscriptions.dragPointer,
  'confidence-escape': Slider.subscriptions.dragEscape,
})<Model, Message>({
  read: model => Option.some(model.confidenceSlider),
  toParentMessage: message => Message.GotConfidenceSliderMessage({ message }),
})

// VIEW

export type ViewInputs = Readonly<{
  directory: Directory.Directory
  maybeSelectedJid: Option.Option<ChatJid>
  maybeSelectedMessageId: Option.Option<string>
  nowSeconds: number
  maybeSyncProgress: Option.Option<number>
  classifiers: ReadonlyArray<Classifier>
}>

const PERCENT = 100

const percentOf = (fraction: number): number => Math.round(fraction * PERCENT)

const WHITESPACE = /\s+/

const LETTER = /\p{L}/u

/** The chats the chips keep, in the list's order. */
const keptChats = (
  model: Model,
  inputs: ViewInputs,
): ReadonlyArray<Chat.Chat> =>
  Array.filter(Directory.sortedChats(inputs.directory), chat =>
    ChatFilter.matches(model.filter, chat),
  )

/** The chats a search shows above the messages: the ones its query names. A classifier answers about messages, so with a filter on there are none. */
const namedChats = (
  model: Model,
  inputs: ViewInputs,
  criteria: MessageSearch.Criteria,
): ReadonlyArray<Chat.Chat> =>
  Array.isReadonlyArrayEmpty(criteria.filters)
    ? Array.filter(keptChats(model, inputs), chat =>
        ChatFilter.nameHolds(
          criteria.needle,
          Directory.chatName(inputs.directory, chat),
        ),
      )
    : []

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
  { isFromMe, maybeSender }: Pick<Chat.LastMessage, 'isFromMe' | 'maybeSender'>,
  maybePushName: Option.Option<string> = Option.none(),
): string => {
  if (isFromMe) {
    return 'You: '
  }

  return chat.kind === 'Group'
    ? Option.match(maybeSender, {
        onNone: () => '',
        onSome: sender =>
          `${Directory.senderName(directory, sender, maybePushName)}: `,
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

const verdictBadge = (
  hit: MessageSearch.Hit,
  classifier: Classifier,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(
    Array.findFirst(
      hit.verdicts,
      verdict => verdict.classifierId === classifier.id,
    ),
    {
      onNone: () => h.empty,
      onSome: verdict =>
        Badge.view(
          {
            variant: 'tint',
            className: 'w-fit',
            attributes: Tint.attributes(
              ClassifierColor.answerHue(
                classifier,
                Verdict.labelOf(verdict.answer),
              ),
              h,
            ),
            children: [
              Tint.dot(classifier.hue, h),
              h.span([h.Class('sr-only')], ['Verdict']),
              h.span(
                [],
                [
                  `${classifier.name}: ${Verdict.labelOf(verdict.answer)} ${percentOf(Verdict.strengthOf(verdict.answer))}%`,
                ],
              ),
            ],
          },
          h,
        ),
    },
  )

const verdictBadges = (
  hit: MessageSearch.Hit,
  filtered: ReadonlyArray<Classifier>,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(filtered, {
    onEmpty: () => h.empty,
    onNonEmpty: classifiers =>
      h.div(
        [h.Class('mt-0.5 flex flex-wrap gap-1')],
        Array.map(classifiers, classifier => verdictBadge(hit, classifier, h)),
      ),
  })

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
          href: chatThreadHref(chat.jid),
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

const hitLine = (
  inputs: ViewInputs,
  chat: Chat.Chat,
  { message }: MessageSearch.Hit,
  needle: string,
): string =>
  `${previewPrefix(inputs.directory, chat, message, message.maybePushName)}${MessageSearch.snippetOf(ChatMessage.previewText(message.content), needle)}`

const hitRow = (
  hit: MessageSearch.Hit,
  chat: Chat.Chat,
  inputs: ViewInputs,
  criteria: MessageSearch.Criteria,
  filtered: ReadonlyArray<Classifier>,
  h: HtmlBuilder<Message>,
): Html => {
  const name = Directory.chatName(inputs.directory, chat)
  const messageId = ChatMessage.idOf(hit.message.key)
  const isSelected = Option.contains(inputs.maybeSelectedMessageId, messageId)

  return h.keyed('div')(
    `${hit.message.chatJid}/${messageId}`,
    [h.Role('listitem'), h.Class('shrink-0')],
    [
      Item.view(
        {
          href: chatThreadHref(chat.jid, Option.some(messageId)),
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
                      className: 'max-w-full',
                      children: [h.span([h.Class('min-w-0 truncate')], [name])],
                    },
                    h,
                  ),
                  Item.description(
                    {
                      className: 'line-clamp-1',
                      children: [hitLine(inputs, chat, hit, criteria.needle)],
                    },
                    h,
                  ),
                  verdictBadges(hit, filtered, h),
                ],
              },
              h,
            ),
            Item.actions(
              {
                className: 'shrink-0 flex-col items-end gap-1',
                children: [
                  h.span(
                    [
                      h.Class(
                        'text-[0.625rem] text-muted-foreground tabular-nums',
                      ),
                    ],
                    [
                      MessageTime.listLabel(
                        hit.message.timestamp,
                        inputs.nowSeconds,
                      ),
                    ],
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
  )
}

const rowList = (rows: ReadonlyArray<Html>, h: HtmlBuilder<Message>): Html =>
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
    rows,
  )

const showMore = (h: HtmlBuilder<Message>): Html =>
  h.keyed('div')(
    'show-more',
    [h.Role('listitem'), h.Class('flex shrink-0 justify-center p-1')],
    [
      Button.view(
        {
          variant: 'ghost',
          size: 'sm',
          onClick: Message.ClickedShowMore(),
          children: ['Show more'],
        },
        h,
      ),
    ],
  )

const noMatchesState = (
  title: string,
  model: Model,
  h: HtmlBuilder<Message>,
): Html =>
  EmptyState.view(
    {
      icon: Icon.search(''),
      title,
      actions: String.isEmpty(model.query)
        ? []
        : [
            Button.view(
              {
                variant: 'link',
                size: Empty.ACTION_SIZE,
                onClick: Message.ClickedClearQuery(),
                children: ['Clear search'],
              },
              h,
            ),
          ],
    },
    h,
  )

const emptyDirectoryState = (h: HtmlBuilder<Message>): Html =>
  EmptyState.view(
    { icon: Icon.messageCircle(''), title: 'Your chats will appear here' },
    h,
  )

const emptyState = (
  model: Model,
  directory: Directory.Directory,
  h: HtmlBuilder<Message>,
): Html =>
  Record.isEmptyReadonlyRecord(directory.chats)
    ? emptyDirectoryState(h)
    : noMatchesState('No chats match', model, h)

const chatBody = (
  model: Model,
  chats: ReadonlyArray<Chat.Chat>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(chats, {
    onEmpty: () => emptyState(model, inputs.directory, h),
    onNonEmpty: rows =>
      rowList(
        Array.map(rows, chat => chatRow(chat, inputs, h)),
        h,
      ),
  })

const hitRows = (
  hits: ReadonlyArray<MessageSearch.Hit>,
  inputs: ViewInputs,
  criteria: MessageSearch.Criteria,
  filtered: ReadonlyArray<Classifier>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  pipe(
    hits,
    Array.map(hit =>
      Option.map(
        Directory.maybeChatOf(inputs.directory, hit.message.chatJid),
        chat => hitRow(hit, chat, inputs, criteria, filtered, h),
      ),
    ),
    Array.getSomes,
  )

const searchFailure = (reason: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('p-3')],
    [
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The search failed'],
          description: [reason],
        },
        h,
      ),
    ],
  )

const searching = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex justify-center p-6')],
    [Spinner.view({ label: 'Searching' }, h)],
  )

const searchBody = (
  model: Model,
  chats: ReadonlyArray<Chat.Chat>,
  inputs: ViewInputs,
  criteria: MessageSearch.Criteria,
  filtered: ReadonlyArray<Classifier>,
  h: HtmlBuilder<Message>,
): Html => {
  const chatRows = Array.map(chats, chat => chatRow(chat, inputs, h))

  if (Record.isEmptyReadonlyRecord(inputs.directory.chats)) {
    return emptyDirectoryState(h)
  }

  return MessageSearch.Results.match(model.results, {
    Searching: () =>
      Array.isReadonlyArrayEmpty(chats) ? searching(h) : rowList(chatRows, h),
    Failed: ({ reason }) =>
      h.div(
        [h.Class('flex min-h-0 flex-1 flex-col')],
        [searchFailure(reason, h), rowList(chatRows, h)],
      ),
    Found: ({ hits, total }) => {
      const rows = [
        ...chatRows,
        ...hitRows(hits, inputs, criteria, filtered, h),
        ...(total > hits.length ? [showMore(h)] : []),
      ]

      return Array.isReadonlyArrayEmpty(rows)
        ? noMatchesState('No matches', model, h)
        : rowList(rows, h)
    },
  })
}

const resultCount = (
  results: MessageSearch.Results,
  chats: ReadonlyArray<Chat.Chat>,
): number =>
  MessageSearch.Results.matchOrElse<number>(
    results,
    { Found: ({ total }) => chats.length + total },
    () => chats.length,
  )

const header = (count: number, unit: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-baseline gap-2')],
    [
      h.h2([h.Class('text-sm font-medium')], ['Chats']),
      h.span(
        [h.Class('text-xs text-muted-foreground tabular-nums')],
        [`${count}`, h.span([h.Class('sr-only')], [` ${unit}`])],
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
      className: 'shrink-0',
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

/** The look of the filter chips beside them, so the row reads as one set. `Button`'s outline fills itself in the dark, which a chip does not. */
const OFF_BUTTON_CLASS_NAME = Toggle.className({
  variant: 'outline',
  size: 'sm',
  className: 'dark:bg-transparent',
})

const ON_BUTTON_CLASS_NAME =
  'rounded-[min(var(--radius-md),8px)] border-tint/30 text-[0.625rem]'

const classifierButtonClassName = (isOn: boolean): string =>
  isOn ? ON_BUTTON_CLASS_NAME : OFF_BUTTON_CLASS_NAME

const PANEL_CLASS_NAME = 'w-52 gap-0 p-1'

const PANEL_ROW_CLASS_NAME = cn(
  Menu.ITEM_CLASS_NAME,
  'w-full text-left hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground',
)

const panelSeparator = (h: HtmlBuilder<Message>): Html =>
  h.div([h.Role('separator'), h.Class(Menu.SEPARATOR_CLASS_NAME)])

const answerRow = (
  classifier: Classifier,
  answer: string,
  isSelected: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('button')(
    answer,
    [
      h.Type('button'),
      h.AriaPressed(isSelected ? 'true' : 'false'),
      h.Class(PANEL_ROW_CLASS_NAME),
      h.OnClick(Message.ClickedAnswer({ classifierId: classifier.id, answer })),
    ],
    [
      Tint.dot(ClassifierColor.answerHue(classifier, answer), h),
      h.span([h.Class('flex-1')], [answer]),
      isSelected ? Icon.check('') : h.empty,
    ],
  )

const answerGroup = (
  panelId: string,
  classifier: Classifier,
  maybeAnswer: Option.Option<string>,
  h: HtmlBuilder<Message>,
): Html => {
  const headingId = `${panelId}-answers`

  return h.div(
    [h.Role('group'), h.AriaLabelledBy(headingId)],
    [
      h.div(
        [h.Id(headingId), h.Class(Menu.HEADING_CLASS_NAME)],
        [classifier.name],
      ),
      ...Array.map(ClassifierFilter.answersOf(classifier), answer =>
        answerRow(classifier, answer, Option.contains(maybeAnswer, answer), h),
      ),
    ],
  )
}

const ANY_CONFIDENCE_LABEL = 'Any'

const atLeastLabel = (minConfidence: number): string =>
  `≥ ${percentOf(minConfidence)}%`

const confidenceLabel = (minConfidence: number): string =>
  minConfidence === 0 ? ANY_CONFIDENCE_LABEL : atLeastLabel(minConfidence)

const confidenceValueText = (minConfidence: number): string =>
  minConfidence === 0
    ? ANY_CONFIDENCE_LABEL
    : `At least ${percentOf(minConfidence)}%`

const confidenceGroup = (
  model: Model,
  panelId: string,
  classifier: Classifier,
  minConfidence: number,
  h: HtmlBuilder<Message>,
): Html => {
  const headingId = `${panelId}-confidence`

  return h.div(
    [h.Role('group'), h.AriaLabelledBy(headingId)],
    [
      h.div(
        [
          h.Class(
            cn(Menu.HEADING_CLASS_NAME, 'flex items-center justify-between'),
          ),
        ],
        [
          h.span([h.Id(headingId)], ['Confidence']),
          h.span([h.Class('tabular-nums')], [confidenceLabel(minConfidence)]),
        ],
      ),
      h.div(
        [h.Class('px-2 pt-0.5 pb-2')],
        [
          h.submodel({
            slotId: `confidence-${classifier.id}`,
            model: model.confidenceSlider,
            view: Slider.view,
            viewInputs: {
              value: minConfidence,
              ariaLabelledBy: headingId,
              formatValue: confidenceValueText,
            },
            toParentMessage: message =>
              Message.GotConfidenceSliderMessage({ message }),
          }),
        ],
      ),
    ],
  )
}

const clearRow = (classifier: Classifier, h: HtmlBuilder<Message>): Html =>
  h.button(
    [
      h.Type('button'),
      h.Class(PANEL_ROW_CLASS_NAME),
      h.OnClick(
        Message.ClickedClearClassifierFilter({ classifierId: classifier.id }),
      ),
    ],
    [Icon.x(''), CLEAR_LABEL],
  )

/** What a filter says beside its classifier: the answer it looks for, then how sure the classifier has to be. */
const answerButtonLabel = (
  classifier: Classifier,
  maybeFilter: Option.Option<ClassifierFilter.ClassifierFilter>,
): string =>
  Option.match(maybeFilter, {
    onNone: () => classifier.name,
    onSome: ({ maybeAnswer, minConfidence }) =>
      Array.join(
        [
          Option.getOrElse(maybeAnswer, () => classifier.name),
          ...(minConfidence === 0 ? [] : [atLeastLabel(minConfidence)]),
        ],
        ' ',
      ),
  })

const answerButtonAriaLabel = (
  classifier: Classifier,
  maybeFilter: Option.Option<ClassifierFilter.ClassifierFilter>,
): string =>
  Option.match(maybeFilter, {
    onNone: () => classifier.name,
    onSome: ({ maybeAnswer, minConfidence }) =>
      Array.join(
        [
          Option.match(maybeAnswer, {
            onNone: () => classifier.name,
            onSome: answer => `${classifier.name}: ${answer}`,
          }),
          ...(minConfidence === 0
            ? []
            : [`at least ${percentOf(minConfidence)}%`]),
        ],
        ', ',
      ),
  })

const answerPanel = (
  model: Model,
  classifier: Classifier,
  filters: ReadonlyArray<ClassifierFilter.ClassifierFilter>,
  h: HtmlBuilder<Message>,
): Html => {
  const panel = answerPanelOf(model, classifier.id)
  const maybeFilter = ClassifierFilter.maybeFilterOf(filters, classifier.id)
  const isOn = Option.isSome(maybeFilter)

  return h.submodel({
    slotId: `answer-panel-${classifier.id}`,
    model: panel,
    view: Popover.view,
    viewInputs: {
      buttonContent: [
        ih.span(
          [ih.Class('flex items-center gap-1')],
          [
            answerButtonLabel(classifier, maybeFilter),
            Icon.chevronDown('size-3'),
          ],
        ),
      ],
      toContent: () => [
        answerGroup(
          panel.id,
          classifier,
          ClassifierFilter.maybeAnswerOf(filters, classifier.id),
          h,
        ),
        panelSeparator(h),
        confidenceGroup(
          model,
          panel.id,
          classifier,
          ClassifierFilter.minConfidenceOf(filters, classifier.id),
          h,
        ),
        ...(isOn ? [panelSeparator(h), clearRow(classifier, h)] : []),
      ],
      buttonVariant: isOn ? 'tint' : 'outline',
      buttonSize: 'sm',
      buttonClassName: classifierButtonClassName(isOn),
      ariaLabel: answerButtonAriaLabel(classifier, maybeFilter),
      anchor: { placement: 'bottom-start', gap: 4, padding: 8 },
      panelClassName: PANEL_CLASS_NAME,
      className: 'flex',
    },
    toParentMessage: message =>
      Message.GotAnswerPanelMessage({ classifierId: classifier.id, message }),
  })
}

const yesNoToggle = (
  classifier: Classifier,
  maybeAnswer: Option.Option<string>,
  h: HtmlBuilder<Message>,
): Html => {
  const isPressed = Option.isSome(maybeAnswer)

  return Button.view(
    {
      variant: isPressed ? 'tint' : 'outline',
      size: 'sm',
      className: classifierButtonClassName(isPressed),
      onClick: Message.ToggledYesNoFilter({
        classifierId: classifier.id,
        isPressed: !isPressed,
      }),
      attributes: [h.AriaPressed(isPressed ? 'true' : 'false')],
      children: [
        Option.match(
          Option.filter(maybeAnswer, answer => answer !== ClassifierFilter.YES),
          {
            onNone: () => classifier.name,
            onSome: answer => `${classifier.name}: ${answer}`,
          },
        ),
      ],
    },
    h,
  )
}

const classifierFilterControl = (
  model: Model,
  classifier: Classifier,
  filters: ReadonlyArray<ClassifierFilter.ClassifierFilter>,
  h: HtmlBuilder<Message>,
): Html => {
  const maybeFilter = ClassifierFilter.maybeFilterOf(filters, classifier.id)

  return h.keyed('div')(
    classifier.id,
    [
      h.Class('flex shrink-0'),
      ...Option.match(maybeFilter, {
        onNone: () => [],
        onSome: ({ maybeAnswer }) =>
          Tint.attributes(
            Option.match(maybeAnswer, {
              onNone: () => classifier.hue,
              onSome: answer => ClassifierColor.answerHue(classifier, answer),
            }),
            h,
          ),
      }),
    ],
    [
      Kind.match<Html>(classifier.kind, {
        Choice: () => answerPanel(model, classifier, filters, h),
        Score: () => answerPanel(model, classifier, filters, h),
        YesNo: () =>
          yesNoToggle(
            classifier,
            ClassifierFilter.maybeAnswerOf(filters, classifier.id),
            h,
          ),
      }),
    ],
  )
}

const classifierBar = (
  model: Model,
  classifiers: ReadonlyArray<Classifier>,
  filters: ReadonlyArray<ClassifierFilter.ClassifierFilter>,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(Array.sort(classifiers, byName), {
    onEmpty: () => h.empty,
    onNonEmpty: sorted =>
      h.div(
        [
          h.Role('group'),
          h.AriaLabel('Filter by classifier'),
          h.Class('flex shrink-0 items-center gap-1'),
        ],
        Array.map(sorted, classifier =>
          classifierFilterControl(model, classifier, filters, h),
        ),
      ),
  })

const FILTER_ROW_CLASS_NAME =
  '-mx-3 -my-1 flex items-center gap-1 overflow-x-auto px-3 py-1 [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent]'

const filterRow = (
  model: Model,
  inputs: ViewInputs,
  filters: ReadonlyArray<ClassifierFilter.ClassifierFilter>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class(FILTER_ROW_CLASS_NAME)],
    [
      filterChips(model, h),
      classifierBar(model, inputs.classifiers, filters, h),
    ],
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
    const filters = ClassifierFilter.applicableOf(
      model.classifierFilters,
      inputs.classifiers,
    )
    const filtered = pipe(
      inputs.classifiers,
      Array.sort(byName),
      Array.filter(classifier =>
        Option.isSome(ClassifierFilter.maybeFilterOf(filters, classifier.id)),
      ),
    )
    const maybeCriteria = MessageSearch.criteriaOf(
      model.query,
      model.filter,
      filters,
    )
    const chats = Option.match(maybeCriteria, {
      onNone: () => keptChats(model, inputs),
      onSome: criteria => namedChats(model, inputs, criteria),
    })

    return h.div(
      [h.Class('flex h-full min-h-0 flex-col')],
      [
        h.div(
          [h.Class('flex flex-col gap-3 p-3')],
          [
            Option.match(maybeCriteria, {
              onNone: () => header(chats.length, 'chats', h),
              onSome: () =>
                header(resultCount(model.results, chats), 'results', h),
            }),
            searchField(model, h),
            filterRow(model, inputs, filters, h),
            syncProgress(inputs.maybeSyncProgress, h),
          ],
        ),
        Option.match(maybeCriteria, {
          onNone: () => chatBody(model, chats, inputs, h),
          onSome: criteria =>
            searchBody(model, chats, inputs, criteria, filtered, h),
        }),
      ],
    )
  },
)
