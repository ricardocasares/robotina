import { Array, Effect, Option, Record, Stream } from 'effect'
import {
  Command,
  type Locator,
  ManagedResource,
  Mount,
  Subscription,
  all,
  click,
  expect,
  focus,
  given,
  nth,
  role,
  scene,
  selector,
  text,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import { AnchorTooltip } from '@foldkit/ui/tooltip'
import { Protocol } from '@robotina/ai-transformers'
import type {
  ModelCacheService,
  TransformersClientService,
} from '@robotina/ai-transformers'
import { Menu, Tabs, Tooltip } from '@robotina/ui'

import { type Engine, EngineState } from './ai/engine'
import { type Chat, Mute } from './domain/chat'
import { decode as decodeJid } from './domain/chatJid'
import { ClassificationState } from './domain/classificationState'
import { Ownership } from './domain/ownership'
import { Link, SessionState } from './domain/session'
import * as Shell from './layout/shell'
import { managedResources } from './managedResource'
import { Message } from './message'
import type { Model } from './model'
import * as ChatArea from './page/chat/page'
import * as Dashboard from './page/dashboard/page'
import { AppRoute } from './route'
import { EvictOtherTab, NavigateInternal, enterRoute, update } from './update'
import { view } from './view'
import { DatabaseState } from './whatsapp/database'
import { TabLockError, TabLockHeld } from './whatsapp/tabLock'

const runtime: Protocol.RuntimeInfo = {
  version: 'test',
  environment: 'worker',
  webgpu: true,
  fp16: true,
}

const unused = Effect.die('the engine is not used in this test')

const fakeClient: TransformersClientService = {
  info: Effect.succeed(runtime),
  progress: Effect.succeed(Stream.empty),
  load: () => unused,
  generate: () => Stream.empty,
  embed: () => unused,
  tokenize: () => unused,
  decide: () => unused,
  isCached: () => Effect.succeed(false),
  cachedFiles: () => Effect.succeed([]),
  removeCached: () => Effect.void,
}

const fakeCache: ModelCacheService = {
  isCached: () => Effect.succeed(false),
  models: Effect.succeed([]),
  files: () => Effect.succeed([]),
  size: () => Effect.succeed(0),
  remove: () => Effect.void,
  clear: Effect.void,
}

const fakeEngine: Engine = { client: fakeClient, cache: fakeCache, runtime }

const anchorTooltip = Mount.resolve(
  AnchorTooltip,
  Tooltip.Message.CompletedAnchorTooltip(),
)

const startingModel: Model = {
  route: AppRoute.Home(),
  theme: { preference: 'System', systemTheme: 'Light' },
  themeMenu: Menu.init({ id: 'theme-menu', isAnimated: true }),
  connectivity: 'Online',
  engine: EngineState.Starting(),
  classification: ClassificationState.Off({ reason: 'starting' }),
  ownership: Ownership.Claiming(),
  database: DatabaseState.Starting(),
  session: SessionState.Idle(),
  shell: Shell.init({ isCollapsed: false }),
  dashboard: Dashboard.init(),
  maybeSettings: Option.none(),
  maybeClassifiers: Option.none(),
  chat: ChatArea.init(),
}

const offlineModel: Model = modifyFields(startingModel, {
  connectivity: () => 'Offline',
})

const modelsModel: Model = enterRoute(
  startingModel,
  AppRoute.SettingsModels({ kind: 'language' }),
).model

describe('routes', () => {
  test('the home route shows the dashboard', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(role('heading', { name: 'Dashboard' })).toExist(),
      expect(role('combobox', { name: 'Messages from' })).toExist(),
      expect(role('status', { name: 'Loading the answers' })).toExist(),
      expect(role('navigation', { name: 'Main' })).toExist(),
      expect(role('button', { name: 'Theme' })).toExist(),
    )
  })

  test('the dashboard is the first destination of the sidebar', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(
        within(role('navigation', { name: 'Main' }), nth(all.role('link'), 0)),
      ).toHaveAttr('href', '/'),
    )
  })

  test('the sidebar marks the current destination', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(role('link', { name: 'Dashboard' })).toHaveAttr(
        'aria-current',
        'page',
      ),
      expect(role('link', { name: 'Settings' })).toHaveAttr(
        'href',
        '/settings/models/language',
      ),
    )
  })

  test('the models route shows the settings heading and the section nav', () => {
    scene(
      { update, view },
      given(modelsModel),
      expect(role('heading', { name: 'Settings' })).toExist(),
      expect(role('navigation', { name: 'Settings sections' })).toExist(),
      expect(role('link', { name: 'Models' })).toHaveAttr(
        'href',
        '/settings/models/language',
      ),
      expect(role('link', { name: 'Settings' })).toHaveAttr(
        'aria-current',
        'page',
      ),
    )
  })

  test('the decision tab renders the same area', () => {
    scene(
      { update, view },
      given(
        enterRoute(startingModel, AppRoute.SettingsModels({ kind: 'decision' }))
          .model,
      ),
      expect(role('heading', { name: 'Settings' })).toExist(),
      expect(role('navigation', { name: 'Settings sections' })).toExist(),
    )
  })

  test('the WhatsApp section is the current one on its own address', () => {
    scene(
      { update, view },
      given(enterRoute(startingModel, AppRoute.SettingsWhatsApp()).model),
      expect(role('navigation', { name: 'Settings sections' })).toExist(),
      expect(role('link', { name: 'WhatsApp' })).toHaveAttr(
        'href',
        '/settings/whatsapp',
      ),
      expect(role('link', { name: 'WhatsApp' })).toHaveAttr(
        'aria-current',
        'page',
      ),
      expect(role('link', { name: 'Models' })).not.toHaveAttr(
        'aria-current',
        'page',
      ),
      expect(role('link', { name: 'Settings' })).toHaveAttr(
        'aria-current',
        'page',
      ),
    )
  })

  test('the settings area has only the Models and WhatsApp sections', () => {
    scene(
      { update, view },
      given(modelsModel),
      expect(
        within(
          role('navigation', { name: 'Settings sections' }),
          role('link', { name: 'Models' }),
        ),
      ).toExist(),
      expect(
        within(
          role('navigation', { name: 'Settings sections' }),
          role('link', { name: 'WhatsApp' }),
        ),
      ).toExist(),
      expect(
        within(
          role('navigation', { name: 'Settings sections' }),
          role('link', { name: 'Classifiers' }),
        ),
      ).toBeAbsent(),
    )
  })

  test('the sidebar has Classifiers as a destination of its own', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(
        within(
          role('navigation', { name: 'Main' }),
          role('link', { name: 'Classifiers' }),
        ),
      ).toHaveAttr('href', '/classifiers'),
      expect(
        within(
          role('navigation', { name: 'Main' }),
          role('link', { name: 'Classifiers' }),
        ),
      ).not.toHaveAttr('aria-current', 'page'),
    )
  })

  describe('the Classifiers area', () => {
    const mainClassifiersLink = within(
      role('navigation', { name: 'Main' }),
      role('link', { name: 'Classifiers' }),
    )

    const sectionLink = (name: string) =>
      within(
        role('navigation', { name: 'Classifiers sections' }),
        role('link', { name }),
      )

    const routes: ReadonlyArray<readonly [string, AppRoute, string]> = [
      ['the list', AppRoute.Classifiers(), 'Classifiers'],
      [
        'a classifier`s editor',
        AppRoute.ClassifierEdit({ id: 'area' }),
        'Classifiers',
      ],
      ['the fresh editor', AppRoute.ClassifierNew(), 'Define new'],
      [
        'every classifier`s tests',
        AppRoute.ClassifierTests({ classifier: Option.none() }),
        'Run tests',
      ],
      [
        'the tests of one classifier',
        AppRoute.ClassifierTests({ classifier: Option.some('area') }),
        'Run tests',
      ],
      ['the run over history', AppRoute.ClassifierHistory(), 'Test in chats'],
    ]

    const SECTION_NAMES = [
      'Classifiers',
      'Define new',
      'Run tests',
      'Test in chats',
    ]

    test.each(routes)(
      'the main sidebar marks Classifiers current and the second one marks the item of %s',
      (_description, route, current) => {
        scene(
          { update, view },
          given(enterRoute(startingModel, route).model),
          expect(role('heading', { name: 'Classifiers', level: 1 })).toExist(),
          expect(mainClassifiersLink).toHaveAttr('aria-current', 'page'),
          expect(
            within(
              role('navigation', { name: 'Main' }),
              role('link', { name: 'Settings' }),
            ),
          ).not.toHaveAttr('aria-current', 'page'),
          expect(sectionLink(current)).toHaveAttr('aria-current', 'page'),
          ...Array.map(
            Array.filter(SECTION_NAMES, name => name !== current),
            name =>
              expect(sectionLink(name)).not.toHaveAttr('aria-current', 'page'),
          ),
        )
      },
    )

    test('the second sidebar links to the four pages', () => {
      scene(
        { update, view },
        given(enterRoute(startingModel, AppRoute.Classifiers()).model),
        expect(sectionLink('Classifiers')).toHaveAttr('href', '/classifiers'),
        expect(sectionLink('Define new')).toHaveAttr(
          'href',
          '/classifiers/new',
        ),
        expect(sectionLink('Run tests')).toHaveAttr(
          'href',
          '/classifiers/tests',
        ),
        expect(sectionLink('Test in chats')).toHaveAttr(
          'href',
          '/classifiers/history',
        ),
      )
    })

    test('the settings area is not current while the Classifiers area is', () => {
      scene(
        { update, view },
        given(enterRoute(startingModel, AppRoute.Classifiers()).model),
        expect(role('navigation', { name: 'Settings sections' })).toBeAbsent(),
      )
    })

    test('the area does not render before its Model exists', () => {
      scene(
        { update, view },
        given(
          modifyFields(startingModel, { route: () => AppRoute.Classifiers() }),
        ),
        expect(
          role('navigation', { name: 'Classifiers sections' }),
        ).toBeAbsent(),
      )
    })
  })

  test("an unlinked browser links from the WhatsApp section with the chat area's link page", () => {
    scene(
      { update, view },
      given(
        enterRoute(
          modifyFields(startingModel, {
            database: () => DatabaseState.Ready({ link: Link.Unlinked() }),
            session: () => SessionState.Pairing({ attempt: 1 }),
          }),
          AppRoute.SettingsWhatsApp(),
        ).model,
      ),
      expect(text('Link Robotina to your WhatsApp')).toExist(),
    )
  })

  test('an unknown address shows the not-found page with a way home', () => {
    scene(
      { update, view },
      given(
        enterRoute(startingModel, AppRoute.NotFound({ path: '/nowhere' }))
          .model,
      ),
      expect(role('heading', { name: 'Page not found' })).toExist(),
      expect(role('link', { name: 'Go home' })).toHaveAttr('href', '/'),
    )
  })
})

describe('settings flow', () => {
  test('choosing the decision tab navigates to its address', () => {
    scene(
      { update, view },
      given(modelsModel),
      click(role('tab', { name: 'Decision models' })),
      Command.expectHas(NavigateInternal({ url: '/settings/models/decision' })),
      Command.resolve(NavigateInternal, Message.CompletedNavigateInternal()),
      Command.resolve(Tabs.FocusTab, Tabs.Message.CompletedFocusTab()),
    )
  })
})

describe('engine restart from the Models page', () => {
  test('Start again on the Models page starts the failed engine again', () => {
    scene(
      { update, view },
      given(
        modifyFields(modelsModel, {
          engine: () => EngineState.Failed({ reason: 'no worker' }),
        }),
      ),
      expect(role('button', { name: 'Engine failed' })).toExist(),
      click(role('button', { name: 'Start again' })),
      expect(role('button', { name: 'Starting engine' })).toExist(),
      expect(role('button', { name: 'Engine failed' })).toBeAbsent(),
    )
  })
})

describe('shell', () => {
  test('collapsing the sidebar leaves the rail with its toggle and saves each state', () => {
    scene(
      { update, view },
      given(startingModel),
      click(role('button', { name: 'Collapse sidebar' })),
      Command.expectExact(Shell.SaveCollapsed({ isCollapsed: true })),
      Command.resolve(
        Shell.SaveCollapsed,
        Shell.Message.CompletedSaveCollapsed(),
      ),
      expect(role('button', { name: 'Expand sidebar' })).toExist(),
      expect(role('link', { name: 'Dashboard' })).toExist(),
      click(role('button', { name: 'Expand sidebar' })),
      Command.expectExact(Shell.SaveCollapsed({ isCollapsed: false })),
      Command.resolve(
        Shell.SaveCollapsed,
        Shell.Message.CompletedSaveCollapsed(),
      ),
      expect(role('button', { name: 'Collapse sidebar' })).toExist(),
    )
  })

  test('a sidebar saved as collapsed boots as the rail', () => {
    scene(
      { update, view },
      given(
        modifyFields(startingModel, {
          shell: () => Shell.init({ isCollapsed: true }),
        }),
      ),
      expect(role('button', { name: 'Expand sidebar' })).toExist(),
      expect(role('button', { name: 'Collapse sidebar' })).toBeAbsent(),
    )
  })
})

const connectivityButton = (name: string) => role('button', { name })

const engineButton = (name: string) => role('button', { name })

const iconOf = (button: Locator) => within(button, selector('svg'))

const announcement = selector('[aria-live="polite"]')

describe('status icons in the top bar', () => {
  test('the sidebar has no status footer any more', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(role('button', { name: 'Retry' })).toBeAbsent(),
      expect(text('Starting engine…')).toBeAbsent(),
      expect(text('Online')).toBeAbsent(),
    )
  })

  test('an online browser shows a green wifi icon', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(connectivityButton('Online')).toExist(),
      expect(iconOf(connectivityButton('Online'))).toHaveClass('text-brand'),
      expect(connectivityButton('Offline')).toBeAbsent(),
    )
  })

  test('an offline browser shows a red wifi-off icon', () => {
    scene(
      { update, view },
      given(offlineModel),
      expect(connectivityButton('Offline')).toExist(),
      expect(iconOf(connectivityButton('Offline'))).toHaveClass(
        'text-destructive',
      ),
      expect(connectivityButton('Online')).toBeAbsent(),
    )
  })

  test('the connectivity tooltip names the state', () => {
    scene(
      { update, view },
      given(offlineModel),
      focus(connectivityButton('Offline')),
      anchorTooltip,
      expect(text('Offline')).toExist(),
    )
  })

  test('a starting engine is a grey pulsing icon with its tooltip', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(iconOf(engineButton('Starting engine'))).toHaveClass(
        'text-muted-foreground',
      ),
      expect(iconOf(engineButton('Starting engine'))).toHaveClass(
        'animate-pulse',
      ),
      focus(engineButton('Starting engine')),
      anchorTooltip,
      expect(text('Starting the engine…')).toExist(),
    )
  })

  test('acquiring the engine turns the icon green and the tooltip names the runtime', () => {
    scene(
      { update, view },
      given(startingModel),
      ManagedResource.acquire(managedResources.engine, fakeEngine),
      expect(iconOf(engineButton('Engine ready'))).toHaveClass('text-brand'),
      expect(engineButton('Starting engine')).toBeAbsent(),
      focus(engineButton('Engine ready')),
      anchorTooltip,
      expect(text('Engine ready · WebGPU with fp16')).toExist(),
    )
  })

  test('a failed acquisition turns the icon red and the tooltip gives the reason', () => {
    scene(
      { update, view },
      given(startingModel),
      ManagedResource.failAcquire(managedResources.engine, 'no worker'),
      expect(iconOf(engineButton('Engine failed'))).toHaveClass(
        'text-destructive',
      ),
      focus(engineButton('Engine failed')),
      anchorTooltip,
      expect(text('Engine failed: no worker. Click to retry.')).toExist(),
    )
  })

  test('clicking the failed engine icon starts it again', () => {
    scene(
      { update, view },
      given(startingModel),
      ManagedResource.failAcquire(managedResources.engine, 'no worker'),
      click(engineButton('Engine failed')),
      expect(engineButton('Starting engine')).toExist(),
      expect(engineButton('Engine failed')).toBeAbsent(),
      ManagedResource.acquire(managedResources.engine, fakeEngine),
      expect(engineButton('Engine ready')).toExist(),
    )
  })

  test('a running engine icon has no click handler, a failed one has', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(engineButton('Starting engine')).not.toHaveHandler('click'),
      expect(engineButton('Starting engine')).toHaveHandler('mouseenter'),
      ManagedResource.acquire(managedResources.engine, fakeEngine),
      expect(engineButton('Engine ready')).not.toHaveHandler('click'),
      expect(engineButton('Engine ready')).toHaveHandler('focus'),
    )
    scene(
      { update, view },
      given(startingModel),
      ManagedResource.failAcquire(managedResources.engine, 'no worker'),
      expect(engineButton('Engine failed')).toHaveHandler('click'),
    )
  })

  test('one live region reads both statuses', () => {
    scene(
      { update, view },
      given(offlineModel),
      expect(announcement).toHaveText(
        'Offline. Starting engine. Classification off.',
      ),
      ManagedResource.acquire(managedResources.engine, fakeEngine),
      expect(announcement).toHaveText(
        'Offline. Engine ready. Classification off.',
      ),
    )
  })
})

describe('the unread badge', () => {
  const chatOf = (raw: string, overrides: Partial<Chat>): Chat => ({
    jid: Option.getOrThrow(decodeJid(raw)),
    kind: 'Person',
    maybeName: Option.none(),
    unreadCount: 0,
    isArchived: false,
    maybePinnedAt: Option.none(),
    mute: Mute.NotMuted(),
    isReadOnly: false,
    maybeLastMessage: Option.none(),
    lastActivityAt: 0,
    isHistoryComplete: false,
    ...overrides,
  })

  const withChats = (chats: ReadonlyArray<Chat>): Model =>
    modifyFields(startingModel, {
      chat: chat =>
        modifyFields(chat, {
          directory: directory =>
            modifyFields(directory, {
              chats: () =>
                Record.fromEntries(
                  Array.map(chats, found => [found.jid, found]),
                ),
            }),
        }),
    })

  const unreadModel = withChats([
    chatOf('5491112345678@s.whatsapp.net', { unreadCount: 2 }),
    chatOf('5491187654321@s.whatsapp.net', { unreadCount: 3 }),
    chatOf('120363025246125486@g.us', {
      kind: 'Group',
      unreadCount: 7,
      isArchived: true,
    }),
    chatOf('5491100000000@s.whatsapp.net', {
      unreadCount: 4,
      mute: Mute.Muted({ maybeUntil: Option.none() }),
    }),
  ])

  const mainBadge = within(
    role('navigation', { name: 'Main' }),
    selector('[data-slot="badge"]'),
  )

  test('the Chat item counts the unread messages of the inbox, archived and muted chats aside', () => {
    scene(
      { update, view },
      given(unreadModel),
      expect(mainBadge).toHaveText('5 unread'),
      expect(mainBadge).toHaveAttr('data-variant', 'secondary'),
    )
  })

  test('there is no badge while nothing is unread', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(mainBadge).toBeAbsent(),
    )
  })

  test('the collapsed rail puts the count in the link label', () => {
    scene(
      { update, view },
      given(unreadModel),
      click(role('button', { name: 'Collapse sidebar' })),
      Command.resolve(
        Shell.SaveCollapsed,
        Shell.Message.CompletedSaveCollapsed(),
      ),
      expect(role('link', { name: 'Chat, 5 unread' })).toExist(),
      expect(role('link', { name: 'Dashboard' })).toExist(),
    )
  })
})

describe('one tab at a time', () => {
  const notice = role('heading', { name: 'Robotina is open in another tab' })
  const useHere = role('button', { name: 'Use here' })
  const mainNavigation = role('navigation', { name: 'Main' })

  test('a tab that finds the lock held elsewhere shows the notice instead of the app', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(mainNavigation).toExist(),
      ManagedResource.failAcquire(managedResources.tabLock, new TabLockHeld()),
      expect(notice).toExist(),
      expect(text('Robotina runs in one tab at a time.')).toExist(),
      expect(useHere).not.toBeDisabled(),
      expect(mainNavigation).toBeAbsent(),
    )
  })

  test('Use here takes Robotina over and brings the app back', () => {
    scene(
      { update, view },
      given(startingModel),
      ManagedResource.failAcquire(managedResources.tabLock, new TabLockHeld()),
      click(useHere),
      expect(useHere).toBeDisabled(),
      expect(role('status', { name: 'Taking over' })).toExist(),
      Command.resolve(EvictOtherTab, Message.CompletedEvictOtherTab()),
      expect(notice).toBeAbsent(),
      expect(mainNavigation).toExist(),
      ManagedResource.acquire(managedResources.tabLock, {
        since: 5,
        lost: Effect.never,
      }),
      expect(mainNavigation).toExist(),
    )
  })

  test('a tab that lost the lock to another shows the notice', () => {
    scene(
      { update, view },
      given(startingModel),
      ManagedResource.acquire(managedResources.tabLock, {
        since: 5,
        lost: Effect.never,
      }),
      expect(mainNavigation).toExist(),
      Subscription.emit(Message.LostTabLock()),
      expect(notice).toExist(),
    )
  })

  test('a tab the browser gives no lock says why', () => {
    scene(
      { update, view },
      given(startingModel),
      ManagedResource.failAcquire(
        managedResources.tabLock,
        new TabLockError({ message: 'This browser has no Web Locks.' }),
      ),
      expect(
        role('heading', { name: 'Robotina cannot run in this tab' }),
      ).toExist(),
      expect(text('This browser has no Web Locks.')).toExist(),
      expect(useHere).toBeAbsent(),
    )
  })
})

describe('chat area', () => {
  const me = { id: '5491112345678@s.whatsapp.net', name: 'Rick' }

  const chatModel: Model = enterRoute(
    startingModel,
    AppRoute.Chat({ classifier: Option.none(), target: Option.none() }),
  ).model

  const withDatabase =
    (link: Link) =>
    (model: Model): Model =>
      modifyFields(model, { database: () => DatabaseState.Ready({ link }) })

  test('the sidebar lists Chat first and links to the chat area', () => {
    scene(
      { update, view },
      given(startingModel),
      expect(role('link', { name: 'Chat' })).toHaveAttr('href', '/chat'),
    )
  })

  test('the chat route says the chats are opening while the database starts', () => {
    scene(
      { update, view },
      given(chatModel),
      expect(role('link', { name: 'Chat' })).toHaveAttr('aria-current', 'page'),
      expect(text('Opening your chats…')).toExist(),
    )
  })

  test('an unlinked browser sees the link page', () => {
    scene(
      { update, view },
      given(
        modifyFields(withDatabase(Link.Unlinked())(chatModel), {
          session: () => SessionState.Pairing({ attempt: 1 }),
        }),
      ),
      expect(text('Link Robotina to your WhatsApp')).toExist(),
      expect(role('region', { name: 'Chats' })).toBeAbsent(),
    )
  })

  test('a linked browser sees the list and is asked to pick a chat', () => {
    scene(
      { update, view },
      given(
        modifyFields(withDatabase(Link.Linked({ me }))(chatModel), {
          session: () => SessionState.Connected({ attempt: 1, me }),
        }),
      ),
      expect(role('region', { name: 'Chats' })).toExist(),
      expect(text('Select a chat')).toExist(),
      expect(role('status')).toBeAbsent(),
    )
  })

  test('a replaced connection offers to reconnect', () => {
    scene(
      { update, view },
      given(
        modifyFields(withDatabase(Link.Linked({ me }))(chatModel), {
          session: () => SessionState.Replaced({ attempt: 2 }),
        }),
      ),
      expect(text('WhatsApp is open elsewhere.')).toExist(),
      click(role('button', { name: 'Reconnect' })),
      expect(text('Connecting…')).toExist(),
    )
  })

  test('a failed database says so', () => {
    scene(
      { update, view },
      given(
        modifyFields(chatModel, {
          database: () => DatabaseState.Failed({ reason: 'no IndexedDB' }),
        }),
      ),
      expect(text('Your chats could not be opened')).toExist(),
      expect(text('no IndexedDB')).toExist(),
    )
  })
})
