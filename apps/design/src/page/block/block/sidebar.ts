import { Array, Match, Option, Record, Schema, String, pipe } from 'effect'
import { Submodel, Update } from 'foldkit'
import { type Html, type HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Avatar,
  Badge,
  Breadcrumb,
  Button,
  Dialog,
  Disclosure,
  Icon,
  InputGroup,
  Kbd,
  Menu,
  Nav,
  Separator,
} from '@robotina/ui'

import { mark } from '../../../layout/logo'

/**
 * The app frame the blocks share: a sidebar in the `sidebar-*` tokens that
 * collapses to an icon rail, a top bar with breadcrumbs and search, and a
 * slot for the page. Below 768px the sidebar leaves the layout and opens as a
 * Dialog sheet from the left.
 *
 * It is a Submodel. A block keeps `Sidebar.Model` as a field, folds
 * `Sidebar.update` into its own, and renders the frame with
 * `h.submodel({ view: Sidebar.view, viewInputs: { trail, page, toContent } })`.
 * `toContent` is a slot callback, so the page's handlers dispatch the block's
 * own Messages.
 */

// DOMAIN

export const Section = Schema.Literals([
  'Chats',
  'Contacts',
  'Agent',
  'Models',
  'Settings',
])
export type Section = typeof Section.Type

export const SECTIONS: ReadonlyArray<Section> = Section.literals

const Workspace = Schema.Literals(['Personal', 'Studio', 'Family'])
type Workspace = typeof Workspace.Type

const WORKSPACES: ReadonlyArray<Workspace> = Workspace.literals

const SECTION_COUNTS: Readonly<Record<string, number>> = {
  Chats: 12,
  Agent: 3,
}

const AccountAction = Schema.Literals(['Account settings', 'Sign out'])
type AccountAction = typeof AccountAction.Type

const ACCOUNT_ACTIONS: ReadonlyArray<AccountAction> = AccountAction.literals

const Session = defineTaggedUnion({
  SignedIn: {},
  SignedOut: {},
})
type Session = typeof Session.Type

const ACCOUNT_NAME = 'Ricardo Alves'
const ACCOUNT_HANDLE = 'ricardo@robotina.app'

const AccountMenu = Menu.create<AccountAction>()

export type Crumb = Readonly<{ label: string; href: string }>

export type InitConfig = Readonly<{
  /** Prefixes every DOM id the frame renders, so two blocks on one page never collide. */
  id: string
  maybeSection: Option.Option<Section>
}>

// MODEL

export const Model = Schema.Struct({
  id: Schema.String,
  maybeSection: Schema.Option(Section),
  isCollapsed: Schema.Boolean,
  isWorkspacesOpen: Schema.Boolean,
  workspace: Workspace,
  query: Schema.String,
  session: Session,
  sheet: Dialog.Model,
  accountMenu: Menu.Model,
})
export type Model = typeof Model.Type

export const init = ({ id, maybeSection }: InitConfig): Model => ({
  id,
  maybeSection,
  isCollapsed: false,
  isWorkspacesOpen: false,
  workspace: 'Personal',
  query: '',
  session: Session.SignedIn(),
  sheet: Dialog.init({ id: `${id}-sheet`, isAnimated: true }),
  accountMenu: Menu.init({ id: `${id}-account-menu`, isAnimated: true }),
})

// MESSAGE

export const Message = defineMessageUnion({
  ClickedToggleCollapse: {},
  ClickedOpenSheet: {},
  ClickedSection: { section: Section },
  ClickedWorkspace: { workspace: Workspace },
  ToggledWorkspaces: { isOpen: Schema.Boolean },
  UpdatedQuery: { value: Schema.String },
  ClickedSignOut: {},
  ClickedSignIn: {},
  GotSheetMessage: { message: Dialog.Message },
  GotAccountMenuMessage: { message: Menu.Message },
})
export type Message = typeof Message.Type

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

const foldDialogOutMessage = Dialog.OutMessage.match<
  Update.Step<Model, Message>
>({
  Opened: () => stepModel => ({ model: stepModel }),
  Closed: () => stepModel => ({ model: stepModel }),
})

const sheetFold = {
  read: (model: Model) => Option.some(model.sheet),
  write: (model: Model, nextSheet: Dialog.Model): Model =>
    modifyFields(model, { sheet: () => nextSheet }),
  toParentMessage: (message: Dialog.Message): Message =>
    Message.GotSheetMessage({ message }),
  foldOutMessage: foldDialogOutMessage,
}

const foldSheet = Update.foldChild({ update: Dialog.update, ...sheetFold })

const openSheet = Update.foldChildStep({ update: Dialog.open, ...sheetFold })

const closeSheet = Update.foldChildStep({ update: Dialog.close, ...sheetFold })

const applyAccountAction = (model: Model, action: AccountAction): Model =>
  Match.value(action).pipe(
    Match.withReturnType<Model>(),
    Match.when('Account settings', () =>
      modifyFields(model, { maybeSection: () => Option.some('Settings') }),
    ),
    Match.when('Sign out', () =>
      modifyFields(model, { session: () => Session.SignedOut() }),
    ),
    Match.exhaustive,
  )

const foldAccountMenu = Update.foldChild({
  update: AccountMenu.update,
  read: (model: Model) => Option.some(model.accountMenu),
  write: (model, nextAccountMenu) =>
    modifyFields(model, { accountMenu: () => nextAccountMenu }),
  toParentMessage: message => Message.GotAccountMenuMessage({ message }),
  foldOutMessage: Menu.OutMessage.match<
    Update.Step<Model, Message>,
    Menu.OutMessage<AccountAction>
  >({
    Selected:
      ({ value }) =>
      model => ({ model: applyAccountAction(model, value) }),
  }),
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedToggleCollapse: () => ({
      model: modifyFields(model, { isCollapsed: isCollapsed => !isCollapsed }),
    }),

    ClickedOpenSheet: () => openSheet(model),

    ClickedSection: ({ section }) =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, {
            maybeSection: () => Option.some(section),
          }),
        }),
        closeSheet,
      ]),

    ClickedWorkspace: ({ workspace }) =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, { workspace: () => workspace }),
        }),
        closeSheet,
      ]),

    ToggledWorkspaces: ({ isOpen }) => ({
      model: modifyFields(model, { isWorkspacesOpen: () => isOpen }),
    }),

    UpdatedQuery: ({ value }) => ({
      model: modifyFields(model, { query: () => value }),
    }),

    ClickedSignOut: () =>
      Update.combine(model, [
        stepModel => ({
          model: applyAccountAction(stepModel, 'Sign out'),
        }),
        closeSheet,
      ]),

    ClickedSignIn: () => ({
      model: modifyFields(model, { session: () => Session.SignedIn() }),
    }),

    GotSheetMessage: ({ message: sheetMessage }) =>
      foldSheet(model, sheetMessage),

    GotAccountMenuMessage: ({ message: accountMenuMessage }) =>
      foldAccountMenu(model, accountMenuMessage),
  })

/** Applies `ClickedSection` for a parent that wants to move the sidebar
 *  without building the Message itself. */
export const selectSection = (model: Model, section: Section) =>
  update(model, Message.ClickedSection({ section }))

// VIEW

type Variant = 'rail' | 'sheet'

const sectionIcon = (section: Section): Html =>
  Match.value(section).pipe(
    Match.withReturnType<Html>(),
    Match.when('Chats', () => Icon.messageSquare('')),
    Match.when('Contacts', () => Icon.users('')),
    Match.when('Agent', () => Icon.bot('')),
    Match.when('Models', () => Icon.cpu('')),
    Match.when('Settings', () => Icon.settings('')),
    Match.exhaustive,
  )

const sectionCount = (section: Section): Option.Option<number> =>
  Record.get(SECTION_COUNTS, section)

const sectionHref = (section: Section): string =>
  `#nav-${String.toLowerCase(section)}`

const workspaceHref = (workspace: Workspace): string =>
  `#workspace-${String.toLowerCase(workspace)}`

const isRail = (model: Model, variant: Variant): boolean =>
  variant === 'rail' && model.isCollapsed

const NAV_ITEM_CLASS_NAME =
  '[&>span]:flex [&>span]:min-w-0 [&>span]:flex-1 [&>span]:items-center [&>span]:justify-between [&>span]:gap-2 group-data-collapsed/rail:[&>span]:hidden'

const sectionContent = (
  section: Section,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.span([h.Class('truncate')], [section]),
  Option.match(sectionCount(section), {
    onNone: () => h.empty,
    onSome: count =>
      Badge.view({ variant: 'secondary', children: [`${count}`] }, h),
  }),
]

const collapsedLabelAttributes = (
  section: Section,
  model: Model,
  variant: Variant,
  h: HtmlBuilder<Message>,
) =>
  isRail(model, variant)
    ? [
        h.AriaLabel(
          Option.match(sectionCount(section), {
            onNone: () => section,
            onSome: count => `${section}, ${count} unread`,
          }),
        ),
        h.Title(section),
      ]
    : []

const mainNav = (model: Model, variant: Variant, h: HtmlBuilder<Message>) =>
  Nav.view<Message, Section>(
    {
      items: SECTIONS,
      ariaLabel: variant === 'rail' ? 'Main' : 'Main, mobile',
      orientation: 'vertical',
      toHref: sectionHref,
      isItemCurrent: section => Option.contains(model.maybeSection, section),
      itemToContent: section => sectionContent(section, h),
      itemToIcon: sectionIcon,
      itemToAttributes: section => [
        h.OnClick(Message.ClickedSection({ section })),
        ...collapsedLabelAttributes(section, model, variant, h),
      ],
      itemClassName: NAV_ITEM_CLASS_NAME,
    },
    h,
  )

const workspaceNav = (
  model: Model,
  variant: Variant,
  h: HtmlBuilder<Message>,
) =>
  Nav.view<Message, Workspace>(
    {
      items: WORKSPACES,
      ariaLabel: variant === 'rail' ? 'Workspaces' : 'Workspaces, mobile',
      orientation: 'vertical',
      toHref: workspaceHref,
      isItemCurrent: workspace => workspace === model.workspace,
      itemToContent: workspace => [workspace],
      itemToAttributes: workspace => [
        h.OnClick(Message.ClickedWorkspace({ workspace })),
      ],
    },
    h,
  )

const workspaces = (model: Model, variant: Variant, h: HtmlBuilder<Message>) =>
  Disclosure.view(
    {
      id: `${model.id}-workspaces-${variant}`,
      isOpen: model.isWorkspacesOpen,
      onToggle: isOpen => Message.ToggledWorkspaces({ isOpen }),
      label: ['Workspaces'],
      className: 'rounded-md data-open:bg-transparent',
      children: [workspaceNav(model, variant, h)],
    },
    h,
  )

const accountActionContent = (action: AccountAction, h: HtmlBuilder<Message>) =>
  h.span(
    [h.Class('flex items-center gap-2')],
    [
      Match.value(action).pipe(
        Match.withReturnType<Html>(),
        Match.when('Account settings', () => Icon.settings('')),
        Match.when('Sign out', () => Icon.logOut('')),
        Match.exhaustive,
      ),
      action,
    ],
  )

const accountMenu = (model: Model, h: HtmlBuilder<Message>) =>
  h.submodel({
    slotId: `${model.id}-account-menu`,
    model: model.accountMenu,
    view: AccountMenu.view,
    viewInputs: {
      items: ACCOUNT_ACTIONS,
      itemToContent: action => accountActionContent(action, h),
      itemToVariant: action =>
        action === 'Sign out' ? 'destructive' : 'default',
      buttonContent: Icon.chevronsUpDown(''),
      buttonVariant: 'ghost',
      buttonSize: 'icon-sm',
      ariaLabel: 'Account menu',
      anchor: {
        placement: model.isCollapsed ? 'right-end' : 'top-end',
        gap: 4,
        padding: 8,
      },
    },
    toParentMessage: message => Message.GotAccountMenuMessage({ message }),
  })

const signOutButton = (h: HtmlBuilder<Message>) =>
  Button.view(
    {
      onClick: Message.ClickedSignOut(),
      variant: 'ghost',
      size: 'icon-sm',
      attributes: [h.AriaLabel('Sign out')],
      children: [Icon.logOut('')],
    },
    h,
  )

const signedInRow = (model: Model, variant: Variant, h: HtmlBuilder<Message>) =>
  h.div(
    [h.Class('flex items-center gap-2 group-data-collapsed/rail:flex-col')],
    [
      Avatar.view(
        { alt: ACCOUNT_NAME, maybeSrc: Option.none(), fallback: ['RA'] },
        h,
      ),
      h.div(
        [
          h.Class(
            'flex min-w-0 flex-1 flex-col text-xs/relaxed group-data-collapsed/rail:hidden',
          ),
        ],
        [
          h.span([h.Class('truncate font-medium')], [ACCOUNT_NAME]),
          h.span(
            [h.Class('truncate text-sidebar-foreground/70')],
            [ACCOUNT_HANDLE],
          ),
        ],
      ),
      variant === 'rail' ? accountMenu(model, h) : signOutButton(h),
    ],
  )

const signedOutRow = (h: HtmlBuilder<Message>) =>
  Button.view(
    {
      onClick: Message.ClickedSignIn(),
      variant: 'outline',
      className:
        'w-full overflow-hidden group-data-collapsed/rail:px-0 bg-sidebar',
      attributes: [h.AriaLabel('Sign in')],
      children: [
        Icon.logIn(''),
        h.span([h.Class('group-data-collapsed/rail:hidden')], ['Sign in']),
      ],
    },
    h,
  )

const footer = (model: Model, variant: Variant, h: HtmlBuilder<Message>) =>
  h.div(
    [
      h.Class(
        'flex shrink-0 flex-col gap-2 border-t border-sidebar-border p-2',
      ),
    ],
    [
      Session.match(model.session, {
        SignedIn: () => signedInRow(model, variant, h),
        SignedOut: () => signedOutRow(h),
      }),
    ],
  )

const brand = (h: HtmlBuilder<Message>) =>
  h.div(
    [h.Class('flex h-12 shrink-0 items-center gap-2 px-3.5')],
    [
      mark('size-5 shrink-0 text-brand', h),
      h.span(
        [
          h.Class(
            'truncate text-sm font-semibold tracking-tight group-data-collapsed/rail:hidden',
          ),
        ],
        ['Robotina'],
      ),
    ],
  )

const sidebarBody = (model: Model, variant: Variant, h: HtmlBuilder<Message>) =>
  h.div(
    [h.Class('flex h-full min-h-0 flex-col')],
    [
      brand(h),
      h.div(
        [
          h.Class(
            'flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto py-1 group-data-collapsed/rail:overflow-hidden',
          ),
        ],
        [
          h.div([h.Class('px-2')], [mainNav(model, variant, h)]),
          h.div(
            [h.Class('px-2 group-data-collapsed/rail:hidden')],
            [workspaces(model, variant, h)],
          ),
        ],
      ),
      footer(model, variant, h),
    ],
  )

const asideId = (model: Model): string => `${model.id}-sidebar`

const aside = (model: Model, h: HtmlBuilder<Message>) =>
  h.aside(
    [
      h.Id(asideId(model)),
      h.DataAttribute('slot', 'sidebar'),
      ...(model.isCollapsed ? [h.DataAttribute('collapsed', '')] : []),
      h.Class(
        'group/rail hidden w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-linear data-collapsed:w-12 md:flex',
      ),
    ],
    [sidebarBody(model, 'rail', h)],
  )

const sheet = (model: Model, h: HtmlBuilder<Message>) =>
  h.submodel({
    slotId: `${model.id}-sheet`,
    model: model.sheet,
    view: Dialog.view,
    viewInputs: {
      hasDescription: true,
      variant: 'sheet',
      side: 'left',
      showCloseButton: false,
      className:
        'w-72 border-sidebar-border bg-sidebar p-0 text-sidebar-foreground md:hidden',
      toContent: ({ title, description }) => [
        Dialog.title(
          { attributes: title, className: 'sr-only', children: ['Navigation'] },
          h,
        ),
        Dialog.description(
          {
            attributes: description,
            className: 'sr-only',
            children: ['Move between your chats, contacts and settings.'],
          },
          h,
        ),
        sidebarBody(model, 'sheet', h),
      ],
    },
    toParentMessage: message => Message.GotSheetMessage({ message }),
  })

const crumbItem = (crumb: Crumb, h: HtmlBuilder<Message>): Html =>
  Breadcrumb.item(
    {
      children: [
        Breadcrumb.link({ href: crumb.href, children: [crumb.label] }, h),
      ],
    },
    h,
  )

const breadcrumb = (
  trail: ReadonlyArray<Crumb>,
  page: string,
  h: HtmlBuilder<Message>,
): Html =>
  Breadcrumb.view(
    {
      className: 'min-w-0',
      children: [
        Breadcrumb.list(
          {
            children: pipe(
              [
                ...Array.map(trail, crumb => crumbItem(crumb, h)),
                Breadcrumb.item(
                  { children: [Breadcrumb.page({ children: [page] }, h)] },
                  h,
                ),
              ],
              Array.intersperse(Breadcrumb.separator({}, h)),
            ),
          },
          h,
        ),
      ],
    },
    h,
  )

const searchField = (model: Model, h: HtmlBuilder<Message>): Html =>
  InputGroup.view(
    {
      id: `${model.id}-search`,
      type: 'search',
      value: model.query,
      onInput: value => Message.UpdatedQuery({ value }),
      placeholder: 'Search chats',
      label: [h.span([h.Class('sr-only')], ['Search chats'])],
      inlineStart: [Icon.search('')],
      inlineEnd: [
        Kbd.view({ children: ['⌘K'], className: 'hidden sm:inline-flex' }, h),
      ],
      className: 'ml-auto w-36 shrink-0 gap-0 sm:w-60',
    },
    h,
  )

const topBar = (
  model: Model,
  trail: ReadonlyArray<Crumb>,
  page: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.header(
    [h.Class('flex h-12 shrink-0 items-center gap-2 border-b px-3')],
    [
      Button.view(
        {
          onClick: Message.ClickedOpenSheet(),
          variant: 'ghost',
          size: 'icon-sm',
          className: 'md:hidden',
          attributes: [h.AriaLabel('Open navigation')],
          children: [Icon.menu('')],
        },
        h,
      ),
      Button.view(
        {
          onClick: Message.ClickedToggleCollapse(),
          variant: 'ghost',
          size: 'icon-sm',
          className: 'hidden md:inline-flex',
          attributes: [
            h.AriaLabel(
              model.isCollapsed ? 'Expand sidebar' : 'Collapse sidebar',
            ),
            h.AriaExpanded(!model.isCollapsed),
            h.AriaControls(asideId(model)),
          ],
          children: [Icon.panelLeft('')],
        },
        h,
      ),
      Separator.view(
        { orientation: 'vertical', className: 'mx-1 hidden h-4 md:block' },
        h,
      ),
      breadcrumb(trail, page, h),
      searchField(model, h),
    ],
  )

export type ViewInputs = Readonly<{
  /** The crumbs above the current page, each a link. */
  trail: ReadonlyArray<Crumb>
  /** The current page, the last crumb. */
  page: string
  /** The page itself. A slot callback, so its handlers dispatch the block's own Messages. */
  toContent: () => ReadonlyArray<Html>
}>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { trail, page, toContent }, h) =>
    h.div(
      [
        h.DataAttribute('slot', 'sidebar-shell'),
        ...(model.isCollapsed ? [h.DataAttribute('collapsed', '')] : []),
        h.Class(
          'group/shell flex h-full min-h-full w-full bg-background text-foreground',
        ),
      ],
      [
        aside(model, h),
        h.div(
          [h.Class('flex min-w-0 flex-1 flex-col')],
          [
            topBar(model, trail, page, h),
            h.main([h.Class('min-h-0 flex-1 overflow-auto')], toContent()),
          ],
        ),
        sheet(model, h),
      ],
    ),
)
