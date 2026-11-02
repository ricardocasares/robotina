import { Array, Option } from 'effect'
import { UrlRequest } from 'foldkit/navigation'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import type { Url } from 'foldkit/url'
import { describe, expect, test } from 'vitest'

import { Protocol, TransformersError } from '@robotina/ai-transformers'
import { Menu } from '@robotina/ui'

import { EngineState } from './ai/engine'
import * as Shell from './layout/shell'
import { init } from './main'
import { describeStartFailure, managedResources } from './managedResource'
import { Message } from './message'
import type { Model } from './model'
import * as Settings from './page/settings/page'
import { AppRoute } from './route'
import {
  LoadExternal,
  NavigateInternal,
  ReplaceUrl,
  enterRoute,
  foldSettingsOutMessage,
  update,
} from './update'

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
  shell: Shell.init(),
  maybeSettings: Option.none(),
}

const readyModel: Model = modifyFields(startingModel, {
  engine: () => EngineState.Ready({ runtime }),
})

const failedModel: Model = modifyFields(startingModel, {
  engine: () => EngineState.Failed({ reason: 'worker did not answer' }),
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
        connectivity: 'Offline',
      },
      urlOf('/settings'),
    )

    expect(booted.model.route).toStrictEqual(AppRoute.Settings())
    expect(booted.model.engine).toStrictEqual(EngineState.Starting())
    expect(booted.model.connectivity).toBe('Offline')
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
      Shell.init(),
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
