import { Array, Option, Schema, pipe } from 'effect'
import {
  defineRouteUnion,
  literal,
  mapTo,
  oneOf,
  parseUrlWithFallback,
  query,
  root,
  schemaSegment,
  slash,
} from 'foldkit/route'

import { ChatJid } from './domain/chatJid'
import { ClassifierId } from './domain/classifier'
import { type Target, targetKey } from './domain/classifierFilter'
import { DEFAULT_KIND, ModelKind } from './domain/modelCatalogue'

/**
 * The app's URLs. `Settings` (`/settings`) is the landing page of the settings
 * area and shows the Models section with the default kind; the root replaces
 * the URL with that section's own address when it is entered.
 * `SettingsModels` (`/settings/models/language`, `/settings/models/decision`)
 * is one tab of the Models page, so a tab is a link and a reload keeps it.
 * `SettingsWhatsApp` (`/settings/whatsapp`) is the WhatsApp section: the
 * link page, or the linked account's details and the unlink.
 * `Classifiers` (`/classifiers`) is the Classifiers area's list,
 * `ClassifierNew` (`/classifiers/new`) the editor for a fresh classifier and
 * `ClassifierEdit` (`/classifiers/<id>`) the editor of a stored one.
 * `ClassifierTests` (`/classifiers/tests`) is every classifier's tests; with
 * `?classifier=<id>` the page opens filtered to that classifier.
 * `ClassifierHistory` (`/classifiers/history`) is the run over the stored
 * messages. `new`, `tests` and `history` are matched before an id, so no
 * classifier can be addressed by them.
 * `Chat` (`/chat`) is the chat area with no chat open; with
 * `?classifier=<id>&target=<key>` it opens with the list filtered to that
 * classifier's answer (a `ClassifierFilter.targetKey`), which is how a
 * history result shows what landed under an answer.
 * `ChatThread` (`/chat/<jid>`) is the area with that chat open; the JID is
 * a `ChatJid`, so a malformed address is `NotFound` rather than an empty
 * conversation. With `?message=<id>` (a `ChatMessage.idOf`) the thread goes to
 * that message, which is how a search result opens.
 */
export const AppRoute = defineRouteUnion({
  Home: {},
  Settings: {},
  SettingsModels: { kind: ModelKind },
  SettingsWhatsApp: {},
  Classifiers: {},
  ClassifierNew: {},
  ClassifierEdit: { id: ClassifierId },
  ClassifierTests: { classifier: Schema.Option(ClassifierId) },
  ClassifierHistory: {},
  Chat: {
    classifier: Schema.Option(ClassifierId),
    target: Schema.Option(Schema.String),
  },
  ChatThread: { jid: ChatJid, message: Schema.Option(Schema.String) },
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

/** The routes the Classifiers area renders. */
export const ClassifiersRoute = AppRoute.subset([
  'Classifiers',
  'ClassifierNew',
  'ClassifierEdit',
  'ClassifierTests',
  'ClassifierHistory',
])

export type ClassifiersRoute = typeof ClassifiersRoute.Type

/** The routes the chat area renders. */
export const ChatRoute = AppRoute.subset(['Chat', 'ChatThread'])

export type ChatRoute = typeof ChatRoute.Type

const baseSegments = import.meta.env.BASE_URL.split('/').filter(Boolean)

const atBase = (path: typeof root) =>
  Array.reduceRight(baseSegments, path, (rest, segment) =>
    pipe(literal(segment), slash(rest)),
  )

const settingsPath = atBase(literal('settings'))
const classifiersPath = atBase(literal('classifiers'))
const chatPath = atBase(literal('chat'))

export const homeRouter = pipe(atBase(root), mapTo(AppRoute.Home))

export const settingsRouter = pipe(settingsPath, mapTo(AppRoute.Settings))

export const settingsModelsRouter = pipe(
  settingsPath,
  slash(literal('models')),
  slash(schemaSegment('kind', ModelKind)),
  mapTo(AppRoute.SettingsModels),
)

export const settingsWhatsAppRouter = pipe(
  settingsPath,
  slash(literal('whatsapp')),
  mapTo(AppRoute.SettingsWhatsApp),
)

export const classifiersRouter = pipe(
  classifiersPath,
  mapTo(AppRoute.Classifiers),
)

export const classifierNewRouter = pipe(
  classifiersPath,
  slash(literal('new')),
  mapTo(AppRoute.ClassifierNew),
)

export const classifierEditRouter = pipe(
  classifiersPath,
  slash(schemaSegment('id', ClassifierId)),
  mapTo(AppRoute.ClassifierEdit),
)

export const classifierTestsRouter = pipe(
  classifiersPath,
  slash(literal('tests')),
  query(
    Schema.Struct({
      classifier: Schema.OptionFromOptional(ClassifierId),
    }),
  ),
  mapTo(AppRoute.ClassifierTests),
)

/** Every classifier's tests, or with an id the tests of that classifier. */
export const classifierTestsHref = (
  maybeClassifierId: Option.Option<ClassifierId> = Option.none(),
): string => classifierTestsRouter({ classifier: maybeClassifierId })

export const classifierHistoryRouter = pipe(
  classifiersPath,
  slash(literal('history')),
  mapTo(AppRoute.ClassifierHistory),
)

export const chatRouter = pipe(
  chatPath,
  query(
    Schema.Struct({
      classifier: Schema.OptionFromOptional(ClassifierId),
      target: Schema.OptionFromOptional(Schema.String),
    }),
  ),
  mapTo(AppRoute.Chat),
)

/** The chat area with no chat open and no filter. */
export const chatListHref = (): string =>
  chatRouter({ classifier: Option.none(), target: Option.none() })

/** The chat area with the list filtered to a classifier's answer. */
export const chatFilteredHref = (
  classifierId: ClassifierId,
  target: Target,
): string =>
  chatRouter({
    classifier: Option.some(classifierId),
    target: Option.some(targetKey(target)),
  })

export const chatThreadRouter = pipe(
  chatPath,
  slash(schemaSegment('jid', ChatJid)),
  query(
    Schema.Struct({
      message: Schema.OptionFromOptional(Schema.String),
    }),
  ),
  mapTo(AppRoute.ChatThread),
)

/** The chat area with a chat open, at one of its messages when one is named. */
export const chatThreadHref = (
  jid: ChatJid,
  maybeMessageId: Option.Option<string> = Option.none(),
): string => chatThreadRouter({ jid, message: maybeMessageId })

const routeParser = oneOf(
  settingsModelsRouter,
  settingsWhatsAppRouter,
  settingsRouter,
  classifierNewRouter,
  classifierTestsRouter,
  classifierHistoryRouter,
  classifierEditRouter,
  classifiersRouter,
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
