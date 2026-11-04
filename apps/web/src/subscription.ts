import { Effect, Option, Schema, Stream, SubscriptionRef } from 'effect'
import { Subscription } from 'foldkit'

import { Theme } from '@robotina/ui'

import { Engine, type EngineService } from './ai/engine'
import * as Worker from './classification/worker'
import { streamConnectivity } from './domain/connectivity'
import { isOwned } from './domain/ownership'
import { maybeSince } from './domain/ownership'
import { attemptOf, fromConnectionState, isAcquired } from './domain/session'
import { Message } from './message'
import type { Model } from './model'
import * as ChatArea from './page/chat/page'
import * as Classifiers from './page/classifiers/page'
import * as Dashboard from './page/dashboard/page'
import * as Settings from './page/settings/page'
import { Database, type DatabaseService } from './whatsapp/database'
import { SessionEvent, toSessionEvent } from './whatsapp/events'
import { Session, type SessionService } from './whatsapp/session'
import { TabLock, type TabLockService } from './whatsapp/tabLock'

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

/** The Models page's `progress` stream reads the engine, so it runs only while the engine is `Ready`. */
const settingsSubscriptions = Subscription.lift(Settings.subscriptions)<
  Model,
  Message
>({
  read: model => model.maybeSettings,
  toParentMessage: message => Message.GotSettingsMessage({ message }),
  when: {
    progress: model => model.engine._tag === 'Ready',
  },
})

/** A run over history's `runProgress` reads the database, so it runs only while that is `Ready`. */
const classifiersSubscriptions = Subscription.lift(Classifiers.subscriptions)<
  Model,
  Message
>({
  read: model => model.maybeClassifiers,
  toParentMessage: message => Message.GotClassifiersMessage({ message }),
  when: {
    runProgress: model => model.database._tag === 'Ready',
  },
})

/** The dashboard follows the settled verdicts only while it is shown, so the rest of the app pays nothing for its reads. */
const dashboardSubscriptions = Subscription.lift(Dashboard.subscriptions)<
  Model,
  Message
>({
  read: model => Option.some(model.dashboard),
  toParentMessage: message => Message.GotDashboardMessage({ message }),
  when: {
    newAnswers: model =>
      model.route._tag === 'Home' && model.database._tag === 'Ready',
  },
})

/** One `LostTabLock` once another tab takes over the lock this tab holds. */
const lostTabLockMessages: Stream.Stream<Message, never, TabLockService> =
  Stream.unwrap(
    TabLock.get.pipe(
      Effect.map(({ lost }) =>
        Stream.fromEffect(Effect.as(lost, Message.LostTabLock())),
      ),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(Stream.empty),
      ),
    ),
  )

/** Watches for a takeover while this tab owns Robotina; `since` is a dependency, so the grant a restored Model receives restarts the watch. */
const tabLock = Subscription.make<Model, Message, TabLockService>()(entry => ({
  tabLock: entry(
    { maybeSince: Schema.Option(Schema.Number) },
    {
      modelToDependencies: model => ({
        maybeSince: maybeSince(model.ownership),
      }),
      dependenciesToStream: ({ maybeSince: maybeOwnedSince }) =>
        Stream.when(
          lostTabLockMessages,
          Effect.sync(() => Option.isSome(maybeOwnedSince)),
        ),
    },
  ),
}))

const toRootMessage = (event: SessionEvent): Message =>
  SessionEvent.match<Message>(event, {
    ReceivedQrCode: ({ qr }) => Message.ReceivedQrCode({ qr }),
    SucceededPairing: ({ me }) => Message.SucceededPairing({ me }),
  })

/** The connection's state (the current one first) and its pairing events, from the client the session holds. */
const connectionMessages: Stream.Stream<Message, never, SessionService> =
  Stream.unwrap(
    Session.get.pipe(
      Effect.map(({ client }) =>
        Stream.merge(
          SubscriptionRef.changes(client.state).pipe(
            Stream.map(state =>
              Message.ChangedConnection({
                snapshot: fromConnectionState(state),
              }),
            ),
          ),
          client.events.pipe(
            Stream.map(toSessionEvent),
            Stream.filter(Option.isSome),
            Stream.map(maybeEvent => toRootMessage(maybeEvent.value)),
          ),
        ),
      ),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(Stream.empty),
      ),
    ),
  )

const NO_ATTEMPT = 0

/** Follows the connection while the session holds a client; the attempt is a dependency, so a new connection restarts the stream. */
const connection = Subscription.make<Model, Message, SessionService>()(
  entry => ({
    connection: entry(
      { attempt: Schema.Int, isAcquired: Schema.Boolean },
      {
        modelToDependencies: model => ({
          attempt: Option.getOrElse(attemptOf(model.session), () => NO_ATTEMPT),
          isAcquired: isAcquired(model.session),
        }),
        dependenciesToStream: ({ isAcquired: isSessionAcquired }) =>
          Stream.when(
            connectionMessages,
            Effect.sync(() => isSessionAcquired),
          ),
      },
    ),
  }),
)

/** The chat area's streams: the directory while the database is ready, the client's events while the session holds a client, the search while it is shown, and the clock always. */
const chatSubscriptions = Subscription.lift(ChatArea.subscriptions)<
  Model,
  Message
>({
  read: model => Option.some(model.chat),
  toParentMessage: message => Message.GotChatMessage({ message }),
  when: {
    directory: model => model.database._tag === 'Ready',
    events: model => isAcquired(model.session),
    classifiers: model => model.database._tag === 'Ready',
    verdicts: model => model.database._tag === 'Ready',
    search: model =>
      model.database._tag === 'Ready' &&
      (model.route._tag === 'Chat' || model.route._tag === 'ChatThread'),
  },
})

/** The classification worker's states, from the engine and the database the resources hold. */
const classificationMessages: Stream.Stream<
  Message,
  never,
  EngineService | DatabaseService
> = Stream.unwrap(
  Effect.all([Engine.get, Database.get]).pipe(
    Effect.map(([engine, database]) =>
      Worker.start(engine, database).pipe(
        Stream.map(state => Message.ChangedClassification({ state })),
      ),
    ),
    Effect.catchTag('ResourceNotAvailable', () => Effect.succeed(Stream.empty)),
  ),
)

/**
 * Runs the classification worker while this tab owns Robotina and both the
 * engine and the database are ready; a change to either restarts it, and
 * the queue in the database makes a restart harmless.
 */
const classification = Subscription.make<
  Model,
  Message,
  EngineService | DatabaseService
>()(entry => ({
  classification: entry(
    { isReady: Schema.Boolean },
    {
      modelToDependencies: model => ({
        isReady:
          isOwned(model.ownership) &&
          model.engine._tag === 'Ready' &&
          model.database._tag === 'Ready',
      }),
      dependenciesToStream: ({ isReady }) =>
        Stream.when(
          classificationMessages,
          Effect.sync(() => isReady),
        ),
    },
  ),
}))

export const subscriptions = Subscription.aggregate(
  systemTheme,
  connectivity,
  dashboardSubscriptions,
  settingsSubscriptions,
  classifiersSubscriptions,
  tabLock,
  connection,
  chatSubscriptions,
  classification,
)
