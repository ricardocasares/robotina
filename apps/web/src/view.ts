import { Match, Option } from 'effect'
import type { Document, Html, HtmlBuilder } from 'foldkit/html'

import {
  DEFAULT_KIND,
  type ModelKind,
  kindLabel,
} from './domain/modelCatalogue'
import { Ownership } from './domain/ownership'
import * as Shell from './layout/shell'
import { Message } from './message'
import type { Model } from './model'
import * as ChatArea from './page/chat/page'
import * as Home from './page/home'
import * as NotFound from './page/notFound'
import * as OtherTab from './page/otherTab'
import * as Settings from './page/settings/page'
import type { AppRoute, ChatRoute } from './route'
import * as ThemeMenu from './themeMenu'

const SITE_TITLE = 'Robotina'

const documentTitle = (route: AppRoute): string =>
  Match.value(route).pipe(
    Match.tag('Home', () => SITE_TITLE),
    Match.tag('Settings', () => `Settings | ${SITE_TITLE}`),
    Match.tag(
      'SettingsModels',
      ({ kind }) => `${kindLabel(kind)} | Settings | ${SITE_TITLE}`,
    ),
    Match.tag('Chat', 'ChatThread', () => `Chats | ${SITE_TITLE}`),
    Match.tag('NotFound', () => `Not found | ${SITE_TITLE}`),
    Match.exhaustive,
  )

const pageTitle = (route: AppRoute): string =>
  Match.value(route).pipe(
    Match.tag('Home', () => 'Home'),
    Match.tag('Settings', 'SettingsModels', () => 'Settings'),
    Match.tag('Chat', 'ChatThread', () => 'Chats'),
    Match.tag('NotFound', () => 'Not found'),
    Match.exhaustive,
  )

const settings = (
  model: Model,
  kind: ModelKind,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(model.maybeSettings, {
    onNone: () => h.empty,
    onSome: settingsModel =>
      h.submodel({
        slotId: 'settings',
        model: settingsModel,
        view: Settings.view,
        viewInputs: {
          kind,
          engine: model.engine,
          connectivity: model.connectivity,
        },
        toParentMessage: message => Message.GotSettingsMessage({ message }),
      }),
  })

const chat = (model: Model, route: ChatRoute, h: HtmlBuilder<Message>): Html =>
  Option.match(model.maybeChat, {
    onNone: () => h.empty,
    onSome: chatModel =>
      h.submodel({
        slotId: 'chat',
        model: chatModel,
        view: ChatArea.view,
        viewInputs: {
          route,
          database: model.database,
          session: model.session,
        },
        toParentMessage: message => Message.GotChatMessage({ message }),
      }),
  })

const page = (model: Model, h: HtmlBuilder<Message>): Html =>
  Match.value(model.route).pipe(
    Match.tagsExhaustive({
      Home: () => Home.view(h),
      Settings: () => settings(model, DEFAULT_KIND, h),
      SettingsModels: ({ kind }) => settings(model, kind, h),
      Chat: route => chat(model, route, h),
      ChatThread: route => chat(model, route, h),
      NotFound: ({ path }) => NotFound.view(path, h),
    }),
  )

const notice = (title: string, body: Html): Document => ({
  title: `${title} | ${SITE_TITLE}`,
  body,
})

/** The app itself: the shell around the routed page. */
const app = (model: Model, h: HtmlBuilder<Message>): Document => ({
  title: documentTitle(model.route),
  body: h.submodel({
    slotId: 'shell',
    model: model.shell,
    view: Shell.view,
    viewInputs: {
      route: model.route,
      connectivity: model.connectivity,
      engine: model.engine,
      title: pageTitle(model.route),
      toHeaderActions: () => [ThemeMenu.view(model, h)],
      toContent: () => [page(model, h)],
    },
    toParentMessage: message => Message.GotShellMessage({ message }),
  }),
})

/** The app while this tab owns Robotina or is still asking for the lock; a notice while another tab runs it. */
export const view = (model: Model, h: HtmlBuilder<Message>): Document =>
  Ownership.match<Document>(model.ownership, {
    Claiming: () => app(model, h),
    Owned: () => app(model, h),
    Elsewhere: () =>
      notice('Open in another tab', OtherTab.elsewhere(false, h)),
    TakingOver: () =>
      notice('Open in another tab', OtherTab.elsewhere(true, h)),
    Failed: ({ reason }) =>
      notice('Cannot run here', OtherTab.failed(reason, h)),
  })
