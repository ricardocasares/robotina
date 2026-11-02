import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { UrlRequest } from 'foldkit/navigation'
import { Url } from 'foldkit/url'

import { Protocol } from '@robotina/ai-transformers'
import { Menu, Theme } from '@robotina/ui'

import { Connectivity } from './domain/connectivity'
import * as Shell from './layout/shell'
import * as Settings from './page/settings/page'

export const Message = defineMessageUnion({
  ClickedLink: { request: UrlRequest },
  ChangedUrl: { url: Url },
  CompletedNavigateInternal: {},
  CompletedReplaceUrl: {},
  CompletedLoadExternal: {},
  GotThemeMessage: { message: Theme.Message },
  GotThemeMenuMessage: { message: Menu.Message },
  ChangedConnectivity: { connectivity: Connectivity },
  StartedEngine: { runtime: Protocol.RuntimeInfo },
  FailedStartEngine: { reason: Schema.String },
  StoppedEngine: {},
  ClickedRestartEngine: {},
  GotShellMessage: { message: Shell.Message },
  GotSettingsMessage: { message: Settings.Message },
})

export type Message = typeof Message.Type
