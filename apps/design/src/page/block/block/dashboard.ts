import { Array, Effect, Match, Option, Schema, pipe } from 'effect'
import { Submodel, Update } from 'foldkit'
import * as Dates from 'foldkit/calendar'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Avatar,
  Badge,
  Button,
  Card,
  DatePicker,
  Icon,
  Item,
  Menu,
  Progress,
  Table,
  Tabs,
  Typography,
} from '@robotina/ui'

import type { BlockEntry } from '../../../catalogue'
import * as Sidebar from './sidebar'

export const meta: BlockEntry = {
  slug: 'dashboard',
  title: 'Dashboard',
  description: 'Stat cards, a conversations table and the agent status.',
}

// DOMAIN

const AnsweredFrom = Schema.Literals(['iPhone', 'MacBook Air', 'Agent'])
type AnsweredFrom = typeof AnsweredFrom.Type

const DashboardTab = Schema.Literals(['Overview', 'Agent', 'Devices'])
type DashboardTab = typeof DashboardTab.Type

const DASHBOARD_TABS: ReadonlyArray<DashboardTab> = DashboardTab.literals

const RowAction = Schema.Literals(['Mark as read', 'Mute', 'Archive'])
type RowAction = typeof RowAction.Type

const ROW_ACTIONS: ReadonlyArray<RowAction> = RowAction.literals

const AgentStatus = defineTaggedUnion({
  Running: {},
  Paused: {},
})
type AgentStatus = typeof AgentStatus.Type

const Conversation = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  preview: Schema.String,
  unread: Schema.Number,
  time: Schema.String,
  answeredFrom: AnsweredFrom,
  isMuted: Schema.Boolean,
  menu: Menu.Model,
})
type Conversation = typeof Conversation.Type

type ConversationSeed = Omit<Conversation, 'isMuted' | 'menu'>

const CONVERSATIONS: ReadonlyArray<ConversationSeed> = [
  {
    id: 'ana',
    name: 'Ana Souza',
    preview: 'Can you send the invoice?',
    unread: 3,
    time: '09:41',
    answeredFrom: 'iPhone',
  },
  {
    id: 'design',
    name: 'Design team',
    preview: 'Marcos: v2 is on Figma now',
    unread: 12,
    time: '09:12',
    answeredFrom: 'Agent',
  },
  {
    id: 'mom',
    name: 'Mom',
    preview: 'Call me when you land',
    unread: 1,
    time: '08:55',
    answeredFrom: 'iPhone',
  },
  {
    id: 'tomas',
    name: 'Tomás Vega',
    preview: 'Voice message (0:42)',
    unread: 0,
    time: 'Yesterday',
    answeredFrom: 'MacBook Air',
  },
  {
    id: 'sofia',
    name: 'Sofia Reis',
    preview: 'Thanks! Confirmed for Friday',
    unread: 0,
    time: 'Yesterday',
    answeredFrom: 'Agent',
  },
  {
    id: 'beatriz',
    name: 'Beatriz Costa',
    preview: 'Photos from the launch',
    unread: 2,
    time: 'Monday',
    answeredFrom: 'MacBook Air',
  },
]

type Stat = Readonly<{
  label: string
  value: string
  maybeChange: Option.Option<string>
  points: ReadonlyArray<number>
}>

const STATS: ReadonlyArray<Stat> = [
  {
    label: 'Conversations',
    value: '128',
    maybeChange: Option.none(),
    points: [92, 98, 95, 104, 110, 108, 119, 128],
  },
  {
    label: 'Messages sent',
    value: '1,284',
    maybeChange: Option.none(),
    points: [610, 780, 720, 940, 880, 1010, 1150, 1284],
  },
  {
    label: 'Replies by the agent',
    value: '342',
    maybeChange: Option.some('+12%'),
    points: [180, 205, 198, 240, 262, 281, 310, 342],
  },
  {
    label: 'Model latency',
    value: '420 ms',
    maybeChange: Option.none(),
    points: [610, 580, 540, 560, 500, 470, 450, 420],
  },
]

type LinkedDevice = Readonly<{
  id: string
  name: string
  detail: string
  isPrimary: boolean
}>

const LINKED_DEVICES: ReadonlyArray<LinkedDevice> = [
  { id: 'iphone', name: 'iPhone 15', detail: 'Online now', isPrimary: true },
  {
    id: 'macbook',
    name: 'MacBook Air',
    detail: 'Active 4 min ago',
    isPrimary: false,
  },
  {
    id: 'ipad',
    name: 'iPad mini',
    detail: 'Active 3 days ago',
    isPrimary: false,
  },
]

const REPLIES_TODAY = 18

const REPLIES_QUOTA = 24

const DashboardTabs = Tabs.create<DashboardTab>()

const RowMenu = Menu.create<RowAction>()

const makeConversation = (seed: ConversationSeed): Conversation => ({
  ...seed,
  isMuted: false,
  menu: Menu.init({ id: `dashboard-block-row-${seed.id}`, isAnimated: true }),
})

// MODEL

export const Model = Schema.Struct({
  shell: Sidebar.Model,
  datePicker: DatePicker.Model,
  maybeDate: Schema.Option(Dates.CalendarDate),
  tabs: Tabs.Model,
  tab: DashboardTab,
  conversations: Schema.Array(Conversation),
  agentStatus: AgentStatus,
})
export type Model = typeof Model.Type

export const init = (): Model => {
  const today = Effect.runSync(Dates.today.local)

  return {
    shell: Sidebar.init({
      id: 'dashboard-block',
      maybeSection: Option.none(),
    }),
    datePicker: DatePicker.init({
      id: 'dashboard-block-date',
      today,
      isAnimated: true,
    }),
    maybeDate: Option.some(today),
    tabs: Tabs.init({ id: 'dashboard-block-tabs' }),
    tab: 'Overview',
    conversations: Array.map(CONVERSATIONS, makeConversation),
    agentStatus: AgentStatus.Running(),
  }
}

// MESSAGE

export const Message = defineMessageUnion({
  GotShellMessage: { message: Sidebar.Message },
  GotDatePickerMessage: { message: DatePicker.Message },
  GotTabsMessage: { message: Tabs.Message },
  GotRowMenuMessage: { conversationId: Schema.String, message: Menu.Message },
  ClickedToggleAgent: {},
  ClickedReviewDrafts: {},
})
export type Message = typeof Message.Type

// UPDATE

const modifyConversation = (
  model: Model,
  conversationId: string,
  change: (conversation: Conversation) => Conversation,
): Model =>
  modifyFields(model, {
    conversations: Array.map(conversation =>
      conversation.id === conversationId ? change(conversation) : conversation,
    ),
  })

const applyRowAction = (
  model: Model,
  conversationId: string,
  action: RowAction,
): Model =>
  Match.value(action).pipe(
    Match.withReturnType<Model>(),
    Match.when('Mark as read', () =>
      modifyConversation(model, conversationId, conversation =>
        modifyFields(conversation, { unread: () => 0 }),
      ),
    ),
    Match.when('Mute', () =>
      modifyConversation(model, conversationId, conversation =>
        modifyFields(conversation, { isMuted: isMuted => !isMuted }),
      ),
    ),
    Match.when('Archive', () =>
      modifyFields(model, {
        conversations: Array.filter(
          conversation => conversation.id !== conversationId,
        ),
      }),
    ),
    Match.exhaustive,
  )

const foldShell = Update.foldChild({
  update: Sidebar.update,
  read: (model: Model) => Option.some(model.shell),
  write: (model, nextShell) => modifyFields(model, { shell: () => nextShell }),
  toParentMessage: message => Message.GotShellMessage({ message }),
})

const foldShellSelection = Update.foldChild({
  update: Sidebar.selectSection,
  read: (model: Model) => Option.some(model.shell),
  write: (model, nextShell) => modifyFields(model, { shell: () => nextShell }),
  toParentMessage: message => Message.GotShellMessage({ message }),
})

const foldDatePicker = Update.foldChild({
  update: DatePicker.update,
  read: (model: Model) => Option.some(model.datePicker),
  write: (model, nextDatePicker) =>
    modifyFields(model, { datePicker: () => nextDatePicker }),
  toParentMessage: message => Message.GotDatePickerMessage({ message }),
  foldOutMessage: DatePicker.OutMessage.match<Update.Step<Model, Message>>({
    SelectedDate:
      ({ date }) =>
      model => ({
        model: modifyFields(model, { maybeDate: () => Option.some(date) }),
      }),
    ClearedDate: () => model => ({
      model: modifyFields(model, { maybeDate: () => Option.none() }),
    }),
    ChangedViewMonth: () => model => ({ model }),
  }),
})

const foldTabs = Update.foldChild({
  update: DashboardTabs.update,
  read: (model: Model) => Option.some(model.tabs),
  write: (model, nextTabs) => modifyFields(model, { tabs: () => nextTabs }),
  toParentMessage: message => Message.GotTabsMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel => ({
      model: modifyFields(stepModel, { tab: () => value }),
    }),
})

const foldRowMenu = Update.foldChildAt({
  update: RowMenu.update,
  readAt: (model: Model, conversationId: string) =>
    pipe(
      model.conversations,
      Array.findFirst(conversation => conversation.id === conversationId),
      Option.map(conversation => conversation.menu),
    ),
  writeAt: (model, conversationId, nextMenu) =>
    modifyConversation(model, conversationId, conversation =>
      modifyFields(conversation, { menu: () => nextMenu }),
    ),
  toParentMessage: (conversationId, message) =>
    Message.GotRowMenuMessage({ conversationId, message }),
  foldOutMessage: conversationId =>
    Menu.OutMessage.match<
      Update.Step<Model, Message>,
      Menu.OutMessage<RowAction>
    >({
      Selected:
        ({ value }) =>
        model => ({ model: applyRowAction(model, conversationId, value) }),
    }),
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotShellMessage: ({ message: shellMessage }) =>
      foldShell(model, shellMessage),

    GotDatePickerMessage: ({ message: datePickerMessage }) =>
      foldDatePicker(model, datePickerMessage),

    GotTabsMessage: ({ message: tabsMessage }) => foldTabs(model, tabsMessage),

    GotRowMenuMessage: ({ conversationId, message: rowMenuMessage }) =>
      foldRowMenu(model, conversationId, rowMenuMessage),

    ClickedToggleAgent: () => ({
      model: modifyFields(model, {
        agentStatus: status =>
          AgentStatus.match(status, {
            Running: () => AgentStatus.Paused(),
            Paused: () => AgentStatus.Running(),
          }),
      }),
    }),

    ClickedReviewDrafts: () => foldShellSelection(model, 'Agent'),
  })

// VIEW

const initialsOf = (name: string): string =>
  pipe(
    name.split(' '),
    Array.take(2),
    Array.map(word => word.charAt(0)),
    Array.join(''),
  )

const isSameDay = (
  date: Dates.CalendarDate,
  other: Dates.CalendarDate,
): boolean =>
  date.year === other.year &&
  date.month === other.month &&
  date.day === other.day

const dateTitle = (model: Model): string =>
  Option.match(model.maybeDate, {
    onNone: () => 'Today',
    onSome: date =>
      isSameDay(date, model.datePicker.calendar.today)
        ? 'Today'
        : Dates.formatLong(date, model.datePicker.calendar.locale),
  })

const SPARKLINE_WIDTH = 100

const SPARKLINE_HEIGHT = 24

const SPARKLINE_INSET = 2

const sparklinePath = (points: ReadonlyArray<number>): string => {
  const low = Math.min(...points)
  const span = Math.max(...points) - low
  const step = SPARKLINE_WIDTH / (points.length - 1)
  const drawableHeight = SPARKLINE_HEIGHT - SPARKLINE_INSET * 2

  return pipe(
    points,
    Array.map((value, index) => {
      const x = (index * step).toFixed(1)
      const y = (
        SPARKLINE_HEIGHT -
        SPARKLINE_INSET -
        ((value - low) / span) * drawableHeight
      ).toFixed(1)

      return `${index === 0 ? 'M' : 'L'}${x} ${y}`
    }),
    Array.join(' '),
  )
}

const sparkline = (points: ReadonlyArray<number>, h: HtmlBuilder<Message>) =>
  h.svg(
    [
      h.AriaHidden(true),
      h.Class('h-10 w-full overflow-visible'),
      h.Xmlns('http://www.w3.org/2000/svg'),
      h.ViewBox(`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`),
      h.PreserveAspectRatio('none'),
      h.Fill('none'),
    ],
    [
      h.path([
        h.D(sparklinePath(points)),
        h.Class('stroke-chart-2'),
        h.Fill('none'),
        h.StrokeWidth('1.5'),
        h.StrokeLinecap('round'),
        h.StrokeLinejoin('round'),
        h.VectorEffect('non-scaling-stroke'),
      ]),
    ],
  )

const statCard = (stat: Stat, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      size: 'sm',
      children: [
        Card.header(
          {
            children: [
              Card.description({ children: [stat.label] }, h),
              Card.title(
                {
                  className: 'text-2xl tabular-nums',
                  children: [stat.value],
                },
                h,
              ),
              Option.match(stat.maybeChange, {
                onNone: () => h.empty,
                onSome: change =>
                  Card.action(
                    {
                      children: [
                        Badge.view(
                          { variant: 'secondary', children: [change] },
                          h,
                        ),
                      ],
                    },
                    h,
                  ),
              }),
            ],
          },
          h,
        ),
        Card.content({ children: [sparkline(stat.points, h)] }, h),
      ],
    },
    h,
  )

const isInTab = (tab: DashboardTab, conversation: Conversation): boolean =>
  Match.value(tab).pipe(
    Match.withReturnType<boolean>(),
    Match.when('Overview', () => true),
    Match.when('Agent', () => conversation.answeredFrom === 'Agent'),
    Match.when('Devices', () => conversation.answeredFrom === 'MacBook Air'),
    Match.exhaustive,
  )

const rowActionLabel = (
  action: RowAction,
  conversation: Conversation,
): string => (action === 'Mute' && conversation.isMuted ? 'Unmute' : action)

const rowMenu = (conversation: Conversation, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: `row-menu-${conversation.id}`,
    model: conversation.menu,
    view: RowMenu.view,
    viewInputs: {
      items: ROW_ACTIONS,
      itemToContent: action =>
        h.span([], [rowActionLabel(action, conversation)]),
      isItemDisabled: action =>
        action === 'Mark as read' && conversation.unread === 0,
      buttonContent: Icon.ellipsis(''),
      buttonVariant: 'ghost',
      buttonSize: 'icon-sm',
      ariaLabel: `Actions for ${conversation.name}`,
      anchor: { placement: 'bottom-end', gap: 4, padding: 8 },
    },
    toParentMessage: message =>
      Message.GotRowMenuMessage({ conversationId: conversation.id, message }),
  })

const RIGHT_ALIGNED = 'text-right'

const conversationRow = (
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  Table.row(
    {
      key: conversation.id,
      children: [
        Table.cell(
          {
            children: [
              h.div(
                [h.Class('flex items-center gap-2')],
                [
                  Avatar.view(
                    {
                      alt: conversation.name,
                      size: 'sm',
                      maybeSrc: Option.none(),
                      fallback: [initialsOf(conversation.name)],
                    },
                    h,
                  ),
                  h.span([h.Class('font-medium')], [conversation.name]),
                  conversation.isMuted
                    ? Badge.view({ variant: 'outline', children: ['Muted'] }, h)
                    : h.empty,
                ],
              ),
            ],
          },
          h,
        ),
        Table.cell(
          {
            className:
              'hidden max-w-48 truncate text-muted-foreground @lg:table-cell',
            children: [conversation.preview],
          },
          h,
        ),
        Table.cell(
          {
            className: 'hidden text-muted-foreground @2xl:table-cell',
            children: [conversation.answeredFrom],
          },
          h,
        ),
        Table.cell(
          {
            className: RIGHT_ALIGNED,
            children: [
              conversation.unread > 0
                ? Badge.view({ children: [`${conversation.unread}`] }, h)
                : h.empty,
            ],
          },
          h,
        ),
        Table.cell(
          {
            className: `${RIGHT_ALIGNED} text-muted-foreground`,
            children: [conversation.time],
          },
          h,
        ),
        Table.cell(
          {
            className: `${RIGHT_ALIGNED} w-10 py-1`,
            children: [rowMenu(conversation, h)],
          },
          h,
        ),
      ],
    },
    h,
  )

const emptyRow = (h: HtmlBuilder<Message>): Html =>
  Table.row(
    {
      children: [
        Table.cell(
          {
            colSpan: 6,
            className: 'py-6 text-center text-muted-foreground',
            children: ['No conversations here yet.'],
          },
          h,
        ),
      ],
    },
    h,
  )

const conversationsTable = (
  model: Model,
  tab: DashboardTab,
  h: HtmlBuilder<Message>,
): Html =>
  Table.view(
    {
      containerClassName: '@container',
      head: [
        Table.row(
          {
            children: [
              Table.head({ children: ['Chat'] }, h),
              Table.head(
                {
                  className: 'hidden @lg:table-cell',
                  children: ['Last message'],
                },
                h,
              ),
              Table.head(
                {
                  className: 'hidden @2xl:table-cell',
                  children: ['Answered from'],
                },
                h,
              ),
              Table.head({ className: RIGHT_ALIGNED, children: ['Unread'] }, h),
              Table.head({ className: RIGHT_ALIGNED, children: ['Time'] }, h),
              Table.head(
                {
                  className: RIGHT_ALIGNED,
                  children: [h.span([h.Class('sr-only')], ['Actions'])],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
      body: pipe(
        model.conversations,
        Array.filter(conversation => isInTab(tab, conversation)),
        Array.match({
          onEmpty: () => [emptyRow(h)],
          onNonEmpty: conversations =>
            Array.map(conversations, conversation =>
              conversationRow(conversation, h),
            ),
        }),
      ),
    },
    h,
  )

const conversationsCard = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'min-w-0',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Recent conversations'] }, h),
              Card.description(
                { children: ['Who wrote to you, and who answered.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            children: [
              h.submodel({
                slotId: 'tabs',
                model: model.tabs,
                view: DashboardTabs.view,
                viewInputs: {
                  tabs: DASHBOARD_TABS,
                  selectedValue: model.tab,
                  ariaLabel: 'Conversations',
                  variant: 'line',
                  tabToContent: tab => [tab],
                  panelToContent: tab => [conversationsTable(model, tab, h)],
                  panelClassName: 'pt-2',
                },
                toParentMessage: message => Message.GotTabsMessage({ message }),
              }),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const agentStatusCard = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Agent status'] }, h),
              Card.description(
                { children: ['Qwen3 0.6B, running on this device.'] },
                h,
              ),
              Card.action(
                {
                  children: [
                    AgentStatus.match(model.agentStatus, {
                      Running: () => Badge.view({ children: ['Running'] }, h),
                      Paused: () =>
                        Badge.view(
                          { variant: 'secondary', children: ['Paused'] },
                          h,
                        ),
                    }),
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-3',
            children: [
              Progress.view(
                {
                  id: 'dashboard-block-quota',
                  value: (REPLIES_TODAY / REPLIES_QUOTA) * 100,
                  label: ['Replies today'],
                  valueLabel: [`${REPLIES_TODAY} of ${REPLIES_QUOTA}`],
                },
                h,
              ),
              h.p(
                [h.Class('text-muted-foreground')],
                [
                  AgentStatus.match(model.agentStatus, {
                    Running: () => 'Last reply to Sofia Reis, 4 min ago.',
                    Paused: () => 'Replies wait for you until you resume.',
                  }),
                ],
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'flex-wrap gap-2',
            children: [
              Button.view(
                {
                  onClick: Message.ClickedToggleAgent(),
                  variant: 'outline',
                  children: [
                    AgentStatus.match(model.agentStatus, {
                      Running: () => 'Pause agent',
                      Paused: () => 'Resume agent',
                    }),
                  ],
                },
                h,
              ),
              Button.view(
                {
                  onClick: Message.ClickedReviewDrafts(),
                  children: ['Review drafts'],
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

const deviceIcon = (device: LinkedDevice): Html =>
  device.isPrimary ? Icon.smartphone('') : Icon.monitor('')

const deviceItem = (device: LinkedDevice, h: HtmlBuilder<Message>): Html =>
  Item.view(
    {
      key: device.id,
      isListItem: true,
      className: 'px-0',
      children: [
        Item.media({ variant: 'icon', children: [deviceIcon(device)] }, h),
        Item.content(
          {
            children: [
              Item.title({ children: [device.name] }, h),
              Item.description({ children: [device.detail] }, h),
            ],
          },
          h,
        ),
        device.isPrimary
          ? Item.actions(
              {
                children: [
                  Badge.view({ variant: 'outline', children: ['Primary'] }, h),
                ],
              },
              h,
            )
          : h.empty,
      ],
    },
    h,
  )

const linkedDevicesCard = (h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Linked devices'] }, h),
              Card.description(
                { children: ['Every one of them can read your chats.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            children: [
              Item.group(
                {
                  className: 'gap-0',
                  children: Array.flatMap(
                    LINKED_DEVICES,
                    (device, index): ReadonlyArray<Html> =>
                      index === 0
                        ? [deviceItem(device, h)]
                        : [Item.separator({}, h), deviceItem(device, h)],
                  ),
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

const titleRow = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap items-center justify-between gap-2')],
    [
      h.h1([h.Class(Typography.h4)], [dateTitle(model)]),
      h.div(
        [h.Class('w-52')],
        [
          h.submodel({
            slotId: 'date',
            model: model.datePicker,
            view: DatePicker.view,
            viewInputs: {
              maybeSelectedDate: model.maybeDate,
              ariaLabel: 'Change date',
              anchor: { placement: 'bottom-end', gap: 4, padding: 8 },
            },
            toParentMessage: message =>
              Message.GotDatePickerMessage({ message }),
          }),
        ],
      ),
    ],
  )

const content = (
  model: Model,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.div(
    [h.Class('@container flex flex-col gap-4 p-4')],
    [
      titleRow(model, h),
      h.div(
        [h.Class('grid gap-3 @md:grid-cols-2 @4xl:grid-cols-4')],
        Array.map(STATS, stat => statCard(stat, h)),
      ),
      h.div(
        [
          h.Class(
            'grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_18rem]',
          ),
        ],
        [
          conversationsCard(model, h),
          h.div(
            [h.Class('flex min-w-0 flex-col gap-4')],
            [agentStatusCard(model, h), linkedDevicesCard(h)],
          ),
        ],
      ),
    ],
  ),
]

export const view = Submodel.defineView<Model, Message>((model, h) =>
  h.submodel({
    slotId: 'shell',
    model: model.shell,
    view: Sidebar.view,
    viewInputs: {
      trail: [{ label: 'Home', href: '#home' }],
      page: dateTitle(model),
      toContent: () => content(model, h),
    },
    toParentMessage: message => Message.GotShellMessage({ message }),
  }),
)
