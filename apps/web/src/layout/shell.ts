import { Effect, Match, Option, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Command, Submodel, Update } from 'foldkit'
import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { BrowserKeyValueStore } from '@effect/platform-browser'
import {
  Badge,
  Button,
  Dialog,
  Icon,
  Nav,
  Separator,
  Tooltip,
  cn,
} from '@robotina/ui'

import { EngineState, describeRuntime } from '../ai/engine'
import * as Classification from '../domain/classificationState'
import * as Connectivity from '../domain/connectivity'
import { DEFAULT_KIND } from '../domain/modelCatalogue'
import {
  type AppRoute,
  ClassifiersRoute,
  SettingsRoute,
  chatListHref,
  classifiersRouter,
  homeRouter,
  settingsModelsRouter,
} from '../route'
import { mark } from './logo'

/**
 * The app frame: a sidebar in the `sidebar-*` tokens that collapses to an
 * icon rail, a top bar, and a slot for the page. Below 768px the sidebar
 * leaves the layout and opens as a Dialog sheet from the left. The sidebar
 * holds the brand and the `Nav` of destinations, Chat first with the
 * inbox's unread total as a badge on its right (the collapsed rail puts the
 * count in the link's label instead). The top bar holds the page title and,
 * on the right, two status icon buttons (connectivity and the
 * engine, each the trigger of a `Tooltip` with the longer text) followed by
 * the header actions.
 *
 * Whether the sidebar is collapsed survives a reload: the root reads it into
 * its Flags with `readFlags` and each toggle saves it to localStorage.
 *
 * It is a Submodel. The root keeps `Shell.Model` as a field, folds
 * `Shell.update` into its own and renders the frame with
 * `h.submodel({ view: Shell.view, viewInputs })`. The page and the header
 * actions are slot callbacks, so their handlers dispatch the root's own
 * Messages. Clicking the engine icon while the engine has failed asks the
 * root to start it again through `OutMessage.RequestedEngineRestart`.
 */

// DOMAIN

const Destination = Schema.Literals(['Chat', 'Home', 'Classifiers', 'Settings'])
type Destination = typeof Destination.Type

const DESTINATIONS: ReadonlyArray<Destination> = Destination.literals

// MODEL

export const Model = Schema.Struct({
  isCollapsed: Schema.Boolean,
  sheet: Dialog.Model,
  connectivityTip: Tooltip.Model,
  engineTip: Tooltip.Model,
  classificationTip: Tooltip.Model,
})
export type Model = typeof Model.Type

// FLAGS

export const Flags = Schema.Struct({
  isCollapsed: Schema.Boolean,
})
export type Flags = typeof Flags.Type

export const STORAGE_KEY = 'robotina:sidebar'

const STORED_COLLAPSED = 'collapsed'
const STORED_EXPANDED = 'expanded'

const expandedFlags = (): Flags => Flags.make({ isCollapsed: false })

/** The saved state, expanded when nothing was saved or storage cannot be read. */
export const readFlags: Effect.Effect<Flags> = Effect.gen(function* () {
  const store = yield* KeyValueStore.KeyValueStore
  const stored = yield* store.get(STORAGE_KEY)
  return Flags.make({ isCollapsed: stored === STORED_COLLAPSED })
}).pipe(
  Effect.catch(() => Effect.sync(expandedFlags)),
  Effect.provide(BrowserKeyValueStore.layerLocalStorage),
)

export const init = (flags: Flags): Model => ({
  isCollapsed: flags.isCollapsed,
  sheet: Dialog.init({ id: 'shell-sheet', isAnimated: true }),
  connectivityTip: Tooltip.init({ id: 'shell-connectivity-tip' }),
  engineTip: Tooltip.init({ id: 'shell-engine-tip' }),
  classificationTip: Tooltip.init({ id: 'shell-classification-tip' }),
})

// MESSAGE

export const Message = defineMessageUnion({
  ClickedToggleCollapse: {},
  CompletedSaveCollapsed: {},
  ClickedOpenSheet: {},
  ClickedNavItem: {},
  ClickedEngineStatus: {},
  GotSheetMessage: { message: Dialog.Message },
  GotConnectivityTipMessage: { message: Tooltip.Message },
  GotEngineTipMessage: { message: Tooltip.Message },
  GotClassificationTipMessage: { message: Tooltip.Message },
})
export type Message = typeof Message.Type

/** What the root must act on: the person asked to start the failed engine again. */
export const OutMessage = defineTaggedUnion({
  RequestedEngineRestart: {},
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

/** A failed write only costs the state on the next reload, so it completes all the same. */
export const SaveCollapsed = Command.define('SaveCollapsed', {
  args: { isCollapsed: Schema.Boolean },
  messages: [Message.CompletedSaveCollapsed],
  execute: ({ isCollapsed }) =>
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore
      yield* store.set(
        STORAGE_KEY,
        isCollapsed ? STORED_COLLAPSED : STORED_EXPANDED,
      )
      return Message.CompletedSaveCollapsed()
    }).pipe(
      Effect.catch(() => Effect.succeed(Message.CompletedSaveCollapsed())),
      Effect.provide(BrowserKeyValueStore.layerLocalStorage),
    ),
})

// UPDATE

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage>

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

const ignoreTooltipOutMessage = Tooltip.OutMessage.match<
  Update.Step<Model, Message>
>({
  Shown: () => stepModel => ({ model: stepModel }),
  Hidden: () => stepModel => ({ model: stepModel }),
})

const foldConnectivityTip = Update.foldChild({
  update: Tooltip.update,
  read: (model: Model) => Option.some(model.connectivityTip),
  write: (model, nextConnectivityTip) =>
    modifyFields(model, { connectivityTip: () => nextConnectivityTip }),
  toParentMessage: message => Message.GotConnectivityTipMessage({ message }),
  foldOutMessage: ignoreTooltipOutMessage,
})

const foldEngineTip = Update.foldChild({
  update: Tooltip.update,
  read: (model: Model) => Option.some(model.engineTip),
  write: (model, nextEngineTip) =>
    modifyFields(model, { engineTip: () => nextEngineTip }),
  toParentMessage: message => Message.GotEngineTipMessage({ message }),
  foldOutMessage: ignoreTooltipOutMessage,
})

const foldClassificationTip = Update.foldChild({
  update: Tooltip.update,
  read: (model: Model) => Option.some(model.classificationTip),
  write: (model, nextClassificationTip) =>
    modifyFields(model, { classificationTip: () => nextClassificationTip }),
  toParentMessage: message => Message.GotClassificationTipMessage({ message }),
  foldOutMessage: ignoreTooltipOutMessage,
})

const openSheet = Update.foldChildStep({ update: Dialog.open, ...sheetFold })

const closeSheet = Update.foldChildStep({ update: Dialog.close, ...sheetFold })

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedToggleCollapse: () => {
      const isCollapsed = !model.isCollapsed
      return {
        model: modifyFields(model, { isCollapsed: () => isCollapsed }),
        commands: [SaveCollapsed({ isCollapsed })],
      }
    },

    CompletedSaveCollapsed: () => ({ model }),

    ClickedOpenSheet: () => openSheet(model),

    ClickedNavItem: () => closeSheet(model),

    ClickedEngineStatus: () => ({
      model,
      outMessage: OutMessage.RequestedEngineRestart(),
    }),

    GotSheetMessage: ({ message: sheetMessage }) =>
      foldSheet(model, sheetMessage),

    GotConnectivityTipMessage: ({ message: tipMessage }) =>
      foldConnectivityTip(model, tipMessage),

    GotEngineTipMessage: ({ message: tipMessage }) =>
      foldEngineTip(model, tipMessage),

    GotClassificationTipMessage: ({ message: tipMessage }) =>
      foldClassificationTip(model, tipMessage),
  })

// VIEW

type Variant = 'rail' | 'sheet'

const ASIDE_ID = 'shell-sidebar'

const STATUS_TIP_ANCHOR: Tooltip.AnchorConfig = { placement: 'bottom' }

const NAV_ITEM_CLASS_NAME =
  '[&>span]:flex [&>span]:min-w-0 [&>span]:flex-1 [&>span]:items-center [&>span]:justify-between [&>span]:gap-2 group-data-collapsed/rail:[&>span]:hidden'

const destinationHref = (destination: Destination): string =>
  Match.value(destination).pipe(
    Match.when('Chat', () => chatListHref()),
    Match.when('Home', () => homeRouter()),
    Match.when('Classifiers', () => classifiersRouter()),
    Match.when('Settings', () => settingsModelsRouter({ kind: DEFAULT_KIND })),
    Match.exhaustive,
  )

const destinationIcon = (destination: Destination): Html =>
  Match.value(destination).pipe(
    Match.withReturnType<Html>(),
    Match.when('Chat', () => Icon.messageCircle('')),
    Match.when('Home', () => Icon.house('')),
    Match.when('Classifiers', () => Icon.tags('')),
    Match.when('Settings', () => Icon.settings('')),
    Match.exhaustive,
  )

/** The count a destination shows: the unread messages on Chat, nothing on the others. */
const destinationCount = (
  destination: Destination,
  unreadCount: number,
): Option.Option<number> =>
  Match.value(destination).pipe(
    Match.withReturnType<Option.Option<number>>(),
    Match.when('Chat', () =>
      unreadCount > 0 ? Option.some(unreadCount) : Option.none(),
    ),
    Match.when('Home', () => Option.none()),
    Match.when('Classifiers', () => Option.none()),
    Match.when('Settings', () => Option.none()),
    Match.exhaustive,
  )

/** The name, and the count as a badge pushed to the right of the item. */
const destinationContent = (
  destination: Destination,
  unreadCount: number,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.span([h.Class('truncate')], [destination]),
  Option.match(destinationCount(destination, unreadCount), {
    onNone: () => h.empty,
    onSome: count =>
      Badge.view(
        {
          variant: 'secondary',
          children: [`${count}`, h.span([h.Class('sr-only')], [' unread'])],
        },
        h,
      ),
  }),
]

/** The collapsed rail hides the text, so the link's label carries the name and the count. */
const collapsedLabel = (
  destination: Destination,
  unreadCount: number,
): string =>
  Option.match(destinationCount(destination, unreadCount), {
    onNone: () => destination,
    onSome: count => `${destination}, ${count} unread`,
  })

const isCurrentDestination = (
  destination: Destination,
  route: AppRoute,
): boolean =>
  Match.value(destination).pipe(
    Match.when(
      'Chat',
      () => route._tag === 'Chat' || route._tag === 'ChatThread',
    ),
    Match.when('Home', () => route._tag === 'Home'),
    Match.when('Classifiers', () => Schema.is(ClassifiersRoute)(route)),
    Match.when('Settings', () => Schema.is(SettingsRoute)(route)),
    Match.exhaustive,
  )

const isRail = (model: Model, variant: Variant): boolean =>
  variant === 'rail' && model.isCollapsed

const mainNav = (
  model: Model,
  inputs: ViewInputs,
  variant: Variant,
  h: HtmlBuilder<Message>,
): Html =>
  Nav.view<Message, Destination>(
    {
      items: DESTINATIONS,
      ariaLabel: variant === 'rail' ? 'Main' : 'Main, mobile',
      orientation: 'vertical',
      toHref: destinationHref,
      isItemCurrent: destination =>
        isCurrentDestination(destination, inputs.route),
      itemToContent: destination =>
        destinationContent(destination, inputs.unreadCount, h),
      itemToIcon: destinationIcon,
      itemToAttributes: destination => [
        h.OnClick(Message.ClickedNavItem()),
        ...(isRail(model, variant)
          ? [
              h.AriaLabel(collapsedLabel(destination, inputs.unreadCount)),
              h.Title(destination),
            ]
          : []),
      ],
      itemClassName: NAV_ITEM_CLASS_NAME,
    },
    h,
  )

const brand = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex h-12 shrink-0 items-center gap-2 px-3.5')],
    [
      mark('size-5 shrink-0 text-brand'),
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

const sidebarBody = (
  model: Model,
  inputs: ViewInputs,
  variant: Variant,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex h-full min-h-0 flex-col')],
    [
      brand(h),
      h.div(
        [
          h.Class(
            'flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 py-1 group-data-collapsed/rail:overflow-hidden',
          ),
        ],
        [mainNav(model, inputs, variant, h)],
      ),
    ],
  )

const aside = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.aside(
    [
      h.Id(ASIDE_ID),
      h.DataAttribute('slot', 'sidebar'),
      ...(model.isCollapsed ? [h.DataAttribute('collapsed', '')] : []),
      h.Class(
        'group/rail hidden w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-linear data-collapsed:w-12 md:flex',
      ),
    ],
    [sidebarBody(model, inputs, 'rail', h)],
  )

const sheet = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: 'shell-sheet',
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
            children: ['Move between Chat, Home, Classifiers and Settings.'],
          },
          h,
        ),
        sidebarBody(model, inputs, 'sheet', h),
      ],
    },
    toParentMessage: message => Message.GotSheetMessage({ message }),
  })

const connectivityLabel = (connectivity: Connectivity.Connectivity): string =>
  Connectivity.isOnline(connectivity) ? 'Online' : 'Offline'

const connectivityTip = (connectivity: Connectivity.Connectivity): string =>
  Connectivity.isOnline(connectivity)
    ? 'Online'
    : 'Offline. Downloads wait for a connection.'

const connectivityIcon = (connectivity: Connectivity.Connectivity): Html =>
  Connectivity.isOnline(connectivity)
    ? Icon.wifi('text-brand')
    : Icon.wifiOff('text-destructive')

const engineLabel = (engine: EngineState): string =>
  EngineState.match(engine, {
    Starting: () => 'Starting engine',
    Ready: () => 'Engine ready',
    Failed: () => 'Engine failed',
  })

const engineTip = (engine: EngineState): string =>
  EngineState.match(engine, {
    Starting: () => 'Starting the engine…',
    Ready: ({ runtime }) => `Engine ready · ${describeRuntime(runtime)}`,
    Failed: ({ reason }) => `Engine failed: ${reason}. Click to start again.`,
  })

const engineIcon = (engine: EngineState): Html =>
  EngineState.match(engine, {
    Starting: () => Icon.cpu('animate-pulse text-muted-foreground'),
    Ready: () => Icon.cpu('text-brand'),
    Failed: () => Icon.cpu('text-destructive'),
  })

/** Only a failed engine has anything to click; the other states keep the button for the tooltip's hover and focus. */
const engineClickAttributes = (
  engine: EngineState,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Attribute<Message>> =>
  EngineState.match(engine, {
    Starting: () => [],
    Ready: () => [],
    Failed: () => [h.OnClick(Message.ClickedEngineStatus())],
  })

const connectivityStatus = (
  model: Model,
  connectivity: Connectivity.Connectivity,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: 'shell-connectivity-tip',
    model: model.connectivityTip,
    view: Tooltip.view,
    viewInputs: {
      ariaLabel: connectivityLabel(connectivity),
      anchor: STATUS_TIP_ANCHOR,
      hasArrow: false,
      buttonVariant: 'ghost',
      buttonSize: 'icon',
      toTrigger: ({ attributes, className }) =>
        h.button(
          [...attributes, h.Class(className)],
          [connectivityIcon(connectivity)],
        ),
      content: [connectivityTip(connectivity)],
    },
    toParentMessage: message => Message.GotConnectivityTipMessage({ message }),
  })

const engineStatus = (
  model: Model,
  engine: EngineState,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: 'shell-engine-tip',
    model: model.engineTip,
    view: Tooltip.view,
    viewInputs: {
      ariaLabel: engineLabel(engine),
      anchor: STATUS_TIP_ANCHOR,
      hasArrow: false,
      buttonVariant: 'ghost',
      buttonSize: 'icon',
      toTrigger: ({ attributes, className }) =>
        h.button(
          [
            ...attributes,
            h.Class(
              cn(className, engine._tag === 'Failed' && 'cursor-pointer'),
            ),
            ...engineClickAttributes(engine, h),
          ],
          [engineIcon(engine)],
        ),
      content: [engineTip(engine)],
    },
    toParentMessage: message => Message.GotEngineTipMessage({ message }),
  })

const classificationIcon = (
  classification: Classification.ClassificationState,
): Html =>
  Classification.ClassificationState.match(classification, {
    Off: () => Icon.scale('text-muted-foreground'),
    Idle: () => Icon.scale('text-brand'),
    Working: () => Icon.scale('animate-pulse text-brand'),
    Failed: () => Icon.scale('text-destructive'),
  })

const classificationStatus = (
  model: Model,
  classification: Classification.ClassificationState,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: 'shell-classification-tip',
    model: model.classificationTip,
    view: Tooltip.view,
    viewInputs: {
      ariaLabel: Classification.label(classification),
      anchor: STATUS_TIP_ANCHOR,
      hasArrow: false,
      buttonVariant: 'ghost',
      buttonSize: 'icon',
      toTrigger: ({ attributes, className }) =>
        h.button(
          [...attributes, h.Class(className)],
          [classificationIcon(classification)],
        ),
      content: [Classification.describe(classification)],
    },
    toParentMessage: message =>
      Message.GotClassificationTipMessage({ message }),
  })

/** The statuses in words, for a screen reader to announce when one changes. */
const statusAnnouncement = (
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [h.Class('sr-only'), h.AriaLive('polite')],
    [
      `${connectivityLabel(inputs.connectivity)}. ${engineLabel(inputs.engine)}. ${Classification.label(inputs.classification)}.`,
    ],
  )

const topBar = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.header(
    [h.Class('flex h-12 shrink-0 items-center gap-2 border-b px-3')],
    [
      Button.view(
        {
          onClick: Message.ClickedOpenSheet(),
          variant: 'ghost',
          size: 'icon',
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
          size: 'icon',
          className: 'hidden md:inline-flex',
          attributes: [
            h.AriaLabel(
              model.isCollapsed ? 'Expand sidebar' : 'Collapse sidebar',
            ),
            h.AriaExpanded(!model.isCollapsed),
            h.AriaControls(ASIDE_ID),
          ],
          children: [Icon.panelLeft('')],
        },
        h,
      ),
      Separator.view(
        {
          orientation: 'vertical',
          className: 'mx-1 hidden h-4 data-vertical:self-center md:block',
        },
        h,
      ),
      h.p(
        [h.Class('min-w-0 flex-1 truncate text-sm font-medium')],
        [inputs.title],
      ),
      h.div(
        [h.Class('flex shrink-0 items-center gap-1')],
        [
          statusAnnouncement(inputs, h),
          connectivityStatus(model, inputs.connectivity, h),
          engineStatus(model, inputs.engine, h),
          classificationStatus(model, inputs.classification, h),
          ...inputs.toHeaderActions(),
        ],
      ),
    ],
  )

export type ViewInputs = Readonly<{
  route: AppRoute
  connectivity: Connectivity.Connectivity
  engine: EngineState
  classification: Classification.ClassificationState
  /** The unread messages across the inbox, the badge on the Chat destination. */
  unreadCount: number
  /** The page name in the top bar. */
  title: string
  /** What sits on the right of the top bar after the status icons, the theme menu. */
  toHeaderActions: () => ReadonlyArray<Html>
  /** The page itself. */
  toContent: () => ReadonlyArray<Html>
}>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    h.div(
      [
        h.DataAttribute('slot', 'shell'),
        ...(model.isCollapsed ? [h.DataAttribute('collapsed', '')] : []),
        h.Class('group/shell flex h-dvh w-full bg-background text-foreground'),
      ],
      [
        aside(model, inputs, h),
        h.div(
          [h.Class('flex min-w-0 flex-1 flex-col')],
          [
            topBar(model, inputs, h),
            h.main(
              [h.Class('min-h-0 flex-1 overflow-auto')],
              inputs.toContent(),
            ),
          ],
        ),
        sheet(model, inputs, h),
      ],
    ),
)
