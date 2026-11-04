import { Array, Option } from 'effect'
import { UrlRequest } from 'foldkit/navigation'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import type { Url } from 'foldkit/url'
import { describe, expect, test } from 'vitest'

import { Protocol, TransformersError } from '@robotina/ai-transformers'
import { Menu } from '@robotina/ui'

import { EngineState } from './ai/engine'
import { FIXTURE_CLASSIFIERS } from './classification/fixture'
import { decode as decodeJid } from './domain/chatJid'
import * as ClassificationRun from './domain/classificationRun'
import { ClassificationState } from './domain/classificationState'
import { ofAnswer } from './domain/classifierFilter'
import { Ownership } from './domain/ownership'
import { ConnectionSnapshot, Link, SessionState } from './domain/session'
import * as Shell from './layout/shell'
import { init } from './main'
import { describeStartFailure, managedResources } from './managedResource'
import { Message } from './message'
import type { Model } from './model'
import * as ChatArea from './page/chat/page'
import * as Classifiers from './page/classifiers/page'
import * as Dashboard from './page/dashboard/page'
import * as Settings from './page/settings/page'
import { AppRoute, type ClassifiersRoute } from './route'
import { subscriptions } from './subscription'
import {
  EvictOtherTab,
  ForgetAccount,
  LoadExternal,
  NavigateInternal,
  ReplaceUrl,
  ResetCredentials,
  WaitBeforeReconnect,
  enterRoute,
  foldChatOutMessage,
  foldClassifiersOutMessage,
  foldSettingsOutMessage,
  update,
} from './update'
import { DatabaseState } from './whatsapp/database'
import { TabLockError, TabLockHeld } from './whatsapp/tabLock'

const urlOf = (pathname: string): Url => ({
  protocol: 'http:',
  host: 'localhost',
  port: Option.none(),
  pathname,
  search: Option.none(),
  hash: Option.none(),
})

const runtime: Protocol.RuntimeInfo = {
  version: 'test',
  environment: 'worker',
  webgpu: true,
  fp16: true,
}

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

const readyModel: Model = modifyFields(startingModel, {
  engine: () => EngineState.Ready({ runtime }),
})

const failedModel: Model = modifyFields(startingModel, {
  engine: () => EngineState.Failed({ reason: 'worker did not answer' }),
})

const dashboardAnswers = Dashboard.Message.CompletedLoadAnswers({
  range: ClassificationRun.DEFAULT_RANGE,
  classifiers: [],
  answers: [],
})

const languageRoute = AppRoute.SettingsModels({ kind: 'language' })
const decisionRoute = AppRoute.SettingsModels({ kind: 'decision' })

const withSettings = (model: Model): Model =>
  modifyFields(model, { maybeSettings: () => Option.some(Settings.init()) })

const commandNames = (
  commands: ReadonlyArray<{ readonly name: string }> | undefined,
): ReadonlyArray<string> => Array.map(commands ?? [], command => command.name)

const refreshCommandNames = (): ReadonlyArray<string> =>
  commandNames(Settings.refresh(Settings.init()).commands)

const whatsappRefreshCommandNames = (): ReadonlyArray<string> =>
  commandNames(Settings.refreshWhatsApp(Settings.init()).commands)

describe('routing', () => {
  test('a link to this app navigates and a link away loads', () => {
    story(
      update,
      given(startingModel),
      message(
        Message.ClickedLink({
          request: UrlRequest.Internal({ url: urlOf('/settings') }),
        }),
      ),
      Command.expectExact(
        NavigateInternal({ url: 'http://localhost/settings' }),
      ),
      Command.resolve(NavigateInternal, Message.CompletedNavigateInternal()),
      message(
        Message.ClickedLink({
          request: UrlRequest.External({ href: 'https://example.com/' }),
        }),
      ),
      Command.expectExact(LoadExternal({ href: 'https://example.com/' })),
      Command.resolve(LoadExternal, Message.CompletedLoadExternal()),
    )
  })

  test('the settings Model is created on entry and kept across visits', () => {
    const firstVisit = enterRoute(startingModel, languageRoute)
    const awayVisit = enterRoute(firstVisit.model, AppRoute.Home())
    const secondVisit = enterRoute(awayVisit.model, decisionRoute)

    expect(Option.isSome(firstVisit.model.maybeSettings)).toBe(true)
    expect(awayVisit.model.maybeSettings).toBe(firstVisit.model.maybeSettings)
    expect(secondVisit.model.maybeSettings).toBe(firstVisit.model.maybeSettings)
    expect(secondVisit.model.route).toStrictEqual(decisionRoute)
  })

  test('the home and not-found routes build no settings Model', () => {
    const home = enterRoute(startingModel, AppRoute.Home())
    const lost = enterRoute(
      startingModel,
      AppRoute.NotFound({ path: '/nowhere' }),
    )

    expect(Option.isNone(home.model.maybeSettings)).toBe(true)
    expect(Option.isNone(lost.model.maybeSettings)).toBe(true)
    expect(lost.commands).toBeUndefined()
  })

  test('/settings is replaced by the default Models tab', () => {
    story(
      update,
      given(startingModel),
      message(Message.ChangedUrl({ url: urlOf('/settings') })),
      model(model => {
        expect(model.route).toStrictEqual(AppRoute.Settings())
        expect(Option.isSome(model.maybeSettings)).toBe(true)
      }),
      Command.expectExact(ReplaceUrl({ url: '/settings/models/language' })),
      Command.resolve(ReplaceUrl, Message.CompletedReplaceUrl()),
      message(Message.ChangedUrl({ url: urlOf('/settings/models/language') })),
      model(model => {
        expect(model.route).toStrictEqual(languageRoute)
      }),
      Command.expectNone(),
    )
  })

  test('an unknown kind or path is not found', () => {
    story(
      update,
      given(startingModel),
      message(Message.ChangedUrl({ url: urlOf('/settings/models/vision') })),
      model(model => {
        expect(model.route).toStrictEqual(
          AppRoute.NotFound({ path: '/settings/models/vision' }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('boot on /settings starts the engine and replaces the URL', () => {
    const booted = init(
      {
        theme: { preference: 'Dark', systemTheme: 'Light' },
        shell: { isCollapsed: true },
        connectivity: 'Offline',
      },
      urlOf('/settings'),
    )

    expect(booted.model.route).toStrictEqual(AppRoute.Settings())
    expect(booted.model.engine).toStrictEqual(EngineState.Starting())
    expect(booted.model.connectivity).toBe('Offline')
    expect(booted.model.shell.isCollapsed).toBe(true)
    expect(commandNames(booted.commands)).toStrictEqual([
      'ApplyTheme',
      'ReplaceUrl',
    ])
  })
})

describe('engine', () => {
  test('StartedEngine marks the engine ready', () => {
    story(
      update,
      given(startingModel),
      message(Message.StartedEngine({ runtime })),
      model(model => {
        expect(model.engine).toStrictEqual(EngineState.Ready({ runtime }))
      }),
      Command.expectNone(),
    )
  })

  test('StartedEngine refreshes the settings page when it exists', () => {
    const started = update(
      withSettings(startingModel),
      Message.StartedEngine({ runtime }),
    )

    expect(started.model.engine).toStrictEqual(EngineState.Ready({ runtime }))
    expect(commandNames(started.commands)).toStrictEqual(refreshCommandNames())
  })

  test('entering the settings area refreshes it only while the engine is ready', () => {
    const whileStarting = enterRoute(startingModel, languageRoute)
    const whileReady = enterRoute(readyModel, languageRoute)
    const betweenTabs = enterRoute(whileReady.model, decisionRoute)

    expect(commandNames(whileStarting.commands)).toStrictEqual([])
    expect(commandNames(whileReady.commands)).toStrictEqual(
      refreshCommandNames(),
    )
    expect(commandNames(betweenTabs.commands)).toStrictEqual([])
  })

  test('FailedStartEngine records the reason', () => {
    story(
      update,
      given(startingModel),
      message(Message.FailedStartEngine({ reason: 'no worker' })),
      model(model => {
        expect(model.engine).toStrictEqual(
          EngineState.Failed({ reason: 'no worker' }),
        )
      }),
    )
  })

  test('ClickedRestartEngine starts a failed engine again', () => {
    story(
      update,
      given(failedModel),
      message(Message.ClickedRestartEngine()),
      model(model => {
        expect(model.engine).toStrictEqual(EngineState.Starting())
      }),
    )
  })

  test('ClickedRestartEngine leaves a running engine alone', () => {
    story(
      update,
      given(readyModel),
      message(Message.ClickedRestartEngine()),
      model(model => {
        expect(model.engine).toStrictEqual(EngineState.Ready({ runtime }))
      }),
    )
  })

  test('StoppedEngine changes nothing', () => {
    story(
      update,
      given(failedModel),
      message(Message.StoppedEngine()),
      model(model => {
        expect(model).toStrictEqual(failedModel)
      }),
    )
  })

  test('the resource is requested while starting or ready, released after a failure', () => {
    const { modelToMaybeRequirements } = managedResources.engine

    expect(modelToMaybeRequirements(startingModel)).toStrictEqual(
      Option.some(null),
    )
    expect(modelToMaybeRequirements(readyModel)).toStrictEqual(
      Option.some(null),
    )
    expect(modelToMaybeRequirements(failedModel)).toStrictEqual(Option.none())
  })

  test('a start failure reads as the provider message when it has one', () => {
    const transport = new TransformersError({
      reason: 'Transport',
      detail: 'worker did not answer',
    })

    expect(describeStartFailure(transport)).toBe(transport.message)
    expect(describeStartFailure(transport)).toContain('worker did not answer')
    expect(describeStartFailure('boom')).toBe('boom')
  })
})

describe('shell OutMessages', () => {
  test('clicking the engine icon asks the root to restart', () => {
    const clicked = Shell.update(
      Shell.init({ isCollapsed: false }),
      Shell.Message.ClickedEngineStatus(),
    )

    expect(clicked.outMessage).toStrictEqual(
      Shell.OutMessage.RequestedEngineRestart(),
    )
  })

  test('the root restarts a failed engine when the shell asks, and ignores a running one', () => {
    const fromFailed = update(
      failedModel,
      Message.GotShellMessage({ message: Shell.Message.ClickedEngineStatus() }),
    )
    const fromReady = update(
      readyModel,
      Message.GotShellMessage({ message: Shell.Message.ClickedEngineStatus() }),
    )

    expect(fromFailed.model.engine).toStrictEqual(EngineState.Starting())
    expect(fromReady.model.engine).toStrictEqual(EngineState.Ready({ runtime }))
  })
})

describe('settings page OutMessages', () => {
  test('a chosen tab navigates to its address', () => {
    const chosen = foldSettingsOutMessage(
      Settings.OutMessage.RequestedKind({ kind: 'decision' }),
    )(readyModel)

    expect(chosen.model).toStrictEqual(readyModel)
    expect(commandNames(chosen.commands)).toStrictEqual(['NavigateInternal'])
    expect(
      Array.map(chosen.commands ?? [], command => command.args),
    ).toStrictEqual([{ url: '/settings/models/decision' }])
  })

  test('a request to restart starts a failed engine again', () => {
    const restarted = foldSettingsOutMessage(
      Settings.OutMessage.RequestedEngineRestart(),
    )(failedModel)

    expect(restarted.model.engine).toStrictEqual(EngineState.Starting())
  })
})

describe('the Classifiers area', () => {
  const listRoute = AppRoute.Classifiers()
  const testsRoute = AppRoute.ClassifierTests({ classifier: Option.none() })

  const classifiersRoutes: ReadonlyArray<ClassifiersRoute> = [
    listRoute,
    AppRoute.ClassifierNew(),
    AppRoute.ClassifierEdit({ id: 'area' }),
    testsRoute,
    AppRoute.ClassifierHistory(),
  ]

  const databaseReady: Model = modifyFields(startingModel, {
    database: () => DatabaseState.Ready({ link: Link.Unlinked() }),
  })

  const enterCommandNames = (route: ClassifiersRoute): ReadonlyArray<string> =>
    commandNames(Classifiers.enterRoute(Classifiers.init(), route).commands)

  const areaRefreshCommandNames = (): ReadonlyArray<string> =>
    commandNames(Classifiers.refresh(Classifiers.init()).commands)

  test('every one of its addresses builds the area`s Model, and the settings one stays unbuilt', () => {
    const entered = Array.map(classifiersRoutes, route =>
      enterRoute(startingModel, route),
    )

    expect(
      Array.every(entered, ({ model }) =>
        Option.isSome(model.maybeClassifiers),
      ),
    ).toBe(true)
    expect(
      Array.every(entered, ({ model }) => Option.isNone(model.maybeSettings)),
    ).toBe(true)
    expect(Array.map(entered, ({ model }) => model.route)).toStrictEqual(
      classifiersRoutes,
    )
  })

  test('its Model is created on entry and kept across visits and between its own pages', () => {
    const firstVisit = enterRoute(startingModel, listRoute)
    const betweenPages = enterRoute(firstVisit.model, testsRoute)
    const awayVisit = enterRoute(betweenPages.model, AppRoute.Home())
    const secondVisit = enterRoute(awayVisit.model, listRoute)

    expect(Option.isSome(firstVisit.model.maybeClassifiers)).toBe(true)
    expect(Option.isSome(betweenPages.model.maybeClassifiers)).toBe(true)
    expect(Option.isSome(awayVisit.model.maybeClassifiers)).toBe(true)
    expect(Option.isSome(secondVisit.model.maybeClassifiers)).toBe(true)
  })

  test('the home, settings, chat and not-found routes build no area Model', () => {
    const others: ReadonlyArray<AppRoute> = [
      AppRoute.Home(),
      languageRoute,
      AppRoute.SettingsWhatsApp(),
      AppRoute.Chat({ classifier: Option.none(), target: Option.none() }),
      AppRoute.NotFound({ path: '/nowhere' }),
    ]

    expect(
      Array.every(others, route =>
        Option.isNone(enterRoute(startingModel, route).model.maybeClassifiers),
      ),
    ).toBe(true)
  })

  test('entering an address reads the list and the settings of the area, whatever the state of the database', () => {
    expect(
      commandNames(enterRoute(startingModel, listRoute).commands),
    ).toStrictEqual(enterCommandNames(listRoute))
    expect(
      commandNames(enterRoute(databaseReady, testsRoute).commands),
    ).toStrictEqual(enterCommandNames(testsRoute))
    expect(enterCommandNames(listRoute)).toContain('LoadClassifiers')
  })

  test('moving to another of its addresses reads the list again and keeps the Model', () => {
    const onList = enterRoute(databaseReady, listRoute)
    const onTests = enterRoute(onList.model, testsRoute)

    expect(commandNames(onTests.commands)).toContain('LoadClassifiers')
    expect(onTests.model.route).toStrictEqual(testsRoute)
  })

  test('it never asks the settings area to refresh', () => {
    const entered = enterRoute(readyModel, listRoute)

    expect(refreshCommandNames()).toStrictEqual([
      'CheckCache',
      'EstimateStorage',
    ])
    expect(commandNames(entered.commands)).not.toContain('CheckCache')
    expect(commandNames(entered.commands)).not.toContain('EstimateStorage')
    expect(Option.isNone(entered.model.maybeSettings)).toBe(true)
  })

  test('a database that opens while it is shown reads the list then', () => {
    const opened = update(
      enterRoute(startingModel, listRoute).model,
      Message.StartedDatabase({ link: Link.Unlinked() }),
    )

    expect(commandNames(opened.commands)).toStrictEqual(
      areaRefreshCommandNames(),
    )
    expect(areaRefreshCommandNames()).toContain('LoadClassifiers')
  })

  test('a database that opens elsewhere does not read it', () => {
    const opened = update(
      enterRoute(startingModel, AppRoute.Home()).model,
      Message.StartedDatabase({ link: Link.Unlinked() }),
    )

    expect(commandNames(opened.commands)).not.toContain('LoadClassifiers')
  })

  test('the engine becoming ready reads the list again while it is shown and the database is ready', () => {
    const shown = update(
      enterRoute(databaseReady, listRoute).model,
      Message.StartedEngine({ runtime }),
    )
    const databaseNotReady = update(
      enterRoute(startingModel, listRoute).model,
      Message.StartedEngine({ runtime }),
    )
    const elsewhere = update(
      enterRoute(databaseReady, AppRoute.Home()).model,
      Message.StartedEngine({ runtime }),
    )

    expect(commandNames(shown.commands)).toStrictEqual(
      areaRefreshCommandNames(),
    )
    expect(commandNames(databaseNotReady.commands)).toStrictEqual([])
    expect(commandNames(elsewhere.commands)).toStrictEqual([])
  })

  test('an address the area asks for is navigated to', () => {
    const asked = foldClassifiersOutMessage(
      Classifiers.OutMessage.RequestedNavigate({ href: '/classifiers' }),
    )(readyModel)

    expect(asked.model).toStrictEqual(readyModel)
    expect(commandNames(asked.commands)).toStrictEqual(['NavigateInternal'])
    expect(
      Array.map(asked.commands ?? [], command => command.args),
    ).toStrictEqual([{ url: '/classifiers' }])
  })

  test('the area`s own Messages reach its Model', () => {
    const entered = enterRoute(startingModel, listRoute)
    const toggled = update(
      entered.model,
      Message.GotClassifiersMessage({
        message: Classifiers.Message.ToggledAdvanced({ isOpen: true }),
      }),
    )

    expect(
      Option.map(toggled.model.maybeClassifiers, area => area.isAdvancedOpen),
    ).toStrictEqual(Option.some(true))
  })

  test('boot on /classifiers builds the area and reads the list', () => {
    const booted = init(
      {
        theme: { preference: 'System', systemTheme: 'Light' },
        shell: { isCollapsed: false },
        connectivity: 'Online',
      },
      urlOf('/classifiers/tests'),
    )

    expect(booted.model.route).toStrictEqual(testsRoute)
    expect(Option.isSome(booted.model.maybeClassifiers)).toBe(true)
    expect(commandNames(booted.commands)).toContain('LoadClassifiers')
  })

  test('/classifiers/tests?classifier=<id> reaches the area as a filter', () => {
    const entered = update(
      startingModel,
      Message.ChangedUrl({
        url: {
          ...urlOf('/classifiers/tests'),
          search: Option.some('classifier=area'),
        },
      }),
    )

    expect(entered.model.route).toStrictEqual(
      AppRoute.ClassifierTests({ classifier: Option.some('area') }),
    )
    expect(
      Option.map(entered.model.maybeClassifiers, area => area.maybeTarget),
    ).toStrictEqual(
      Option.some(
        Option.some(
          Classifiers.Target.Tests({ maybeClassifierId: Option.some('area') }),
        ),
      ),
    )
  })

  test('an old settings address for the classifiers is not found', () => {
    story(
      update,
      given(startingModel),
      message(Message.ChangedUrl({ url: urlOf('/settings/classifiers') })),
      model(model => {
        expect(model.route).toStrictEqual(
          AppRoute.NotFound({ path: '/settings/classifiers' }),
        )
        expect(Option.isNone(model.maybeClassifiers)).toBe(true)
      }),
      Command.expectNone(),
    )
  })
})

describe('connectivity', () => {
  test('ChangedConnectivity follows the browser', () => {
    story(
      update,
      given(startingModel),
      message(Message.ChangedConnectivity({ connectivity: 'Offline' })),
      model(model => {
        expect(model.connectivity).toBe('Offline')
      }),
      message(Message.ChangedConnectivity({ connectivity: 'Online' })),
      model(model => {
        expect(model.connectivity).toBe('Online')
      }),
    )
  })
})

describe('database and session', () => {
  const me = { id: '5491112345678@s.whatsapp.net', name: 'Rick' }

  const readyUnlinked: Model = modifyFields(startingModel, {
    database: () => DatabaseState.Ready({ link: Link.Unlinked() }),
  })

  const readyLinked: Model = modifyFields(startingModel, {
    database: () => DatabaseState.Ready({ link: Link.Linked({ me }) }),
  })

  const withSession =
    (session: SessionState) =>
    (model: Model): Model =>
      modifyFields(model, { session: () => session })

  const closed = (code: number) =>
    Message.ChangedConnection({
      snapshot: ConnectionSnapshot.Closed({ code, reason: `code ${code}` }),
    })

  test('StartedDatabase readies the database and starts the first attempt', () => {
    story(
      update,
      given(startingModel),
      message(Message.StartedDatabase({ link: Link.Unlinked() })),
      model(model => {
        expect(model.database).toStrictEqual(
          DatabaseState.Ready({ link: Link.Unlinked() }),
        )
        expect(model.session).toStrictEqual(
          SessionState.Connecting({ attempt: 1 }),
        )
      }),
      Command.expectExact(
        Dashboard.LoadAnswers({ range: ClassificationRun.DEFAULT_RANGE }),
      ),
      Command.resolve(Dashboard.LoadAnswers, dashboardAnswers),
    )
  })

  test('FailedStartDatabase keeps the session idle', () => {
    story(
      update,
      given(startingModel),
      message(Message.FailedStartDatabase({ reason: 'no IndexedDB' })),
      model(model => {
        expect(model.database).toStrictEqual(
          DatabaseState.Failed({ reason: 'no IndexedDB' }),
        )
        expect(model.session).toStrictEqual(SessionState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('an acquired session goes to pairing while unlinked and to opening while linked', () => {
    story(
      update,
      given(
        withSession(SessionState.Connecting({ attempt: 1 }))(readyUnlinked),
      ),
      message(
        Message.StartedSession({ snapshot: ConnectionSnapshot.Handshaking() }),
      ),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Pairing({ attempt: 1 }),
        )
      }),
      Command.expectNone(),
    )
    story(
      update,
      given(withSession(SessionState.Connecting({ attempt: 1 }))(readyLinked)),
      message(
        Message.StartedSession({ snapshot: ConnectionSnapshot.Handshaking() }),
      ),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Opening({ attempt: 1 }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('an open connection is connected and records the link', () => {
    story(
      update,
      given(withSession(SessionState.Opening({ attempt: 1 }))(readyUnlinked)),
      message(
        Message.ChangedConnection({
          snapshot: ConnectionSnapshot.Open({ me }),
        }),
      ),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connected({ attempt: 1, me }),
        )
        expect(model.database).toStrictEqual(
          DatabaseState.Ready({ link: Link.Linked({ me }) }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('an open connection recorded at acquisition links the browser', () => {
    story(
      update,
      given(
        withSession(SessionState.Connecting({ attempt: 1 }))(readyUnlinked),
      ),
      message(
        Message.StartedSession({ snapshot: ConnectionSnapshot.Open({ me }) }),
      ),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connected({ attempt: 1, me }),
        )
        expect(model.database).toStrictEqual(
          DatabaseState.Ready({ link: Link.Linked({ me }) }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('a pairing connection that opens links the browser', () => {
    story(
      update,
      given(withSession(SessionState.Pairing({ attempt: 1 }))(readyUnlinked)),
      message(
        Message.ChangedConnection({
          snapshot: ConnectionSnapshot.Open({ me }),
        }),
      ),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connected({ attempt: 1, me }),
        )
        expect(model.database).toStrictEqual(
          DatabaseState.Ready({ link: Link.Linked({ me }) }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('a failed acquisition fails the attempt', () => {
    story(
      update,
      given(withSession(SessionState.Connecting({ attempt: 2 }))(readyLinked)),
      message(Message.FailedStartSession({ reason: 'no socket' })),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Failed({ attempt: 2, reason: 'no socket' }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('a restart required reconnects at once with the next attempt', () => {
    story(
      update,
      given(withSession(SessionState.Pairing({ attempt: 1 }))(readyUnlinked)),
      message(closed(515)),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connecting({ attempt: 2 }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('another close waits, then dials again', () => {
    story(
      update,
      given(
        withSession(SessionState.Connected({ attempt: 1, me }))(readyLinked),
      ),
      message(closed(428)),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Reconnecting({
            attempt: 1,
            code: 428,
            reason: 'code 428',
          }),
        )
      }),
      Command.expectExact(WaitBeforeReconnect({ attempt: 1 })),
      Command.resolve(
        WaitBeforeReconnect,
        Message.CompletedWaitBeforeReconnect({ attempt: 1 }),
      ),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connecting({ attempt: 2 }),
        )
      }),
    )
  })

  test('a wait that ends after the session moved on changes nothing', () => {
    story(
      update,
      given(withSession(SessionState.Connecting({ attempt: 2 }))(readyLinked)),
      message(Message.CompletedWaitBeforeReconnect({ attempt: 1 })),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connecting({ attempt: 2 }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('a logged-out close resets the credentials and starts over unlinked', () => {
    story(
      update,
      given(
        withSession(SessionState.Connected({ attempt: 3, me }))(readyLinked),
      ),
      message(closed(401)),
      model(model => {
        expect(model.session).toStrictEqual(SessionState.LoggedOut())
      }),
      Command.expectExact(ResetCredentials()),
      Command.resolve(ResetCredentials, Message.CompletedResetCredentials()),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connecting({ attempt: 1 }),
        )
        expect(model.database).toStrictEqual(
          DatabaseState.Ready({ link: Link.Unlinked() }),
        )
      }),
    )
  })

  test('a replaced connection waits for the person', () => {
    story(
      update,
      given(
        withSession(SessionState.Connected({ attempt: 1, me }))(readyLinked),
      ),
      message(closed(440)),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Replaced({ attempt: 1 }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('pairing success records the link', () => {
    story(
      update,
      given(withSession(SessionState.Pairing({ attempt: 1 }))(readyUnlinked)),
      message(Message.SucceededPairing({ me })),
      model(model => {
        expect(model.database).toStrictEqual(
          DatabaseState.Ready({ link: Link.Linked({ me }) }),
        )
        expect(model.session).toStrictEqual(
          SessionState.Pairing({ attempt: 1 }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('the chat area asks for a new connection through both OutMessages', () => {
    const expired = withSession(SessionState.Expired({ attempt: 2 }))(
      readyUnlinked,
    )
    const refreshed = foldChatOutMessage(
      ChatArea.OutMessage.RequestedRefresh(),
    )(expired)
    const reconnected = foldChatOutMessage(
      ChatArea.OutMessage.RequestedReconnect(),
    )(withSession(SessionState.Replaced({ attempt: 4 }))(readyLinked))

    expect(refreshed.model.session).toStrictEqual(
      SessionState.Connecting({ attempt: 3 }),
    )
    expect(reconnected.model.session).toStrictEqual(
      SessionState.Connecting({ attempt: 5 }),
    )
  })
})

describe('the WhatsApp section', () => {
  const me = { id: '5491112345678:12@s.whatsapp.net', name: 'Rick' }

  const linkedOn = (route: AppRoute): Model =>
    modifyFields(withSettings(startingModel), {
      route: () => route,
      database: () => DatabaseState.Ready({ link: Link.Linked({ me }) }),
      session: () => SessionState.Opening({ attempt: 2 }),
    })

  test('entering it reads the account details once the database is ready', () => {
    const ready = enterRoute(
      modifyFields(startingModel, {
        database: () => DatabaseState.Ready({ link: Link.Linked({ me }) }),
      }),
      AppRoute.SettingsWhatsApp(),
    )
    const starting = enterRoute(startingModel, AppRoute.SettingsWhatsApp())

    expect(ready.model.route).toStrictEqual(AppRoute.SettingsWhatsApp())
    expect(commandNames(ready.commands)).toStrictEqual(
      whatsappRefreshCommandNames(),
    )
    expect(Option.isSome(starting.model.maybeSettings)).toBe(true)
    expect(commandNames(starting.commands)).toStrictEqual([])
  })

  test('a database that opens while it is shown reads the details then', () => {
    const opened = update(
      enterRoute(startingModel, AppRoute.SettingsWhatsApp()).model,
      Message.StartedDatabase({ link: Link.Linked({ me }) }),
    )

    expect(commandNames(opened.commands)).toStrictEqual(
      whatsappRefreshCommandNames(),
    )
  })

  test('the account connecting while it is shown reads the details again', () => {
    const connected = update(
      linkedOn(AppRoute.SettingsWhatsApp()),
      Message.ChangedConnection({ snapshot: ConnectionSnapshot.Open({ me }) }),
    )
    const elsewhere = update(
      linkedOn(AppRoute.Home()),
      Message.ChangedConnection({ snapshot: ConnectionSnapshot.Open({ me }) }),
    )

    expect(connected.model.session).toStrictEqual(
      SessionState.Connected({ attempt: 2, me }),
    )
    expect(commandNames(connected.commands)).toStrictEqual(
      whatsappRefreshCommandNames(),
    )
    expect(commandNames(elsewhere.commands)).toStrictEqual([])
  })

  test('a reconnect from the page starts a new attempt', () => {
    const replaced = modifyFields(linkedOn(AppRoute.SettingsWhatsApp()), {
      session: () => SessionState.Replaced({ attempt: 4 }),
    })
    const reconnected = foldSettingsOutMessage(
      Settings.OutMessage.RequestedReconnect(),
    )(replaced)

    expect(reconnected.model.session).toStrictEqual(
      SessionState.Connecting({ attempt: 5 }),
    )
  })
})

describe('unlinking', () => {
  const me = { id: '5491112345678:12@s.whatsapp.net', name: 'Rick' }

  const linked = (session: SessionState): Model =>
    modifyFields(withSettings(startingModel), {
      route: () => AppRoute.SettingsWhatsApp(),
      database: () => DatabaseState.Ready({ link: Link.Linked({ me }) }),
      session: () => session,
    })

  const unlinkRequest = foldSettingsOutMessage(
    Settings.OutMessage.RequestedUnlink(),
  )

  const jid = Option.getOrThrow(decodeJid('5491112345678@s.whatsapp.net'))

  test('a connected account tells WhatsApp, waits for the projector, wipes the stores and pairs again', () => {
    const withThread = modifyFields(
      linked(SessionState.Connected({ attempt: 3, me })),
      {
        chat: () =>
          enterRoute(
            linked(SessionState.Connected({ attempt: 3, me })),
            AppRoute.ChatThread({ jid, message: Option.none() }),
          ).model.chat,
      },
    )
    const requested = unlinkRequest(withThread)

    expect(requested.model.session).toStrictEqual(
      SessionState.Unlinking({ attempt: 3 }),
    )
    expect(commandNames(requested.commands)).toStrictEqual(['Logout'])

    story(
      update,
      given(requested.model),
      message(
        Message.ChangedConnection({
          snapshot: ConnectionSnapshot.Closed({
            code: 428,
            reason: 'closed by client',
          }),
        }),
      ),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Unlinking({ attempt: 3 }),
        )
      }),
      Command.expectNone(),
      message(Message.CompletedLogout({ attempt: 3 })),
      model(model => {
        expect(model.session).toStrictEqual(SessionState.Forgetting())
        expect(model.database).toStrictEqual(
          DatabaseState.Ready({ link: Link.Linked({ me }) }),
        )
      }),
      Command.expectExact(ForgetAccount()),
      Command.resolve(ForgetAccount, Message.CompletedForgetAccount()),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connecting({ attempt: 1 }),
        )
        expect(model.database).toStrictEqual(
          DatabaseState.Ready({ link: Link.Unlinked() }),
        )
        expect(Option.isNone(model.chat.maybeThread)).toBe(true)
        expect(model.chat.directory.chats).toStrictEqual({})
      }),
    )
  })

  test('the Logout Command names the attempt it unlinks', () => {
    const requested = unlinkRequest(
      linked(SessionState.Connected({ attempt: 3, me })),
    )

    expect(
      Array.map(requested.commands ?? [], command => command.args),
    ).toStrictEqual([{ attempt: 3 }])
  })

  test('a logout that failed still forgets the account', () => {
    story(
      update,
      given(linked(SessionState.Unlinking({ attempt: 3 }))),
      message(
        Message.FailedLogout({
          attempt: 3,
          reason: 'the connection is closed',
        }),
      ),
      model(model => {
        expect(model.session).toStrictEqual(SessionState.Forgetting())
      }),
      Command.expectExact(ForgetAccount()),
      Command.resolve(ForgetAccount, Message.CompletedForgetAccount()),
    )
  })

  test('a late logout answer changes nothing', () => {
    story(
      update,
      given(linked(SessionState.Connecting({ attempt: 1 }))),
      message(Message.CompletedLogout({ attempt: 3 })),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connecting({ attempt: 1 }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('an account without a connection is forgotten without telling WhatsApp', () => {
    const requested = unlinkRequest(
      linked(SessionState.Replaced({ attempt: 4 })),
    )

    expect(requested.model.session).toStrictEqual(SessionState.Forgetting())
    expect(commandNames(requested.commands)).toStrictEqual(['ForgetAccount'])
  })

  test('an unlink under way, or an unlinked browser, is not unlinked again', () => {
    const unlinking = linked(SessionState.Unlinking({ attempt: 3 }))
    const forgetting = linked(SessionState.Forgetting())
    const unlinked = modifyFields(
      linked(SessionState.Pairing({ attempt: 1 })),
      {
        database: () => DatabaseState.Ready({ link: Link.Unlinked() }),
      },
    )
    const starting = modifyFields(linked(SessionState.Idle()), {
      database: () => DatabaseState.Starting(),
    })

    expect(unlinkRequest(unlinking)).toStrictEqual({ model: unlinking })
    expect(unlinkRequest(forgetting)).toStrictEqual({ model: forgetting })
    expect(unlinkRequest(unlinked)).toStrictEqual({ model: unlinked })
    expect(unlinkRequest(starting)).toStrictEqual({ model: starting })
  })

  test('a wipe that failed leaves the account linked and the session failed', () => {
    story(
      update,
      given(linked(SessionState.Forgetting())),
      message(Message.FailedForgetAccount({ reason: 'clear directory' })),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Failed({ attempt: 0, reason: 'clear directory' }),
        )
        expect(model.database).toStrictEqual(
          DatabaseState.Ready({ link: Link.Linked({ me }) }),
        )
      }),
      Command.expectNone(),
    )

    const retried = unlinkRequest(
      linked(SessionState.Failed({ attempt: 0, reason: 'clear directory' })),
    )

    expect(retried.model.session).toStrictEqual(SessionState.Forgetting())
    expect(commandNames(retried.commands)).toStrictEqual(['ForgetAccount'])
  })

  test('a wipe answer outside an unlink changes nothing', () => {
    const connected = linked(SessionState.Connected({ attempt: 2, me }))

    expect(update(connected, Message.CompletedForgetAccount())).toStrictEqual({
      model: connected,
    })
  })
})

describe('one tab at a time', () => {
  const me = { id: '5491112345678@s.whatsapp.net', name: 'Rick' }

  const withOwnership =
    (ownership: Ownership) =>
    (model: Model): Model =>
      modifyFields(model, { ownership: () => ownership })

  const running: Model = modifyFields(startingModel, {
    ownership: () => Ownership.Owned({ since: 1 }),
    database: () => DatabaseState.Ready({ link: Link.Linked({ me }) }),
    session: () => SessionState.Connected({ attempt: 3, me }),
  })

  const elsewhere: Model = withOwnership(Ownership.Elsewhere())(startingModel)

  const wantsLock = (model: Model): boolean =>
    Option.isSome(managedResources.tabLock.modelToMaybeRequirements(model))

  const wantsDatabase = (model: Model): boolean =>
    Option.isSome(managedResources.database.modelToMaybeRequirements(model))

  const wantsSession = (model: Model): boolean =>
    Option.isSome(managedResources.session.modelToMaybeRequirements(model))

  test('boot asks for the lock and opens nothing until it is granted', () => {
    const booted = init(
      {
        theme: { preference: 'System', systemTheme: 'Light' },
        shell: { isCollapsed: false },
        connectivity: 'Online',
      },
      urlOf('/chat'),
    )

    expect(booted.model.ownership).toStrictEqual(Ownership.Claiming())
    expect(wantsLock(booted.model)).toBe(true)
    expect(wantsDatabase(booted.model)).toBe(false)
  })

  test('a granted lock makes the tab the owner, which opens the database', () => {
    story(
      update,
      given(startingModel),
      message(Message.GrantedTabLock({ since: 1000 })),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.Owned({ since: 1000 }))
        expect(model.database).toStrictEqual(DatabaseState.Starting())
        expect(model.session).toStrictEqual(SessionState.Idle())
        expect(wantsLock(model)).toBe(true)
        expect(wantsDatabase(model)).toBe(true)
      }),
      Command.expectNone(),
      message(Message.StartedDatabase({ link: Link.Unlinked() })),
      model(model => {
        expect(model.session).toStrictEqual(
          SessionState.Connecting({ attempt: 1 }),
        )
        expect(wantsSession(model)).toBe(true)
      }),
      Command.resolve(Dashboard.LoadAnswers, dashboardAnswers),
    )
  })

  test('a lock held by another tab shows it is open elsewhere and opens nothing', () => {
    story(
      update,
      given(startingModel),
      message(Message.DeniedTabLock()),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.Elsewhere())
        expect(wantsLock(model)).toBe(true)
        expect(wantsDatabase(model)).toBe(false)
        expect(wantsSession(model)).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('a restored owner the new page loses the lock race stops', () => {
    story(
      update,
      given(running),
      message(Message.DeniedTabLock()),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.Elsewhere())
        expect(model.database).toStrictEqual(DatabaseState.Starting())
        expect(model.session).toStrictEqual(SessionState.Idle())
        expect(wantsDatabase(model)).toBe(false)
        expect(wantsSession(model)).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('a restored owner granted the lock again keeps what it restored', () => {
    story(
      update,
      given(running),
      message(Message.GrantedTabLock({ since: 2 })),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.Owned({ since: 2 }))
        expect(model.database).toStrictEqual(running.database)
        expect(model.session).toStrictEqual(running.session)
      }),
      Command.expectNone(),
    )
  })

  test('another tab taking over stops Robotina here', () => {
    story(
      update,
      given(running),
      message(Message.LostTabLock()),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.Elsewhere())
        expect(model.database).toStrictEqual(DatabaseState.Starting())
        expect(model.session).toStrictEqual(SessionState.Idle())
        expect(wantsDatabase(model)).toBe(false)
        expect(wantsSession(model)).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('a loss reported after the tab already stopped changes nothing', () => {
    story(
      update,
      given(elsewhere),
      message(Message.LostTabLock()),
      model(model => {
        expect(model).toStrictEqual(elsewhere)
      }),
      Command.expectNone(),
    )
  })

  test('Use here evicts the other tab, then asks for the lock again', () => {
    story(
      update,
      given(elsewhere),
      message(Message.ClickedUseHere()),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.TakingOver())
        expect(wantsLock(model)).toBe(false)
      }),
      Command.expectExact(EvictOtherTab()),
      Command.resolve(EvictOtherTab, Message.CompletedEvictOtherTab()),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.Claiming())
        expect(wantsLock(model)).toBe(true)
        expect(wantsDatabase(model)).toBe(false)
      }),
      message(Message.GrantedTabLock({ since: 5 })),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.Owned({ since: 5 }))
        expect(wantsDatabase(model)).toBe(true)
      }),
    )
  })

  test('Use here while taking over evicts no second time', () => {
    story(
      update,
      given(withOwnership(Ownership.TakingOver())(startingModel)),
      message(Message.ClickedUseHere()),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.TakingOver())
      }),
      Command.expectNone(),
    )
  })

  test('a tab that ran elsewhere starts afresh once it owns Robotina', () => {
    const drifted = modifyFields(elsewhere, {
      session: () => SessionState.Connecting({ attempt: 4 }),
      database: () => DatabaseState.Failed({ reason: 'closed' }),
    })

    story(
      update,
      given(drifted),
      message(Message.GrantedTabLock({ since: 9 })),
      model(model => {
        expect(model.ownership).toStrictEqual(Ownership.Owned({ since: 9 }))
        expect(model.database).toStrictEqual(DatabaseState.Starting())
        expect(model.session).toStrictEqual(SessionState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('a failed lock request or eviction gives up on the lock', () => {
    story(
      update,
      given(startingModel),
      message(
        Message.FailedRequestTabLock({
          reason: 'This browser has no Web Locks.',
        }),
      ),
      model(model => {
        expect(model.ownership).toStrictEqual(
          Ownership.Failed({ reason: 'This browser has no Web Locks.' }),
        )
        expect(wantsLock(model)).toBe(false)
        expect(wantsDatabase(model)).toBe(false)
      }),
      Command.expectNone(),
    )
    story(
      update,
      given(elsewhere),
      message(Message.ClickedUseHere()),
      Command.resolve(
        EvictOtherTab,
        Message.FailedEvictOtherTab({ reason: 'aborted' }),
      ),
      model(model => {
        expect(model.ownership).toStrictEqual(
          Ownership.Failed({ reason: 'aborted' }),
        )
        expect(wantsLock(model)).toBe(false)
      }),
    )
  })

  test('the lock held elsewhere is a denial, any other acquire error a failure', () => {
    const { onAcquireError } = managedResources.tabLock

    expect(onAcquireError(new TabLockHeld())).toStrictEqual(
      Message.DeniedTabLock(),
    )
    expect(
      onAcquireError(new TabLockError({ message: 'Lock request aborted' })),
    ).toStrictEqual(
      Message.FailedRequestTabLock({ reason: 'Lock request aborted' }),
    )
  })
})

describe('chat routes', () => {
  const jid = Option.getOrThrow(decodeJid('5491112345678@s.whatsapp.net'))

  test('the chat area keeps its Model across visits', () => {
    const firstVisit = enterRoute(
      startingModel,
      AppRoute.Chat({ classifier: Option.none(), target: Option.none() }),
    )
    const awayVisit = enterRoute(firstVisit.model, AppRoute.Home())
    const secondVisit = enterRoute(
      awayVisit.model,
      AppRoute.Chat({ classifier: Option.none(), target: Option.none() }),
    )

    expect(secondVisit.model.chat).toBe(firstVisit.model.chat)
    expect(secondVisit.model.route).toStrictEqual(
      AppRoute.Chat({ classifier: Option.none(), target: Option.none() }),
    )
  })

  const readyModel: Model = modifyFields(startingModel, {
    database: () => DatabaseState.Ready({ link: Link.Unlinked() }),
  })

  test('a chat address opens its thread and marks it read; the list address closes it', () => {
    const opened = enterRoute(
      readyModel,
      AppRoute.ChatThread({ jid, message: Option.none() }),
    )
    const openedThread = opened.model.chat.maybeThread

    expect(
      Option.map(openedThread, thread => thread.thread.chatJid),
    ).toStrictEqual(Option.some(jid))
    expect(commandNames(opened.commands)).toContain('MarkChatRead')

    const closed = enterRoute(
      opened.model,
      AppRoute.Chat({ classifier: Option.none(), target: Option.none() }),
    )

    expect(closed.model.chat.maybeThread).toStrictEqual(Option.none())
  })

  test('an address naming a message sends the open thread to it, and a thread opened with one goes there too', () => {
    const jumpIdOf = (current: Model) =>
      Option.flatMap(current.chat.maybeThread, thread => thread.maybeJumpId)
    const opened = enterRoute(
      readyModel,
      AppRoute.ChatThread({ jid, message: Option.some('them-OLD') }),
    )

    expect(jumpIdOf(opened.model)).toStrictEqual(Option.some('them-OLD'))
    expect(commandNames(opened.commands)).toContain('LoadMessages')

    const openedPlainly = enterRoute(
      readyModel,
      AppRoute.ChatThread({ jid, message: Option.none() }),
    )
    const moved = enterRoute(
      openedPlainly.model,
      AppRoute.ChatThread({ jid, message: Option.some('them-OLD') }),
    )

    expect(jumpIdOf(moved.model)).toStrictEqual(Option.some('them-OLD'))
    expect(
      Option.map(moved.model.chat.maybeThread, thread => thread.thread.older),
    ).toStrictEqual(
      Option.map(
        openedPlainly.model.chat.maybeThread,
        thread => thread.thread.older,
      ),
    )
  })

  test('an address read before the database is ready still goes to its message', () => {
    const opened = enterRoute(
      startingModel,
      AppRoute.ChatThread({ jid, message: Option.some('them-OLD') }),
    )

    expect(
      Option.flatMap(
        opened.model.chat.maybeThread,
        thread => thread.maybeJumpId,
      ),
    ).toStrictEqual(Option.some('them-OLD'))
    expect(commandNames(opened.commands)).toStrictEqual([])
  })

  test('a chat opened before the database is ready is read once it is', () => {
    const opened = enterRoute(
      startingModel,
      AppRoute.ChatThread({ jid, message: Option.none() }),
    )

    expect(
      Option.map(
        opened.model.chat.maybeThread,
        thread => thread.thread.chatJid,
      ),
    ).toStrictEqual(Option.some(jid))
    expect(commandNames(opened.commands)).toStrictEqual([])

    const ready = update(
      opened.model,
      Message.StartedDatabase({ link: Link.Unlinked() }),
    )

    expect(commandNames(ready.commands)).toStrictEqual([
      'LoadMessages',
      'MarkChatRead',
    ])
  })

  test('a chat addressed by a LID whose number is known opens under the number', () => {
    const lid = Option.getOrThrow(decodeJid('98765432109876@lid'))
    const knowing: Model = modifyFields(readyModel, {
      chat: chat =>
        modifyFields(chat, {
          directory: directory =>
            modifyFields(directory, { lidToPn: () => ({ [lid]: jid }) }),
        }),
    })
    const opened = enterRoute(
      knowing,
      AppRoute.ChatThread({ jid: lid, message: Option.none() }),
    )
    const thread = opened.model.chat.maybeThread

    expect(Option.map(thread, found => found.thread.chatJid)).toStrictEqual(
      Option.some(jid),
    )
    expect(Option.map(thread, found => found.thread.aliases)).toStrictEqual(
      Option.some([lid]),
    )
  })

  test('a thread left dry while disconnected asks the phone once the connection opens', () => {
    const opened = enterRoute(
      modifyFields(readyModel, {
        session: () => SessionState.Opening({ attempt: 1 }),
      }),
      AppRoute.ChatThread({ jid, message: Option.none() }),
    )
    const dry: Model = modifyFields(opened.model, {
      chat: chat =>
        modifyFields(chat, {
          maybeThread: Option.map(thread =>
            modifyFields(thread, {
              thread: current =>
                modifyFields(current, {
                  messages: () => [
                    {
                      key: { remoteJid: jid, fromMe: false, id: 'oldest' },
                      chatJid: jid,
                      timestamp: 1_700_000_000,
                      isFromMe: false,
                      maybeSender: Option.some(jid),
                      maybePushName: Option.none(),
                      status: 'Delivered',
                      content: { _tag: 'Text', text: 'hi' },
                    },
                  ],
                  older: () => ({ _tag: 'StoreDry' }),
                }),
            }),
          ),
        }),
    })
    const me = { id: '5491112345678@s.whatsapp.net' }

    const connected = update(
      dry,
      Message.ChangedConnection({ snapshot: ConnectionSnapshot.Open({ me }) }),
    )

    expect(commandNames(connected.commands)).toContain('RequestHistory')
  })

  test('a chat address with a malformed JID is not found', () => {
    story(
      update,
      given(startingModel),
      message(Message.ChangedUrl({ url: urlOf('/chat/not-a-jid') })),
      model(model => {
        expect(model.route).toStrictEqual(
          AppRoute.NotFound({ path: '/chat/not-a-jid' }),
        )
      }),
      Command.expectNone(),
    )
  })
})

describe('the chat list filter in the address', () => {
  const area = Option.getOrThrow(Array.get(FIXTURE_CLASSIFIERS, 0))

  const knowing: Model = modifyFields(startingModel, {
    chat: chat => modifyFields(chat, { classifiers: () => [area] }),
  })

  test('/chat?classifier=<id>&target=<key> filters the list to that answer', () => {
    const entered = enterRoute(
      knowing,
      AppRoute.Chat({
        classifier: Option.some('area'),
        target: Option.some('label:ventas'),
      }),
    )

    expect(entered.model.chat.list.classifierFilters).toStrictEqual([
      ofAnswer('area', 'ventas'),
    ])
  })

  test('an unknown classifier or target leaves the list as it is', () => {
    const unknownClassifier = enterRoute(
      knowing,
      AppRoute.Chat({
        classifier: Option.some('ghost'),
        target: Option.some('label:ventas'),
      }),
    )
    const unknownTarget = enterRoute(
      knowing,
      AppRoute.Chat({
        classifier: Option.some('area'),
        target: Option.some('label:otro'),
      }),
    )

    expect(unknownClassifier.model.chat.list.classifierFilters).toEqual([])
    expect(unknownTarget.model.chat.list.classifierFilters).toEqual([])
  })
})

describe('the dashboard', () => {
  const opened: Model = modifyFields(startingModel, {
    database: () => DatabaseState.Ready({ link: Link.Unlinked() }),
  })

  const settingsRoute = AppRoute.SettingsWhatsApp()

  test('is read when it is entered and the database can answer', () => {
    const entered = enterRoute(
      modifyFields(opened, { route: () => settingsRoute }),
      AppRoute.Home(),
    )

    expect(entered.model.route).toStrictEqual(AppRoute.Home())
    expect(commandNames(entered.commands)).toStrictEqual(['LoadAnswers'])
  })

  test('waits for the database when it is entered before that opens', () => {
    expect(
      commandNames(enterRoute(startingModel, AppRoute.Home()).commands),
    ).toStrictEqual([])
  })

  test('is read when the database opens under it, and not from another page', () => {
    const shown = update(
      enterRoute(startingModel, AppRoute.Home()).model,
      Message.StartedDatabase({ link: Link.Unlinked() }),
    )
    const elsewhere = update(
      enterRoute(startingModel, AppRoute.NotFound({ path: '/nowhere' })).model,
      Message.StartedDatabase({ link: Link.Unlinked() }),
    )

    expect(commandNames(shown.commands)).toContain('LoadAnswers')
    expect(commandNames(elsewhere.commands)).not.toContain('LoadAnswers')
  })

  test('follows the settled verdicts only while it is shown and the database is ready', () => {
    const isFollowing = (current: Model): boolean =>
      Option.isSome(
        subscriptions.newAnswers.modelToDependencies(current).maybeDependencies,
      )

    expect(isFollowing(opened)).toBe(true)
    expect(isFollowing(startingModel)).toBe(false)
    expect(
      isFollowing(modifyFields(opened, { route: () => settingsRoute })),
    ).toBe(false)
  })

  test('keeps its range and what it read across visits', () => {
    const range = ClassificationRun.Range.All()
    const chosen = update(
      enterRoute(opened, AppRoute.Home()).model,
      Message.GotDashboardMessage({
        message: Dashboard.Message.SelectedRange({
          key: ClassificationRun.rangeKey(range),
        }),
      }),
    )
    const answered = update(
      chosen.model,
      Message.GotDashboardMessage({
        message: Dashboard.Message.CompletedLoadAnswers({
          range,
          classifiers: [],
          answers: [],
        }),
      }),
    )
    const away = enterRoute(
      answered.model,
      AppRoute.NotFound({ path: '/nowhere' }),
    )
    const back = enterRoute(away.model, AppRoute.Home())

    expect(back.model.dashboard.range).toStrictEqual(range)
    expect(back.model.dashboard.results).toStrictEqual(
      answered.model.dashboard.results,
    )
    expect(commandNames(away.commands)).toStrictEqual([])
    expect(commandNames(back.commands)).toStrictEqual(['LoadAnswers'])
  })
})
