import { Effect, Match, Option, Schema } from 'effect'
import { Command, Update } from 'foldkit'
import { UrlRequest, load, pushUrl, replaceUrl } from 'foldkit/navigation'
import { modifyFields } from 'foldkit/struct'
import { toString as urlToString } from 'foldkit/url'

import { Theme } from '@robotina/ui'

import type { DownloadBus } from './ai/download'
import { type EngineService, EngineState } from './ai/engine'
import type { ModelKind } from './domain/modelCatalogue'
import * as Shell from './layout/shell'
import { Message } from './message'
import type { Model } from './model'
import * as Settings from './page/settings/page'
import {
  type AppRoute,
  defaultSettingsHref,
  settingsModelsRouter,
  urlToAppRoute,
} from './route'
import { ThemeMenu } from './themeMenu'

// COMMAND

export const NavigateInternal = Command.define('NavigateInternal', {
  args: { url: Schema.String },
  messages: [Message.CompletedNavigateInternal],
  execute: ({ url }) =>
    pushUrl(url).pipe(Effect.as(Message.CompletedNavigateInternal())),
})

export const ReplaceUrl = Command.define('ReplaceUrl', {
  args: { url: Schema.String },
  messages: [Message.CompletedReplaceUrl],
  execute: ({ url }) =>
    replaceUrl(url).pipe(Effect.as(Message.CompletedReplaceUrl())),
})

export const LoadExternal = Command.define('LoadExternal', {
  args: { href: Schema.String },
  messages: [Message.CompletedLoadExternal],
  execute: ({ href }) =>
    load(href).pipe(Effect.as(Message.CompletedLoadExternal())),
})

// FOLDS

/** What the root's Commands may reach: the engine resource and the download bus. */
export type Requirements = EngineService | DownloadBus

type UpdateReturn = Update.Return<Model, Message, Requirements>

type UpdateStep = Update.Step<Model, Message, Requirements>

const foldTheme = Update.foldChild({
  update: Theme.update,
  read: (model: Model) => Option.some(model.theme),
  write: (model, nextTheme) => modifyFields(model, { theme: () => nextTheme }),
  toParentMessage: message => Message.GotThemeMessage({ message }),
})

const foldThemeSelection = Update.foldChild({
  update: Theme.selectPreference,
  read: (model: Model) => Option.some(model.theme),
  write: (model, nextTheme) => modifyFields(model, { theme: () => nextTheme }),
  toParentMessage: message => Message.GotThemeMessage({ message }),
})

const foldThemeMenu = Update.foldChild({
  update: ThemeMenu.update,
  read: (model: Model) => Option.some(model.themeMenu),
  write: (model, nextThemeMenu) =>
    modifyFields(model, { themeMenu: () => nextThemeMenu }),
  toParentMessage: message => Message.GotThemeMenuMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel =>
      foldThemeSelection(stepModel, value),
})

/** Starts the engine again after it failed. While it is starting or ready there is nothing to restart, and setting `Starting` then would hide a running engine. */
const restartEngine: UpdateStep = model =>
  EngineState.match(model.engine, {
    Starting: () => ({ model }),
    Ready: () => ({ model }),
    Failed: () => ({
      model: modifyFields(model, { engine: () => EngineState.Starting() }),
    }),
  })

/** What the root does with the shell's OutMessages: a click on the failed engine icon restarts the engine. */
const foldShell = Update.foldChild({
  update: Shell.update,
  read: (model: Model) => Option.some(model.shell),
  write: (model, nextShell) => modifyFields(model, { shell: () => nextShell }),
  toParentMessage: message => Message.GotShellMessage({ message }),
  foldOutMessage: Shell.OutMessage.match<UpdateStep>({
    RequestedEngineRestart: () => restartEngine,
  }),
})

const settingsFold = {
  read: (model: Model) => model.maybeSettings,
  write: (model: Model, nextSettings: Settings.Model): Model =>
    modifyFields(model, { maybeSettings: () => Option.some(nextSettings) }),
  toParentMessage: (message: Settings.Message): Message =>
    Message.GotSettingsMessage({ message }),
}

const navigateToModels =
  (kind: ModelKind): UpdateStep =>
  model => ({
    model,
    commands: [NavigateInternal({ url: settingsModelsRouter({ kind }) })],
  })

/** What the root does with the settings page's OutMessages: a chosen tab becomes a navigation, a request to start the engine again restarts it. */
export const foldSettingsOutMessage = Settings.OutMessage.match<UpdateStep>({
  RequestedKind: ({ kind }) => navigateToModels(kind),
  RequestedEngineRestart: () => restartEngine,
})

const foldSettings = Update.foldChild({
  update: Settings.update,
  ...settingsFold,
  foldOutMessage: foldSettingsOutMessage,
})

const foldSettingsRefresh: UpdateStep = Update.foldChildStep({
  update: Settings.refresh,
  ...settingsFold,
})

// ROUTE

const isSettingsRoute = (route: AppRoute): boolean =>
  Match.value(route).pipe(
    Match.tag('Settings', 'SettingsModels', () => true),
    Match.orElse(() => false),
  )

const setRoute =
  (route: AppRoute): UpdateStep =>
  model => ({ model: modifyFields(model, { route: () => route }) })

const ensureSettings: UpdateStep = model => ({
  model: modifyFields(model, {
    maybeSettings: maybeSettings =>
      Option.orElse(maybeSettings, () => Option.some(Settings.init())),
  }),
})

const refreshSettingsWhenReady: UpdateStep = model =>
  EngineState.match(model.engine, {
    Starting: () => ({ model }),
    Ready: () => foldSettingsRefresh(model),
    Failed: () => ({ model }),
  })

const keepSettings: UpdateStep = model => ({ model })

const replaceWithDefaultSettings: UpdateStep = model => ({
  model,
  commands: [ReplaceUrl({ url: defaultSettingsHref() })],
})

/**
 * Sets the route and makes sure the page it shows has a Model. The settings
 * page keeps its Model across visits. Entering the settings area while the
 * engine is `Ready` refreshes what the Models page knows of the cache; moving
 * between its tabs does not. `/settings` has no content of its own, so it
 * replaces the URL with the default Models tab.
 */
export const enterRoute = (model: Model, route: AppRoute): UpdateReturn => {
  const refreshOnEntry = isSettingsRoute(model.route)
    ? keepSettings
    : refreshSettingsWhenReady

  return Match.value(route).pipe(
    Match.withReturnType<UpdateReturn>(),
    Match.tag('Settings', () =>
      Update.combine(model, [
        setRoute(route),
        ensureSettings,
        refreshOnEntry,
        replaceWithDefaultSettings,
      ]),
    ),
    Match.tag('SettingsModels', () =>
      Update.combine(model, [setRoute(route), ensureSettings, refreshOnEntry]),
    ),
    Match.orElse(() => ({
      model: modifyFields(model, { route: () => route }),
    })),
  )
}

// UPDATE

const setEngine =
  (engine: EngineState): UpdateStep =>
  model => ({ model: modifyFields(model, { engine: () => engine }) })

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedLink: ({ request }) =>
      UrlRequest.match<UpdateReturn>(request, {
        Internal: ({ url }) => ({
          model,
          commands: [NavigateInternal({ url: urlToString(url) })],
        }),
        External: ({ href }) => ({
          model,
          commands: [LoadExternal({ href })],
        }),
      }),

    ChangedUrl: ({ url }) => enterRoute(model, urlToAppRoute(url)),

    CompletedNavigateInternal: () => ({ model }),

    CompletedReplaceUrl: () => ({ model }),

    CompletedLoadExternal: () => ({ model }),

    GotThemeMessage: ({ message: themeMessage }) =>
      foldTheme(model, themeMessage),

    GotThemeMenuMessage: ({ message: themeMenuMessage }) =>
      foldThemeMenu(model, themeMenuMessage),

    ChangedConnectivity: ({ connectivity }) => ({
      model: modifyFields(model, { connectivity: () => connectivity }),
    }),

    StartedEngine: ({ runtime }) =>
      Update.combine(model, [
        setEngine(EngineState.Ready({ runtime })),
        foldSettingsRefresh,
      ]),

    FailedStartEngine: ({ reason }) =>
      setEngine(EngineState.Failed({ reason }))(model),

    StoppedEngine: () => ({ model }),

    ClickedRestartEngine: () => restartEngine(model),

    GotShellMessage: ({ message: shellMessage }) =>
      foldShell(model, shellMessage),

    GotSettingsMessage: ({ message: settingsMessage }) =>
      foldSettings(model, settingsMessage),
  })
