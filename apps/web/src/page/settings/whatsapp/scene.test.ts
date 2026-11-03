import { Option } from 'effect'
import { inertHtml as ih } from 'foldkit/html'
import {
  Command,
  type Locator,
  Mount,
  all,
  click,
  expect,
  expectAll,
  expectOutMessage,
  filter,
  first,
  given,
  role,
  scene,
  selector,
  text,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import { Animation, Dialog } from '@robotina/ui'
import type { Me, MessageStoreSummary } from '@robotina/whatsapp'

import type { AccountDetails } from '../../../domain/account'
import { type Chat, Mute } from '../../../domain/chat'
import { type ChatJid, decode, kindOf } from '../../../domain/chatJid'
import type { Contact } from '../../../domain/contact'
import {
  type Directory,
  empty as emptyDirectory,
} from '../../../domain/directory'
import { longDate } from '../../../domain/messageTime'
import { fromInput } from '../../../domain/phoneNumber'
import { Link, SessionState } from '../../../domain/session'
import { DatabaseState } from '../../../whatsapp/database'
import {
  Details,
  LoadDetails,
  Message,
  type Model,
  OutMessage,
  init,
  update,
  view,
} from './page'

const ME_ID = '5491112345678:12@s.whatsapp.net'

const NUMBER = '+5491112345678'

const NAME = 'Ana García'

const LINKED_AT = Date.UTC(2025, 2, 14, 12) / 1000

const OLDEST = Date.UTC(2024, 10, 3, 12) / 1000

const NEWEST = Date.UTC(2025, 5, 20, 12) / 1000

const NOW_SECONDS = Date.UTC(2025, 6, 1) / 1000

const me: Me = { id: ME_ID, name: NAME }

const account: AccountDetails = {
  meId: ME_ID,
  maybePhoneNumber: fromInput('5491112345678'),
  maybeDevice: Option.some(12),
  maybeLid: Option.some('123456789012345@lid'),
  maybeName: Option.some(NAME),
  maybePlatform: Option.some('android'),
  maybeLinkedAt: Option.some(LINKED_AT),
  maybeKeyIndex: Option.some(3),
  isHosted: false,
  registrationId: 4242,
  hasAppStateKeys: true,
  processedHistoryChunks: 7,
}

const summary: MessageStoreSummary = {
  messages: 1200,
  chats: 34,
  oldest: OLDEST,
  newest: NEWEST,
}

const loadedWith = (
  overrides: Partial<{
    account: AccountDetails
    messages: MessageStoreSummary
    maybeDatabaseBytes: Option.Option<number>
  }> = {},
): Details =>
  Details.Loaded({
    maybeAccount: Option.some(overrides.account ?? account),
    messages: overrides.messages ?? summary,
    maybeDatabaseBytes: overrides.maybeDatabaseBytes ?? Option.some(48_000_000),
  })

const loaded = loadedWith()

const withDetails = (details: Details): Model =>
  modifyFields(init(), { details: () => details })

const chatJid = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const chatOf = (raw: string, overrides: Partial<Chat> = {}): Chat => ({
  jid: chatJid(raw),
  kind: kindOf(chatJid(raw)),
  maybeName: Option.none(),
  unreadCount: 0,
  isArchived: false,
  maybePinnedAt: Option.none(),
  mute: Mute.NotMuted(),
  isReadOnly: false,
  maybeLastMessage: Option.none(),
  lastActivityAt: 0,
  isHistoryComplete: false,
  ...overrides,
})

const contactOf = (
  raw: string,
  maybeSavedName: Option.Option<string>,
): Contact => ({
  jid: chatJid(raw),
  maybeLid: Option.none(),
  maybePhoneNumber: Option.none(),
  maybeSavedName,
  maybePushName: Option.none(),
  maybeVerifiedName: Option.none(),
})

const chats: ReadonlyArray<Chat> = [
  chatOf('ana@s.whatsapp.net', {
    unreadCount: 3,
    maybePinnedAt: Option.some(NOW_SECONDS),
  }),
  chatOf('bo@s.whatsapp.net', {
    unreadCount: 2,
    isArchived: true,
    isHistoryComplete: true,
  }),
  chatOf('team@g.us', { mute: Mute.Muted({ maybeUntil: Option.none() }) }),
  chatOf('news@newsletter'),
  chatOf('list@broadcast'),
]

const directory: Directory = {
  chats: Object.fromEntries(chats.map(chat => [chat.jid, chat])),
  contacts: {
    'ana@s.whatsapp.net': contactOf('ana@s.whatsapp.net', Option.some('Ana')),
    'bo@s.whatsapp.net': contactOf('bo@s.whatsapp.net', Option.none()),
  },
  lidToPn: { '123456789012345@lid': chatJid('ana@s.whatsapp.net') },
  maybeMe: Option.none(),
}

const LINK_PAGE = 'The link page'

const toLinkPage = () => ih.div([ih.Id('link-page')], [LINK_PAGE])

const connected = SessionState.Connected({ attempt: 1, me })

const readyLinked = DatabaseState.Ready({ link: Link.Linked({ me }) })

const sceneView = withViewInputs(view, {
  database: readyLinked,
  session: connected,
  directory,
  nowSeconds: NOW_SECONDS,
  maybeSyncProgress: Option.none(),
  toLinkPage,
})

const unlinkCardButton = role('button', { name: 'Unlink' })
const dialogPanel = selector('#whatsapp-unlink-dialog-panel')
const confirmUnlink = within(dialogPanel, role('button', { name: 'Unlink' }))
const cancel = within(dialogPanel, role('button', { name: 'Cancel' }))
const reconnect = role('button', { name: 'Reconnect' })
const refreshDetails = role('button', { name: 'Refresh' })
const tryAgain = role('button', { name: 'Try again' })
const technicalToggle = role('button', { name: 'Technical details' })
const syncBar = role('progressbar')
const skeletons = all.selector('[data-slot="skeleton"]')

const rowOf = (label: string): Locator =>
  first(filter(all.selector('dl div'), { has: text(label) }))

const valueOf = (label: string): Locator => within(rowOf(label), selector('dd'))

const shown = () =>
  Command.resolve(Dialog.ShowDialog, Dialog.Message.SucceededShowDialog())
const acquired = () =>
  Mount.resolve(
    Dialog.AcquireResources,
    Dialog.Message.SucceededAcquireResources(),
  )
const paintedAfterOpening = () =>
  Command.resolveAll(
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
  )
const settledAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation }),
  )
const paintedAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation }),
  )
const closed = () =>
  Command.resolve(Dialog.CloseDialog, Dialog.Message.CompletedCloseDialog())
const released = () => Mount.expectEnded(Dialog.AcquireResources)

const openDialog = () =>
  [
    click(unlinkCardButton),
    shown(),
    acquired(),
    paintedAfterOpening(),
    settledAt(1),
  ] as const

const closeDialog = () =>
  [paintedAt(2), settledAt(2), closed(), released()] as const

describe('the database', () => {
  test('shows a spinner while it opens', () => {
    scene(
      { update, view: sceneView({ database: DatabaseState.Starting() }) },
      given(init()),
      expect(role('status', { name: 'Opening your account' })).toExist(),
      expect(text('Opening your account…')).toExist(),
      expect(unlinkCardButton).not.toExist(),
      expect(text(LINK_PAGE)).not.toExist(),
    )
  })

  test('shows the reason in an alert when it could not open', () => {
    scene(
      {
        update,
        view: sceneView({
          database: DatabaseState.Failed({ reason: 'IndexedDB is blocked' }),
        }),
      },
      given(init()),
      expect(role('alert')).toExist(),
      expect(text('Your account could not be opened')).toExist(),
      expect(text('IndexedDB is blocked')).toExist(),
      expect(unlinkCardButton).not.toExist(),
    )
  })
})

describe('an unlinked browser', () => {
  const unlinked = sceneView({
    database: DatabaseState.Ready({ link: Link.Unlinked() }),
    session: SessionState.Pairing({ attempt: 1 }),
  })

  test('shows a heading and the chat area’s link page', () => {
    scene(
      { update, view: unlinked },
      given(init()),
      expect(role('heading', { name: 'Link your WhatsApp' })).toExist(),
      expect(text(LINK_PAGE)).toExist(),
      expect(selector('#link-page')).toExist(),
    )
  })

  test('has no account to show or unlink', () => {
    scene(
      { update, view: unlinked },
      given(init()),
      expect(text('Account')).not.toExist(),
      expect(text('This browser')).not.toExist(),
      expect(unlinkCardButton).not.toExist(),
    )
  })
})

describe('the account', () => {
  test('shows the name, the number, the initials and the session state', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(text('Account')).toExist(),
      expect(text(NAME)).toExist(),
      expect(text(NUMBER)).toExist(),
      expect(role('img', { name: NAME })).toHaveText('AG'),
      expect(text('Connected')).toExist(),
      expect(selector('.bg-brand')).toExist(),
    )
  })

  test('prefers the name the directory last heard', () => {
    scene(
      {
        update,
        view: sceneView({
          directory: {
            ...directory,
            maybeMe: Option.some({ id: ME_ID, name: 'Ana Maria' }),
          },
        }),
      },
      given(init()),
      expect(text('Ana Maria')).toExist(),
      expect(text(NAME)).not.toExist(),
      expect(role('img', { name: 'Ana Maria' })).toHaveText('AM'),
    )
  })

  test('shows the number once when the account has no name', () => {
    scene(
      {
        update,
        view: sceneView({
          database: DatabaseState.Ready({
            link: Link.Linked({ me: { id: ME_ID } }),
          }),
          session: SessionState.Connected({
            attempt: 1,
            me: { id: ME_ID },
          }),
        }),
      },
      given(init()),
      expectAll(filter(all.selector('p'), { hasText: NUMBER })).toHaveCount(1),
      expect(role('img', { name: NUMBER })).toExist(),
    )
  })

  test('has no green dot while it is not connected', () => {
    scene(
      {
        update,
        view: sceneView({
          session: SessionState.Reconnecting({
            attempt: 1,
            code: 500,
            reason: 'lost',
          }),
        }),
      },
      given(init()),
      expect(text('Reconnecting…')).toExist(),
      expect(selector('.bg-brand')).not.toExist(),
    )
  })

  test('says why it could not connect', () => {
    scene(
      {
        update,
        view: sceneView({
          session: SessionState.Failed({ attempt: 2, reason: 'no socket' }),
        }),
      },
      given(init()),
      expect(text('Could not connect: no socket')).toExist(),
    )
  })

  test('shows the progress of the first sync while there is some', () => {
    scene(
      { update, view: sceneView({ maybeSyncProgress: Option.some(40) }) },
      given(init()),
      expect(syncBar).toHaveAttr('aria-valuenow', '40'),
      expect(syncBar).toHaveAttr('aria-valuemax', '100'),
      expect(text('Syncing your chats')).toExist(),
      expect(text('40%')).toExist(),
    )
  })

  test('shows no progress once the sync is done', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(syncBar).not.toExist(),
    )
  })
})

describe('Reconnect', () => {
  const reconnectable: ReadonlyArray<readonly [string, SessionState]> = [
    ['Replaced', SessionState.Replaced({ attempt: 1 })],
    ['Expired', SessionState.Expired({ attempt: 1 })],
    ['Failed', SessionState.Failed({ attempt: 1, reason: 'no socket' })],
    [
      'Reconnecting',
      SessionState.Reconnecting({ attempt: 1, code: 500, reason: 'lost' }),
    ],
  ]

  const settled: ReadonlyArray<readonly [string, SessionState]> = [
    ['Idle', SessionState.Idle()],
    ['Connecting', SessionState.Connecting({ attempt: 1 })],
    ['Pairing', SessionState.Pairing({ attempt: 1 })],
    ['Opening', SessionState.Opening({ attempt: 1 })],
    ['Connected', connected],
    ['LoggedOut', SessionState.LoggedOut()],
    ['Unlinking', SessionState.Unlinking({ attempt: 1 })],
    ['Forgetting', SessionState.Forgetting()],
  ]

  test.each(reconnectable)(
    'is offered while the session is %s',
    (_, session) => {
      scene(
        { update, view: sceneView({ session }) },
        given(init()),
        expect(reconnect).toExist(),
      )
    },
  )

  test.each(settled)('is not offered while the session is %s', (_, session) => {
    scene(
      { update, view: sceneView({ session }) },
      given(init()),
      expect(reconnect).not.toExist(),
    )
  })

  test('asks the root for the connection', () => {
    scene(
      {
        update,
        view: sceneView({ session: SessionState.Replaced({ attempt: 1 }) }),
      },
      given(init()),
      click(reconnect),
      expectOutMessage(OutMessage.RequestedReconnect()),
    )
  })
})

describe('this browser', () => {
  test('shows the device, when it was linked and the phone once the details are read', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(loaded)),
      expect(valueOf('Device number')).toHaveText('12'),
      expect(valueOf('Linked on')).toHaveText(longDate(LINKED_AT)),
      expect(valueOf('Phone')).toHaveText('Android'),
      expect(valueOf('Account ID')).toHaveText('123456789012345@lid'),
      expect(valueOf('Archive, pin and mute sync')).toHaveText('Ready'),
      expectAll(skeletons).toBeEmpty(),
    )
  })

  test('says the sync keys are still to come before the phone sends them', () => {
    scene(
      {
        update,
        view: sceneView(),
      },
      given(
        withDetails(
          loadedWith({ account: { ...account, hasAppStateKeys: false } }),
        ),
      ),
      expect(valueOf('Archive, pin and mute sync')).toHaveText(
        'Waiting for the phone',
      ),
    )
  })

  test('says Unknown for what the credentials do not carry', () => {
    scene(
      { update, view: sceneView() },
      given(
        withDetails(
          loadedWith({
            account: {
              ...account,
              maybeDevice: Option.none(),
              maybeLinkedAt: Option.none(),
              maybePlatform: Option.none(),
              maybeLid: Option.none(),
            },
          }),
        ),
      ),
      expect(valueOf('Device number')).toHaveText('Unknown'),
      expect(valueOf('Linked on')).toHaveText('Unknown'),
      expect(valueOf('Phone')).toHaveText('Unknown'),
      expect(valueOf('Account ID')).toHaveText('Unknown'),
    )
  })

  test('names the platform of a business phone', () => {
    scene(
      { update, view: sceneView() },
      given(
        withDetails(
          loadedWith({
            account: { ...account, maybePlatform: Option.some('smba') },
          }),
        ),
      ),
      expect(valueOf('Phone')).toHaveText('WhatsApp Business on Android'),
    )
  })

  test('keeps the technical details in a disclosure that starts closed', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(loaded)),
      expect(technicalToggle).toHaveAttr('aria-expanded', 'false'),
      click(technicalToggle),
      expect(technicalToggle).toHaveAttr('aria-expanded', 'true'),
      expect(valueOf('Device ID')).toHaveText(ME_ID),
      expect(valueOf('Registration ID')).toHaveText('4242'),
      expect(valueOf('Key index')).toHaveText('3'),
      expect(valueOf('Account type')).toHaveText('Phone'),
      expect(valueOf('History chunks processed')).toHaveText('7'),
      click(technicalToggle),
      expect(technicalToggle).toHaveAttr('aria-expanded', 'false'),
    )
  })

  test('names a hosted account', () => {
    scene(
      { update, view: sceneView() },
      given(
        withDetails(loadedWith({ account: { ...account, isHosted: true } })),
      ),
      expect(valueOf('Account type')).toHaveText('Hosted by WhatsApp'),
    )
  })
})

describe('the details that have not been read', () => {
  test.each([
    ['not read yet', Details.Idle()],
    ['being read', Details.Loading()],
  ])('are skeletons while they are %s', (_, details) => {
    scene(
      { update, view: sceneView() },
      given(withDetails(details)),
      expectAll(skeletons).not.toBeEmpty(),
      expect(text('Device number')).toExist(),
      expect(text('Stored messages')).toExist(),
      expect(text('Android')).not.toExist(),
      expect(text('1200 messages')).not.toExist(),
      expect(role('alert')).not.toExist(),
    )
  })

  test('are skeletons when they belong to another account', () => {
    scene(
      { update, view: sceneView() },
      given(
        withDetails(
          loadedWith({
            account: { ...account, meId: '5499999999999:3@s.whatsapp.net' },
          }),
        ),
      ),
      expectAll(skeletons).not.toBeEmpty(),
      expect(text('Android')).not.toExist(),
      expect(text('1200 messages')).not.toExist(),
    )
  })

  test('are skeletons when the credentials named no account', () => {
    scene(
      { update, view: sceneView() },
      given(
        withDetails(
          Details.Loaded({
            maybeAccount: Option.none(),
            messages: summary,
            maybeDatabaseBytes: Option.none(),
          }),
        ),
      ),
      expectAll(skeletons).not.toBeEmpty(),
      expect(text('1200 messages')).not.toExist(),
    )
  })

  test('mark the lists they stand in for as busy', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(Details.Loading())),
      expect(selector('dl[aria-busy="true"]')).toExist(),
    )
  })

  test('are not busy once they are read', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(loaded)),
      expect(selector('dl[aria-busy="true"]')).not.toExist(),
    )
  })
})

describe('a failed read', () => {
  const failed = withDetails(Details.Failed({ reason: 'load creds' }))

  test('says so where the details would be, with the reason', () => {
    scene(
      { update, view: sceneView() },
      given(failed),
      expectAll(all.role('alert')).toHaveCount(2),
      expectAll(
        filter(all.selector('p'), {
          hasText: 'Could not read the stored details: load creds',
        }),
      ).toHaveCount(2),
      expectAll(skeletons).toBeEmpty(),
      expect(text('Device number')).not.toExist(),
      expect(text('Stored messages')).not.toExist(),
    )
  })

  test('offers to try again, which reads the details again', () => {
    scene(
      { update, view: sceneView() },
      given(failed),
      click(tryAgain),
      expectAll(skeletons).not.toBeEmpty(),
      Command.resolve(
        LoadDetails,
        Message.CompletedLoadDetails({
          maybeAccount: Option.some(account),
          messages: summary,
          maybeDatabaseBytes: Option.some(48_000_000),
        }),
      ),
      expect(valueOf('Device number')).toHaveText('12'),
      expect(role('alert')).not.toExist(),
    )
  })
})

describe('the chats', () => {
  test('are counted from the directory, with the right singular and plural', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(valueOf('Chats')).toHaveText('5 chats'),
      expect(valueOf('People')).toHaveText('2 chats'),
      expect(valueOf('Groups')).toHaveText('1 chat'),
      expect(valueOf('Broadcast lists')).toHaveText('1 chat'),
      expect(valueOf('Channels')).toHaveText('1 chat'),
      expect(valueOf('Archived')).toHaveText('1 chat'),
      expect(valueOf('Pinned')).toHaveText('1 chat'),
      expect(valueOf('Muted')).toHaveText('1 chat'),
      expect(valueOf('Unread')).toHaveText('5 messages in 2 chats'),
      expect(valueOf('Contacts')).toHaveText('2 contacts'),
      expect(valueOf('In your address book')).toHaveText('1 contact'),
      expect(valueOf('Full history')).toHaveText('1 chat'),
      expect(valueOf('Phone numbers matched')).toHaveText('1 number'),
    )
  })

  test('read as zeros before the phone has sent anything', () => {
    scene(
      { update, view: sceneView({ directory: emptyDirectory() }) },
      given(init()),
      expect(valueOf('Chats')).toHaveText('0 chats'),
      expect(valueOf('Unread')).toHaveText('0 messages in 0 chats'),
      expect(valueOf('Contacts')).toHaveText('0 contacts'),
      expect(valueOf('Phone numbers matched')).toHaveText('0 numbers'),
    )
  })

  test('do not wait for the details to be read', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(Details.Loading())),
      expect(valueOf('Chats')).toHaveText('5 chats'),
    )
  })
})

describe('the messages', () => {
  test('are counted, dated and measured once the details are read', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(loaded)),
      expect(valueOf('Stored messages')).toHaveText('1200 messages'),
      expect(valueOf('Across')).toHaveText('34 chats'),
      expect(valueOf('Oldest')).toHaveText(longDate(OLDEST)),
      expect(valueOf('Newest')).toHaveText(longDate(NEWEST)),
      expect(valueOf('Database size')).toHaveText('48 MB'),
    )
  })

  test('leave out what the store or the browser cannot say', () => {
    scene(
      { update, view: sceneView() },
      given(
        withDetails(
          loadedWith({
            messages: { messages: 1, chats: 1 },
            maybeDatabaseBytes: Option.none(),
          }),
        ),
      ),
      expect(valueOf('Stored messages')).toHaveText('1 message'),
      expect(valueOf('Across')).toHaveText('1 chat'),
      expect(text('Oldest')).not.toExist(),
      expect(text('Newest')).not.toExist(),
      expect(text('Database size')).not.toExist(),
    )
  })

  test('Refresh reads again and keeps what is shown until the answer comes', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(loaded)),
      expect(refreshDetails).toExist(),
      click(refreshDetails),
      expect(valueOf('Stored messages')).toHaveText('1200 messages'),
      Command.resolve(
        LoadDetails,
        Message.CompletedLoadDetails({
          maybeAccount: Option.some(account),
          messages: { ...summary, messages: 1250 },
          maybeDatabaseBytes: Option.some(49_000_000),
        }),
      ),
      expect(valueOf('Stored messages')).toHaveText('1250 messages'),
      expect(valueOf('Database size')).toHaveText('49 MB'),
    )
  })

  test('Refresh waits while the first read is under way', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(Details.Loading())),
      expect(refreshDetails).toBeDisabled(),
    )
  })

  test('Refresh is available when nothing has been read yet', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(refreshDetails).not.toBeDisabled(),
    )
  })
})

describe('Unlink', () => {
  test('says what unlinking costs this browser and what it leaves alone', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(loaded)),
      expect(text('Unlink this browser')).toExist(),
      expect(
        text(
          /This browser forgets your sign-in, 5 chats and 1200 stored messages\./,
        ),
      ).toExist(),
      expect(
        text(/Your phone and your other devices keep everything\./),
      ).toExist(),
      expect(text(/scan a new QR code/)).toExist(),
      expect(text(/fresh copy of recent history/)).toExist(),
      expect(unlinkCardButton).toExist(),
    )
  })

  test('counts the messages once they are read, and names them in general before', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(
        text(
          /This browser forgets your sign-in, 5 chats and its stored messages\./,
        ),
      ).toExist(),
    )
  })

  test('uses the destructive tone', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(unlinkCardButton).toHaveClass('text-destructive'),
      expect(text('Unlink this browser')).toHaveClass('text-destructive'),
    )
  })

  test.each([
    ['Unlinking', SessionState.Unlinking({ attempt: 1 })],
    ['Forgetting', SessionState.Forgetting()],
  ])(
    'shows a spinner and disables the button while the session is %s',
    (_, session) => {
      scene(
        { update, view: sceneView({ session }) },
        given(init()),
        expect(unlinkCardButton).toBeDisabled(),
        expect(role('status', { name: 'Unlinking' })).toExist(),
        expect(text('Unlinking…', { exact: false })).toExist(),
      )
    },
  )

  test('is available, with no spinner, otherwise', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(unlinkCardButton).not.toBeDisabled(),
      expect(role('status', { name: 'Unlinking' })).not.toExist(),
    )
  })
})

describe('the confirmation dialog', () => {
  test('is closed until Unlink is clicked', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(dialogPanel).not.toExist(),
      expect(role('heading', { name: 'Unlink this browser?' })).not.toExist(),
    )
  })

  test('opens when Unlink is clicked, titled and describing what is lost', () => {
    scene(
      { update, view: sceneView() },
      given(withDetails(loaded)),
      ...openDialog(),
      expect(dialogPanel).toExist(),
      expect(role('heading', { name: 'Unlink this browser?' })).toExist(),
      expect(
        within(
          dialogPanel,
          text(
            /This browser forgets your sign-in, 5 chats and 1200 stored messages\./,
          ),
        ),
      ).toExist(),
      expect(
        within(
          dialogPanel,
          text(/Your phone and your other devices keep everything\./),
        ),
      ).toExist(),
      expect(confirmUnlink).toHaveClass('text-destructive'),
    )
  })

  test('puts the initial focus on Cancel', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      ...openDialog(),
      expect(cancel).toHaveAttr('data-foldkit-dialog-initial-focus', ''),
      expect(confirmUnlink).not.toHaveAttr('data-foldkit-dialog-initial-focus'),
    )
  })

  test('has no warning while the session is connected', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      ...openDialog(),
      expect(
        within(dialogPanel, text('WhatsApp will not hear about this')),
      ).not.toExist(),
    )
  })

  test.each([
    [
      'Reconnecting',
      SessionState.Reconnecting({ attempt: 1, code: 500, reason: 'lost' }),
    ],
    ['Replaced', SessionState.Replaced({ attempt: 1 })],
    ['Failed', SessionState.Failed({ attempt: 1, reason: 'no socket' })],
    ['Opening', SessionState.Opening({ attempt: 1 })],
  ])(
    'warns that WhatsApp will not hear about it while the session is %s',
    (_, session) => {
      scene(
        { update, view: sceneView({ session }) },
        given(init()),
        ...openDialog(),
        expect(
          within(dialogPanel, text('WhatsApp will not hear about this')),
        ).toExist(),
        expect(
          within(
            dialogPanel,
            text(/Remove it under Linked devices on your phone\./),
          ),
        ).toExist(),
      )
    },
  )

  test.each([
    ['Unlinking', SessionState.Unlinking({ attempt: 1 })],
    ['Forgetting', SessionState.Forgetting()],
  ])('does not warn while it closes on an unlink that is %s', (_, session) => {
    const opening = update(init(), Message.ClickedUnlink())
    const open = update(
      opening.model,
      Message.GotConfirmDialogMessage({
        message: Dialog.Message.SucceededShowDialog(),
      }),
    )

    scene(
      { update, view: sceneView({ session }) },
      given(open.model),
      acquired(),
      paintedAt(1),
      settledAt(1),
      expect(dialogPanel).toExist(),
      expect(
        within(dialogPanel, text('WhatsApp will not hear about this')),
      ).not.toExist(),
    )
  })

  test('Cancel closes it without asking the root for anything', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      ...openDialog(),
      click(cancel),
      ...closeDialog(),
      expect(dialogPanel).not.toExist(),
      expect(unlinkCardButton).toExist(),
    )
  })

  test('confirming closes it and asks the root to unlink', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      ...openDialog(),
      click(confirmUnlink),
      expectOutMessage(OutMessage.RequestedUnlink()),
      ...closeDialog(),
      expect(dialogPanel).not.toExist(),
    )
  })
})
