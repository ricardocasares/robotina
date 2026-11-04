import { Schema } from 'effect'

import { Menu, Theme } from '@robotina/ui'

import { EngineState } from './ai/engine'
import { ClassificationState } from './domain/classificationState'
import { Connectivity } from './domain/connectivity'
import { Ownership } from './domain/ownership'
import { SessionState } from './domain/session'
import * as Shell from './layout/shell'
import * as ChatArea from './page/chat/page'
import * as Classifiers from './page/classifiers/page'
import * as Dashboard from './page/dashboard/page'
import * as Settings from './page/settings/page'
import { AppRoute } from './route'
import { DatabaseState } from './whatsapp/database'

export const Model = Schema.Struct({
  route: AppRoute,
  theme: Theme.Model,
  themeMenu: Menu.Model,
  connectivity: Connectivity,
  engine: EngineState,
  classification: ClassificationState,
  ownership: Ownership,
  database: DatabaseState,
  session: SessionState,
  shell: Shell.Model,
  dashboard: Dashboard.Model,
  maybeSettings: Schema.Option(Settings.Model),
  maybeClassifiers: Schema.Option(Classifiers.Model),
  chat: ChatArea.Model,
})

export type Model = typeof Model.Type
