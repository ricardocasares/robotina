import { Effect, Schema, Stream } from 'effect'
import { Subscription } from 'foldkit'

import { Theme } from '@whatsabi/ui'

import { Message } from './message'
import type { Model } from './model'
import * as Blocks from './page/block/registry'
import * as ComponentPage from './page/component/registry'
import * as Showcase from './page/showcase/registry'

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

const componentSubscriptions = Subscription.lift(ComponentPage.subscriptions)<
  Model,
  Message
>({
  read: model => model.maybeComponent,
  toParentMessage: message => Message.GotComponentMessage({ message }),
})

const showcaseSubscriptions = Subscription.lift(Showcase.subscriptions)<
  Model,
  Message
>({
  read: model => model.maybeShowcase,
  toParentMessage: message => Message.GotShowcaseMessage({ message }),
})

const blocksSubscriptions = Subscription.lift(Blocks.subscriptions)<
  Model,
  Message
>({
  read: model => model.maybeBlocks,
  toParentMessage: message => Message.GotBlocksMessage({ message }),
})

export const subscriptions = Subscription.aggregate<Model, Message>()(
  systemTheme,
  componentSubscriptions,
  showcaseSubscriptions,
  blocksSubscriptions,
)
