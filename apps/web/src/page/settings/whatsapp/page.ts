import { Array, Effect, Match, Option, Schema, String, pipe } from 'effect'
import { Command, ManagedResource, Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Dialog,
  Disclosure,
  Icon,
  Progress,
  Skeleton,
  Spinner,
  Typography,
} from '@robotina/ui'
import type { AuthStoreError, Me, MessageStoreError } from '@robotina/whatsapp'
import { MessageStoreSummary } from '@robotina/whatsapp'

import {
  AccountDetails,
  fromCreds,
  platformLabel,
} from '../../../domain/account'
import { formatBytes } from '../../../domain/bytes'
import { decode } from '../../../domain/chatJid'
import type { Directory } from '../../../domain/directory'
import {
  type DirectorySummary,
  fromDirectory,
} from '../../../domain/directorySummary'
import { longDate } from '../../../domain/messageTime'
import * as PhoneNumber from '../../../domain/phoneNumber'
import {
  Link,
  SessionState,
  describe,
  isConnected,
  isUnlinking,
} from '../../../domain/session'
import {
  Database,
  type DatabaseService,
  DatabaseState,
} from '../../../whatsapp/database'

/**
 * The WhatsApp section of the settings area. While the browser is not linked
 * it shows the chat area's link page; once linked it shows the account, what
 * the browser knows about this device, the chats and stored messages it
 * holds, and a way to unlink, which asks first.
 *
 * The connection and the unlinking are the root's: the page emits
 * `RequestedUnlink` once the person confirms and `RequestedReconnect` when
 * they want the connection back. What the credentials and the message store
 * say is read by `LoadDetails` and kept as `Details`; it is shown only while
 * it names the account the browser is linked to, so a relinked browser never
 * shows the last account's details. The chats come from the live directory.
 */

// MODEL

/** What the page has read from the database about the linked account. */
export const Details = defineTaggedUnion({
  Idle: {},
  Loading: {},
  Loaded: {
    maybeAccount: Schema.Option(AccountDetails),
    messages: MessageStoreSummary,
    maybeDatabaseBytes: Schema.Option(Schema.Number),
  },
  Failed: { reason: Schema.String },
})
export type Details = typeof Details.Type

export const Model = Schema.Struct({
  confirmDialog: Dialog.Model,
  details: Details,
  isTechnicalDetailsOpen: Schema.Boolean,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  confirmDialog: Dialog.init({
    id: 'whatsapp-unlink-dialog',
    isAnimated: true,
  }),
  details: Details.Idle(),
  isTechnicalDetailsOpen: false,
})

// MESSAGE

export const Message = defineMessageUnion({
  GotConfirmDialogMessage: { message: Dialog.Message },
  ClickedUnlink: {},
  ClickedConfirmUnlink: {},
  ClickedReconnect: {},
  ClickedRefreshDetails: {},
  ToggledTechnicalDetails: { isOpen: Schema.Boolean },
  CompletedLoadDetails: {
    maybeAccount: Schema.Option(AccountDetails),
    messages: MessageStoreSummary,
    maybeDatabaseBytes: Schema.Option(Schema.Number),
  },
  FailedLoadDetails: { reason: Schema.String },
})
export type Message = typeof Message.Type

/** What the root must act on: the person confirmed the unlink, or wants the connection back. */
export const OutMessage = defineTaggedUnion({
  RequestedUnlink: {},
  RequestedReconnect: {},
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

type LoadFailure =
  | ManagedResource.ResourceNotAvailable
  | AuthStoreError
  | MessageStoreError

const DATABASE_NOT_OPEN = 'The account is not open yet.'

const describeFailure = (failure: LoadFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', () => DATABASE_NOT_OPEN),
    Match.tag('AuthStoreError', ({ reason }) => reason),
    Match.tag('MessageStoreError', ({ reason }) => reason),
    Match.exhaustive,
  )

/** The one non-standard field of the storage estimate this page reads: Chromium's bytes for IndexedDB. */
const IndexedDbUsage = Schema.Struct({
  usageDetails: Schema.Struct({ indexedDB: Schema.Finite }),
})

const decodeIndexedDbUsage = Schema.decodeUnknownOption(IndexedDbUsage)

const toDatabaseBytes = (estimate: unknown): Option.Option<number> =>
  Option.map(
    decodeIndexedDbUsage(estimate),
    ({ usageDetails }) => usageDetails.indexedDB,
  )

/** What IndexedDB takes on this device, `None` where the browser does not say or the estimate fails. */
const estimateDatabaseBytes: Effect.Effect<Option.Option<number>> =
  Effect.suspend(() =>
    Option.match(Option.fromNullishOr(navigator.storage), {
      onNone: () => Effect.succeed(Option.none<number>()),
      onSome: storage =>
        Effect.tryPromise(() => storage.estimate()).pipe(
          Effect.map(toDatabaseBytes),
        ),
    }),
  ).pipe(
    Effect.catch(() => Effect.succeed(Option.none<number>())),
    Effect.catchDefect(() => Effect.succeed(Option.none<number>())),
  )

/** Reads the account out of the credentials, the message store's summary and the size of the browser's database. */
export const LoadDetails = Command.define('LoadDetails', {
  messages: [Message.CompletedLoadDetails, Message.FailedLoadDetails],
  execute: Database.get.pipe(
    Effect.flatMap(({ auth, messages }) =>
      Effect.all({
        maybeAccount: Effect.map(auth.creds, Option.flatMap(fromCreds)),
        messages: messages.summary,
        maybeDatabaseBytes: estimateDatabaseBytes,
      }),
    ),
    Effect.map(details => Message.CompletedLoadDetails(details)),
    Effect.catch((failure: LoadFailure) =>
      Effect.succeed(
        Message.FailedLoadDetails({ reason: describeFailure(failure) }),
      ),
    ),
    Effect.catchDefect(defect =>
      Effect.succeed(
        Message.FailedLoadDetails({ reason: globalThis.String(defect) }),
      ),
    ),
  ),
})

// UPDATE

type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage,
  DatabaseService
>

const confirmDialogFold = {
  read: (model: Model) => Option.some(model.confirmDialog),
  write: (model: Model, nextConfirmDialog: Dialog.Model): Model =>
    modifyFields(model, { confirmDialog: () => nextConfirmDialog }),
  toParentMessage: (message: Dialog.Message): Message =>
    Message.GotConfirmDialogMessage({ message }),
  foldOutMessage: Dialog.OutMessage.match<Update.Step<Model, Message>>({
    Opened: () => stepModel => ({ model: stepModel }),
    Closed: () => stepModel => ({ model: stepModel }),
  }),
}

const foldConfirmDialog = Update.foldChild({
  update: Dialog.update,
  ...confirmDialogFold,
})

const openConfirmDialog = Update.foldChildStep({
  update: Dialog.open,
  ...confirmDialogFold,
})

const closeConfirmDialog = Update.foldChildStep({
  update: Dialog.close,
  ...confirmDialogFold,
})

/** A first or failed read shows the loading state again; what is loaded stays shown while the next read runs. */
const awaitingDetails = (details: Details): Details =>
  Details.matchOrElse<Details>(
    details,
    { Idle: () => Details.Loading(), Failed: () => Details.Loading() },
    () => details,
  )

const loadDetails = (
  model: Model,
): Update.Return<Model, Message, DatabaseService> => ({
  model: modifyFields(model, { details: awaitingDetails }),
  commands: [LoadDetails()],
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotConfirmDialogMessage: ({ message: dialogMessage }) =>
      foldConfirmDialog(model, dialogMessage),

    ClickedUnlink: () => openConfirmDialog(model),

    ClickedConfirmUnlink: () => {
      const dialogClose = closeConfirmDialog(model)

      return pipe(
        dialogClose,
        Update.withOutMessage(OutMessage.RequestedUnlink()),
      )
    },

    ClickedReconnect: () => ({
      model,
      outMessage: OutMessage.RequestedReconnect(),
    }),

    ClickedRefreshDetails: () => loadDetails(model),

    ToggledTechnicalDetails: ({ isOpen }) => ({
      model: modifyFields(model, { isTechnicalDetailsOpen: () => isOpen }),
    }),

    CompletedLoadDetails: ({ maybeAccount, messages, maybeDatabaseBytes }) => ({
      model: modifyFields(model, {
        details: () =>
          Details.Loaded({ maybeAccount, messages, maybeDatabaseBytes }),
      }),
    }),

    FailedLoadDetails: ({ reason }) => ({
      model: modifyFields(model, { details: () => Details.Failed({ reason }) }),
    }),
  })

/** Reads the account's details again (`LoadDetails`), keeping what is shown until the answer arrives. The root calls it when the section is entered and when the account connects while it is shown. */
export const refresh = (
  model: Model,
): Update.Return<Model, Message, DatabaseService> => loadDetails(model)

// VIEW

export type ViewInputs = Readonly<{
  database: DatabaseState
  session: SessionState
  directory: Directory
  nowSeconds: number
  maybeSyncProgress: Option.Option<number>
  /** The chat area's link page (QR code, pairing code), rendered by the root so its Messages stay the chat area's. */
  toLinkPage: () => Html
}>

/** What the stored details say, once they are known to be about the linked account. */
type Shown = Readonly<{
  account: AccountDetails
  messages: MessageStoreSummary
  maybeDatabaseBytes: Option.Option<number>
}>

type Value = ReadonlyArray<Html | string>

const PAGE_CLASS_NAME = '@container flex flex-col gap-4'

const STATUS_LINE_CLASS_NAME =
  'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/relaxed text-muted-foreground'

const FAILURE_LINE_CLASS_NAME =
  'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/relaxed text-destructive'

const LIST_CLASS_NAME = 'flex flex-col divide-y'

const ROW_CLASS_NAME =
  'flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0 @md:flex-row @md:items-baseline @md:justify-between @md:gap-4'

const TERM_CLASS_NAME = 'shrink-0 text-muted-foreground'

const DEFINITION_CLASS_NAME = 'min-w-0 font-medium break-words @md:text-right'

const CODE_CLASS_NAME = 'font-mono break-all'

const SKELETON_CLASS_NAME = 'h-4 w-24 @md:ml-auto'

const BADGE_CLASS_NAME = 'h-auto min-h-5 max-w-full text-left whitespace-normal'

const CONNECTED_DOT_CLASS_NAME = 'size-1.5 shrink-0 rounded-full bg-brand'

const UNLINK_CARD_CLASS_NAME = 'ring-destructive/30'

const UNLINK_TITLE_CLASS_NAME = 'text-destructive'

const SYNC_PROGRESS_ID = 'settings-whatsapp-sync'

const TECHNICAL_DETAILS_ID = 'settings-whatsapp-technical-details'

const WHITESPACE = /\s+/

const LETTER = /\p{L}/u

const numberText = (value: number): string => `${value}`

/** `1 chat`, `3 chats`, `0 chats`. */
const count = (amount: number, noun: string): string =>
  `${amount} ${amount === 1 ? noun : `${noun}s`}`

const firstLetter = (word: string): Option.Option<string> =>
  pipe(word, String.match(LETTER), Option.flatMap(Array.head))

const initialsOf = (name: string): string =>
  pipe(
    name,
    String.split(WHITESPACE),
    Array.map(firstLetter),
    Array.getSomes,
    Array.take(2),
    Array.join(''),
    String.toUpperCase,
  )

const nonBlank = (name: string | undefined): Option.Option<string> =>
  pipe(
    Option.fromNullishOr(name),
    Option.filter(value => !String.isEmpty(String.trim(value))),
  )

const numberOf = (me: Me): string =>
  pipe(
    decode(me.id),
    Option.flatMap(PhoneNumber.fromJid),
    Option.match({ onNone: () => me.id, onSome: PhoneNumber.format }),
  )

/** The name the phone gave the account (what the directory last heard, else the credentials), else its number. */
const nameOf = (me: Me, directory: Directory, number: string): string =>
  pipe(
    directory.maybeMe,
    Option.flatMap(own => nonBlank(own.name)),
    Option.orElse(() => nonBlank(me.name)),
    Option.getOrElse(() => number),
  )

const maybeShown = (details: Details, me: Me): Option.Option<Shown> =>
  Details.matchOrElse<Option.Option<Shown>>(
    details,
    {
      Loaded: ({ maybeAccount, messages, maybeDatabaseBytes }) =>
        pipe(
          maybeAccount,
          Option.filter(account => account.meId === me.id),
          Option.map(account => ({ account, messages, maybeDatabaseBytes })),
        ),
    },
    () => Option.none(),
  )

const canReconnect = (session: SessionState): boolean =>
  SessionState.matchOrElse<boolean>(
    session,
    {
      Replaced: () => true,
      Expired: () => true,
      Failed: () => true,
      Reconnecting: () => true,
    },
    () => false,
  )

/** What unlinking costs this browser, in the words the card and the dialog share. */
const forgetsSentence = (
  chats: number,
  maybeStoredMessages: Option.Option<number>,
): string =>
  Option.match(maybeStoredMessages, {
    onNone: () =>
      `This browser forgets your sign-in, ${count(chats, 'chat')} and its stored messages.`,
    onSome: storedMessages =>
      `This browser forgets your sign-in, ${count(chats, 'chat')} and ${count(storedMessages, 'stored message')}.`,
  })

const KEEPS_SENTENCE =
  'Your phone and your other devices keep everything. To link again, scan a new QR code; your phone then sends a fresh copy of recent history.'

const heading = (
  title: string,
  description: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-1')],
    [
      h.h2([h.Class(Typography.large)], [title]),
      h.p([h.Class(Typography.muted)], [description]),
    ],
  )

const row = (label: string, value: Value, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(ROW_CLASS_NAME)],
    [
      h.dt([h.Class(TERM_CLASS_NAME)], [label]),
      h.dd([h.Class(DEFINITION_CLASS_NAME)], value),
    ],
  )

const definitionList = (
  rows: ReadonlyArray<Html>,
  isBusy: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  h.dl([h.Class(LIST_CLASS_NAME), ...(isBusy ? [h.AriaBusy(true)] : [])], rows)

const skeletonValue = (h: HtmlBuilder<Message>): Value => [
  Skeleton.view({ className: SKELETON_CLASS_NAME }, h),
]

const unknownValue = (h: HtmlBuilder<Message>): Value => [
  h.span([h.Class('font-normal text-muted-foreground')], ['Unknown']),
]

/** A value the credentials may not carry: its text, or `Unknown`. */
const optionalValue = <A>(
  maybeValue: Option.Option<A>,
  toText: (value: A) => string,
  h: HtmlBuilder<Message>,
): Value =>
  Option.match(maybeValue, {
    onNone: () => unknownValue(h),
    onSome: value => [toText(value)],
  })

/** The rows of a stored detail: its value once the details are known to be about this account, else a skeleton. */
const detailRow = (
  label: string,
  maybeDetails: Option.Option<Shown>,
  toValue: (shown: Shown) => Value,
  h: HtmlBuilder<Message>,
): Html =>
  row(
    label,
    Option.match(maybeDetails, {
      onNone: () => skeletonValue(h),
      onSome: toValue,
    }),
    h,
  )

// ACCOUNT

const sessionBadge = (session: SessionState, h: HtmlBuilder<Message>): Html =>
  Badge.view(
    {
      variant: session._tag === 'Failed' ? 'destructive' : 'outline',
      className: BADGE_CLASS_NAME,
      children: [
        isConnected(session)
          ? h.span([h.Class(CONNECTED_DOT_CLASS_NAME), h.AriaHidden(true)])
          : h.empty,
        describe(session),
      ],
    },
    h,
  )

const reconnectButton = (
  session: SessionState,
  h: HtmlBuilder<Message>,
): Html =>
  canReconnect(session)
    ? Button.view(
        {
          variant: 'outline',
          size: 'sm',
          onClick: Message.ClickedReconnect(),
          children: [Icon.refreshCw(''), 'Reconnect'],
        },
        h,
      )
    : h.empty

const syncProgress = (
  maybeSyncProgress: Option.Option<number>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeSyncProgress, {
    onNone: () => h.empty,
    onSome: percentage =>
      Progress.view(
        {
          id: SYNC_PROGRESS_ID,
          value: percentage,
          max: 100,
          label: ['Syncing your chats'],
          valueLabel: [`${percentage}%`],
        },
        h,
      ),
  })

const avatarFallback = (name: string): ReadonlyArray<Html | string> => {
  const initials = initialsOf(name)

  return String.isEmpty(initials) ? [Icon.user('size-4')] : [initials]
}

const accountIdentity = (
  name: string,
  number: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex min-w-0 flex-1 items-center gap-3')],
    [
      Avatar.view(
        {
          alt: name,
          maybeSrc: Option.none(),
          fallback: avatarFallback(name),
          size: 'lg',
        },
        h,
      ),
      h.div(
        [h.Class('flex min-w-0 flex-col')],
        [
          h.p([h.Class('truncate text-sm font-medium')], [name]),
          name === number
            ? h.empty
            : h.p([h.Class('truncate text-muted-foreground')], [number]),
        ],
      ),
    ],
  )

const accountCard = (
  me: Me,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const number = numberOf(me)
  const name = nameOf(me, inputs.directory, number)

  return Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Account'] }, h),
              Card.description(
                {
                  children: ['The WhatsApp account this browser is linked to.'],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-4',
            children: [
              h.div(
                [h.Class('flex flex-wrap items-center gap-x-4 gap-y-3')],
                [
                  accountIdentity(name, number, h),
                  h.div(
                    [h.Class('flex flex-wrap items-center gap-2')],
                    [
                      sessionBadge(inputs.session, h),
                      reconnectButton(inputs.session, h),
                    ],
                  ),
                ],
              ),
              syncProgress(inputs.maybeSyncProgress, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )
}

// DETAILS

const detailsFailure = (
  reason: string,
  maybeRetry: Option.Option<Html>,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [h.Role('alert'), h.Class(FAILURE_LINE_CLASS_NAME)],
    [
      Icon.triangleAlert('size-3.5 shrink-0'),
      h.span([], [`Could not read the stored details: ${reason}`]),
      Option.getOrElse(maybeRetry, () => h.empty),
    ],
  )

const retryButton = (h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'ghost',
      size: 'sm',
      onClick: Message.ClickedRefreshDetails(),
      children: ['Try again'],
    },
    h,
  )

const accountTypeLabel = (isHosted: boolean): string =>
  isHosted ? 'Hosted by WhatsApp' : 'Phone'

const syncKeysLabel = (hasAppStateKeys: boolean): string =>
  hasAppStateKeys ? 'Ready' : 'Waiting for the phone'

const technicalRows = (
  maybeDetails: Option.Option<Shown>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  detailRow(
    'Device ID',
    maybeDetails,
    ({ account }) => [h.span([h.Class(CODE_CLASS_NAME)], [account.meId])],
    h,
  ),
  detailRow(
    'Registration ID',
    maybeDetails,
    ({ account }) => [`${account.registrationId}`],
    h,
  ),
  detailRow(
    'Key index',
    maybeDetails,
    ({ account }) => optionalValue(account.maybeKeyIndex, numberText, h),
    h,
  ),
  detailRow(
    'Account type',
    maybeDetails,
    ({ account }) => [accountTypeLabel(account.isHosted)],
    h,
  ),
  detailRow(
    'History chunks processed',
    maybeDetails,
    ({ account }) => [`${account.processedHistoryChunks}`],
    h,
  ),
]

const technicalDetails = (
  model: Model,
  maybeDetails: Option.Option<Shown>,
  h: HtmlBuilder<Message>,
): Html =>
  Disclosure.accordion(
    {
      children: [
        Disclosure.view(
          {
            id: TECHNICAL_DETAILS_ID,
            isOpen: model.isTechnicalDetailsOpen,
            onToggle: isOpen => Message.ToggledTechnicalDetails({ isOpen }),
            label: ['Technical details'],
            children: [
              definitionList(
                technicalRows(maybeDetails, h),
                Option.isNone(maybeDetails),
                h,
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const thisBrowserRows = (
  maybeDetails: Option.Option<Shown>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  detailRow(
    'Device number',
    maybeDetails,
    ({ account }) => optionalValue(account.maybeDevice, numberText, h),
    h,
  ),
  detailRow(
    'Linked on',
    maybeDetails,
    ({ account }) => optionalValue(account.maybeLinkedAt, longDate, h),
    h,
  ),
  detailRow(
    'Phone',
    maybeDetails,
    ({ account }) => optionalValue(account.maybePlatform, platformLabel, h),
    h,
  ),
  detailRow(
    'Account ID',
    maybeDetails,
    ({ account }) =>
      Option.match(account.maybeLid, {
        onNone: () => unknownValue(h),
        onSome: lid => [h.span([h.Class(CODE_CLASS_NAME)], [lid])],
      }),
    h,
  ),
  detailRow(
    'Archive, pin and mute sync',
    maybeDetails,
    ({ account }) => [syncKeysLabel(account.hasAppStateKeys)],
    h,
  ),
]

const thisBrowserBody = (
  model: Model,
  me: Me,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Details.matchOrElse<ReadonlyArray<Html>>(
    model.details,
    {
      Failed: ({ reason }) => [
        detailsFailure(reason, Option.some(retryButton(h)), h),
      ],
    },
    () => {
      const maybeDetails = maybeShown(model.details, me)

      return [
        definitionList(
          thisBrowserRows(maybeDetails, h),
          Option.isNone(maybeDetails),
          h,
        ),
        technicalDetails(model, maybeDetails, h),
      ]
    },
  )

const thisBrowserCard = (model: Model, me: Me, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['This browser'] }, h),
              Card.description(
                { children: ['How your phone knows this browser.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-4',
            children: thisBrowserBody(model, me, h),
          },
          h,
        ),
      ],
    },
    h,
  )

// CHATS

const chatRows = (
  summary: DirectorySummary,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Array.map(
    [
      ['Chats', count(summary.chats, 'chat')],
      ['People', count(summary.people, 'chat')],
      ['Groups', count(summary.groups, 'chat')],
      ['Broadcast lists', count(summary.broadcasts, 'chat')],
      ['Channels', count(summary.channels, 'chat')],
      ['Archived', count(summary.archived, 'chat')],
      ['Pinned', count(summary.pinned, 'chat')],
      ['Muted', count(summary.muted, 'chat')],
      [
        'Unread',
        `${count(summary.unreadMessages, 'message')} in ${count(summary.unreadChats, 'chat')}`,
      ],
      ['Contacts', count(summary.contacts, 'contact')],
      ['In your address book', count(summary.savedContacts, 'contact')],
      ['Full history', count(summary.completeHistories, 'chat')],
      ['Phone numbers matched', count(summary.lidMappings, 'number')],
    ] as const,
    ([label, value]) => row(label, [value], h),
  )

const chatsCard = (summary: DirectorySummary, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Chats'] }, h),
              Card.description(
                { children: ['What your phone has shared with this browser.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          { children: [definitionList(chatRows(summary, h), false, h)] },
          h,
        ),
      ],
    },
    h,
  )

// MESSAGES

const refreshButton = (details: Details, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'sm',
      isDisabled: details._tag === 'Loading',
      ...(details._tag === 'Loading'
        ? {}
        : { onClick: Message.ClickedRefreshDetails() }),
      children: [Icon.refreshCw(''), 'Refresh'],
    },
    h,
  )

const messageRows = (
  maybeDetails: Option.Option<Shown>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  detailRow(
    'Stored messages',
    maybeDetails,
    ({ messages }) => [count(messages.messages, 'message')],
    h,
  ),
  detailRow(
    'Across',
    maybeDetails,
    ({ messages }) => [count(messages.chats, 'chat')],
    h,
  ),
  ...Option.match(maybeDetails, {
    onNone: () => [],
    onSome: ({ messages }) =>
      Array.getSomes([
        Option.map(Option.fromNullishOr(messages.oldest), oldest =>
          row('Oldest', [longDate(oldest)], h),
        ),
        Option.map(Option.fromNullishOr(messages.newest), newest =>
          row('Newest', [longDate(newest)], h),
        ),
      ]),
  }),
  ...Option.match(maybeDetails, {
    onNone: () => [],
    onSome: ({ maybeDatabaseBytes }) =>
      Array.getSomes([
        Option.map(maybeDatabaseBytes, bytes =>
          row('Database size', [formatBytes(bytes)], h),
        ),
      ]),
  }),
]

const messagesBody = (model: Model, me: Me, h: HtmlBuilder<Message>): Html =>
  Details.matchOrElse<Html>(
    model.details,
    { Failed: ({ reason }) => detailsFailure(reason, Option.none(), h) },
    () => {
      const maybeDetails = maybeShown(model.details, me)

      return definitionList(
        messageRows(maybeDetails, h),
        Option.isNone(maybeDetails),
        h,
      )
    },
  )

const messagesCard = (model: Model, me: Me, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Messages'] }, h),
              Card.description(
                { children: ['What this browser keeps on this device.'] },
                h,
              ),
              Card.action({ children: [refreshButton(model.details, h)] }, h),
            ],
          },
          h,
        ),
        Card.content({ children: [messagesBody(model, me, h)] }, h),
      ],
    },
    h,
  )

// UNLINK

const unlinkButton = (isBusy: boolean, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'destructive',
      isDisabled: isBusy,
      ...(isBusy ? {} : { onClick: Message.ClickedUnlink() }),
      children: [Icon.logOut(''), 'Unlink'],
    },
    h,
  )

const unlinkingLine = (h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class(STATUS_LINE_CLASS_NAME)],
    [Spinner.view({ size: 'sm', label: 'Unlinking' }, h), 'Unlinking…'],
  )

const unlinkCard = (
  forgets: string,
  session: SessionState,
  h: HtmlBuilder<Message>,
): Html => {
  const isBusy = isUnlinking(session)

  return Card.view(
    {
      className: UNLINK_CARD_CLASS_NAME,
      children: [
        Card.header(
          {
            children: [
              Card.title(
                {
                  className: UNLINK_TITLE_CLASS_NAME,
                  children: ['Unlink this browser'],
                },
                h,
              ),
              Card.description({ children: [forgets, ' ', KEEPS_SENTENCE] }, h),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-wrap items-center gap-3',
            children: [
              unlinkButton(isBusy, h),
              isBusy ? unlinkingLine(h) : h.empty,
            ],
          },
          h,
        ),
      ],
    },
    h,
  )
}

/** Said before the person confirms. Once the unlink is under way (the dialog is still closing) the session has left `Connected` because of it, so the warning would only alarm them. */
const notConnectedWarning = (
  session: SessionState,
  h: HtmlBuilder<Message>,
): Html =>
  isConnected(session) || isUnlinking(session)
    ? h.empty
    : Alert.view(
        {
          role: 'status',
          icon: Icon.triangleAlert(''),
          title: ['WhatsApp will not hear about this'],
          description: [
            'This browser is not connected right now, so your phone keeps listing it. Remove it under Linked devices on your phone.',
          ],
        },
        h,
      )

const unlinkDialog = (
  model: Model,
  forgets: string,
  session: SessionState,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: model.confirmDialog.id,
    model: model.confirmDialog,
    view: Dialog.view,
    viewInputs: {
      hasDescription: true,
      toContent: ({ title, description, initialFocus, closeButton }) => [
        Dialog.header(
          {
            children: [
              Dialog.title(
                { attributes: title, children: ['Unlink this browser?'] },
                h,
              ),
              Dialog.description(
                {
                  attributes: description,
                  children: [forgets, ' ', KEEPS_SENTENCE],
                },
                h,
              ),
            ],
          },
          h,
        ),
        notConnectedWarning(session, h),
        Dialog.footer(
          {
            children: [
              Dialog.closeButton(
                {
                  attributes: [...closeButton, ...initialFocus],
                  children: ['Cancel'],
                },
                h,
              ),
              Button.view(
                {
                  variant: 'destructive',
                  onClick: Message.ClickedConfirmUnlink(),
                  children: [Icon.logOut(''), 'Unlink'],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
    },
    toParentMessage: message => Message.GotConfirmDialogMessage({ message }),
  })

// PAGE

const opening = (h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class(STATUS_LINE_CLASS_NAME)],
    [
      Spinner.view({ size: 'sm', label: 'Opening your account' }, h),
      'Opening your account…',
    ],
  )

const databaseFailure = (reason: string, h: HtmlBuilder<Message>): Html =>
  Alert.view(
    {
      variant: 'destructive',
      icon: Icon.triangleAlert(''),
      title: ['Your account could not be opened'],
      description: [reason],
    },
    h,
  )

const unlinkedPage = (inputs: ViewInputs, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(PAGE_CLASS_NAME)],
    [
      heading(
        'Link your WhatsApp',
        'Add Robotina as a linked device to read and send messages from this browser.',
        h,
      ),
      Card.view(
        { children: [Card.content({ children: [inputs.toLinkPage()] }, h)] },
        h,
      ),
    ],
  )

const linkedPage = (
  model: Model,
  inputs: ViewInputs,
  me: Me,
  h: HtmlBuilder<Message>,
): Html => {
  const summary = fromDirectory(inputs.directory, inputs.nowSeconds)
  const forgets = forgetsSentence(
    summary.chats,
    Option.map(
      maybeShown(model.details, me),
      ({ messages }) => messages.messages,
    ),
  )

  return h.div(
    [h.Class(PAGE_CLASS_NAME)],
    [
      heading(
        'WhatsApp',
        'The account this browser is linked to, and what it keeps of it.',
        h,
      ),
      accountCard(me, inputs, h),
      thisBrowserCard(model, me, h),
      chatsCard(summary, h),
      messagesCard(model, me, h),
      unlinkCard(forgets, inputs.session, h),
      unlinkDialog(model, forgets, inputs.session, h),
    ],
  )
}

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    DatabaseState.match<Html>(inputs.database, {
      Starting: () => opening(h),
      Failed: ({ reason }) => databaseFailure(reason, h),
      Ready: ({ link }) =>
        Link.match<Html>(link, {
          Unlinked: () => unlinkedPage(inputs, h),
          Linked: ({ me }) => linkedPage(model, inputs, me, h),
        }),
    }),
)
