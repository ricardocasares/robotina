import { Array, Match, Option, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Icon, Menu } from '@robotina/ui'

// MODEL

const Action = Schema.Literals([
  'Pin chat',
  'Mute notifications',
  'Mark as unread',
  'Archive chat',
  'Clear messages',
  'Delete chat',
])
type Action = typeof Action.Type

const ActionMenu = Menu.create<Action>()

const BASIC_ACTIONS: ReadonlyArray<Action> = [
  'Pin chat',
  'Mute notifications',
  'Archive chat',
]

const ALL_ACTIONS: ReadonlyArray<Action> = [
  'Pin chat',
  'Mute notifications',
  'Mark as unread',
  'Archive chat',
  'Clear messages',
  'Delete chat',
]

const SHORTCUTS: Readonly<Partial<Record<Action, string>>> = {
  'Pin chat': '⌘P',
  'Archive chat': '⌘E',
}

const BASIC_ID = 'menu-basic'
const GROUPS_ID = 'menu-groups'
const START_ID = 'menu-start'
const END_ID = 'menu-end'
const ANIMATED_ID = 'menu-animated'
const DISABLED_BUTTON_ID = 'menu-disabled-button'
const DISABLED_ITEM_ID = 'menu-disabled-item'

export const Model = Schema.Struct({
  menus: Schema.Array(Menu.Model),
  conversationMenu: Menu.Model,
  maybeLastAction: Schema.Option(Action),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  menus: [
    Menu.init({ id: BASIC_ID }),
    Menu.init({ id: GROUPS_ID }),
    Menu.init({ id: START_ID }),
    Menu.init({ id: END_ID }),
    Menu.init({ id: ANIMATED_ID, isAnimated: true }),
    Menu.init({ id: DISABLED_BUTTON_ID }),
    Menu.init({ id: DISABLED_ITEM_ID }),
  ],
  conversationMenu: Menu.init({
    id: 'menu-conversation',
    isAnimated: true,
  }),
  maybeLastAction: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotMenuMessage: { id: Schema.String, message: Menu.Message },
  GotConversationMenuMessage: { message: Menu.Message },
})
export type Message = typeof Message.Type

// UPDATE

const ignoreMenuOutMessage = Menu.OutMessage.match<Update.Step<Model, Message>>(
  { Selected: () => model => ({ model }) },
)

const foldMenu = Update.foldChildAt({
  update: ActionMenu.update,
  readAt: (model: Model, id: string) =>
    Array.findFirst(model.menus, menu => menu.id === id),
  writeAt: (model, id, nextMenu) =>
    modifyFields(model, {
      menus: Array.map(menu => (menu.id === id ? nextMenu : menu)),
    }),
  toParentMessage: (id, message) => Message.GotMenuMessage({ id, message }),
  foldOutMessage: () => ignoreMenuOutMessage,
})

const foldConversationMenuOutMessage = Menu.OutMessage.match<
  Update.Step<Model, Message>,
  Menu.OutMessage<Action>
>({
  Selected:
    ({ value }) =>
    model => ({
      model: modifyFields(model, {
        maybeLastAction: () => Option.some(value),
      }),
    }),
})

const foldConversationMenu = Update.foldChild({
  update: ActionMenu.update,
  read: (model: Model) => Option.some(model.conversationMenu),
  write: (model, nextConversationMenu) =>
    modifyFields(model, { conversationMenu: () => nextConversationMenu }),
  toParentMessage: message => Message.GotConversationMenuMessage({ message }),
  foldOutMessage: foldConversationMenuOutMessage,
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotMenuMessage: ({ id, message: menuMessage }) =>
      foldMenu(model, id, menuMessage),

    GotConversationMenuMessage: ({ message: conversationMenuMessage }) =>
      foldConversationMenu(model, conversationMenuMessage),
  })

// VIEW

const SHORTCUT_CLASS_NAME =
  'ml-auto text-[0.625rem] tracking-widest text-muted-foreground'

const DANGER_ACTIONS: ReadonlyArray<Action> = ['Clear messages', 'Delete chat']

const isDangerous = (action: Action): boolean =>
  Array.contains(DANGER_ACTIONS, action)

const groupOf = (action: Action): string =>
  isDangerous(action) ? 'Danger zone' : 'Conversation'

const variantOf = (action: Action): Menu.ItemVariant =>
  isDangerous(action) ? 'destructive' : 'default'

const labelView = (action: Action, h: HtmlBuilder<Message>): Html =>
  h.span([], [action])

const shortcutLabelView = (action: Action, h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.Class('flex w-full items-center gap-2')],
    [
      h.span([], [action]),
      Option.match(Option.fromNullishOr(SHORTCUTS[action]), {
        onNone: () => h.empty,
        onSome: shortcut => h.span([h.Class(SHORTCUT_CLASS_NAME)], [shortcut]),
      }),
    ],
  )

const menuView = (
  model: Model,
  id: string,
  viewInputs: Menu.ViewInputs<Action>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(
    Array.findFirst(model.menus, menu => menu.id === id),
    {
      onNone: () => h.empty,
      onSome: menu =>
        h.submodel({
          slotId: id,
          model: menu,
          view: ActionMenu.view,
          viewInputs,
          toParentMessage: message => Message.GotMenuMessage({ id, message }),
        }),
    },
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  menuView(
    model,
    BASIC_ID,
    {
      items: BASIC_ACTIONS,
      itemToContent: action => labelView(action, h),
      buttonContent: h.span([], ['Actions']),
      anchor: { placement: 'bottom-start', gap: 4, padding: 8 },
    },
    h,
  )

const groupsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  menuView(
    model,
    GROUPS_ID,
    {
      items: ALL_ACTIONS,
      itemToContent: action => shortcutLabelView(action, h),
      itemToVariant: variantOf,
      itemGroupKey: groupOf,
      groupToHeading: groupKey => h.span([], [groupKey]),
      buttonContent: h.span([], ['Chat options']),
      itemsClassName: 'min-w-48',
      anchor: { placement: 'bottom-start', gap: 4, padding: 8 },
    },
    h,
  )

const alignmentDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-2')],
    [
      menuView(
        model,
        START_ID,
        {
          items: BASIC_ACTIONS,
          itemToContent: action => labelView(action, h),
          buttonContent: h.span([], ['Align start']),
          anchor: { placement: 'bottom-start', gap: 4, padding: 8 },
        },
        h,
      ),
      menuView(
        model,
        END_ID,
        {
          items: BASIC_ACTIONS,
          itemToContent: action => labelView(action, h),
          buttonContent: h.span([], ['Align end']),
          anchor: { placement: 'bottom-end', gap: 4, padding: 8 },
        },
        h,
      ),
    ],
  )

const animatedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  menuView(
    model,
    ANIMATED_ID,
    {
      items: BASIC_ACTIONS,
      itemToContent: action => labelView(action, h),
      buttonContent: h.span([], ['Animated']),
      anchor: { placement: 'bottom-start', gap: 4, padding: 8 },
    },
    h,
  )

const disabledDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-2')],
    [
      menuView(
        model,
        DISABLED_BUTTON_ID,
        {
          items: BASIC_ACTIONS,
          itemToContent: action => labelView(action, h),
          buttonContent: h.span([], ['Menu disabled']),
          isButtonDisabled: true,
        },
        h,
      ),
      menuView(
        model,
        DISABLED_ITEM_ID,
        {
          items: ALL_ACTIONS,
          itemToContent: action => labelView(action, h),
          itemToVariant: variantOf,
          isItemDisabled: action => action === 'Delete chat',
          buttonContent: h.span([], ['Item disabled']),
          anchor: { placement: 'bottom-start', gap: 4, padding: 8 },
        },
        h,
      ),
    ],
  )

const lastActionView = (
  maybeLastAction: Option.Option<Action>,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [h.Class('text-xs/relaxed text-muted-foreground')],
    [
      Option.match(maybeLastAction, {
        onNone: () => 'Nothing chosen yet.',
        onSome: action => `Chose "${action}".`,
      }),
    ],
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-center gap-3')],
    [
      h.div(
        [
          h.Class(
            'flex w-72 items-center gap-3 rounded-lg px-3 py-2 ring-1 ring-foreground/10',
          ),
        ],
        [
          Avatar.view(
            {
              alt: 'Maria Santos',
              maybeSrc: Option.none(),
              fallback: ['MS'],
            },
            h,
          ),
          h.div(
            [h.Class('flex min-w-0 flex-1 flex-col')],
            [
              h.span(
                [h.Class('text-xs/relaxed font-medium')],
                ['Maria Santos'],
              ),
              h.span(
                [h.Class('truncate text-xs/relaxed text-muted-foreground')],
                ['Landing at 9, can you pick me up?'],
              ),
            ],
          ),
          h.submodel({
            slotId: 'menu-conversation',
            model: model.conversationMenu,
            view: ActionMenu.view,
            viewInputs: {
              items: ALL_ACTIONS,
              itemToContent: action => labelView(action, h),
              itemToVariant: variantOf,
              itemGroupKey: groupOf,
              buttonContent: Icon.ellipsis(''),
              buttonVariant: 'ghost',
              buttonSize: 'icon',
              ariaLabel: 'Conversation actions',
              anchor: { placement: 'bottom-end', gap: 4, padding: 8 },
            },
            toParentMessage: message =>
              Message.GotConversationMenuMessage({ message }),
          }),
        ],
      ),
      lastActionView(model.maybeLastAction, h),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Menu.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('groups', () => groupsDemo(model, h)),
      Match.when('alignment', () => alignmentDemo(model, h)),
      Match.when('animated', () => animatedDemo(model, h)),
      Match.when('disabled', () => disabledDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
