import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { UrlRequest } from 'foldkit/navigation'
import { Url } from 'foldkit/url'

import { Protocol } from '@robotina/ai-transformers'
import { Menu, Theme } from '@robotina/ui'
import { Me } from '@robotina/whatsapp'

import { ClassificationState } from './domain/classificationState'
import { Connectivity } from './domain/connectivity'
import { ConnectionSnapshot, Link } from './domain/session'
import * as Shell from './layout/shell'
import * as ChatArea from './page/chat/page'
import * as Classifiers from './page/classifiers/page'
import * as Dashboard from './page/dashboard/page'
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
  ChangedClassification: { state: ClassificationState },
  GrantedTabLock: { since: Schema.Number },
  DeniedTabLock: {},
  FailedRequestTabLock: { reason: Schema.String },
  ReleasedTabLock: {},
  LostTabLock: {},
  ClickedUseHere: {},
  CompletedEvictOtherTab: {},
  FailedEvictOtherTab: { reason: Schema.String },
  StartedDatabase: { link: Link },
  FailedStartDatabase: { reason: Schema.String },
  StoppedDatabase: {},
  StartedSession: { snapshot: ConnectionSnapshot },
  FailedStartSession: { reason: Schema.String },
  StoppedSession: {},
  ChangedConnection: { snapshot: ConnectionSnapshot },
  ReceivedQrCode: { qr: Schema.String },
  SucceededPairing: { me: Me },
  CompletedWaitBeforeReconnect: { attempt: Schema.Int },
  CompletedResetCredentials: {},
  FailedResetCredentials: { reason: Schema.String },
  CompletedLogout: { attempt: Schema.Int },
  FailedLogout: { attempt: Schema.Int, reason: Schema.String },
  CompletedForgetAccount: {},
  FailedForgetAccount: { reason: Schema.String },
  GotShellMessage: { message: Shell.Message },
  GotDashboardMessage: { message: Dashboard.Message },
  GotSettingsMessage: { message: Settings.Message },
  GotClassifiersMessage: { message: Classifiers.Message },
  GotChatMessage: { message: ChatArea.Message },
})

export type Message = typeof Message.Type
