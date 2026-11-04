import { Effect, Match, Option, Predicate, Schema } from 'effect'
import { Command, Update } from 'foldkit'
import { UrlRequest, load, pushUrl, replaceUrl } from 'foldkit/navigation'
import { modifyFields } from 'foldkit/struct'
import { toString as urlToString } from 'foldkit/url'

import { Theme } from '@robotina/ui'

import type { DownloadBus } from './ai/download'
import { type EngineService, EngineState } from './ai/engine'
import type { ClassificationState } from './domain/classificationState'
import type { ModelKind } from './domain/modelCatalogue'
import { Ownership, isOwned } from './domain/ownership'
import {
  ConnectionSnapshot,
  Link,
  RECONNECT_DELAY,
  SessionState,
  applyAcquireFailure,
  applyAcquired,
  applyConnection,
  isConnected,
  isLinked,
  isUnlinking,
  next as nextAttempt,
  startUnlink,
} from './domain/session'
import * as Shell from './layout/shell'
import { Message } from './message'
import type { Model } from './model'
import * as ChatArea from './page/chat/page'
import * as Classifiers from './page/classifiers/page'
import * as Dashboard from './page/dashboard/page'
import * as Settings from './page/settings/page'
import {
  type AppRoute,
  type ChatRoute,
  type ClassifiersRoute,
  defaultSettingsHref,
  settingsModelsRouter,
  urlToAppRoute,
} from './route'
import { ThemeMenu } from './themeMenu'
import {
  Database,
  type DatabaseService,
  DatabaseState,
  linkOfState,
} from './whatsapp/database'
import { MediaCache } from './whatsapp/mediaCache'
import { Session, type SessionService } from './whatsapp/session'
import { evictOtherTab } from './whatsapp/tabLock'

// COMMAND

export const NavigateInternal = Command.define('NavigateInternal', {
  args: { url: Schema.String },
  messages: [Message.CompletedNavigateInternal],
  execute: ({ url }) =>
    pushUrl(url).pipe(Effect.as(Message.CompletedNavigateInternal())),
})

export const ReplaceUrl = Command.define('ReplaceUrl', {
  args: { url: Schema.String },
  messages: [Message.CompletedReplaceUrl],
  execute: ({ url }) =>
    replaceUrl(url).pipe(Effect.as(Message.CompletedReplaceUrl())),
})

export const LoadExternal = Command.define('LoadExternal', {
  args: { href: Schema.String },
  messages: [Message.CompletedLoadExternal],
  execute: ({ href }) =>
    load(href).pipe(Effect.as(Message.CompletedLoadExternal())),
})

/** The pause before dialing again after the connection dropped. */
export const WaitBeforeReconnect = Command.define('WaitBeforeReconnect', {
  args: { attempt: Schema.Int },
  messages: [Message.CompletedWaitBeforeReconnect],
  execute: ({ attempt }) =>
    Effect.sleep(RECONNECT_DELAY).pipe(
      Effect.as(Message.CompletedWaitBeforeReconnect({ attempt })),
    ),
})

const describeFailure = (failure: unknown): string =>
  Predicate.hasProperty(failure, 'message') &&
  Predicate.isString(failure.message)
    ? failure.message
    : String(failure)

/** Forgets the credentials WhatsApp rejected, so the next connection registers afresh and shows a QR code. */
export const ResetCredentials = Command.define('ResetCredentials', {
  messages: [Message.CompletedResetCredentials, Message.FailedResetCredentials],
  execute: Database.get.pipe(
    Effect.flatMap(({ auth }) => auth.clear),
    Effect.as(Message.CompletedResetCredentials()),
    Effect.catch(failure =>
      Effect.succeed(
        Message.FailedResetCredentials({ reason: describeFailure(failure) }),
      ),
    ),
    Effect.catchDefect(defect =>
      Effect.succeed(
        Message.FailedResetCredentials({ reason: String(defect) }),
      ),
    ),
  ),
})

/**
 * Tells WhatsApp to remove this device (best effort; the client closes the
 * connection after), then shuts the client down, so nothing it was still
 * doing (the projector's last fold, a history download) reaches the stores
 * after the wipe. The shutdown runs even when the logout fails.
 */
export const Logout = Command.define('Logout', {
  args: { attempt: Schema.Int },
  messages: [Message.CompletedLogout, Message.FailedLogout],
  execute: ({ attempt }) =>
    Session.get.pipe(
      Effect.flatMap(({ client, shutdown }) =>
        client.logout.pipe(Effect.ensuring(shutdown)),
      ),
      Effect.as(Message.CompletedLogout({ attempt })),
      Effect.catch(failure =>
        Effect.succeed(
          Message.FailedLogout({ attempt, reason: describeFailure(failure) }),
        ),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(
          Message.FailedLogout({ attempt, reason: String(defect) }),
        ),
      ),
    ),
})

/** Wipes what the browser keeps of the account it unlinked: the credentials first, then the stored messages, the chats and the media they showed. */
export const ForgetAccount = Command.define('ForgetAccount', {
  messages: [Message.CompletedForgetAccount, Message.FailedForgetAccount],
  execute: Database.get.pipe(
    Effect.flatMap(({ auth, messages, chats, classification }) =>
      Effect.all(
        [auth.clear, messages.clear, chats.clear, classification.clear],
        { discard: true },
      ),
    ),
    Effect.andThen(MediaCache.use(({ clear }) => clear)),
    Effect.as(Message.CompletedForgetAccount()),
    Effect.catch(failure =>
      Effect.succeed(
        Message.FailedForgetAccount({ reason: describeFailure(failure) }),
      ),
    ),
    Effect.catchDefect(defect =>
      Effect.succeed(Message.FailedForgetAccount({ reason: String(defect) })),
    ),
  ),
})

/** Takes Robotina over from the tab that runs it: that tab lets go of the database and the connection, and this one asks for the tab lock again. */
export const EvictOtherTab = Command.define('EvictOtherTab', {
  messages: [Message.CompletedEvictOtherTab, Message.FailedEvictOtherTab],
  execute: evictOtherTab.pipe(
    Effect.as(Message.CompletedEvictOtherTab()),
    Effect.catch(({ message }) =>
      Effect.succeed(Message.FailedEvictOtherTab({ reason: message })),
    ),
  ),
})

// FOLDS

/** What the root's Commands may reach: the engine resource, the download bus, the media cache, the database and the session. */
export type Requirements =
  | EngineService
  | DownloadBus
  | MediaCache
  | DatabaseService
  | SessionService

type UpdateReturn = Update.Return<Model, Message, Requirements>

type UpdateStep = Update.Step<Model, Message, Requirements>

const foldTheme = Update.foldChild({
  update: Theme.update,
  read: (model: Model) => Option.some(model.theme),
  write: (model, nextTheme) => modifyFields(model, { theme: () => nextTheme }),
  toParentMessage: message => Message.GotThemeMessage({ message }),
})

const foldThemeSelection = Update.foldChild({
  update: Theme.selectPreference,
  read: (model: Model) => Option.some(model.theme),
  write: (model, nextTheme) => modifyFields(model, { theme: () => nextTheme }),
  toParentMessage: message => Message.GotThemeMessage({ message }),
})

const foldThemeMenu = Update.foldChild({
  update: ThemeMenu.update,
  read: (model: Model) => Option.some(model.themeMenu),
  write: (model, nextThemeMenu) =>
    modifyFields(model, { themeMenu: () => nextThemeMenu }),
  toParentMessage: message => Message.GotThemeMenuMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel =>
      foldThemeSelection(stepModel, value),
})

/** Starts the engine again after it failed. While it is starting or ready there is nothing to restart, and setting `Starting` then would hide a running engine. */
const restartEngine: UpdateStep = model =>
  EngineState.match(model.engine, {
    Starting: () => ({ model }),
    Ready: () => ({ model }),
    Failed: () => ({
      model: modifyFields(model, { engine: () => EngineState.Starting() }),
    }),
  })

/** What the root does with the shell's OutMessages: a click on the failed engine icon restarts the engine. */
const foldShell = Update.foldChild({
  update: Shell.update,
  read: (model: Model) => Option.some(model.shell),
  write: (model, nextShell) => modifyFields(model, { shell: () => nextShell }),
  toParentMessage: message => Message.GotShellMessage({ message }),
  foldOutMessage: Shell.OutMessage.match<UpdateStep>({
    RequestedEngineRestart: () => restartEngine,
  }),
})

const dashboardFold = {
  read: (model: Model) => Option.some(model.dashboard),
  write: (model: Model, nextDashboard: Dashboard.Model): Model =>
    modifyFields(model, { dashboard: () => nextDashboard }),
  toParentMessage: (message: Dashboard.Message): Message =>
    Message.GotDashboardMessage({ message }),
}

const foldDashboard = Update.foldChild({
  update: Dashboard.update,
  ...dashboardFold,
})

const foldDashboardRefresh: UpdateStep = Update.foldChildStep({
  update: Dashboard.refresh,
  ...dashboardFold,
})

/** The dashboard reads its answers while it is shown and the database can answer. */
const refreshDashboardWhenShown: UpdateStep = model =>
  model.route._tag === 'Home' && isDatabaseReady(model)
    ? foldDashboardRefresh(model)
    : { model }

const settingsFold = {
  read: (model: Model) => model.maybeSettings,
  write: (model: Model, nextSettings: Settings.Model): Model =>
    modifyFields(model, { maybeSettings: () => Option.some(nextSettings) }),
  toParentMessage: (message: Settings.Message): Message =>
    Message.GotSettingsMessage({ message }),
}

const navigateToModels =
  (kind: ModelKind): UpdateStep =>
  model => ({
    model,
    commands: [NavigateInternal({ url: settingsModelsRouter({ kind }) })],
  })

const navigateTo =
  (href: string): UpdateStep =>
  model => ({ model, commands: [NavigateInternal({ url: href })] })

/** What the root does with the settings page's OutMessages: a chosen tab becomes a navigation, a request to start the engine again restarts it, an unlink unlinks, and a reconnect starts a new attempt. */
export const foldSettingsOutMessage = Settings.OutMessage.match<UpdateStep>({
  RequestedKind: ({ kind }) => navigateToModels(kind),
  RequestedEngineRestart: () => restartEngine,
  RequestedUnlink: () => unlink,
  RequestedReconnect: () => reconnect,
})

const foldSettings = Update.foldChild({
  update: Settings.update,
  ...settingsFold,
  foldOutMessage: foldSettingsOutMessage,
})

const foldSettingsRefresh: UpdateStep = Update.foldChildStep({
  update: Settings.refresh,
  ...settingsFold,
})

const foldWhatsAppRefresh: UpdateStep = Update.foldChildStep({
  update: Settings.refreshWhatsApp,
  ...settingsFold,
})

/** The WhatsApp section reads the account's details again while it is shown and the database can answer. */
const refreshWhatsAppWhenShown: UpdateStep = model =>
  model.route._tag === 'SettingsWhatsApp' && isDatabaseReady(model)
    ? foldWhatsAppRefresh(model)
    : { model }

const classifiersFold = {
  read: (model: Model) => model.maybeClassifiers,
  write: (model: Model, nextClassifiers: Classifiers.Model): Model =>
    modifyFields(model, {
      maybeClassifiers: () => Option.some(nextClassifiers),
    }),
  toParentMessage: (message: Classifiers.Message): Message =>
    Message.GotClassifiersMessage({ message }),
}

/** What the root does with the Classifiers area's OutMessages: an address it asks for is pushed. */
export const foldClassifiersOutMessage =
  Classifiers.OutMessage.match<UpdateStep>({
    RequestedNavigate: ({ href }) => navigateTo(href),
  })

const foldClassifiers = Update.foldChild({
  update: Classifiers.update,
  ...classifiersFold,
  foldOutMessage: foldClassifiersOutMessage,
})

const foldClassifiersRefresh: UpdateStep = Update.foldChildStep({
  update: Classifiers.refresh,
  ...classifiersFold,
})

const foldClassifiersRoute = (route: ClassifiersRoute): UpdateStep =>
  Update.foldChildStep({
    update: (classifiers: Classifiers.Model) =>
      Classifiers.enterRoute(classifiers, route),
    ...classifiersFold,
  })

/** The Classifiers area reads its list again while it is shown and the database can answer. */
const refreshClassifiersWhenShown: UpdateStep = model =>
  isClassifiersRoute(model.route) && isDatabaseReady(model)
    ? foldClassifiersRefresh(model)
    : { model }

/** An account that just connected may be one that just linked, so the WhatsApp section reads its details again. */
const refreshWhatsAppOnConnect =
  (previous: SessionState, session: SessionState): UpdateStep =>
  model =>
    isConnected(session) && !isConnected(previous)
      ? refreshWhatsAppWhenShown(model)
      : { model }

// SESSION

const setSession =
  (session: SessionState): UpdateStep =>
  model => ({ model: modifyFields(model, { session: () => session }) })

const setDatabase =
  (database: DatabaseState): UpdateStep =>
  model => ({ model: modifyFields(model, { database: () => database }) })

const setLink =
  (link: Link): UpdateStep =>
  model => ({
    model: modifyFields(model, {
      database: database =>
        DatabaseState.matchOrElse<DatabaseState>(
          database,
          { Ready: () => DatabaseState.Ready({ link }) },
          () => database,
        ),
    }),
  })

/** An open connection proves the browser is linked to the account it logged in to. */
const recordLinkFromSnapshot =
  (snapshot: ConnectionSnapshot): UpdateStep =>
  model =>
    ConnectionSnapshot.matchOrElse<UpdateReturn>(
      snapshot,
      { Open: ({ me }) => setLink(Link.Linked({ me }))(model) },
      () => ({ model }),
    )

/** What a new session state sets in motion: a wait before the next attempt, a credentials reset, or the two halves of an unlink. */
const followUpSession =
  (session: SessionState): UpdateStep =>
  model =>
    SessionState.matchOrElse<UpdateReturn>(
      session,
      {
        Reconnecting: ({ attempt }) => ({
          model,
          commands: [WaitBeforeReconnect({ attempt })],
        }),
        LoggedOut: () => ({ model, commands: [ResetCredentials()] }),
        Unlinking: ({ attempt }) => ({
          model,
          commands: [Logout({ attempt })],
        }),
        Forgetting: () => ({ model, commands: [ForgetAccount()] }),
      },
      () => ({ model }),
    )

const chatFold = {
  read: (model: Model) => Option.some(model.chat),
  write: (model: Model, nextChat: ChatArea.Model): Model =>
    modifyFields(model, { chat: () => nextChat }),
  toParentMessage: (message: ChatArea.Message): Message =>
    Message.GotChatMessage({ message }),
}

const informChatOfSession = (session: SessionState): UpdateStep =>
  Update.foldChildStep({
    update: (chat: ChatArea.Model) => ChatArea.informSession(chat, session),
    ...chatFold,
    foldOutMessage: foldChatOutMessage,
  })

const isSameSession = Schema.toEquivalence(SessionState)

/**
 * Moves the session to `session`, runs what it calls for, and tells the chat
 * area and the WhatsApp section. What a state calls for runs when the session
 * enters it, not again when a late snapshot leaves it where it was: the
 * `Closed` an unlink asked for must not send a second logout.
 */
const changeSession =
  (session: SessionState): UpdateStep =>
  model =>
    Update.combine(model, [
      setSession(session),
      isSameSession(model.session, session)
        ? stepModel => ({ model: stepModel })
        : followUpSession(session),
      informChatOfSession(session),
      refreshWhatsAppOnConnect(model.session, session),
    ])

/** The person asked for a new connection: a fresh QR code, or the connection back. */
const reconnect: UpdateStep = model =>
  changeSession(nextAttempt(model.session))(model)

/** The person confirmed the unlink: a linked account is unlinked, once. */
const unlink: UpdateStep = model =>
  isLinked(linkOfState(model.database)) && !isUnlinking(model.session)
    ? changeSession(startUnlink(model.session))(model)
    : { model }

const isSameUnlink = (session: SessionState, attempt: number): boolean =>
  session._tag === 'Unlinking' && session.attempt === attempt

/** The client is done telling WhatsApp, or gave up: the unlink for that attempt goes on to wipe the account. A late answer changes nothing. */
const finishLogout =
  (attempt: number): UpdateStep =>
  model =>
    isSameUnlink(model.session, attempt)
      ? changeSession(SessionState.Forgetting())(model)
      : { model }

/** The account is wiped: the browser is unlinked, the chat area lets go of what it showed, and a new attempt pairs. */
const finishForgetting: UpdateStep = model =>
  model.session._tag === 'Forgetting'
    ? Update.combine(model, [
        setLink(Link.Unlinked()),
        foldChatAccountForgotten,
        changeSession(nextAttempt(model.session)),
      ])
    : { model }

/** What the root does with the chat area's OutMessages: both ask for a new connection attempt. */
export const foldChatOutMessage = ChatArea.OutMessage.match<UpdateStep>({
  RequestedRefresh: () => reconnect,
  RequestedReconnect: () => reconnect,
})

const foldChat = Update.foldChild({
  update: ChatArea.update,
  ...chatFold,
  foldOutMessage: foldChatOutMessage,
})

const foldChatQrCode = (qr: string): UpdateStep =>
  Update.foldChildStep({
    update: (chat: ChatArea.Model) => ChatArea.receiveQrCode(chat, qr),
    ...chatFold,
    foldOutMessage: foldChatOutMessage,
  })

const foldChatRoute = (
  route: ChatRoute,
  isDatabaseReady: boolean,
): UpdateStep =>
  Update.foldChildStep({
    update: (chat: ChatArea.Model) =>
      ChatArea.enterRoute(chat, route, isDatabaseReady),
    ...chatFold,
    foldOutMessage: foldChatOutMessage,
  })

const foldChatDatabaseReady: UpdateStep = Update.foldChildStep({
  update: ChatArea.informDatabaseReady,
  ...chatFold,
  foldOutMessage: foldChatOutMessage,
})

const foldChatAccountForgotten: UpdateStep = Update.foldChildStep({
  update: ChatArea.informAccountForgotten,
  ...chatFold,
  foldOutMessage: foldChatOutMessage,
})

const isDatabaseReady = (model: Model): boolean =>
  model.database._tag === 'Ready'

/** The database is ready: the first connection attempt starts, unless one is already under way. */
const startFirstSession: UpdateStep = model =>
  SessionState.matchOrElse<UpdateReturn>(
    model.session,
    { Idle: () => changeSession(nextAttempt(model.session))(model) },
    () => ({ model }),
  )

const isSameReconnect = (session: SessionState, attempt: number): boolean =>
  session._tag === 'Reconnecting' && session.attempt === attempt

// ROUTE

const isSettingsRoute = (route: AppRoute): boolean =>
  Match.value(route).pipe(
    Match.tag('Settings', 'SettingsModels', 'SettingsWhatsApp', () => true),
    Match.orElse(() => false),
  )

const isClassifiersRoute = (route: AppRoute): boolean =>
  Match.value(route).pipe(
    Match.tag(
      'Classifiers',
      'ClassifierNew',
      'ClassifierEdit',
      'ClassifierTests',
      'ClassifierHistory',
      () => true,
    ),
    Match.orElse(() => false),
  )

const setRoute =
  (route: AppRoute): UpdateStep =>
  model => ({ model: modifyFields(model, { route: () => route }) })

const ensureSettings: UpdateStep = model => ({
  model: modifyFields(model, {
    maybeSettings: maybeSettings =>
      Option.orElse(maybeSettings, () => Option.some(Settings.init())),
  }),
})

const ensureClassifiers: UpdateStep = model => ({
  model: modifyFields(model, {
    maybeClassifiers: maybeClassifiers =>
      Option.orElse(maybeClassifiers, () => Option.some(Classifiers.init())),
  }),
})

const refreshSettingsWhenReady: UpdateStep = model =>
  EngineState.match(model.engine, {
    Starting: () => ({ model }),
    Ready: () => foldSettingsRefresh(model),
    Failed: () => ({ model }),
  })

const keepSettings: UpdateStep = model => ({ model })

const replaceWithDefaultSettings: UpdateStep = model => ({
  model,
  commands: [ReplaceUrl({ url: defaultSettingsHref() })],
})

/**
 * Sets the route and makes sure the page it shows has a Model. The settings
 * page keeps its Model across visits. Entering the settings area while the
 * engine is `Ready` refreshes what the Models page knows of the cache; moving
 * between its sections does not. `/settings` has no content of its own, so it
 * replaces the URL with the default Models tab. The WhatsApp section reads
 * the account's details each time it is entered. The Classifiers area keeps
 * its Model across visits too, reads its list each time one of its addresses
 * is entered and opens the page the address names. The chat area's Model is
 * there from boot; a `Chat*` route opens or closes the thread it names. So is
 * the dashboard's, which reads its answers each time `Home` is entered.
 */
export const enterRoute = (model: Model, route: AppRoute): UpdateReturn => {
  const refreshOnEntry = isSettingsRoute(model.route)
    ? keepSettings
    : refreshSettingsWhenReady

  return Match.value(route).pipe(
    Match.withReturnType<UpdateReturn>(),
    Match.tag('Home', () =>
      Update.combine(model, [setRoute(route), refreshDashboardWhenShown]),
    ),
    Match.tag('Settings', () =>
      Update.combine(model, [
        setRoute(route),
        ensureSettings,
        refreshOnEntry,
        replaceWithDefaultSettings,
      ]),
    ),
    Match.tag('SettingsModels', () =>
      Update.combine(model, [setRoute(route), ensureSettings, refreshOnEntry]),
    ),
    Match.tag('SettingsWhatsApp', () =>
      Update.combine(model, [
        setRoute(route),
        ensureSettings,
        refreshOnEntry,
        refreshWhatsAppWhenShown,
      ]),
    ),
    Match.tag(
      'Classifiers',
      'ClassifierNew',
      'ClassifierEdit',
      'ClassifierTests',
      'ClassifierHistory',
      classifiersRoute =>
        Update.combine(model, [
          setRoute(route),
          ensureClassifiers,
          foldClassifiersRoute(classifiersRoute),
        ]),
    ),
    Match.tag('Chat', 'ChatThread', chatRoute =>
      Update.combine(model, [
        setRoute(route),
        foldChatRoute(chatRoute, isDatabaseReady(model)),
      ]),
    ),
    Match.orElse(() => ({
      model: modifyFields(model, { route: () => route }),
    })),
  )
}

// OWNERSHIP

const setOwnership =
  (ownership: Ownership): UpdateStep =>
  model => ({ model: modifyFields(model, { ownership: () => ownership }) })

/**
 * The database and the session as they are at boot. Their resources are
 * wanted only while the tab owns Robotina, so in a tab that does not they
 * stay released, and in one that just took the lock they start afresh.
 */
const resetRobotina: UpdateStep = model =>
  Update.combine(model, [
    setDatabase(DatabaseState.Starting()),
    changeSession(SessionState.Idle()),
  ])

/** Robotina stops here and shows `ownership` instead. */
const stopRobotina =
  (ownership: Ownership): UpdateStep =>
  model =>
    Update.combine(model, [setOwnership(ownership), resetRobotina])

/** The tab lock is this tab's. A Model restored as owned keeps the database and session it restored; any other starts them afresh. */
const takeOwnership =
  (since: number): UpdateStep =>
  model =>
    isOwned(model.ownership)
      ? setOwnership(Ownership.Owned({ since }))(model)
      : Update.combine(model, [
          setOwnership(Ownership.Owned({ since })),
          resetRobotina,
        ])

/** The person asked to use Robotina here: evict the tab that runs it. Asked twice, the second eviction would steal this tab's own lock, so only `Elsewhere` asks. */
const useHere: UpdateStep = model =>
  Ownership.matchOrElse<UpdateReturn>(
    model.ownership,
    {
      Elsewhere: () => ({
        model: modifyFields(model, {
          ownership: () => Ownership.TakingOver(),
        }),
        commands: [EvictOtherTab()],
      }),
    },
    () => ({ model }),
  )

/** The eviction finished: `then` is where a tab still taking over goes next. */
const finishTakeover =
  (then: Ownership): UpdateStep =>
  model =>
    Ownership.matchOrElse<UpdateReturn>(
      model.ownership,
      { TakingOver: () => setOwnership(then)(model) },
      () => ({ model }),
    )

// UPDATE

const setEngine =
  (engine: EngineState): UpdateStep =>
  model => ({ model: modifyFields(model, { engine: () => engine }) })

const setClassification =
  (classification: ClassificationState): UpdateStep =>
  model => ({
    model: modifyFields(model, { classification: () => classification }),
  })

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedLink: ({ request }) =>
      UrlRequest.match<UpdateReturn>(request, {
        Internal: ({ url }) => ({
          model,
          commands: [NavigateInternal({ url: urlToString(url) })],
        }),
        External: ({ href }) => ({
          model,
          commands: [LoadExternal({ href })],
        }),
      }),

    ChangedUrl: ({ url }) => enterRoute(model, urlToAppRoute(url)),

    CompletedNavigateInternal: () => ({ model }),

    CompletedReplaceUrl: () => ({ model }),

    CompletedLoadExternal: () => ({ model }),

    GotThemeMessage: ({ message: themeMessage }) =>
      foldTheme(model, themeMessage),

    GotThemeMenuMessage: ({ message: themeMenuMessage }) =>
      foldThemeMenu(model, themeMenuMessage),

    ChangedConnectivity: ({ connectivity }) => ({
      model: modifyFields(model, { connectivity: () => connectivity }),
    }),

    StartedEngine: ({ runtime }) =>
      Update.combine(model, [
        setEngine(EngineState.Ready({ runtime })),
        foldSettingsRefresh,
        refreshClassifiersWhenShown,
      ]),

    FailedStartEngine: ({ reason }) =>
      setEngine(EngineState.Failed({ reason }))(model),

    StoppedEngine: () => ({ model }),

    ClickedRestartEngine: () => restartEngine(model),

    ChangedClassification: ({ state }) => setClassification(state)(model),

    GrantedTabLock: ({ since }) => takeOwnership(since)(model),

    DeniedTabLock: () => stopRobotina(Ownership.Elsewhere())(model),

    FailedRequestTabLock: ({ reason }) =>
      stopRobotina(Ownership.Failed({ reason }))(model),

    ReleasedTabLock: () => ({ model }),

    LostTabLock: () =>
      isOwned(model.ownership)
        ? stopRobotina(Ownership.Elsewhere())(model)
        : { model },

    ClickedUseHere: () => useHere(model),

    CompletedEvictOtherTab: () => finishTakeover(Ownership.Claiming())(model),

    FailedEvictOtherTab: ({ reason }) =>
      finishTakeover(Ownership.Failed({ reason }))(model),

    StartedDatabase: ({ link }) =>
      Update.combine(model, [
        setDatabase(DatabaseState.Ready({ link })),
        startFirstSession,
        foldChatDatabaseReady,
        refreshWhatsAppWhenShown,
        refreshClassifiersWhenShown,
        refreshDashboardWhenShown,
      ]),

    FailedStartDatabase: ({ reason }) =>
      setDatabase(DatabaseState.Failed({ reason }))(model),

    StoppedDatabase: () => ({ model }),

    StartedSession: ({ snapshot }) =>
      Update.combine(model, [
        changeSession(
          applyAcquired(model.session, snapshot, linkOfState(model.database)),
        ),
        recordLinkFromSnapshot(snapshot),
      ]),

    FailedStartSession: ({ reason }) =>
      changeSession(applyAcquireFailure(model.session, reason))(model),

    StoppedSession: () => ({ model }),

    ChangedConnection: ({ snapshot }) =>
      Update.combine(model, [
        changeSession(applyConnection(model.session, snapshot)),
        recordLinkFromSnapshot(snapshot),
      ]),

    ReceivedQrCode: ({ qr }) => foldChatQrCode(qr)(model),

    SucceededPairing: ({ me }) => setLink(Link.Linked({ me }))(model),

    CompletedWaitBeforeReconnect: ({ attempt }) =>
      isSameReconnect(model.session, attempt)
        ? changeSession(nextAttempt(model.session))(model)
        : { model },

    CompletedResetCredentials: () =>
      Update.combine(model, [
        setLink(Link.Unlinked()),
        changeSession(nextAttempt(model.session)),
      ]),

    FailedResetCredentials: ({ reason }) =>
      changeSession(SessionState.Failed({ attempt: 0, reason }))(model),

    CompletedLogout: ({ attempt }) => finishLogout(attempt)(model),

    FailedLogout: ({ attempt }) => finishLogout(attempt)(model),

    CompletedForgetAccount: () => finishForgetting(model),

    FailedForgetAccount: ({ reason }) =>
      model.session._tag === 'Forgetting'
        ? changeSession(SessionState.Failed({ attempt: 0, reason }))(model)
        : { model },

    GotShellMessage: ({ message: shellMessage }) =>
      foldShell(model, shellMessage),

    GotDashboardMessage: ({ message: dashboardMessage }) =>
      foldDashboard(model, dashboardMessage),

    GotSettingsMessage: ({ message: settingsMessage }) =>
      foldSettings(model, settingsMessage),

    GotClassifiersMessage: ({ message: classifiersMessage }) =>
      foldClassifiers(model, classifiersMessage),

    GotChatMessage: ({ message: chatMessage }) => foldChat(model, chatMessage),
  })
