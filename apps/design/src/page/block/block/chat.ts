import {
  Array,
  Clock,
  Effect,
  Match,
  Option,
  Schema,
  String,
  pipe,
} from 'effect'
import { Command, Dom, Submodel, Update } from 'foldkit'
import { type Html, type HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Avatar,
  Badge,
  Button,
  Dialog,
  Disclosure,
  Icon,
  InputGroup,
  Item,
  Menu,
  Separator,
  Switch,
  Tabs,
  Textarea,
  Toggle,
  Tooltip,
  VirtualList,
} from '@robotina/ui'

import type { BlockEntry } from '../../../catalogue'

export const meta: BlockEntry = {
  slug: 'chat',
  title: 'Chat',
  description: 'The conversation list, the message thread and the composer.',
}

// DOMAIN

const SEARCH_INPUT_ID = 'chat-search'

const ATTACHMENT_TEXT = 'Photo: IMG_0412.jpg, 2.4 MB'

const MESSAGE_STATUS_LABEL = 'Delivery status'

const DAY_ROW_HEIGHT_PX = 36

const BUBBLE_ROW_HEIGHT_PX = 52

const MediaTile = Schema.Literals([
  'shared-1',
  'shared-2',
  'shared-3',
  'shared-4',
  'shared-5',
  'shared-6',
  'shared-7',
  'shared-8',
  'shared-9',
])
type MediaTile = typeof MediaTile.Type

const MEDIA_TILES: ReadonlyArray<MediaTile> = [
  'shared-1',
  'shared-2',
  'shared-3',
  'shared-4',
  'shared-5',
  'shared-6',
  'shared-7',
  'shared-8',
  'shared-9',
]

const MEDIA_TILE_CLASS_NAMES: ReadonlyArray<string> = [
  'bg-muted',
  'bg-accent',
  'bg-secondary',
]

const MessageStatus = Schema.Literals(['sent', 'delivered', 'read'])
type MessageStatus = typeof MessageStatus.Type

const ThreadRow = defineTaggedUnion({
  Day: { id: Schema.String, label: Schema.String },
  Bubble: {
    id: Schema.String,
    isMine: Schema.Boolean,
    maybeAuthor: Schema.Option(Schema.String),
    text: Schema.String,
    time: Schema.String,
    status: MessageStatus,
  },
})
type ThreadRow = typeof ThreadRow.Type

const ChatFilter = Schema.Literals(['All', 'Unread', 'Groups'])
type ChatFilter = typeof ChatFilter.Type

const CHAT_FILTERS: ReadonlyArray<ChatFilter> = ['All', 'Unread', 'Groups']

const ChatAction = Schema.Literals([
  'Mark as unread',
  'Mute notifications',
  'Clear messages',
])
type ChatAction = typeof ChatAction.Type

const CHAT_ACTIONS: ReadonlyArray<ChatAction> = [
  'Mark as unread',
  'Mute notifications',
  'Clear messages',
]

const Pane = Schema.Literals(['List', 'Thread'])
type Pane = typeof Pane.Type

const CallStatus = defineTaggedUnion({
  Idle: {},
  Ringing: { conversationId: Schema.String },
})
type CallStatus = typeof CallStatus.Type

const ChatTabs = Tabs.create<ChatFilter>()

const ChatMenu = Menu.create<ChatAction>()

const ThreadListView = VirtualList.view<ThreadRow>()

const threadListId = (conversationId: string): string =>
  `chat-thread-${conversationId}`

const freshThreadList = (conversationId: string): VirtualList.Model =>
  VirtualList.init({
    id: threadListId(conversationId),
    rowHeightPx: BUBBLE_ROW_HEIGHT_PX,
    initialScroll: { target: VirtualList.ScrollTarget.End() },
    followEnd: { thresholdPx: 48 },
  })

const Conversation = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  detail: Schema.String,
  isGroup: Schema.Boolean,
  maybeLastSeen: Schema.Option(Schema.String),
  unreadCount: Schema.Number,
  isMuted: Schema.Boolean,
  isBlocked: Schema.Boolean,
  draft: Schema.String,
  suggestions: Schema.Array(Schema.String),
  rows: Schema.Array(ThreadRow),
  threadList: VirtualList.Model,
})
type Conversation = typeof Conversation.Type

// SAMPLE DATA

const Beat = defineTaggedUnion({
  Day: { label: Schema.String, startMinutes: Schema.Number },
  Them: { text: Schema.String },
  ThemInGroup: { author: Schema.String, text: Schema.String },
  Me: { text: Schema.String },
})
type Beat = typeof Beat.Type

const day = (label: string, hours: number, minutes: number): Beat =>
  Beat.Day({ label, startMinutes: hours * 60 + minutes })

const them = (text: string): Beat => Beat.Them({ text })

const from = (author: string, text: string): Beat =>
  Beat.ThemInGroup({ author, text })

const me = (text: string): Beat => Beat.Me({ text })

type Seed = Readonly<{
  id: string
  name: string
  detail: string
  isGroup: boolean
  maybeLastSeen: Option.Option<string>
  unreadCount: number
  suggestions: ReadonlyArray<string>
  script: ReadonlyArray<Beat>
}>

const SEEDS: ReadonlyArray<Seed> = [
  {
    id: 'ana-souza',
    name: 'Ana Souza',
    detail: '+55 11 91234 5678',
    isGroup: false,
    maybeLastSeen: Option.none(),
    unreadCount: 0,
    suggestions: ['See you Saturday!', 'Need anything else?', 'Thanks again!'],
    script: [
      day('Yesterday', 18, 12),
      them('Hey! Did the venue confirm for Saturday?'),
      me('Yes, they confirmed this morning. 7pm, table for six.'),
      them('Perfect. Can you send me the address?'),
      me('Rua Augusta 1200, ground floor.'),
      them('Got it, thanks. Should we bring anything?'),
      me('Just yourselves. I will get the cake.'),
      them('You are the best.'),
      day('Today', 9, 3),
      them('Morning! Quick question about the invoice.'),
      them('Can you send it before noon? Accounting closes the month today.'),
      me('Sure, give me ten minutes.'),
      me('Sent to your email, subject "Invoice 0412".'),
      them('Received. Looks right.'),
      them('One thing: the PO number is missing.'),
      me('Good catch. Which one should I use?'),
      them('PO-88231'),
      me('Updated and resent.'),
      them('Perfect, approved. Thank you!'),
      me('Anytime. Are we still on for Saturday?'),
      them('Would not miss it. Chocolate cake, right?'),
      me('Chocolate, as promised.'),
      them('See you there!'),
    ],
  },
  {
    id: 'design-review',
    name: 'Design review',
    detail: 'Priya, Ben, Maria and you',
    isGroup: true,
    maybeLastSeen: Option.none(),
    unreadCount: 3,
    suggestions: [
      'Reviewing now',
      'Looks good to me',
      'Let us cover it in the demo',
    ],
    script: [
      day('Monday', 10, 5),
      from('Priya', 'Uploaded the new mocks to the shared folder.'),
      from('Ben', 'Looking now. The empty state is much better.'),
      from(
        'Ben',
        'Is the green final? It looks a bit bright on the dark theme.',
      ),
      from(
        'Priya',
        'It is the brand token, but I can lower the lightness in dark mode.',
      ),
      me('I would keep the hue and drop the lightness a little.'),
      from('Priya', 'Makes sense. Trying 0.74.'),
      from('Maria', 'Can we review the login screen today?'),
      me('Yes, after lunch. Fifteen minutes is enough.'),
      from('Maria', 'Booking 14:00.'),
      day('Today', 9, 30),
      from('Ben', 'Pushed the QR code component. It regenerates every minute.'),
      from('Priya', 'Nice! Does it hold up on small screens?'),
      from('Ben', 'Yes, it stacks below 768px. Screenshots are in the PR.'),
      me('Reviewing it now.'),
      from('Maria', 'Reminder: demo on Thursday at 16:00.'),
      me('I will write the release notes.'),
      from('Priya', 'And I will prepare the walkthrough.'),
      from('Ben', 'Perfect. I will tag the build tomorrow morning.'),
      from('Priya', 'Can someone check the chat spacing on mobile?'),
      me('On it.'),
      from('Maria', 'Thanks, all!'),
      from('Ben', 'Also: the agent now suggests replies in the composer.'),
      from('Priya', 'Love it. Can we turn it off per chat?'),
    ],
  },
  {
    id: 'mom',
    name: 'Mom',
    detail: '+55 11 98765 4321',
    isGroup: false,
    maybeLastSeen: Option.some('last seen today at 08:41'),
    unreadCount: 0,
    suggestions: ['I will call at 11:30', 'Love you too', 'Talk soon'],
    script: [
      day('Sunday', 12, 40),
      them('Did you eat lunch?'),
      me('Yes, pasta with Ana.'),
      them('Good. Your father wants to know when you are visiting.'),
      me('Maybe next weekend. I will check the train times.'),
      them('Bring a jacket, it is getting cold.'),
      them('The plumber came by. The sink is fixed.'),
      me('Great, thanks for handling it.'),
      them('Of course. I made too much soup, by the way.'),
      me('Save me a bowl.'),
      day('Today', 8, 12),
      them('Good morning! Call me when you are free.'),
      me('In a meeting until 11. Is everything okay?'),
      them('Yes, yes. I just want to hear your voice.'),
      me('I will call at 11:30.'),
      them('Perfect.'),
      them('Did you see the photos I sent?'),
      me('I did! The garden looks beautiful.'),
      them('Your father planted the tomatoes.'),
      me('Tell him they look great.'),
      them('He is very proud. Love you.'),
      me('Love you too.'),
      them('Call me later!'),
    ],
  },
  {
    id: 'maria-santos',
    name: 'Maria Santos',
    detail: '+34 612 345 678',
    isGroup: false,
    maybeLastSeen: Option.none(),
    unreadCount: 1,
    suggestions: ['On my way', 'Which door are you at?', 'Want coffee first?'],
    script: [
      day('Friday', 20, 15),
      them('Booked the flight! I land Saturday at 9.'),
      me('Amazing. Which terminal?'),
      them('Terminal 2, Iberia.'),
      me('I will be there. Lots of luggage?'),
      them('One suitcase and a guitar.'),
      me('A guitar? Now I am excited.'),
      them('Do not worry, I will play something quiet.'),
      me('Please do not. Play something loud.'),
      them('Deal. Is your sofa still available?'),
      me('Always. I changed the sheets.'),
      them('Best host.'),
      me('Sleep on the plane, we are walking to the market tomorrow.'),
      day('Today', 7, 48),
      them('Boarding now!'),
      me('Safe flight. I am setting an alarm.'),
      them('Wifi on the plane is terrible, I will see you there.'),
      me('Perfect. I booked the car for 8:30.'),
      them('You are an angel.'),
      me('Text me when you land.'),
      them('Landing at 9, can you pick me up?'),
    ],
  },
]

type Draft = Readonly<{
  minutes: number
  rows: ReadonlyArray<ThreadRow>
}>

const clockLabel = (totalMinutes: number): string => {
  const hours = `${Math.floor(totalMinutes / 60) % 24}`.padStart(2, '0')
  const minutes = `${totalMinutes % 60}`.padStart(2, '0')
  return `${hours}:${minutes}`
}

const isIncoming = (beat: Beat): boolean =>
  Beat.match(beat, {
    Day: () => false,
    Them: () => true,
    ThemInGroup: () => true,
    Me: () => false,
  })

const rowsFromScript = (
  conversationId: string,
  script: ReadonlyArray<Beat>,
): ReadonlyArray<ThreadRow> => {
  const lastIncomingIndex = pipe(
    script,
    Array.findLastIndex(isIncoming),
    Option.getOrElse(() => -1),
  )

  const withBubble = (
    draft: Draft,
    index: number,
    bubble: Readonly<{
      isMine: boolean
      maybeAuthor: Option.Option<string>
      text: string
    }>,
  ): Draft => {
    const minutes = draft.minutes + 1 + ((index * 7) % 4)

    return {
      minutes,
      rows: Array.append(
        draft.rows,
        ThreadRow.Bubble({
          id: `${conversationId}-${index}`,
          isMine: bubble.isMine,
          maybeAuthor: bubble.maybeAuthor,
          text: bubble.text,
          time: clockLabel(minutes),
          status: index > lastIncomingIndex ? 'delivered' : 'read',
        }),
      ),
    }
  }

  return pipe(
    script,
    Array.reduce<Draft, Beat>({ minutes: 0, rows: [] }, (draft, beat, index) =>
      Beat.match<Draft>(beat, {
        Day: ({ label, startMinutes }) => ({
          minutes: startMinutes,
          rows: Array.append(
            draft.rows,
            ThreadRow.Day({ id: `${conversationId}-${index}`, label }),
          ),
        }),
        Them: ({ text }) =>
          withBubble(draft, index, {
            isMine: false,
            maybeAuthor: Option.none(),
            text,
          }),
        ThemInGroup: ({ author, text }) =>
          withBubble(draft, index, {
            isMine: false,
            maybeAuthor: Option.some(author),
            text,
          }),
        Me: ({ text }) =>
          withBubble(draft, index, {
            isMine: true,
            maybeAuthor: Option.none(),
            text,
          }),
      }),
    ),
    ({ rows }) => rows,
  )
}

const conversationFromSeed = (seed: Seed): Conversation => ({
  id: seed.id,
  name: seed.name,
  detail: seed.detail,
  isGroup: seed.isGroup,
  maybeLastSeen: seed.maybeLastSeen,
  unreadCount: seed.unreadCount,
  isMuted: false,
  isBlocked: false,
  draft: '',
  suggestions: seed.suggestions,
  rows: rowsFromScript(seed.id, seed.script),
  threadList: freshThreadList(seed.id),
})

// MODEL

export const Model = Schema.Struct({
  conversations: Schema.Array(Conversation),
  selectedId: Schema.String,
  pane: Pane,
  query: Schema.String,
  filterTabs: Tabs.Model,
  filter: ChatFilter,
  callStatus: CallStatus,
  areSuggestionsOn: Schema.Boolean,
  isSharedMediaOpen: Schema.Boolean,
  callTooltip: Tooltip.Model,
  searchTooltip: Tooltip.Model,
  conversationMenu: Menu.Model,
  blockDialog: Dialog.Model,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  conversations: Array.map(SEEDS, conversationFromSeed),
  selectedId: 'ana-souza',
  pane: 'List',
  query: '',
  filterTabs: Tabs.init({ id: 'chat-filter-tabs' }),
  filter: 'All',
  callStatus: CallStatus.Idle(),
  areSuggestionsOn: false,
  isSharedMediaOpen: true,
  callTooltip: Tooltip.init({ id: 'chat-call-tooltip' }),
  searchTooltip: Tooltip.init({ id: 'chat-search-tooltip' }),
  conversationMenu: Menu.init({
    id: 'chat-conversation-menu',
    isAnimated: true,
  }),
  blockDialog: Dialog.init({ id: 'chat-block-dialog', isAnimated: true }),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotFilterTabsMessage: { message: Tabs.Message },
  GotThreadListMessage: { id: Schema.String, message: VirtualList.Message },
  GotCallTooltipMessage: { message: Tooltip.Message },
  GotSearchTooltipMessage: { message: Tooltip.Message },
  GotConversationMenuMessage: { message: Menu.Message },
  GotBlockDialogMessage: { message: Dialog.Message },
  UpdatedQuery: { value: Schema.String },
  ClickedClearQuery: {},
  SelectedConversation: { id: Schema.String },
  ClickedBackToList: {},
  ClickedCall: {},
  ClickedSearchChats: {},
  CompletedFocusSearch: {},
  UpdatedDraft: { value: Schema.String },
  PressedComposerEnter: {},
  ClickedSend: {},
  ClickedAttach: {},
  CompletedDetermineSendTime: {
    conversationId: Schema.String,
    text: Schema.String,
    epochMillis: Schema.Number,
  },
  ToggledSuggestReplies: { isPressed: Schema.Boolean },
  ClickedSuggestion: { text: Schema.String },
  ToggledMute: { isChecked: Schema.Boolean },
  ToggledSharedMedia: { isOpen: Schema.Boolean },
  ClickedBlock: {},
  ClickedConfirmBlock: {},
  ClickedUnblock: {},
})
export type Message = typeof Message.Type

// COMMAND

export const FocusSearch = Command.define('FocusSearch', {
  messages: [Message.CompletedFocusSearch],
  execute: Dom.focus(`#${SEARCH_INPUT_ID}`).pipe(
    Effect.ignore,
    Effect.as(Message.CompletedFocusSearch()),
  ),
})

export const DetermineSendTime = Command.define('DetermineSendTime', {
  args: { conversationId: Schema.String, text: Schema.String },
  messages: [Message.CompletedDetermineSendTime],
  execute: ({ conversationId, text }) =>
    Clock.currentTimeMillis.pipe(
      Effect.map(epochMillis =>
        Message.CompletedDetermineSendTime({
          conversationId,
          text,
          epochMillis,
        }),
      ),
    ),
})

// UPDATE

const selectedConversation = (model: Model): Option.Option<Conversation> =>
  Array.findFirst(model.conversations, ({ id }) => id === model.selectedId)

const modifyConversation = (
  model: Model,
  id: string,
  modify: (conversation: Conversation) => Conversation,
): Model =>
  modifyFields(model, {
    conversations: Array.map(conversation =>
      conversation.id === id ? modify(conversation) : conversation,
    ),
  })

const modifySelected = (
  model: Model,
  modify: (conversation: Conversation) => Conversation,
): Model => modifyConversation(model, model.selectedId, modify)

const clockFormat = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const readThreadList = (model: Model, id: string) =>
  pipe(
    Array.findFirst(
      model.conversations,
      conversation => conversation.id === id,
    ),
    Option.map(({ threadList }) => threadList),
  )

const writeThreadList = (
  model: Model,
  id: string,
  nextThreadList: VirtualList.Model,
): Model =>
  modifyConversation(model, id, conversation =>
    modifyFields(conversation, { threadList: () => nextThreadList }),
  )

const foldThreadList = Update.foldChildAt({
  update: VirtualList.update,
  readAt: readThreadList,
  writeAt: writeThreadList,
  toParentMessage: (id, message) =>
    Message.GotThreadListMessage({ id, message }),
})

const foldThreadListItemsChanged = Update.foldChildAt({
  update: VirtualList.informItemsChanged,
  readAt: readThreadList,
  writeAt: writeThreadList,
  toParentMessage: (id, message) =>
    Message.GotThreadListMessage({ id, message }),
})

const foldFilterTabs = Update.foldChild({
  update: ChatTabs.update,
  read: (model: Model) => Option.some(model.filterTabs),
  write: (model, nextFilterTabs) =>
    modifyFields(model, { filterTabs: () => nextFilterTabs }),
  toParentMessage: message => Message.GotFilterTabsMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel => ({
      model: modifyFields(stepModel, { filter: () => value }),
    }),
})

const ignoreTooltipOutMessage = Tooltip.OutMessage.match<
  Update.Step<Model, Message>
>({
  Shown: () => stepModel => ({ model: stepModel }),
  Hidden: () => stepModel => ({ model: stepModel }),
})

const foldCallTooltip = Update.foldChild({
  update: Tooltip.update,
  read: (model: Model) => Option.some(model.callTooltip),
  write: (model, nextCallTooltip) =>
    modifyFields(model, { callTooltip: () => nextCallTooltip }),
  toParentMessage: message => Message.GotCallTooltipMessage({ message }),
  foldOutMessage: ignoreTooltipOutMessage,
})

const foldSearchTooltip = Update.foldChild({
  update: Tooltip.update,
  read: (model: Model) => Option.some(model.searchTooltip),
  write: (model, nextSearchTooltip) =>
    modifyFields(model, { searchTooltip: () => nextSearchTooltip }),
  toParentMessage: message => Message.GotSearchTooltipMessage({ message }),
  foldOutMessage: ignoreTooltipOutMessage,
})

const applyChatAction = (
  model: Model,
  action: ChatAction,
): Update.Return<Model, Message> =>
  Match.value(action).pipe(
    Match.withReturnType<Update.Return<Model, Message>>(),
    Match.when('Mark as unread', () => ({
      model: modifySelected(model, conversation =>
        modifyFields(conversation, { unreadCount: () => 1 }),
      ),
    })),
    Match.when('Mute notifications', () => ({
      model: modifySelected(model, conversation =>
        modifyFields(conversation, { isMuted: isMuted => !isMuted }),
      ),
    })),
    Match.when('Clear messages', () => ({
      model: modifySelected(model, conversation =>
        modifyFields(conversation, {
          rows: () => [],
          threadList: () => freshThreadList(conversation.id),
        }),
      ),
    })),
    Match.exhaustive,
  )

const foldConversationMenu = Update.foldChild({
  update: ChatMenu.update,
  read: (model: Model) => Option.some(model.conversationMenu),
  write: (model, nextConversationMenu) =>
    modifyFields(model, { conversationMenu: () => nextConversationMenu }),
  toParentMessage: message => Message.GotConversationMenuMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel =>
      applyChatAction(stepModel, value),
})

const ignoreDialogOutMessage = Dialog.OutMessage.match<
  Update.Step<Model, Message>
>({
  Opened: () => stepModel => ({ model: stepModel }),
  Closed: () => stepModel => ({ model: stepModel }),
})

const readBlockDialog = (model: Model) => Option.some(model.blockDialog)

const writeBlockDialog = (model: Model, nextBlockDialog: Dialog.Model) =>
  modifyFields(model, { blockDialog: () => nextBlockDialog })

const toGotBlockDialogMessage = (message: Dialog.Message): Message =>
  Message.GotBlockDialogMessage({ message })

const foldBlockDialog = Update.foldChild({
  update: Dialog.update,
  read: readBlockDialog,
  write: writeBlockDialog,
  toParentMessage: toGotBlockDialogMessage,
  foldOutMessage: ignoreDialogOutMessage,
})

const openBlockDialog = Update.foldChildStep({
  update: Dialog.open,
  read: readBlockDialog,
  write: writeBlockDialog,
  toParentMessage: toGotBlockDialogMessage,
  foldOutMessage: ignoreDialogOutMessage,
})

const closeBlockDialog = Update.foldChildStep({
  update: Dialog.close,
  read: readBlockDialog,
  write: writeBlockDialog,
  toParentMessage: toGotBlockDialogMessage,
  foldOutMessage: ignoreDialogOutMessage,
})

const selectConversation = (model: Model, id: string): Model => {
  const isSwitching = id !== model.selectedId

  return modifyFields(
    modifyConversation(model, id, conversation =>
      modifyFields(conversation, {
        unreadCount: () => 0,
        threadList: threadList =>
          isSwitching ? freshThreadList(conversation.id) : threadList,
      }),
    ),
    { selectedId: () => id, pane: () => 'Thread' },
  )
}

const sendDraft = (model: Model): Update.Return<Model, Message> =>
  Option.match(selectedConversation(model), {
    onNone: () => ({ model }),
    onSome: conversation => {
      const text = String.trim(conversation.draft)

      return String.isEmpty(text) || conversation.isBlocked
        ? { model }
        : {
            model: modifySelected(model, selected =>
              modifyFields(selected, { draft: () => '' }),
            ),
            commands: [
              DetermineSendTime({ conversationId: conversation.id, text }),
            ],
          }
    },
  })

const sendAttachment = (model: Model): Update.Return<Model, Message> =>
  Option.match(selectedConversation(model), {
    onNone: () => ({ model }),
    onSome: conversation =>
      conversation.isBlocked
        ? { model }
        : {
            model,
            commands: [
              DetermineSendTime({
                conversationId: conversation.id,
                text: ATTACHMENT_TEXT,
              }),
            ],
          },
  })

const appendSentMessage = (
  model: Model,
  conversationId: string,
  text: string,
  epochMillis: number,
): Update.Return<Model, Message> => {
  const nextModel = modifyConversation(model, conversationId, conversation =>
    modifyFields(conversation, {
      rows: rows =>
        Array.append(
          rows,
          ThreadRow.Bubble({
            id: `${conversationId}-${rows.length}`,
            isMine: true,
            maybeAuthor: Option.none(),
            text,
            time: clockFormat.format(epochMillis),
            status: 'sent',
          }),
        ),
    }),
  )

  const rowKeys = pipe(
    Array.findFirst(nextModel.conversations, ({ id }) => id === conversationId),
    Option.match({
      onNone: () => [],
      onSome: ({ rows }) => Array.map(rows, ({ id }) => id),
    }),
  )

  return foldThreadListItemsChanged(nextModel, conversationId, rowKeys)
}

const toggleCall = (model: Model): Model =>
  modifyFields(model, {
    callStatus: callStatus =>
      CallStatus.match(callStatus, {
        Idle: () => CallStatus.Ringing({ conversationId: model.selectedId }),
        Ringing: () => CallStatus.Idle(),
      }),
  })

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotFilterTabsMessage: ({ message: tabsMessage }) =>
      foldFilterTabs(model, tabsMessage),

    GotThreadListMessage: ({ id, message: listMessage }) =>
      foldThreadList(model, id, listMessage),

    GotCallTooltipMessage: ({ message: tooltipMessage }) =>
      foldCallTooltip(model, tooltipMessage),

    GotSearchTooltipMessage: ({ message: tooltipMessage }) =>
      foldSearchTooltip(model, tooltipMessage),

    GotConversationMenuMessage: ({ message: menuMessage }) =>
      foldConversationMenu(model, menuMessage),

    GotBlockDialogMessage: ({ message: dialogMessage }) =>
      foldBlockDialog(model, dialogMessage),

    UpdatedQuery: ({ value }) => ({
      model: modifyFields(model, { query: () => value }),
    }),

    ClickedClearQuery: () => ({
      model: modifyFields(model, { query: () => '' }),
    }),

    SelectedConversation: ({ id }) => ({
      model: selectConversation(model, id),
    }),

    ClickedBackToList: () => ({
      model: modifyFields(model, { pane: () => 'List' }),
    }),

    ClickedCall: () => ({ model: toggleCall(model) }),

    ClickedSearchChats: () => ({
      model: modifyFields(model, { pane: () => 'List' }),
      commands: [FocusSearch()],
    }),

    CompletedFocusSearch: () => ({ model }),

    UpdatedDraft: ({ value }) => ({
      model: modifySelected(model, conversation =>
        modifyFields(conversation, { draft: () => value }),
      ),
    }),

    PressedComposerEnter: () => sendDraft(model),

    ClickedSend: () => sendDraft(model),

    ClickedAttach: () => sendAttachment(model),

    CompletedDetermineSendTime: ({ conversationId, text, epochMillis }) =>
      appendSentMessage(model, conversationId, text, epochMillis),

    ToggledSuggestReplies: ({ isPressed }) => ({
      model: modifyFields(model, { areSuggestionsOn: () => isPressed }),
    }),

    ClickedSuggestion: ({ text }) => ({
      model: modifySelected(model, conversation =>
        modifyFields(conversation, { draft: () => text }),
      ),
    }),

    ToggledMute: ({ isChecked }) => ({
      model: modifySelected(model, conversation =>
        modifyFields(conversation, { isMuted: () => isChecked }),
      ),
    }),

    ToggledSharedMedia: ({ isOpen }) => ({
      model: modifyFields(model, { isSharedMediaOpen: () => isOpen }),
    }),

    ClickedBlock: () => openBlockDialog(model),

    ClickedConfirmBlock: () =>
      Update.combine(model, [
        stepModel => ({
          model: modifySelected(stepModel, conversation =>
            modifyFields(conversation, { isBlocked: () => true }),
          ),
        }),
        closeBlockDialog,
      ]),

    ClickedUnblock: () => ({
      model: modifySelected(model, conversation =>
        modifyFields(conversation, { isBlocked: () => false }),
      ),
    }),
  })

// VIEW

const initialsOf = (name: string): string =>
  pipe(
    name,
    String.split(' '),
    Array.map(word => word.charAt(0)),
    Array.take(2),
    Array.join(''),
  )

const matchesFilter = (
  filter: ChatFilter,
  conversation: Conversation,
): boolean =>
  Match.value(filter).pipe(
    Match.withReturnType<boolean>(),
    Match.when('All', () => true),
    Match.when('Unread', () => conversation.unreadCount > 0),
    Match.when('Groups', () => conversation.isGroup),
    Match.exhaustive,
  )

type LastBubble = Readonly<{ text: string; time: string; isMine: boolean }>

const maybeLastBubble = (
  conversation: Conversation,
): Option.Option<LastBubble> =>
  Array.reduce(
    conversation.rows,
    Option.none<LastBubble>(),
    (maybeBubble, row) =>
      ThreadRow.match(row, {
        Day: () => maybeBubble,
        Bubble: ({ text, time, isMine }) => Option.some({ text, time, isMine }),
      }),
  )

const previewOf = (conversation: Conversation): string =>
  Option.match(maybeLastBubble(conversation), {
    onNone: () => 'No messages yet',
    onSome: ({ text, isMine }) => (isMine ? `You: ${text}` : text),
  })

const matchesQuery = (query: string, conversation: Conversation): boolean => {
  const needle = pipe(query, String.trim, String.toLowerCase)

  return (
    String.isEmpty(needle) ||
    pipe(conversation.name, String.toLowerCase, String.includes(needle)) ||
    pipe(previewOf(conversation), String.toLowerCase, String.includes(needle))
  )
}

const visibleConversations = (
  model: Model,
  filter: ChatFilter,
): ReadonlyArray<Conversation> =>
  pipe(
    model.conversations,
    Array.filter(conversation => matchesFilter(filter, conversation)),
    Array.filter(conversation => matchesQuery(model.query, conversation)),
  )

const isOnline = (conversation: Conversation): boolean =>
  !conversation.isGroup && Option.isNone(conversation.maybeLastSeen)

const presenceLabel = (conversation: Conversation): string =>
  conversation.isGroup
    ? conversation.detail
    : Option.getOrElse(conversation.maybeLastSeen, () => 'online')

const presenceDot = (h: HtmlBuilder<Message>): Html =>
  h.span([
    h.AriaHidden(true),
    h.Class('size-1.5 shrink-0 rounded-full bg-brand'),
  ])

const presenceLine = (
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [h.Class('flex items-center gap-1.5 truncate text-muted-foreground')],
    [
      isOnline(conversation) ? presenceDot(h) : h.empty,
      presenceLabel(conversation),
    ],
  )

const avatarOf = (
  conversation: Conversation,
  size: Avatar.Size,
  h: HtmlBuilder<Message>,
): Html =>
  Avatar.view(
    {
      alt: conversation.name,
      maybeSrc: Option.none(),
      fallback: [initialsOf(conversation.name)],
      size,
    },
    h,
  )

const unreadBadge = (
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  conversation.unreadCount > 0
    ? Badge.view(
        {
          variant: conversation.isMuted ? 'secondary' : 'default',
          children: [
            `${conversation.unreadCount}`,
            h.span([h.Class('sr-only')], [' unread']),
          ],
        },
        h,
      )
    : h.empty

const conversationRow = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html => {
  const isSelected = conversation.id === model.selectedId
  const time = Option.match(maybeLastBubble(conversation), {
    onNone: () => '',
    onSome: ({ time: lastTime }) => lastTime,
  })

  return h.keyed('div')(
    conversation.id,
    [h.Role('listitem')],
    [
      h.button(
        [
          h.Type('button'),
          h.Class(
            Item.className({
              size: 'sm',
              isLink: true,
              className:
                'flex-nowrap cursor-pointer text-left data-selected:bg-muted',
            }),
          ),
          ...(isSelected
            ? [h.DataAttribute('selected', ''), h.AriaCurrent('true')]
            : []),
          h.OnClick(Message.SelectedConversation({ id: conversation.id })),
        ],
        [
          Item.media({ children: [avatarOf(conversation, 'default', h)] }, h),
          Item.content(
            {
              className: 'min-w-0',
              children: [
                Item.title({ children: [conversation.name] }, h),
                Item.description(
                  {
                    className: 'line-clamp-1',
                    children: [previewOf(conversation)],
                  },
                  h,
                ),
              ],
            },
            h,
          ),
          Item.actions(
            {
              className: 'flex-col items-end gap-1',
              children: [
                h.span(
                  [
                    h.Class(
                      'text-[0.625rem] text-muted-foreground tabular-nums',
                    ),
                  ],
                  [time],
                ),
                unreadBadge(conversation, h),
              ],
            },
            h,
          ),
        ],
      ),
    ],
  )
}

const conversationList = (
  model: Model,
  filter: ChatFilter,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Array.match(visibleConversations(model, filter), {
    onEmpty: () => [
      h.p(
        [h.Class('p-6 text-center text-muted-foreground')],
        ['No chats match.'],
      ),
    ],
    onNonEmpty: conversations => [
      Item.group(
        {
          className: 'gap-0.5',
          children: Array.map(conversations, conversation =>
            conversationRow(model, conversation, h),
          ),
        },
        h,
      ),
    ],
  })

const searchEnd = (query: string, h: HtmlBuilder<Message>) =>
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
      value: model.query,
      onInput: value => Message.UpdatedQuery({ value }),
      placeholder: 'Search chats',
      label: [h.span([h.Class('sr-only')], ['Search chats'])],
      className: 'gap-0',
      inlineStart: [Icon.search('')],
      ...searchEnd(model.query, h),
    },
    h,
  )

const filterTabs = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.filterTabs.id,
    model: model.filterTabs,
    view: ChatTabs.view,
    viewInputs: {
      tabs: CHAT_FILTERS,
      selectedValue: model.filter,
      ariaLabel: 'Filter chats',
      variant: 'line',
      tabToContent: filter => [filter],
      panelToContent: filter => conversationList(model, filter, h),
      className: 'min-h-0 flex-1 gap-0 px-2',
      listClassName: 'w-full',
      panelClassName: 'min-h-0 flex-1 overflow-y-auto pt-2',
    },
    toParentMessage: message => Message.GotFilterTabsMessage({ message }),
  })

const listColumn = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.section(
    [
      h.AriaLabel('Conversations'),
      h.Class(
        `min-h-0 w-full flex-col border-r border-border md:flex md:w-80 md:shrink-0 ${
          model.pane === 'List' ? 'flex' : 'hidden'
        }`,
      ),
    ],
    [
      h.div(
        [h.Class('flex flex-col gap-3 p-3')],
        [
          h.h2([h.Class('text-sm font-medium')], ['Chats']),
          searchField(model, h),
        ],
      ),
      filterTabs(model, h),
    ],
  )

const dayRow = (label: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full items-center gap-3 py-2')],
    [
      Separator.view({ className: 'flex-1 shrink data-horizontal:w-auto' }, h),
      h.span([h.Class('text-[0.625rem] text-muted-foreground')], [label]),
      Separator.view({ className: 'flex-1 shrink data-horizontal:w-auto' }, h),
    ],
  )

const statusLabel = (status: MessageStatus): string =>
  Match.value(status).pipe(
    Match.withReturnType<string>(),
    Match.when('sent', () => 'Sent'),
    Match.when('delivered', () => 'Delivered'),
    Match.when('read', () => 'Read'),
    Match.exhaustive,
  )

const statusTicks = (status: MessageStatus, h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.Class('inline-flex items-center')],
    [
      Match.value(status).pipe(
        Match.withReturnType<Html>(),
        Match.when('sent', () =>
          Icon.check('size-3.5 text-primary-foreground/60'),
        ),
        Match.when('delivered', () =>
          Icon.checkCheck('size-3.5 text-primary-foreground/60'),
        ),
        Match.when('read', () =>
          Icon.checkCheck('size-3.5 text-brand dark:text-brand-foreground'),
        ),
        Match.exhaustive,
      ),
      h.span(
        [h.Class('sr-only')],
        [`${MESSAGE_STATUS_LABEL}: ${statusLabel(status)}`],
      ),
    ],
  )

type BubbleFields = Readonly<{
  isMine: boolean
  maybeAuthor: Option.Option<string>
  text: string
  time: string
  status: MessageStatus
}>

const bubbleView = (bubble: BubbleFields, h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class(
        bubble.isMine ? 'flex w-full justify-end' : 'flex w-full justify-start',
      ),
    ],
    [
      h.div(
        [
          h.Class(
            bubble.isMine
              ? 'flex max-w-[85%] flex-col rounded-2xl rounded-br-sm bg-primary px-3 py-1.5 text-primary-foreground sm:max-w-[75%]'
              : 'flex max-w-[85%] flex-col rounded-2xl rounded-bl-sm bg-muted px-3 py-1.5 text-foreground sm:max-w-[75%]',
          ),
        ],
        [
          Option.match(bubble.maybeAuthor, {
            onNone: () => h.empty,
            onSome: author =>
              h.p(
                [h.Class('text-[0.625rem] font-medium text-muted-foreground')],
                [author],
              ),
          }),
          h.p(
            [h.Class('text-xs/relaxed break-words whitespace-pre-wrap')],
            [bubble.text],
          ),
          h.span(
            [
              h.Class(
                'mt-0.5 flex items-center justify-end gap-1 text-[0.625rem] tabular-nums',
              ),
            ],
            [
              h.span([h.Class('opacity-70')], [bubble.time]),
              bubble.isMine ? statusTicks(bubble.status, h) : h.empty,
            ],
          ),
        ],
      ),
    ],
  )

const rowContent = (
  row: ThreadRow,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  ThreadRow.match<ReadonlyArray<Html>>(row, {
    Day: ({ label }) => [dayRow(label, h)],
    Bubble: bubble => [bubbleView(bubble, h)],
  })

const rowEstimate = (row: ThreadRow): number =>
  ThreadRow.match(row, {
    Day: () => DAY_ROW_HEIGHT_PX,
    Bubble: () => BUBBLE_ROW_HEIGHT_PX,
  })

const emptyThread = (
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.Class(
        'flex min-h-0 flex-1 items-center justify-center p-6 text-center text-muted-foreground',
      ),
    ],
    [`No messages yet. Say hello to ${conversation.name}.`],
  )

const messageList = (
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(conversation.rows, {
    onEmpty: () => emptyThread(conversation, h),
    onNonEmpty: rows =>
      h.submodel({
        slotId: conversation.threadList.id,
        model: conversation.threadList,
        view: ThreadListView,
        viewInputs: {
          items: rows,
          itemToKey: row => row.id,
          dynamicRowHeights: true,
          itemToEstimatedRowHeightPx: rowEstimate,
          contentAlignment: 'End',
          itemToContent: row => rowContent(row, h),
          label: `Chat with ${conversation.name}`,
          className: 'min-h-0 flex-1 rounded-none ring-0',
          rowClassName: 'border-transparent px-4 py-1 gap-0',
        },
        toParentMessage: message =>
          Message.GotThreadListMessage({ id: conversation.id, message }),
      }),
  })

const callTooltip = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html => {
  const isRinging = CallStatus.match(model.callStatus, {
    Idle: () => false,
    Ringing: ({ conversationId }) => conversationId === conversation.id,
  })

  return h.submodel({
    slotId: model.callTooltip.id,
    model: model.callTooltip,
    view: Tooltip.view,
    viewInputs: {
      ariaLabel: isRinging ? 'End the call' : 'Call',
      buttonVariant: isRinging ? 'destructive' : 'ghost',
      buttonSize: 'icon',
      toTrigger: ({ attributes, className }) =>
        h.button(
          [...attributes, h.Class(className), h.OnClick(Message.ClickedCall())],
          [Icon.phone('')],
        ),
      content: [isRinging ? 'End the call' : 'Call'],
    },
    toParentMessage: message => Message.GotCallTooltipMessage({ message }),
  })
}

const searchTooltip = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.searchTooltip.id,
    model: model.searchTooltip,
    view: Tooltip.view,
    viewInputs: {
      ariaLabel: 'Search chats',
      buttonVariant: 'ghost',
      buttonSize: 'icon',
      toTrigger: ({ attributes, className }) =>
        h.button(
          [
            ...attributes,
            h.Class(className),
            h.OnClick(Message.ClickedSearchChats()),
          ],
          [Icon.search('')],
        ),
      content: ['Search chats'],
    },
    toParentMessage: message => Message.GotSearchTooltipMessage({ message }),
  })

const conversationMenu = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.conversationMenu.id,
    model: model.conversationMenu,
    view: ChatMenu.view,
    viewInputs: {
      items: CHAT_ACTIONS,
      itemToContent: action => h.span([], [action]),
      itemToVariant: action =>
        action === 'Clear messages' ? 'destructive' : 'default',
      buttonContent: Icon.ellipsis(''),
      buttonVariant: 'ghost',
      buttonSize: 'icon',
      ariaLabel: 'Conversation actions',
      anchor: { placement: 'bottom-end', gap: 4, padding: 8 },
    },
    toParentMessage: message => Message.GotConversationMenuMessage({ message }),
  })

const ringingBadge = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  CallStatus.match(model.callStatus, {
    Idle: () => h.empty,
    Ringing: ({ conversationId }) =>
      conversationId === conversation.id
        ? Badge.view({ variant: 'outline', children: ['Calling…'] }, h)
        : h.empty,
  })

const threadHeader = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  h.header(
    [h.Class('flex items-center gap-2 border-b border-border px-3 py-2')],
    [
      Button.view(
        {
          variant: 'ghost',
          size: 'icon',
          className: 'md:hidden',
          onClick: Message.ClickedBackToList(),
          attributes: [h.AriaLabel('Back to chats')],
          children: [Icon.chevronLeft('')],
        },
        h,
      ),
      avatarOf(conversation, 'default', h),
      h.div(
        [h.Class('flex min-w-0 flex-1 flex-col')],
        [
          h.h2([h.Class('truncate text-sm font-medium')], [conversation.name]),
          presenceLine(conversation, h),
        ],
      ),
      ringingBadge(model, conversation, h),
      callTooltip(model, conversation, h),
      searchTooltip(model, h),
      conversationMenu(model, h),
    ],
  )

const suggestionRow = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => {
  const isWaitingForReply = Option.match(maybeLastBubble(conversation), {
    onNone: () => false,
    onSome: ({ isMine }) => !isMine,
  })

  return model.areSuggestionsOn && isWaitingForReply
    ? Array.map(conversation.suggestions, suggestion =>
        Button.view(
          {
            variant: 'outline',
            size: 'xs',
            onClick: Message.ClickedSuggestion({ text: suggestion }),
            children: [suggestion],
          },
          h,
        ),
      )
    : []
}

const composer = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html => {
  const canSend =
    !conversation.isBlocked &&
    pipe(conversation.draft, String.trim, String.isNonEmpty)

  return h.div(
    [h.Class('flex flex-col gap-2 border-t border-border p-3')],
    [
      h.div(
        [h.Class('flex flex-wrap items-center gap-2')],
        [
          Toggle.view(
            {
              isPressed: model.areSuggestionsOn,
              onToggle: isPressed =>
                Message.ToggledSuggestReplies({ isPressed }),
              variant: 'outline',
              size: 'sm',
              children: ['Suggest replies'],
            },
            h,
          ),
          ...suggestionRow(model, conversation, h),
        ],
      ),
      h.div(
        [h.Class('flex items-end gap-2')],
        [
          Button.view(
            {
              variant: 'ghost',
              size: 'icon',
              isDisabled: conversation.isBlocked,
              onClick: Message.ClickedAttach(),
              attributes: [h.AriaLabel('Attach a file')],
              children: [Icon.paperclip('')],
            },
            h,
          ),
          Textarea.view(
            {
              id: 'chat-composer',
              value: conversation.draft,
              onInput: value => Message.UpdatedDraft({ value }),
              placeholder: conversation.isBlocked
                ? 'Unblock this contact to write'
                : 'Write a message',
              isDisabled: conversation.isBlocked,
              label: [h.span([h.Class('sr-only')], ['Message'])],
              className: 'min-w-0 flex-1 gap-0',
              textareaClassName: 'max-h-32 min-h-8 py-1.5',
              textareaAttributes: [
                h.Rows(1),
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
              onClick: Message.ClickedSend(),
              isDisabled: !canSend,
              children: ['Send'],
            },
            h,
          ),
        ],
      ),
    ],
  )
}

const threadColumn = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  h.section(
    [
      h.AriaLabel('Messages'),
      h.Class(
        `min-h-0 min-w-0 flex-1 flex-col md:flex ${
          model.pane === 'Thread' ? 'flex' : 'hidden'
        }`,
      ),
    ],
    [
      threadHeader(model, conversation, h),
      messageList(conversation, h),
      composer(model, conversation, h),
    ],
  )

const mediaTile = (
  tile: MediaTile,
  index: number,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('div')(tile, [
    h.Class(
      `aspect-square rounded-md ${MEDIA_TILE_CLASS_NAMES[index % MEDIA_TILE_CLASS_NAMES.length]}`,
    ),
  ])

const blockControl = (
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  conversation.isBlocked
    ? Button.view(
        {
          variant: 'outline',
          className: 'mt-auto w-full',
          onClick: Message.ClickedUnblock(),
          children: ['Unblock'],
        },
        h,
      )
    : Button.view(
        {
          variant: 'destructive',
          className: 'mt-auto w-full',
          onClick: Message.ClickedBlock(),
          children: ['Block'],
        },
        h,
      )

const contactColumn = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  h.aside(
    [
      h.AriaLabel('Contact info'),
      h.Class(
        'hidden min-h-0 w-72 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border p-4 lg:flex',
      ),
    ],
    [
      h.div(
        [h.Class('flex flex-col items-center gap-2 text-center')],
        [
          avatarOf(conversation, 'lg', h),
          h.h3([h.Class('text-sm font-medium')], [conversation.name]),
          h.p([h.Class('text-muted-foreground')], [conversation.detail]),
          conversation.isBlocked
            ? Badge.view({ variant: 'destructive', children: ['Blocked'] }, h)
            : h.empty,
        ],
      ),
      Separator.view({}, h),
      Switch.view(
        {
          id: 'chat-mute',
          isChecked: conversation.isMuted,
          onToggle: isChecked => Message.ToggledMute({ isChecked }),
          label: ['Mute'],
          description: ['Silence notifications from this chat.'],
        },
        h,
      ),
      Disclosure.view(
        {
          id: 'chat-shared-media',
          isOpen: model.isSharedMediaOpen,
          onToggle: isOpen => Message.ToggledSharedMedia({ isOpen }),
          label: ['Shared media'],
          children: [
            h.div(
              [h.Class('grid grid-cols-3 gap-1')],
              Array.map(MEDIA_TILES, (tile, index) =>
                mediaTile(tile, index, h),
              ),
            ),
          ],
        },
        h,
      ),
      blockControl(conversation, h),
    ],
  )

const blockDialogContent =
  (name: string, h: HtmlBuilder<Message>) =>
  ({ title, description, closeButton }: Dialog.Content) => [
    Dialog.header(
      {
        children: [
          Dialog.title({ attributes: title, children: [`Block ${name}?`] }, h),
          Dialog.description(
            {
              attributes: description,
              children: [
                'They will not be able to message you or see when you are online. You can unblock them at any time.',
              ],
            },
            h,
          ),
        ],
      },
      h,
    ),
    Dialog.footer(
      {
        children: [
          Dialog.closeButton(
            { attributes: closeButton, children: ['Cancel'] },
            h,
          ),
          Button.view(
            {
              variant: 'destructive',
              onClick: Message.ClickedConfirmBlock(),
              children: ['Block contact'],
            },
            h,
          ),
        ],
      },
      h,
    ),
  ]

const blockDialog = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.blockDialog.id,
    model: model.blockDialog,
    view: Dialog.view,
    viewInputs: {
      hasDescription: true,
      toContent: blockDialogContent(
        Option.match(selectedConversation(model), {
          onNone: () => 'this contact',
          onSome: ({ name }) => name,
        }),
        h,
      ),
    },
    toParentMessage: toGotBlockDialogMessage,
  })

const selectedColumns = (
  model: Model,
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  threadColumn(model, conversation, h),
  contactColumn(model, conversation, h),
]

export const view = Submodel.defineView<Model, Message>((model, h) =>
  h.div(
    [h.Class('flex h-full min-h-[32rem] w-full bg-background text-foreground')],
    [
      listColumn(model, h),
      ...Option.match(selectedConversation(model), {
        onNone: () => [],
        onSome: conversation => selectedColumns(model, conversation, h),
      }),
      blockDialog(model, h),
    ],
  ),
)
