import { Schema } from 'effect'

import { Menu, Theme } from '@robotina/ui'

import { EngineState } from './ai/engine'
import { Connectivity } from './domain/connectivity'
import * as Shell from './layout/shell'
import * as Settings from './page/settings/page'
import { AppRoute } from './route'

export const Model = Schema.Struct({
  route: AppRoute,
  theme: Theme.Model,
  themeMenu: Menu.Model,
  connectivity: Connectivity,
  engine: EngineState,
  shell: Shell.Model,
  maybeSettings: Schema.Option(Settings.Model),
})

export type Model = typeof Model.Type
