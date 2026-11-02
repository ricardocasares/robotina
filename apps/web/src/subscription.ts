import { Effect, Schema, Stream } from 'effect'
import { Subscription } from 'foldkit'

import { Theme } from '@robotina/ui'

import { streamConnectivity } from './domain/connectivity'
import { Message } from './message'
import type { Model } from './model'
import * as Settings from './page/settings/page'

const systemTheme = Subscription.make<Model, Message>()(entry => ({
  systemTheme: entry(
    { isSystemPreference: Schema.Boolean },
    {
      modelToDependencies: model => ({
        isSystemPreference: model.theme.preference === 'System',
      }),
      dependenciesToStream: ({ isSystemPreference }) =>
        Stream.when(
          Theme.streamSystemTheme().pipe(
            Stream.map(message => Message.GotThemeMessage({ message })),
          ),
          Effect.sync(() => isSystemPreference),
        ),
    },
  ),
}))

const connectivity = Subscription.make<Model, Message>()(entry => ({
  connectivity: entry(
    {},
    {
      modelToDependencies: () => ({}),
      dependenciesToStream: () =>
        streamConnectivity().pipe(
          Stream.map(connectivity =>
            Message.ChangedConnectivity({ connectivity }),
          ),
        ),
    },
  ),
}))

/** The Models page's `progress` stream, which reads the engine, so it runs only while the engine is `Ready`. */
const settingsSubscriptions = Subscription.lift(Settings.subscriptions)<
  Model,
  Message
>({
  read: model => model.maybeSettings,
  toParentMessage: message => Message.GotSettingsMessage({ message }),
  when: { progress: model => model.engine._tag === 'Ready' },
})

export const subscriptions = Subscription.aggregate(
  systemTheme,
  connectivity,
  settingsSubscriptions,
)
