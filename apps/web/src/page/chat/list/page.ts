import {
  Array,
  Effect,
  Match,
  Option,
  Order,
  Record,
  Schema,
  String,
  pipe,
} from 'effect'
import { Command, Dom, Submodel, Subscription, Update } from 'foldkit'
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
  Popover,
  Progress,
  Select,
  Slider,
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
  byName,
  findById,
} from '../../../domain/classifier'
import * as ClassifierColor from '../../../domain/classifierColor'
import * as ClassifierFilter from '../../../domain/classifierFilter'
import * as Directory from '../../../domain/directory'
import * as MessageTime from '../../../domain/messageTime'
import * as Verdict from '../../../domain/verdict'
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
  maybeClassifierFilter: Schema.Option(ClassifierFilter.ClassifierFilter),
  filterPopover: Popover.Model,
  probabilitySlider: Slider.Model,
})
export type Model = typeof Model.Type

const FILTER_POPOVER_ID = 'chat-list-filter'

const PROBABILITY_SLIDER_ID = 'chat-list-min-probability'

const CLASSIFIER_SELECT_ID = 'chat-list-filter-classifier'

const TARGET_SELECT_ID = 'chat-list-filter-target'

export const init = (): Model => ({
  query: '',
  filter: 'All',
  maybeClassifierFilter: Option.none(),
  filterPopover: Popover.init({ id: FILTER_POPOVER_ID, isAnimated: true }),
  probabilitySlider: Slider.init({
    id: PROBABILITY_SLIDER_ID,
    min: 0,
    max: 100,
    step: 5,
  }),
})

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedQuery: { value: Schema.String },
  ClickedClearQuery: {},
  SelectedFilter: { filter: ChatFilter.ChatFilter },
  GotFilterPopoverMessage: { message: Popover.Message },
  GotProbabilitySliderMessage: { message: Slider.Message },
  SelectedClassifier: { maybeClassifier: Schema.Option(Classifier) },
  SelectedTarget: { target: ClassifierFilter.Target },
  ClickedClearClassifierFilter: {},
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

const readFilterPopover = (model: Model) => Option.some(model.filterPopover)

const writeFilterPopover = (model: Model, nextFilterPopover: Popover.Model) =>
  modifyFields(model, { filterPopover: () => nextFilterPopover })

const toGotFilterPopoverMessage = (message: Popover.Message): Message =>
  Message.GotFilterPopoverMessage({ message })

const ignorePopoverOutMessage = Popover.OutMessage.match<
  Update.Step<Model, Message>
>({
  Opened: () => stepModel => ({ model: stepModel }),
  Closed: () => stepModel => ({ model: stepModel }),
})

const foldFilterPopover = Update.foldChild({
  update: Popover.update,
  read: readFilterPopover,
  write: writeFilterPopover,
  toParentMessage: toGotFilterPopoverMessage,
  foldOutMessage: ignorePopoverOutMessage,
})

const foldFilterPopoverClose = Update.foldChildStep({
  update: Popover.close,
  read: readFilterPopover,
  write: writeFilterPopover,
  toParentMessage: toGotFilterPopoverMessage,
  foldOutMessage: ignorePopoverOutMessage,
})

const PERCENT = 100

const foldProbabilitySlider = Update.foldChild({
  update: Slider.update,
  read: (model: Model) => Option.some(model.probabilitySlider),
  write: (model, nextProbabilitySlider) =>
    modifyFields(model, { probabilitySlider: () => nextProbabilitySlider }),
  toParentMessage: (message): Message =>
    Message.GotProbabilitySliderMessage({ message }),
  foldOutMessage: Slider.OutMessage.match<Update.Step<Model, Message>>({
    ChangedValue:
      ({ value }) =>
      stepModel => ({
        model: modifyFields(stepModel, {
          maybeClassifierFilter: Option.map(filter =>
            ClassifierFilter.withMinProbability(filter, value / PERCENT),
          ),
        }),
      }),
  }),
})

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

    GotFilterPopoverMessage: ({ message: popoverMessage }) =>
      foldFilterPopover(model, popoverMessage),

    GotProbabilitySliderMessage: ({ message: sliderMessage }) =>
      foldProbabilitySlider(model, sliderMessage),

    SelectedClassifier: ({ maybeClassifier }) => ({
      model: modifyFields(model, {
        maybeClassifierFilter: () =>
          Option.map(maybeClassifier, ClassifierFilter.fresh),
      }),
    }),

    SelectedTarget: ({ target }) => ({
      model: modifyFields(model, {
        maybeClassifierFilter: Option.map(filter =>
          ClassifierFilter.withTarget(filter, target),
        ),
      }),
    }),

    ClickedClearClassifierFilter: () =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, {
            maybeClassifierFilter: () => Option.none(),
          }),
        }),
        foldFilterPopoverClose,
      ]),

    CompletedFocusSearch: () => ({ model }),
  })

/** Moves the keyboard focus into the search field. */
export const focusSearch = (model: Model): Update.Return<Model, Message> => ({
  model,
  commands: [FocusSearch()],
})

/** Filters the list to a classifier's answer at the default minimum: the chat area applies the one the address names. */
export const applyClassifierFilter = (
  model: Model,
  classifier: Classifier,
  target: ClassifierFilter.Target,
): Model =>
  modifyFields(model, {
    maybeClassifierFilter: () =>
      Option.some(
        ClassifierFilter.withTarget(ClassifierFilter.fresh(classifier), target),
      ),
  })

// SUBSCRIPTION

/** The probability slider's drag, which gates itself on the slider's own state. */
export const subscriptions = Subscription.lift({
  pointer: Slider.subscriptions.dragPointer,
  escape: Slider.subscriptions.dragEscape,
})<Model, Message>({
  read: model => Option.some(model.probabilitySlider),
  toParentMessage: message => Message.GotProbabilitySliderMessage({ message }),
})

// VIEW

export type LatestByChat = Readonly<
  Record<ChatJid, Readonly<Record<ClassifierId, Verdict.Verdict>>>
>

export type ViewInputs = Readonly<{
  directory: Directory.Directory
  maybeSelectedJid: Option.Option<ChatJid>
  nowSeconds: number
  maybeSyncProgress: Option.Option<number>
  classifiers: ReadonlyArray<Classifier>
  latestByChat: LatestByChat
}>

type ActiveFilter = Readonly<{
  filter: ClassifierFilter.ClassifierFilter
  classifier: Classifier
}>

/** The filter that is set, with its classifier; `None` when no filter is set or the classifier is gone. */
const maybeActiveFilterOf = (
  model: Model,
  inputs: ViewInputs,
): Option.Option<ActiveFilter> =>
  Option.flatMap(model.maybeClassifierFilter, filter =>
    Option.map(
      findById(inputs.classifiers, filter.classifierId),
      classifier => ({
        filter,
        classifier,
      }),
    ),
  )

const byVerdictTimestamp = Order.mapInput(
  Order.Number,
  (verdict: Verdict.Verdict) => verdict.timestamp,
)

/** The newest verdict of the classifier for the chat, under its jid or any alias of it. */
const maybeLatestVerdictOf = (
  inputs: ViewInputs,
  chat: Chat.Chat,
  classifierId: ClassifierId,
): Option.Option<Verdict.Verdict> =>
  pipe(
    [chat.jid, ...Directory.aliasesOf(inputs.directory, chat.jid)],
    Array.map(jid =>
      pipe(
        Record.get(inputs.latestByChat, jid),
        Option.flatMap(byClassifier => Record.get(byClassifier, classifierId)),
      ),
    ),
    Array.getSomes,
    Array.sort(byVerdictTimestamp),
    Array.last,
  )

const matchesActiveFilter = (
  inputs: ViewInputs,
  chat: Chat.Chat,
  { filter, classifier }: ActiveFilter,
): boolean =>
  Option.exists(maybeLatestVerdictOf(inputs, chat, classifier.id), verdict =>
    ClassifierFilter.matches(filter, verdict, classifier.kind),
  )

const WHITESPACE = /\s+/

const LETTER = /\p{L}/u

const maybePreviewOf = (chat: Chat.Chat): Option.Option<string> =>
  Option.map(chat.maybeLastMessage, last =>
    ChatMessage.previewText(last.content),
  )

const visibleChats = (
  model: Model,
  inputs: ViewInputs,
  maybeActiveFilter: Option.Option<ActiveFilter>,
): ReadonlyArray<Chat.Chat> =>
  pipe(
    Directory.sortedChats(inputs.directory),
    Array.filter(
      chat =>
        ChatFilter.matches(model.filter, chat) &&
        ChatFilter.matchesQuery(
          model.query,
          Directory.chatName(inputs.directory, chat),
          maybePreviewOf(chat),
        ) &&
        Option.match(maybeActiveFilter, {
          onNone: () => true,
          onSome: activeFilter =>
            matchesActiveFilter(inputs, chat, activeFilter),
        }),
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

const verdictBadge = (
  inputs: ViewInputs,
  chat: Chat.Chat,
  { classifier }: ActiveFilter,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeLatestVerdictOf(inputs, chat, classifier.id), {
    onNone: () => h.empty,
    onSome: verdict =>
      Badge.view(
        {
          variant: 'tint',
          className: 'mt-0.5 w-fit',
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
                `${classifier.name}: ${Verdict.labelOf(verdict.answer)} ${Math.round(Verdict.strengthOf(verdict.answer) * PERCENT)}%`,
              ],
            ),
          ],
        },
        h,
      ),
  })

const chatRow = (
  chat: Chat.Chat,
  inputs: ViewInputs,
  maybeActiveFilter: Option.Option<ActiveFilter>,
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
                  Option.match(maybeActiveFilter, {
                    onNone: () => h.empty,
                    onSome: activeFilter =>
                      verdictBadge(inputs, chat, activeFilter, h),
                  }),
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
  maybeActiveFilter: Option.Option<ActiveFilter>,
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
    Array.map(chats, chat => chatRow(chat, inputs, maybeActiveFilter, h)),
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
  maybeActiveFilter: Option.Option<ActiveFilter>,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(chats, {
    onEmpty: () => emptyState(model, inputs.directory, h),
    onNonEmpty: rows => chatRows(rows, inputs, maybeActiveFilter, h),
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

const NO_CLASSIFIER = ''

const classifierSelect = (
  model: Model,
  classifiers: ReadonlyArray<Classifier>,
  h: HtmlBuilder<Message>,
): Html =>
  Select.view(
    {
      id: CLASSIFIER_SELECT_ID,
      label: ['Classifier'],
      size: 'sm',
      value: Option.match(model.maybeClassifierFilter, {
        onNone: () => NO_CLASSIFIER,
        onSome: filter => filter.classifierId,
      }),
      onChange: value =>
        Message.SelectedClassifier({
          maybeClassifier: findById(classifiers, value),
        }),
      children: [
        Select.option({ value: NO_CLASSIFIER, children: ['None'] }, h),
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

const targetSelect = (
  { filter, classifier }: ActiveFilter,
  h: HtmlBuilder<Message>,
): Html =>
  Select.view(
    {
      id: TARGET_SELECT_ID,
      label: ['Show'],
      size: 'sm',
      value: ClassifierFilter.targetKey(filter.target),
      onChange: value =>
        Message.SelectedTarget({
          target: Option.getOrElse(
            ClassifierFilter.findTarget(classifier, value),
            () => filter.target,
          ),
        }),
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

const percentLabel = (value: number): string => `${value}%`

const probabilitySlider = (
  model: Model,
  { filter }: ActiveFilter,
  h: HtmlBuilder<Message>,
): Html => {
  const value = Math.round(filter.minProbability * PERCENT)

  return h.submodel({
    slotId: PROBABILITY_SLIDER_ID,
    model: model.probabilitySlider,
    view: Slider.view,
    viewInputs: {
      value,
      label: ['At least'],
      valueLabel: [percentLabel(value)],
      formatValue: percentLabel,
    },
    toParentMessage: message =>
      Message.GotProbabilitySliderMessage({ message }),
  })
}

const filterPopoverContent = (
  model: Model,
  inputs: ViewInputs,
  maybeActiveFilter: Option.Option<ActiveFilter>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  Popover.header(
    { children: [Popover.title({ children: ['Filter by verdict'] }, h)] },
    h,
  ),
  classifierSelect(model, inputs.classifiers, h),
  ...Option.match(maybeActiveFilter, {
    onNone: () => [],
    onSome: activeFilter => [
      targetSelect(activeFilter, h),
      probabilitySlider(model, activeFilter, h),
    ],
  }),
]

const filterPopover = (
  model: Model,
  inputs: ViewInputs,
  maybeActiveFilter: Option.Option<ActiveFilter>,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: FILTER_POPOVER_ID,
    model: model.filterPopover,
    view: Popover.view,
    viewInputs: {
      isDisabled: Array.isReadonlyArrayEmpty(inputs.classifiers),
      buttonVariant: 'outline',
      buttonSize: 'sm',
      toTrigger: ({ attributes, className }) =>
        h.button(
          [
            ...attributes,
            h.Class(className),
            ...(Option.isSome(model.maybeClassifierFilter)
              ? [h.DataAttribute('active', '')]
              : []),
          ],
          [Icon.filter(''), 'Filter'],
        ),
      toContent: () =>
        filterPopoverContent(model, inputs, maybeActiveFilter, h),
    },
    toParentMessage: toGotFilterPopoverMessage,
  })

const activeFilterChip = (
  { filter, classifier }: ActiveFilter,
  h: HtmlBuilder<Message>,
): Html =>
  Badge.view(
    {
      variant: 'tint',
      className: 'w-fit',
      attributes: Tint.attributes(classifier.hue, h),
      children: [
        ClassifierFilter.describe(filter, classifier),
        Button.view(
          {
            variant: 'ghost',
            size: 'icon-xs',
            onClick: Message.ClickedClearClassifierFilter(),
            attributes: [h.AriaLabel('Clear the verdict filter')],
            children: [Icon.x('size-3')],
          },
          h,
        ),
      ],
    },
    h,
  )

const filterBar = (
  model: Model,
  inputs: ViewInputs,
  maybeActiveFilter: Option.Option<ActiveFilter>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-2')],
    [
      h.div(
        [h.Class('flex flex-wrap items-center gap-2')],
        [
          filterChips(model, h),
          filterPopover(model, inputs, maybeActiveFilter, h),
        ],
      ),
      Option.match(maybeActiveFilter, {
        onNone: () => h.empty,
        onSome: activeFilter => activeFilterChip(activeFilter, h),
      }),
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
    const maybeActiveFilter = maybeActiveFilterOf(model, inputs)
    const chats = visibleChats(model, inputs, maybeActiveFilter)

    return h.div(
      [h.Class('flex h-full min-h-0 flex-col')],
      [
        h.div(
          [h.Class('flex flex-col gap-3 p-3')],
          [
            header(chats.length, h),
            searchField(model, h),
            filterBar(model, inputs, maybeActiveFilter, h),
            syncProgress(inputs.maybeSyncProgress, h),
          ],
        ),
        chatBody(model, chats, inputs, maybeActiveFilter, h),
      ],
    )
  },
)
