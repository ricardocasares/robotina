import { Schema, pipe } from 'effect'
import {
  defineRouteUnion,
  literal,
  mapTo,
  oneOf,
  parseUrlWithFallback,
  root,
  schemaSegment,
  slash,
} from 'foldkit/route'

import { DEFAULT_KIND, ModelKind } from './domain/modelCatalogue'

/**
 * The app's URLs. `Settings` (`/settings`) is the landing page of the settings
 * area and shows the Models section with the default kind; the root replaces
 * the URL with that section's own address when it is entered.
 * `SettingsModels` (`/settings/models/language`, `/settings/models/decision`)
 * is one tab of the Models page, so a tab is a link and a reload keeps it.
 */
export const AppRoute = defineRouteUnion({
  Home: {},
  Settings: {},
  SettingsModels: { kind: ModelKind },
  NotFound: { path: Schema.String },
})

export type AppRoute = typeof AppRoute.Type

export const homeRouter = pipe(root, mapTo(AppRoute.Home))

export const settingsRouter = pipe(
  literal('settings'),
  mapTo(AppRoute.Settings),
)

export const settingsModelsRouter = pipe(
  literal('settings'),
  slash(literal('models')),
  slash(schemaSegment('kind', ModelKind)),
  mapTo(AppRoute.SettingsModels),
)

const routeParser = oneOf(settingsModelsRouter, settingsRouter, homeRouter)

export const urlToAppRoute = parseUrlWithFallback(
  routeParser,
  AppRoute.NotFound,
)

/** The address the `Settings` landing route stands for. */
export const defaultSettingsHref = (): string =>
  settingsModelsRouter({ kind: DEFAULT_KIND })
