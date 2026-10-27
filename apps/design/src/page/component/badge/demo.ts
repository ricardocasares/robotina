import { Array, Match, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Badge, Icon } from '@whatsabi/ui'

// DOMAIN

const Filter = Schema.Literals(['all', 'unread', 'groups'])
type Filter = typeof Filter.Type

const FILTERS: ReadonlyArray<Filter> = ['all', 'unread', 'groups']

type Conversation = Readonly<{
  name: string
  preview: string
  unreadCount: number
  isGroup: boolean
}>

const CONVERSATIONS: ReadonlyArray<Conversation> = [
  {
    name: 'Ana Torres',
    preview: 'Can you send the invoice?',
    unreadCount: 2,
    isGroup: false,
  },
  {
    name: 'Weekend hike',
    preview: 'Ben: Meet at the trailhead at 8',
    unreadCount: 0,
    isGroup: true,
  },
  {
    name: 'Mum',
    preview: 'Call me when you land',
    unreadCount: 1,
    isGroup: false,
  },
  {
    name: 'Design review',
    preview: 'Priya: Uploaded the new mocks',
    unreadCount: 5,
    isGroup: true,
  },
]

const filterLabel = (filter: Filter): string =>
  Match.value(filter).pipe(
    Match.withReturnType<string>(),
    Match.when('all', () => 'All'),
    Match.when('unread', () => 'Unread'),
    Match.when('groups', () => 'Groups'),
    Match.exhaustive,
  )

const matchesFilter =
  (filter: Filter) =>
  (conversation: Conversation): boolean =>
    Match.value(filter).pipe(
      Match.withReturnType<boolean>(),
      Match.when('all', () => true),
      Match.when('unread', () => conversation.unreadCount > 0),
      Match.when('groups', () => conversation.isGroup),
      Match.exhaustive,
    )

// MODEL

export const Model = Schema.Struct({ selectedFilter: Filter })
export type Model = typeof Model.Type

export const init = (): Model => ({ selectedFilter: 'all' })

// MESSAGE

export const Message = defineMessageUnion({
  SelectedFilter: { filter: Filter },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    SelectedFilter: ({ filter }) => ({
      model: modifyFields(model, { selectedFilter: () => filter }),
    }),
  })

// VIEW

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  Badge.view({ children: ['Badge'] }, h)

const variantsDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap items-center justify-center gap-2')],
    [
      Badge.view({ children: ['Default'] }, h),
      Badge.view({ variant: 'secondary', children: ['Secondary'] }, h),
      Badge.view({ variant: 'destructive', children: ['Destructive'] }, h),
      Badge.view({ variant: 'outline', children: ['Outline'] }, h),
      Badge.view({ variant: 'ghost', children: ['Ghost'] }, h),
      Badge.view({ variant: 'link', children: ['Link'] }, h),
    ],
  )

const iconsDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap items-center justify-center gap-2')],
    [
      Badge.view({ children: [Icon.circleCheck(''), 'Connected'] }, h),
      Badge.view(
        {
          variant: 'secondary',
          children: [Icon.loaderCircle('animate-spin'), 'Syncing'],
        },
        h,
      ),
      Badge.view(
        {
          variant: 'destructive',
          children: [Icon.triangleAlert(''), 'Offline'],
        },
        h,
      ),
      Badge.view({ variant: 'outline', children: ['128'] }, h),
    ],
  )

const filterChip = (
  filter: Filter,
  selectedFilter: Filter,
  h: HtmlBuilder<Message>,
): Html => {
  const isSelected = filter === selectedFilter
  const count = Array.filter(CONVERSATIONS, matchesFilter(filter)).length

  return h.keyed('button')(
    filter,
    [
      h.Type('button'),
      h.AriaPressed(String(isSelected)),
      h.OnClick(Message.SelectedFilter({ filter })),
      h.Class(
        Badge.className({
          variant: isSelected ? 'default' : 'outline',
          className: 'cursor-pointer',
        }),
      ),
    ],
    [`${filterLabel(filter)} ${count}`],
  )
}

const conversationRow = (
  conversation: Conversation,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('li')(
    conversation.name,
    [h.Class('flex items-center justify-between gap-3 px-3 py-2')],
    [
      h.div(
        [h.Class('min-w-0')],
        [
          h.p([h.Class('truncate font-medium')], [conversation.name]),
          h.p(
            [h.Class('truncate text-muted-foreground')],
            [conversation.preview],
          ),
        ],
      ),
      h.div(
        [h.Class('flex shrink-0 items-center gap-1')],
        [
          conversation.isGroup
            ? Badge.view({ variant: 'secondary', children: ['Group'] }, h)
            : h.empty,
          conversation.unreadCount > 0
            ? Badge.view({ children: [String(conversation.unreadCount)] }, h)
            : h.empty,
        ],
      ),
    ],
  )

const filtersDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full max-w-sm flex-col gap-3 text-xs/relaxed')],
    [
      h.div(
        [h.Class('flex items-center gap-1')],
        Array.map(FILTERS, filter =>
          filterChip(filter, model.selectedFilter, h),
        ),
      ),
      h.ul(
        [
          h.Class(
            'divide-y divide-border rounded-lg ring-1 ring-foreground/10',
          ),
        ],
        Array.map(
          Array.filter(CONVERSATIONS, matchesFilter(model.selectedFilter)),
          conversation => conversationRow(conversation, h),
        ),
      ),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Badge.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('variants', () => variantsDemo(h)),
      Match.when('icons', () => iconsDemo(h)),
      Match.when('filters', () => filtersDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
