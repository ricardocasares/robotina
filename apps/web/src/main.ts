import { Effect, Option, Schema } from 'effect'
import { Command, type Runtime } from 'foldkit'
import type { Url } from 'foldkit/url'

import { Menu, Theme } from '@robotina/ui'

import type { DownloadBus } from './ai/download'
import { type EngineService, EngineState } from './ai/engine'
import { ClassificationState } from './domain/classificationState'
import { Connectivity, readConnectivity } from './domain/connectivity'
import { Ownership } from './domain/ownership'
import { SessionState } from './domain/session'
import * as Shell from './layout/shell'
import { Message } from './message'
import type { Model } from './model'
import * as ChatArea from './page/chat/page'
import * as Dashboard from './page/dashboard/page'
import { AppRoute, urlToAppRoute } from './route'
import { enterRoute } from './update'
import { type DatabaseService, DatabaseState } from './whatsapp/database'
import type { MediaCache } from './whatsapp/mediaCache'
import type { SessionService } from './whatsapp/session'
import type { TabLockService } from './whatsapp/tabLock'

// FLAGS

export const Flags = Schema.Struct({
  theme: Theme.Flags,
  shell: Shell.Flags,
  connectivity: Connectivity,
})

export type Flags = typeof Flags.Type

export const flags: Effect.Effect<Flags> = Effect.all({
  theme: Theme.readFlags,
  shell: Shell.readFlags,
  connectivity: readConnectivity,
}).pipe(Effect.map(loaded => Flags.make(loaded)))

// INIT

/** Why classification is off before the worker has reported anything. */
const STARTING = 'starting'

export const init: Runtime.RoutingApplicationInit<
  Model,
  Message,
  Flags,
  DownloadBus | MediaCache,
  EngineService | TabLockService | DatabaseService | SessionService
> = (flags: Flags, url: Url) => {
  const themeInit = Theme.init(flags.theme)

  const model: Model = {
    route: AppRoute.Home(),
    theme: themeInit.model,
    themeMenu: Menu.init({ id: 'theme-menu', isAnimated: true }),
    connectivity: flags.connectivity,
    engine: EngineState.Starting(),
    classification: ClassificationState.Off({ reason: STARTING }),
    ownership: Ownership.Claiming(),
    database: DatabaseState.Starting(),
    session: SessionState.Idle(),
    shell: Shell.init(flags.shell),
    dashboard: Dashboard.init(),
    maybeSettings: Option.none(),
    maybeClassifiers: Option.none(),
    chat: ChatArea.init(),
  }

  const routeEntry = enterRoute(model, urlToAppRoute(url))

  return {
    model: routeEntry.model,
    commands: [
      ...Command.mapMessages(themeInit.commands, message =>
        Message.GotThemeMessage({ message }),
      ),
      ...(routeEntry.commands ?? []),
    ],
  }
}
