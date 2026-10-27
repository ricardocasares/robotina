import { Effect, Option, Schema } from 'effect'
import { Command, type Runtime } from 'foldkit'
import type { Url } from 'foldkit/url'

import { Menu, Theme } from '@whatsabi/ui'

import { Message } from './message'
import type { Model } from './model'
import { AppRoute, urlToAppRoute } from './route'
import { enterRoute } from './update'

// FLAGS

export const Flags = Schema.Struct({
  theme: Theme.Flags,
})

export type Flags = typeof Flags.Type

export const flags: Effect.Effect<Flags> = Effect.map(Theme.readFlags, theme =>
  Flags.make({ theme }),
)

// INIT

export const init: Runtime.RoutingApplicationInit<Model, Message, Flags> = (
  flags: Flags,
  url: Url,
) => {
  const themeInit = Theme.init(flags.theme)

  const model: Model = {
    route: AppRoute.Home(),
    theme: themeInit.model,
    themeMenu: Menu.init({ id: 'theme-menu', isAnimated: true }),
    maybeShowcase: Option.none(),
    maybeComponent: Option.none(),
    maybeBlocks: Option.none(),
  }

  return {
    model: enterRoute(model, urlToAppRoute(url)),
    commands: Command.mapMessages(themeInit.commands, message =>
      Message.GotThemeMessage({ message }),
    ),
  }
}
