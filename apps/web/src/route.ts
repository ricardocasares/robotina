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

import { ChatJid } from './domain/chatJid'
import { DEFAULT_KIND, ModelKind } from './domain/modelCatalogue'

/**
 * The app's URLs. `Settings` (`/settings`) is the landing page of the settings
 * area and shows the Models section with the default kind; the root replaces
 * the URL with that section's own address when it is entered.
 * `SettingsModels` (`/settings/models/language`, `/settings/models/decision`)
 * is one tab of the Models page, so a tab is a link and a reload keeps it.
 * `SettingsWhatsApp` (`/settings/whatsapp`) is the WhatsApp section: the
 * link page, or the linked account's details and the unlink.
 * `Chat` (`/chat`) is the chat area with no chat open and `ChatThread`
 * (`/chat/<jid>`) the area with that chat open; the JID is a `ChatJid`, so
 * a malformed address is `NotFound` rather than an empty conversation.
 */
export const AppRoute = defineRouteUnion({
  Home: {},
  Settings: {},
  SettingsModels: { kind: ModelKind },
  SettingsWhatsApp: {},
  Chat: {},
  ChatThread: { jid: ChatJid },
  NotFound: { path: Schema.String },
})

export type AppRoute = typeof AppRoute.Type

/** The routes the settings area renders. */
export const SettingsRoute = AppRoute.subset([
  'Settings',
  'SettingsModels',
  'SettingsWhatsApp',
])

export type SettingsRoute = typeof SettingsRoute.Type

/** The routes the chat area renders. */
export const ChatRoute = AppRoute.subset(['Chat', 'ChatThread'])

export type ChatRoute = typeof ChatRoute.Type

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

export const settingsWhatsAppRouter = pipe(
  literal('settings'),
  slash(literal('whatsapp')),
  mapTo(AppRoute.SettingsWhatsApp),
)

export const chatRouter = pipe(literal('chat'), mapTo(AppRoute.Chat))

export const chatThreadRouter = pipe(
  literal('chat'),
  slash(schemaSegment('jid', ChatJid)),
  mapTo(AppRoute.ChatThread),
)

const routeParser = oneOf(
  settingsModelsRouter,
  settingsWhatsAppRouter,
  settingsRouter,
  chatThreadRouter,
  chatRouter,
  homeRouter,
)

export const urlToAppRoute = parseUrlWithFallback(
  routeParser,
  AppRoute.NotFound,
)

/** The address the `Settings` landing route stands for. */
export const defaultSettingsHref = (): string =>
  settingsModelsRouter({ kind: DEFAULT_KIND })
